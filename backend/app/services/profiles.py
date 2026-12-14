"""Профили требований: рум или технология с минимальным железом, и какие ПК под них подходят.

Подбор считается в Python по описанию железа ПК (баллы CPU/GPU берутся из таблицы `rating`), а в запросы каталога,
«Парка» и инвентаризации попадает готовым условием «id из подходящих» — счётчики и страницы остаются согласованными.
ВМ не подходят ни под что: у них нет описания железа. Если железо ПК не опознано, а профиль его проверяет, —
ПК не подходит: лучше не обещать лишнего.
"""
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import NotFound, Unprocessable
from app.db.integrity import conflict_on_integrity_error
from app.models import Computer, ComputerStatus, HardwareProfile
from app.schemas.profile import HardwareModel, HardwareModels, ProfileAdminOut, ProfileSave
from app.services.rating import disk_kind, known_models, lookup_mark

NAME_TAKEN = "Рум или технология с таким названием уже есть"
DISK_RANK = {"hdd": 0, "ssd": 1, "nvme": 2}


@dataclass(frozen=True)
class Spec:
    """Железо ПК в тех единицах, в которых заданы требования; считается один раз на ПК, а не на каждый профиль."""

    cpu_mark: int | None
    gpu_mark: int | None
    discrete_gpu: bool
    disk_rank: int
    ram_gb: int
    disk_gb: int
    score: int | None


def _integrated(gpu: str | None) -> bool:
    """Те же правила, что у фильтра каталога «Встроенная» (INTEGRATED_GPU): поле пусто или совпало с шаблоном."""
    text = (gpu or "").strip().lower()
    return not text or any(p.lower() in text for p in settings.integrated_gpu_patterns)


def spec_of(comp: Any) -> Spec:
    """Железо ПК. Принимает Computer или строку выборки с теми же полями."""
    return Spec(
        cpu_mark=lookup_mark("cpu", comp.cpu), gpu_mark=lookup_mark("gpu", comp.gpu), discrete_gpu=not _integrated(comp.gpu),
        disk_rank=DISK_RANK[disk_kind(comp.storage)], ram_gb=comp.ram_gb or 0, disk_gb=comp.storage_gb or 0,
        score=comp.power_score,
    )


def meets(profile: HardwareProfile, spec: Spec) -> bool:
    if profile.min_cpu_mark is not None and (spec.cpu_mark is None or spec.cpu_mark < profile.min_cpu_mark):
        return False
    if profile.min_ram_gb is not None and spec.ram_gb < profile.min_ram_gb:
        return False
    if profile.gpu_required and not spec.discrete_gpu:
        return False
    if profile.min_gpu_mark is not None and (spec.gpu_mark is None or spec.gpu_mark < profile.min_gpu_mark):
        return False
    if profile.min_disk_kind is not None and spec.disk_rank < DISK_RANK[profile.min_disk_kind]:
        return False
    if profile.min_disk_gb is not None and spec.disk_gb < profile.min_disk_gb:
        return False
    return profile.min_score is None or (spec.score is not None and spec.score >= profile.min_score)


_HARDWARE = (Computer.id, Computer.cpu, Computer.gpu, Computer.storage, Computer.storage_gb, Computer.ram_gb,
             Computer.power_score)


async def get_profile(session: AsyncSession, profile_id: int) -> HardwareProfile:
    profile = await session.get(HardwareProfile, profile_id)
    if profile is None:
        raise NotFound("Рум или технология не найдены")
    return profile


async def fitting_ids(session: AsyncSession, profile_id: int) -> list[int]:
    """Id живых физических ПК, подходящих под профиль (любой статус: фильтры сами отсекают занятые)."""
    profile = await get_profile(session, profile_id)
    rows = await session.execute(
        select(*_HARDWARE).where(Computer.is_archived.is_(False), Computer.is_virtual.is_(False))
    )
    return [row.id for row in rows if meets(profile, spec_of(row))]


