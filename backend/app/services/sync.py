"""Синхронизация Insight -> локальная БД.

Правила:
* Insight — источник правды по «железу» и его статусу (свободен / ремонт / списан ...).
* Портал — источник правды по бронированиям. Если у ПК есть активная бронь, его статус — booked.
* Пропавшие из Insight ПК не удаляются, а архивируются: история должна сохраниться.
"""
import logging
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.integrations.insight.factory import create_insight_source
from app.integrations.insight.mapping import ComputerData, InsightMapping, map_object
from app.models import (
    Booking,
    BookingStatus,
    Computer,
    ComputerStatus,
    Department,
    EventType,
    Pool,
    SyncRun,
    SyncRunStatus,
)
from app.services import runtime
from app.services.events import add_event
from app.services.pools import portal_status
from app.services.rating import lookup_cores, power_score
from app.services.tiering import classify

log = logging.getLogger(__name__)

SYNC_LOCK_KEY = 73010001  # ключ advisory-lock: одновременно идёт только одна синхронизация

TRACKED = (
    "name", "hostname", "is_virtual", "cpu", "cpu_cores", "ram_gb", "storage", "storage_gb",
    "gpu", "os", "location", "serial_number", "ip_address", "insight_status",
)


DETAILS_LIMIT = 500  # сколько ПК на список сохранять в деталях запуска

FIELD_LABELS = {
    "name": "Имя", "hostname": "Hostname", "cpu": "Процессор", "cpu_cores": "Ядра", "ram_gb": "ОЗУ, ГБ",
    "storage": "Диск", "gpu": "Видеокарта", "os": "ОС", "location": "Расположение",
    "serial_number": "Серийный номер", "ip_address": "IP", "insight_status": "Статус Insight", "is_virtual": "Виртуальная",
}
NOISY_ATTRIBUTES = {"Updated", "Created", "Key"}  # меняются при любой правке — в деталях не показываем


def _fmt(value: object) -> str:
    if value is None or value == "":
        return "—"
    if isinstance(value, bool):
        return "да" if value else "нет"
    return str(value)[:200]


def _attribute_diff(old: dict, new: dict, mapping: InsightMapping) -> list[dict]:
    """Изменившиеся атрибуты Insight, которые не показаны выше как поля портала (пул, команда, срок…)."""
    covered = set(mapping.attributes.values()) | {mapping.specs_attribute} | NOISY_ATTRIBUTES
    return [
        {"field": key, "old": _fmt(old.get(key)), "new": _fmt(new.get(key))}
        for key in sorted(set(old) | set(new))
        if key not in covered and old.get(key) != new.get(key)
    ]


