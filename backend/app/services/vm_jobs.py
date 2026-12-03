"""Фоновая обработка виртуалок (вызывает worker): создание, удаление, обновление IP."""
import asyncio
import logging
from datetime import datetime, timezone
from time import monotonic

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.integrations.notify import notify
from app.integrations.vsphere import client as vsphere
from app.models import VirtualMachine, VmStatus
from app.services import capacity, notifications, runtime, service_requests
from app.services.orders import COMMENT_LABEL

log = logging.getLogger(__name__)

POWERED_ON = "poweredOn"  # так vSphere называет включённую ВМ (str(vim.VirtualMachinePowerState.poweredOn))
CREATE_ATTEMPTS = 2  # первая попытка + одна повторная (регламент DR-15065)
CREATE_RETRY_DELAY_SEC = 10  # пауза перед повтором: vCenter успевает освободить имя и отпустить задачу
IP_RECHECK_SEC = 300  # IP выдаёт DHCP и он может смениться: известный адрес перечитываем раз в 5 минут, пустой — на каждом круге
_next_recheck = 0.0  # когда пора перечитать и известные адреса (по monotonic); в памяти воркера, после перезапуска — сразу


async def _pause(seconds: float) -> None:
    await asyncio.sleep(seconds)  # отдельная функция — в тестах подменяется, чтобы не ждать по-настоящему


def _annotation(vm: VirtualMachine) -> str:
    created = vm.ready_at or datetime.now(timezone.utc)  # при обновлении срока «Создана» не должна меняться
    until = f"{vm.expected_return_at:%d.%m.%Y}" if vm.expected_return_at else "без срока"
    lines = [
        "HMS Rent — виртуалка выдана через портал",
        f"Арендатор: {vm.requester_name} ({vm.requester_nick}), {vm.user.email or vm.user.username}",
        f"Отдел: {vm.department.name}",
        f"Создана: {created:%d.%m.%Y %H:%M} UTC",
        f"Вернуть до: {until}",
    ]
    if vm.comment:
        lines.append(f"{COMMENT_LABEL} {vm.comment}")
    return "\n".join(lines)


async def _notify_failed(vm: VirtualMachine) -> None:
    """Исполнители узнают об ошибке из канала: в портале её видит только заказчик в карточке ВМ."""
    await notify(f"⚠️ ВМ **{vm.name}** не создана для {vm.requester_name} ({vm.department.name}): {(vm.error or '')[:300]}")


async def _fail(session: AsyncSession, vm: VirtualMachine, error: str) -> bool:
    vm.status, vm.error, vm.insight_pending = VmStatus.failed.value, error, True  # номер вернётся в Insight
    notifications.vm_failed(session, vm)
    await session.commit()
    await _notify_failed(vm)
    return True


async def _cluster_shortage(vm: VirtualMachine) -> str | None:
    """Не хватает ли в кластере памяти или диска под ВМ. Если vCenter не отвечает, создаём как обычно: ошибку даст клон."""
    try:
        usage = await asyncio.to_thread(vsphere.cluster_usage)
    except Exception:
        log.warning("Не удалось проверить мощности кластера перед созданием ВМ %s", vm.name, exc_info=True)
        return None
    return capacity.shortage(usage, vm.ram_gb, vm.disk_gb)


async def _take(session: AsyncSession, status: VmStatus) -> VirtualMachine | None:
    """Одна задача из очереди; SKIP LOCKED — два worker'а не возьмут одну ВМ."""
    return await session.scalar(
        select(VirtualMachine).where(VirtualMachine.status == status)
        .order_by(VirtualMachine.id).limit(1).with_for_update(skip_locked=True, of=VirtualMachine)
    )


async def _created(session: AsyncSession, vm: VirtualMachine) -> None:
    """ВМ создана в vSphere: с проверкой исполнителем она ждёт его решения (и появляется задача в Jira), иначе сразу готова."""
    if settings.vm_executor_check:
        vm.status = VmStatus.checking.value
        await notify(f"🖥 ВМ **{vm.name}** создана для {vm.requester_name} ({vm.department.name}), ждёт проверки исполнителем")
        await session.commit()
        await service_requests.create_prepare_vm(session, vm.id)
        return
    vm.status, vm.ready_at = VmStatus.ready.value, datetime.now(timezone.utc)
    notifications.vm_ready(session, vm)
    await notify(f"🖥 ВМ **{vm.name}** создана для {vm.requester_name} ({vm.department.name})")
    await session.commit()