def fits_by_computer(profiles: list[HardwareProfile], computers: list[Computer]) -> dict[int, list[int]]:
    """{id ПК: id профилей, под которые он подходит} — для «Парка» и карточки ПК."""
    result = {}
    for comp in computers:
        spec = None if comp.is_virtual else spec_of(comp)
        result[comp.id] = [p.id for p in profiles if spec and meets(p, spec)]
    return result


async def active_profiles(session: AsyncSession) -> list[HardwareProfile]:
    return list((await session.scalars(
        select(HardwareProfile).where(HardwareProfile.is_active.is_(True)).order_by(HardwareProfile.name)
    )).all())


async def list_profiles(session: AsyncSession) -> list[ProfileAdminOut]:
    """Все профили с числом подходящих ПК (всего и свободных) — админ сразу видит, что даёт каждая галочка."""
    profiles = list((await session.scalars(select(HardwareProfile).order_by(HardwareProfile.name))).all())
    rows = (await session.execute(
        select(*_HARDWARE, Computer.status).where(Computer.is_archived.is_(False), Computer.is_virtual.is_(False))
    )).all()
    specs = [(spec_of(row), row.status == ComputerStatus.available) for row in rows]
    result = []
    for profile in profiles:
        fit = [free for spec, free in specs if meets(profile, spec)]
        result.append(ProfileAdminOut.model_validate(profile).model_copy(
            update={"fit_total": len(fit), "fit_available": sum(fit)}))
    return result


def models() -> HardwareModels:
    return HardwareModels(**{
        kind: [HardwareModel(name=name, mark=mark) for name, mark in known_models(kind)] for kind in ("cpu", "gpu")
    })


def _resolve_model(kind: str, name: str | None, label: str) -> tuple[str | None, int | None]:
    if name is None:
        return None, None
    mark = lookup_mark(kind, name)
    if mark is None:
        raise Unprocessable(f"{label} «{name}» нет в справочнике баллов (config/hardware_scores.yaml)")
    return name, mark


def _apply(profile: HardwareProfile, changes: dict) -> None:
    for kind, field, label in (("cpu", "min_cpu", "Процессора"), ("gpu", "min_gpu", "Видеокарты")):
        if field in changes:
            name, mark = _resolve_model(kind, changes.pop(field), label)
            setattr(profile, field, name)
            setattr(profile, f"{field}_mark", mark)
    for field, value in changes.items():
        setattr(profile, field, value)
    if profile.min_gpu:
        profile.gpu_required = True  # минимум по видеокарте подразумевает, что она дискретная


async def create_profile(session: AsyncSession, data: ProfileSave) -> ProfileAdminOut:
    if not data.name or data.kind is None:
        raise Unprocessable("Укажите тип и название")
    profile = HardwareProfile(kind=data.kind.value, name=data.name, is_active=True, gpu_required=False)
    _apply(profile, data.model_dump(exclude_unset=True, exclude={"kind", "name"}))
    session.add(profile)
    async with conflict_on_integrity_error(session, NAME_TAKEN):
        await session.commit()
    return await _out(session, profile.id)


async def update_profile(session: AsyncSession, profile_id: int, data: ProfileSave) -> ProfileAdminOut:
    profile = await get_profile(session, profile_id)
    changes = data.model_dump(exclude_unset=True)
    if "kind" in changes:
        changes["kind"] = changes["kind"].value
    _apply(profile, changes)
    async with conflict_on_integrity_error(session, NAME_TAKEN):
        await session.commit()
    return await _out(session, profile.id)


async def delete_profile(session: AsyncSession, profile_id: int) -> None:
    await session.delete(await get_profile(session, profile_id))
    await session.commit()


async def _out(session: AsyncSession, profile_id: int) -> ProfileAdminOut:
    return next(p for p in await list_profiles(session) if p.id == profile_id)
