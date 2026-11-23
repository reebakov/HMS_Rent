"""Бронирование и возврат компьютеров."""
import logging
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, DomainError, NotFound
from app.db.integrity import conflict_on_integrity_error
from app.db.session import SessionLocal
from app.integrations.insight.base import InsightSource
from app.integrations.insight.factory import create_insight_source, get_mapping
from app.integrations.insight.mapping import ComputerData, map_object
from app.integrations.notify import notify
from app.models import Booking, BookingStatus, Computer, ComputerStatus, EventType, User
from app.schemas.booking import (
    BookingBatchCreate,
    BookingCreate,
    BookingExtend,
    BookingFailure,
    BookingFields,
    ExternalRentalOut,
)
from app.services import departments, overdue, runtime, service_requests, term_limit
from app.services.access import ensure_access, ensure_external_rental, mine_or_team
from app.services.catalog import natural_key
from app.services.events import add_event
from app.services.orders import next_order_number, requester_name
from app.services.pools import pool_visible, portal_status
from app.services.writeback import push_pending

log = logging.getLogger(__name__)


async def get_booking(session: AsyncSession, booking_id: int) -> Booking:
    booking = await session.scalar(
        select(Booking).where(Booking.id == booking_id).execution_options(populate_existing=True)
    )
    if booking is None:
        raise NotFound("Бронирование не найдено")
    return booking


def status_after_return(comp: Computer) -> str:
    """Во что превращается ПК после возврата — решает статус в Insight."""
    insight = portal_status(get_mapping(), comp.insight_status, comp.pool.name if comp.pool else None)
    if insight == ComputerStatus.in_use and runtime.current().insight_writeback:
        return ComputerStatus.available.value  # «занят» в Insight поставили мы сами — сейчас вернём «свободен»
    return insight


async def _fresh_from_insight(comp: Computer) -> ComputerData | None:
    """Статус ПК в Insight «прямо сейчас». None — проверить не удалось (бронь не блокируем)."""
    if comp.insight_object_id is None or comp.writeback_pending:
        return None  # если наши изменения ещё не доехали до Insight, его статус заведомо устаревший
    source: InsightSource | None = None
    try:
        source = create_insight_source()
        obj = await source.get_object(comp.insight_object_id)
        return map_object(obj, source.mapping) if obj else None
    except Exception as exc:  # noqa: BLE001 — недоступный Insight (или не задан JIRA_URL) не должен ломать бронь
        log.warning("Не удалось перепроверить %s в Insight: %s", comp.name, exc)
        return None
    finally:
        if source is not None:
            await source.close()


async def _check_order_fields(session: AsyncSession, user: User, data: BookingFields):
    """Общие поля заказа: отдел, ОС из списка, срок. Возвращает отдел, срок с учётом лимита и признак «дольше лимита»."""
    dept = await departments.for_order(session, user, data.department_id)
    if data.os_label and data.os_label not in (await runtime.load(session)).pc_os_list:
        raise DomainError("Такой ОС нет в списке — обновите страницу")
    until, longer = term_limit.plan(user, data.expected_return_at)
    return dept, until, longer


async def create_bookings(session: AsyncSession, user: User, data: BookingBatchCreate) -> tuple[list[Booking], list[BookingFailure]]:
    """Бронь нескольких ПК: каждый бронируется отдельно (своя бронь, свой номер заказа), недоступные не мешают остальным.

    Ошибка общих полей (отдел, ОС, срок) отклоняет всю пачку сразу; ошибка по конкретному ПК попадает в `failed`.
    """
    await _check_order_fields(session, user, data)
    shared = data.model_dump(exclude={"computer_ids"})
    created: list[Booking] = []
    failed: list[tuple[int, str]] = []
    for computer_id in data.computer_ids:
        try:
            created.append(await create_booking(session, user, BookingCreate(computer_id=computer_id, **shared)))
        except DomainError as exc:
            await session.commit()  # отпускаем блокировку ПК, на котором остановились
            await session.refresh(user)  # откат внутри create_booking (конфликт индекса) сбрасывает состояние объектов
            failed.append((computer_id, exc.message))
    names = dict((await session.execute(
        select(Computer.id, Computer.name).where(Computer.id.in_([cid for cid, _ in failed]))
    )).tuples().all()) if failed else {}
    return created, [BookingFailure(computer_id=cid, name=names.get(cid), reason=reason) for cid, reason in failed]