async def create_next(session: AsyncSession) -> bool:
    vm = await _take(session, VmStatus.queued)
    if vm is None:
        return False
    vm.status = VmStatus.creating.value
    await session.commit()
    template, spec = None, None  # заявки до введения шаблонов (template_key пуст) идут по настройкам из .env
    if vm.template_key:
        tmpl = next((t for t in runtime.current().vm_templates if t.key == vm.template_key), None)
        if tmpl is None or not tmpl.template:
            # шаблон убрали из настроек после постановки в очередь: клон из шаблона по умолчанию дал бы не ту ОС
            return await _fail(session, vm, f"Шаблон ОС «{vm.os_label or vm.template_key}» больше не доступен")
        template, spec = tmpl.template, tmpl.customization_spec
    if problem := await _cluster_shortage(vm):
        await _fail(session, vm, problem)
        # задача исполнителям с пометкой: ВМ не создаётся; портал закроет её с резолюцией Rejected (ВМ в статусе failed)
        await service_requests.create_prepare_vm(session, vm.id, f"ВМ не создана: {problem}")
        return True
    annotated_until = vm.expected_return_at  # срок попадёт в Notes; если его продлят во время клона, upkeep обновит
    annotation = _annotation(vm)
    for attempt in range(1, CREATE_ATTEMPTS + 1):
        try:
            info = await asyncio.to_thread(
                vsphere.create_vm, vm.name, vm.cpu, vm.ram_gb, vm.disk_gb, annotation, template, spec,
            )
        except Exception as exc:  # повторяем клонирование; после последней попытки ВМ уйдёт в failed
            # недоделанный клон vSphere-клиент убирает сам; по имени здесь не удаляем — оно может быть чужим
            log.exception("Не удалось создать ВМ %s (попытка %d из %d)", vm.name, attempt, CREATE_ATTEMPTS)
            vm.error = str(exc)[:1000]
            if attempt < CREATE_ATTEMPTS:
                await _pause(CREATE_RETRY_DELAY_SEC)
            continue
        vm.error = None
        vm.notes_return_at = annotated_until
        vm.insight_pending = True  # в Insight известен IP
        vm.vsphere_moid, vm.ip_address, vm.power_state = info.moid, info.ip_address, info.power_state
        await _created(session, vm)
        return True
    return await _fail(session, vm, vm.error or "Не удалось создать ВМ")  # error — ошибка последней попытки


async def delete_next(session: AsyncSession) -> bool:
    vm = await _take(session, VmStatus.deleting)
    if vm is None:
        return False
    try:
        if vm.vsphere_moid:  # без moid в vCenter нечего удалять: ВМ не создавалась, а по имени искать нельзя
            await asyncio.to_thread(vsphere.delete_vm, vm.vsphere_moid)
        if vm.recreate:  # исполнитель попросил «Пересоздать»: тот же номер и имя, заново из шаблона
            vm.status, vm.recreate, vm.error = VmStatus.queued.value, False, None
            vm.vsphere_moid = vm.ip_address = vm.power_state = None
        else:
            vm.status, vm.deleted_at, vm.error = VmStatus.deleted.value, datetime.now(timezone.utc), None
            vm.insight_pending = True  # номер освободится в Insight
    except Exception as exc:
        log.exception("Не удалось удалить ВМ %s", vm.name)
        vm.error = str(exc)[:1000]
    await session.commit()
    return True