async def run_sync(session: AsyncSession) -> SyncRun | None:
    started = datetime.now(timezone.utc)
    try:
        source = create_insight_source()
    except Exception as exc:  # noqa: BLE001 — например, не задан JIRA_URL
        return await _save_failed(session, settings.insight_mode, str(exc))
    limit = settings.insight_max_objects
    try:
        objects = await source.fetch_objects(limit=limit)
        mapping = source.mapping
    except Exception as exc:  # любую ошибку Insight пишем в журнал синхронизаций
        log.exception("Ошибка чтения Insight")
        return await _save_failed(session, source.mode, str(exc))
    finally:
        await source.close()

    try:
        locked = await session.scalar(select(func.pg_try_advisory_xact_lock(SYNC_LOCK_KEY)))
        if not locked:
            log.info("Синхронизация уже идёт в другом процессе — пропускаю")
            return None

        computers = (await session.scalars(select(Computer))).unique().all()
        by_insight_id = {c.insight_object_id: c for c in computers if c.insight_object_id is not None}
        if not objects and by_insight_id:
            raise RuntimeError("Insight вернул 0 объектов — проверьте query в insight_mapping.yaml")
        initial_import = not by_insight_id  # первый импорт: не засоряем журнал тысячами «ПК появился»
        partial = bool(limit) and len(objects) >= limit  # пробный прогон: архивировать нельзя

        booked_ids = set(
            await session.scalars(select(Booking.computer_id).where(Booking.status == BookingStatus.active))
        )
        pools = {p.name.lower(): p for p in (await session.scalars(select(Pool))).all()}
        departments = {d.name.lower(): d for d in (await session.scalars(select(Department))).all()}
        default_pool = pools.get(settings.insight_default_pool.strip().lower()) if settings.insight_default_pool.strip() else None
        if settings.insight_default_pool.strip() and default_pool is None:
            log.warning("INSIGHT_DEFAULT_POOL: пула «%s» нет, свободные ПК без пула остаются без пула", settings.insight_default_pool)
        now = datetime.now(timezone.utc)
        run = SyncRun(
            mode=source.mode, status=SyncRunStatus.success.value, started_at=started,
            total=len(objects), created=0, updated=0, archived=0,
        )
        new_computers: list[Computer] = []
        seen: set[int] = set()
        details: dict[str, list] = {"updated": [], "created": [], "archived": []}

        for obj in objects:
            data = map_object(obj, mapping)
            data.cpu_cores = data.cpu_cores or lookup_cores(data.cpu)  # Insight ядра не отдаёт — берём по модели процессора
            seen.add(obj.id)
            comp = by_insight_id.get(obj.id)
            is_new = comp is None
            if comp is None:
                comp = Computer(insight_object_id=obj.id, name=data.name, attributes={})
                session.add(comp)
                new_computers.append(comp)
                old_status = None
            else:
                old_status = comp.insight_status

            changed = False
            diff: list[dict] = []  # что именно поменялось — для окна «Изменено» на странице синхронизации
            for field in TRACKED:
                value = getattr(data, field)
                if getattr(comp, field) != value:
                    if field in FIELD_LABELS:
                        diff.append({"field": FIELD_LABELS[field], "old": _fmt(getattr(comp, field)), "new": _fmt(value)})
                    setattr(comp, field, value)
                    changed = True
            if comp.attributes != obj.attributes:
                diff += _attribute_diff(comp.attributes or {}, obj.attributes, mapping)
                comp.attributes = obj.attributes
                changed = True

            comp.insight_key = obj.key
            comp.insight_object_type = obj.object_type
            comp.insight_object_type_id = obj.object_type_id
            comp.power_score = power_score(
                is_virtual=data.is_virtual, cpu=data.cpu, ram_gb=data.ram_gb, gpu=data.gpu,
                storage=data.storage, storage_gb=data.storage_gb,
            )
            comp.tier = comp.tier_override or data.tier or classify(is_virtual=data.is_virtual, score=comp.power_score)
            # ПК на очистке (портал ждёт подтверждения исполнителя) и изменения, не доехавшие до Insight: его статус и
            # поля аренды устарели, портал их не трогает
            ours = comp.writeback_pending or comp.status == ComputerStatus.cleaning
            comp.status = (
                ComputerStatus.booked.value
                if comp.id in booked_ids
                else comp.status if ours
                else data.status
            )
            comp.synced_at = now
            if not ours:
                changed |= await _pull_rental_fields(
                    session, comp, data, booked=comp.id in booked_ids, pools=pools, departments=departments,
                    default_pool=default_pool,
                )
            if not ours and comp.id not in booked_ids:  # пул уже известен: «Резерв» вне общего пула — свободный ПК
                comp.status = portal_status(mapping, data.insight_status, _pool_name(pools, comp.pool_id))
            if comp.status != ComputerStatus.maintenance:
                comp.faulty = False  # ПК ушёл из обслуживания (в Insight его вернули вручную): метка неисправности устарела
            if comp.is_archived:
                comp.is_archived = False
                changed = True

            if not is_new:
                run.updated += int(changed)
                if changed and len(details["updated"]) < DETAILS_LIMIT:
                    details["updated"].append({"id": comp.id, "name": comp.name, "changes": diff})
                if old_status != data.insight_status:
                    add_event(
                        session,
                        computer_id=comp.id,
                        event_type=EventType.insight_status_changed,
                        from_status=old_status,
                        to_status=data.insight_status,
                        message=f"Статус в Insight: {old_status or '—'} → {data.insight_status or '—'}",
                    )

        for comp in by_insight_id.values():
            if not partial and comp.insight_object_id not in seen and not comp.is_archived:
                comp.is_archived = True
                run.archived += 1
                if len(details["archived"]) < DETAILS_LIMIT:
                    details["archived"].append({"id": comp.id, "name": comp.name})
                add_event(
                    session,
                    computer_id=comp.id,
                    event_type=EventType.insight_removed,
                    message="Объект больше не находится в Insight (по запросу из маппинга)",
                )

        await session.flush()  # получить id у новых ПК
        for comp in [] if initial_import else new_computers:
            add_event(
                session,
                computer_id=comp.id,
                event_type=EventType.insight_created,
                to_status=comp.insight_status,
                message="ПК появился в Insight",
            )
        run.created = len(new_computers)
        details["created"] = [{"id": c.id, "name": c.name} for c in new_computers[:DETAILS_LIMIT]]
        run.details = details
        run.finished_at = datetime.now(timezone.utc)
        if partial:
            run.error = f"Пробная синхронизация: загружены первые {limit} объектов (INSIGHT_MAX_OBJECTS)"
        session.add(run)
        await session.commit()
        log.info("Синхронизация: всего %s, новых %s, изменено %s, в архив %s",
                 run.total, run.created, run.updated, run.archived)
        return run
    except Exception as exc:
        await session.rollback()
        log.exception("Ошибка синхронизации")
        return await _save_failed(session, source.mode, str(exc))