async def create_booking(session: AsyncSession, user: User, data: BookingCreate) -> Booking:
    # Insight отвечает до 30 с, поэтому его перепроверяем ДО блокировки строки: иначе все, кто хочет этот ПК (и
    # синхронизация), ждали бы чужой сетевой запрос. Обычное чтение строки не блокирует; статус проверяется заново
    # под блокировкой.
    peek = await session.scalar(select(Computer).where(Computer.id == data.computer_id))
    fresh = await _fresh_from_insight(peek) if peek and not peek.is_archived and peek.status == ComputerStatus.available else None

    # FOR UPDATE: два человека не смогут одновременно забронировать один ПК
    comp = await session.scalar(
        select(Computer).where(Computer.id == data.computer_id).with_for_update(of=Computer)
        .execution_options(populate_existing=True)
    )
    if comp is None or comp.is_archived:
        raise NotFound("Компьютер не найден")
    if not pool_visible(comp.pool, user):
        raise NotFound("Этот компьютер сейчас не выдаётся")
    if comp.status != ComputerStatus.available:
        raise Conflict(f"{comp.name} уже занят или недоступен")
    fresh_status = portal_status(get_mapping(), fresh.insight_status, comp.pool.name if comp.pool else None) if fresh else None
    if fresh is not None and fresh_status != ComputerStatus.available:
        # в Jira ПК успели занять руками, а синхронизация ещё не дошла — обновляем и не даём бронировать
        comp.insight_status, comp.status = fresh.insight_status, fresh_status
        await session.commit()
        raise Conflict(f"{comp.name} уже занят в Insight (статус «{fresh.insight_status}»)")
    dept, until, longer = await _check_order_fields(session, user, data)

    order_number = await next_order_number(session)  # берём номер в последнюю очередь, чтобы не плодить пропуски
    booking = Booking(
        computer_id=comp.id,
        department_id=dept.id,
        user_id=user.id,
        order_number=order_number,
        requester_name=requester_name(user),
        requester_nick=data.requester_nick,
        comment=data.comment or None,
        os_label=data.os_label or None,
        expected_return_at=until,
        status=BookingStatus.active.value,
    )
    session.add(booking)
    comp.status = ComputerStatus.booked.value
    comp.department_id = dept.id
    comp.usage_until = until
    comp.order_number = order_number
    comp.writeback_pending = runtime.current().insight_writeback
    async with conflict_on_integrity_error(session, f"{comp.name} только что забронировали"):
        await session.flush()
        if longer:
            term_limit.open_request(session, user, requested=data.expected_return_at, comment=None,
                                    booking_id=booking.id)
        add_event(
            session,
            computer_id=comp.id,
            booking_id=booking.id,
            actor_id=user.id,
            event_type=EventType.booked,
            from_status=ComputerStatus.available.value,
            to_status=ComputerStatus.booked.value,
            message=f"Заказ №{order_number}. Закреплён за отделом «{dept.name}»: {booking.requester_name} ({booking.requester_nick})",
        )
        await session.commit()

    await notify(f"🖥 **{comp.name}** забронирован (заказ №{order_number}): {dept.name}, {booking.requester_name} ({booking.requester_nick})")
    return await get_booking(session, booking.id)


RETURN_ACTION = "Вернуть ПК"


def _denied(action: str) -> str:
    return f"{action} может тот, кто бронировал ПК, участник его команды или администратор"


async def _lock_active(session: AsyncSession, user: User, booking_id: int, action: str) -> tuple[Booking, Computer]:
    """Активная бронь и её ПК под блокировкой; менять её может арендатор, участник его команды или администратор."""
    booking = await session.scalar(
        select(Booking).where(Booking.id == booking_id).with_for_update(of=Booking)
        .execution_options(populate_existing=True)
    )
    if booking is None:
        raise NotFound("Бронирование не найдено")
    ensure_access(user, booking.user_id, booking.department_id, _denied(action))
    if booking.status != BookingStatus.active:
        raise Conflict("Бронирование уже закрыто")
    comp = await session.scalar(
        select(Computer).where(Computer.id == booking.computer_id).with_for_update(of=Computer)
    )
    return booking, comp