async def refresh_ips(session: AsyncSession, batch: int = 10) -> None:
    """IP появляется, когда ОС загрузилась и VMware Tools отчитались, а потом его может сменить DHCP.

    Без адреса — каждый круг (до `batch` ВМ), со всеми остальными — раз в `IP_RECHECK_SEC`; ВМ читаются за один сеанс
    vCenter. Если vCenter адреса не отдал (ВМ выключена, Tools не отвечают), прежний адрес остаётся: затирать его
    нечем, а заказчику и Insight нужен последний известный."""
    global _next_recheck
    recheck = monotonic() >= _next_recheck
    stmt = select(VirtualMachine).where(VirtualMachine.status.in_((VmStatus.ready, VmStatus.checking)),
                                        VirtualMachine.vsphere_moid.is_not(None)).order_by(VirtualMachine.id)
    if not recheck:
        stmt = stmt.where(VirtualMachine.ip_address.is_(None)).limit(batch)
    vms = (await session.scalars(stmt)).unique().all()
    if vms:
        try:
            infos = await asyncio.to_thread(vsphere.vm_statuses, [vm.vsphere_moid for vm in vms])
        except Exception:
            log.warning("Не удалось прочитать IP ВМ из vCenter", exc_info=True)
            return
        for vm in vms:
            if info := infos.get(vm.vsphere_moid):
                if info.ip_address and info.ip_address != vm.ip_address:
                    vm.ip_address, vm.insight_pending = info.ip_address, True
                vm.power_state = info.power_state
        await session.commit()
    if recheck:
        _next_recheck = monotonic() + IP_RECHECK_SEC


async def recover(session: AsyncSession) -> None:
    """После перезапуска worker'а: «creating» без результата — проверить vSphere.

    Включение — последний шаг создания, поэтому включённая ВМ с таким именем готова. Невключённая — недоделанный клон
    (перезапуск пришёлся на клонирование или настройку): по имени её не удаляем, а сообщаем и оставляем человеку.
    Ничего не найдено — возвращаем в очередь.
    """
    for vm in (await session.scalars(select(VirtualMachine).where(VirtualMachine.status == VmStatus.creating))).unique():
        info = await asyncio.to_thread(vsphere.find_vm, vm.name)
        if info is None:
            vm.status = VmStatus.queued.value
        elif info.power_state == POWERED_ON:
            vm.vsphere_moid = info.moid
            vm.ip_address, vm.power_state, vm.insight_pending = info.ip_address, info.power_state, True
            await _created(session, vm)
        else:
            await _fail(session, vm, f"Создание прервано перезапуском сервиса: ВМ «{vm.name}» в vCenter не доведена до "
                                     "конца. Проверьте и удалите её вручную, затем закажите ВМ заново")
    await session.commit()


async def create_pending(session: AsyncSession) -> None:
    """Создаёт ВМ из очереди по одной, пока она не опустеет. Клон идёт до часа, поэтому у очереди свой цикл воркера."""
    while await create_next(session):
        pass


async def refresh_annotations(session: AsyncSession, batch: int = 10) -> None:
    """Продление меняет срок заказа, а в Notes ВМ в vCenter остаётся прежний: перезаписываем описание."""
    vms = (await session.scalars(
        select(VirtualMachine).where(
            VirtualMachine.status.in_((VmStatus.ready, VmStatus.checking)), VirtualMachine.vsphere_moid.is_not(None),
            VirtualMachine.notes_return_at.is_distinct_from(VirtualMachine.expected_return_at),
        ).order_by(VirtualMachine.id).limit(batch)
    )).unique().all()
    for vm in vms:
        try:
            await asyncio.to_thread(vsphere.set_annotation, vm.vsphere_moid, _annotation(vm))
        except Exception:  # повторим на следующем круге
            log.warning("Не удалось обновить описание ВМ %s в vCenter", vm.name, exc_info=True)
            continue
        vm.notes_return_at = vm.expected_return_at
    await session.commit()


async def upkeep(session: AsyncSession, deletions: int = 5) -> None:
    """Удаление ВМ, подтягивание IP и срока в Notes. Отдельно от создания: долгий клон не задерживает удаления."""
    for _ in range(deletions):  # удаления с ошибкой повторятся на следующем круге, а не в бесконечном цикле
        if not await delete_next(session):
            break
    await refresh_ips(session)
    await refresh_annotations(session)