def _pool_name(pools: dict[str, Pool], pool_id: int | None) -> str | None:
    return next((p.name for p in pools.values() if p.id == pool_id), None)


async def _pull_rental_fields(
    session: AsyncSession,
    comp: Computer,
    data: ComputerData,
    *,
    booked: bool,
    pools: dict[str, Pool],
    departments: dict[str, Department],
    default_pool: Pool | None = None,
) -> bool:
    """Поля аренды из Insight -> портал: «Пул выдачи», «Команда-получатель», «Срок использования», «Номер заказа».

    * Пул: непустое значение в Insight определяет пул ПК. Пула с таким именем ещё нет — создаём его
      НЕопубликованным (сотрудники его не увидят, пока админ не откроет его в «Пулах выдачи»).
      Пустое значение в Insight пул на портале не сбрасывает: убрать ПК из пула можно на портале.
    * Пул по умолчанию (INSIGHT_DEFAULT_POOL): свободный («Ожидает») ПК без пула — и в Insight, и на портале —
      попадает в него, а при включённой записи пул уходит в Insight. Вручную убранный из пула свободный ПК вернётся
      туда при следующей синхронизации: скрыть его можно в неопубликованном пуле.
    * Команда / срок / номер заказа: для ПК, выданных через портал, главный — портал (их ставит бронь);
      для остальных (выданных мимо портала) повторяем то, что записано в Insight.
    """
    changed = False
    if data.pool_name:
        pool = pools.get(data.pool_name.lower())
        if pool is None:
            pool = Pool(name=data.pool_name, is_published=False,
                        description="Создан автоматически из Insight — откройте пул, когда он будет готов к выдаче")
            session.add(pool)
            await session.flush()
            pools[pool.name.lower()] = pool
        if comp.pool_id != pool.id:
            if comp.id is not None:
                old = comp.pool.name if comp.pool else None
                add_event(
                    session, computer_id=comp.id, event_type=EventType.insight_pool_changed,
                    message=f"Пул (из Insight): {old or '—'} → {pool.name}",
                )
            comp.pool_id = pool.id
            changed = True
    elif default_pool and comp.pool_id is None and not data.is_virtual and data.status == ComputerStatus.available.value:
        if comp.id is not None:
            add_event(session, computer_id=comp.id, event_type=EventType.insight_pool_changed,
                      message=f"Пул по умолчанию: — → {default_pool.name} (в Insight пул не указан)")
        comp.pool_id = default_pool.id
        comp.writeback_pending = runtime.current().insight_writeback  # пул уйдёт в Insight и перестанет быть пустым
        changed = True

    if not booked:
        team = departments.get(data.team_name.lower()) if data.team_name else None
        if data.team_name and team is None:
            log.warning("«Команда-получатель» %r у ПК %s не найдена среди отделов портала: назначение не подтянуто",
                        data.team_name, comp.name)
        team_id = team.id if team else None
        if comp.department_id != team_id:
            comp.department_id = team_id
            changed = True
        if comp.usage_until != data.usage_until:
            comp.usage_until = data.usage_until
            changed = True
        if comp.order_number != data.order_number:
            comp.order_number = data.order_number
            changed = True
    return changed


async def _save_failed(session: AsyncSession, mode: str, error: str) -> SyncRun:
    now = datetime.now(timezone.utc)
    run = SyncRun(mode=mode, status=SyncRunStatus.failed.value, error=error[:2000], started_at=now, finished_at=now)
    session.add(run)
    await session.commit()
    return run