async def _is_cancellation(session: AsyncSession, user: User, booking_id: int) -> bool:
    """Возврат ПК, который исполнитель ещё не взял в работу, — отмена заказа (задача «подготовить ПК» в Backlog).

    Статус задачи читается из Jira до блокировки брони, чтобы не держать блокировку на время запроса к внешней системе.
    """
    booking = await session.get(Booking, booking_id, populate_existing=True)
    if booking is None or booking.status != BookingStatus.active or booking.prepared_at is not None:
        return False  # решит _lock_active или обычный возврат
    ensure_access(user, booking.user_id, booking.department_id, _denied(RETURN_ACTION))
    try:
        return await service_requests.is_untouched(session, booking_id=booking_id)
    except Conflict:
        if user.is_admin:
            return False  # администратор вернёт ПК и при застрявшей задаче, но с очисткой диска: ПК уже трогали
        raise


async def return_booking(session: AsyncSession, user: User, booking_id: int, comment: str | None) -> Booking:
    """Возврат ПК: ПК ждёт очистки диска; заказ, который исполнитель не успел взять в работу, отменяется, и ПК сразу свободен."""
    cancelled = await _is_cancellation(session, user, booking_id)
    booking, comp = await _lock_active(session, user, booking_id, RETURN_ACTION)
    cancelled = cancelled and booking.prepared_at is None  # исполнитель мог внести данные, пока проверяли Jira

    booking.status = (BookingStatus.cancelled if cancelled else BookingStatus.returned).value
    booking.returned_at = datetime.now(timezone.utc)
    booking.returned_by_id = user.id
    booking.return_comment = (comment or "").strip() or None
    # Выдавался ПК — свободным станет, когда исполнитель очистит диск и подтвердит; не выдавался — сразу
    new_status = status_after_return(comp) if cancelled else ComputerStatus.cleaning.value
    closed = "отменён до подготовки" if cancelled else "закрыт"
    add_event(
        session,
        computer_id=comp.id,
        booking_id=booking.id,
        actor_id=user.id,
        event_type=EventType.returned,
        from_status=comp.status,
        to_status=new_status,
        message=f"Заказ №{booking.order_number} {closed}. Вернул отдел «{booking.department.name}»"
                + (f": {booking.return_comment}" if booking.return_comment else "")
                + ("" if cancelled else ". Ждёт очистки диска"),
    )
    comp.status = new_status
    comp.department_id = None
    comp.usage_until = None
    comp.order_number = None
    # На очистке в Insight остаётся «Используется»: запись пойдёт после подтверждения; при отмене пишем сразу
    comp.writeback_pending = cancelled and runtime.current().insight_writeback
    await session.commit()

    await notify(f"🚫 Заказ №{booking.order_number} на **{comp.name}** отменён до подготовки ({booking.department.name})"
                 if cancelled else f"↩️ **{comp.name}** возвращён (заказ №{booking.order_number}, {booking.department.name})")
    return await get_booking(session, booking.id)


async def return_external(session: AsyncSession, user: User, computer_id: int, comment: str | None) -> Booking:
    """Возврат ПК, выданного отделу мимо портала. Брони не было, поэтому в журнале появляется уже закрытая бронь
    (отметка «выдан вне портала»): дальше всё как у обычного возврата — ПК ждёт очистки диска у исполнителя, задача
    «Возврат ПК» создаётся фоном."""
    comp = await session.scalar(
        select(Computer).where(Computer.id == computer_id).with_for_update(of=Computer)
        .execution_options(populate_existing=True)
    )
    ensure_external_rental(user, comp, _denied(RETURN_ACTION))
    now = datetime.now(timezone.utc)
    dept = comp.department
    booking = Booking(
        computer_id=comp.id, department_id=dept.id, user_id=user.id, order_number=await next_order_number(session),
        requester_name=requester_name(user), requester_nick=user.username, comment="Выдан вне портала, возврат оформлен в портале",
        expected_return_at=comp.usage_until, status=BookingStatus.returned.value, booked_at=now, returned_at=now,
        returned_by_id=user.id, return_comment=(comment or "").strip() or None, prepared_at=now,
    )
    session.add(booking)
    await session.flush()
    add_event(
        session, computer_id=comp.id, booking_id=booking.id, actor_id=user.id, event_type=EventType.returned,
        from_status=comp.status, to_status=ComputerStatus.cleaning.value,
        message=f"Выдан вне портала, возвращён отделом «{dept.name}» (заказ №{booking.order_number})"
                + (f": {booking.return_comment}" if booking.return_comment else "") + ". Ждёт очистки диска",
    )
    comp.status = ComputerStatus.cleaning.value
    comp.department_id = None
    comp.usage_until = None
    comp.order_number = None
    comp.writeback_pending = False  # на очистке в Insight остаётся «Используется»: запись пойдёт после подтверждения
    await session.commit()
    await notify(f"↩️ **{comp.name}** возвращён (выдан вне портала, {dept.name})")
    return await get_booking(session, booking.id)


def _extend(session: AsyncSession, user: User, booking: Booking, comp: Computer, new: date,
            comment: str | None) -> None:
    """Новый срок брони: журнал продлений, срок ПК в портале и в Insight, событие. Без commit."""
    old = booking.expected_return_at
    overdue.record_extension(session, user, old=old, new=new, comment=comment, booking_id=booking.id)

    booking.expected_return_at = new
    comp.usage_until = new
    comp.writeback_pending = runtime.current().insight_writeback
    add_event(
        session,
        computer_id=comp.id,
        booking_id=booking.id,
        actor_id=user.id,
        event_type=EventType.extended,
        message=f"Заказ №{booking.order_number}: срок продлён "
                f"{f'с {old:%d.%m.%Y} ' if old else ''}до {new:%d.%m.%Y}" + (f": {comment}" if comment else ""),
    )


async def extend_booking(session: AsyncSession, user: User, booking_id: int, data: BookingExtend) -> Booking:
    """Продление: до лимита (текущий срок + 3 месяца) сразу, дальше — максимум сразу и заявка админу на нужный срок."""
    booking, comp = await _lock_active(session, user, booking_id, "Продлить аренду")
    comment = data.comment or None
    until, longer = term_limit.plan(user, data.expected_return_at, base=booking.expected_return_at,
                                    pending=booking.requested_return_at)
    _extend(session, user, booking, comp, until, comment)
    if longer:
        term_limit.open_request(session, user, requested=data.expected_return_at, comment=comment,
                                booking_id=booking.id)
    await session.commit()
    return await get_booking(session, booking.id)


async def apply_term(session: AsyncSession, admin: User, booking_id: int, new: date, comment: str) -> None:
    """Согласование заявки на срок (term_requests.approve): ставит срок брони; commit делает вызывающий."""
    booking, comp = await _lock_active(session, admin, booking_id, "Согласовать срок")
    _extend(session, admin, booking, comp, new, comment)


async def list_user_bookings(session: AsyncSession, user: User) -> list[Booking]:
    rows = await session.scalars(
        select(Booking).where(mine_or_team(user, Booking.user_id, Booking.department_id))
        .order_by(Booking.booked_at.desc()).limit(200)
    )
    return list(rows.unique().all())


async def list_external_rentals(session: AsyncSession, user: User) -> list[ExternalRentalOut]:
    """ПК, выданные отделу сотрудника мимо портала: по «Команде-получателю» из Insight. Только просмотр: брони нет,
    вернуть или продлить такой ПК в портале нельзя."""
    if user.department_id is None:
        return []
    rows = (await session.scalars(
        select(Computer).where(
            Computer.status == ComputerStatus.in_use, Computer.department_id == user.department_id,
            Computer.is_archived.is_(False), Computer.is_virtual.is_(False),
        )
    )).unique().all()
    return [ExternalRentalOut(computer=c, department=c.department, usage_until=c.usage_until, ip_address=c.ip_address)
            for c in sorted(rows, key=lambda c: natural_key(c.name))]


# Фоновые задачи после ответа: сессия запроса к этому моменту уже закрыта, поэтому у задач своя.

async def push_to_insight() -> None:
    """Сразу после брони/возврата отправляем статус в Insight, не дожидаясь круга воркера."""
    async with SessionLocal() as session:
        await push_pending(session)


async def create_prepare_request(booking_id: int, user_id: int) -> None:
    """Заявка «подготовить ПК» в Service Desk — в фоне, чтобы не задерживать бронь."""
    async with SessionLocal() as session:
        actor = await session.get(User, user_id)
        if actor is not None:
            await service_requests.create_prepare(session, booking_id, actor)


async def create_return_request(booking_id: int, user_id: int) -> None:
    """Заявка «Возврат ПК» в Service Desk — в фоне, чтобы не задерживать возврат."""
    async with SessionLocal() as session:
        actor = await session.get(User, user_id)
        if actor is not None:
            await service_requests.create_return(session, booking_id, actor)
