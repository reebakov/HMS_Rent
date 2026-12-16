"""Каталог для сотрудников: ПК из опубликованных пулов, видимых этому сотруднику."""
import re
from typing import Literal

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import NotFound
from app.db.search import ilike_any
from app.models import Computer, ComputerStatus, Tier, User
from app.schemas.computer import ComputerDetail, CpuOption, TierSummary
from app.services import profiles
from app.services.pools import pool_visible, visible_pool_ids

Sort = Literal["name", "power_desc", "power_asc"]
GpuKind = Literal["discrete", "integrated"]

AVAILABLE = Computer.status == ComputerStatus.available

# В каталоге только ПК с описанным железом (процессор, ОЗУ, диск; видеокарта необязательна) и не слабее порога
# (по умолчанию 8 ГБ): «слабые» начинаются с 8 ГБ ОЗУ. Без описания заказчику нечего выбирать. Виртуалки не трогаем.
# Админ видит все ПК в «Инвентаризации».
HARDWARE_SHOWN = or_(
    Computer.is_virtual.is_(True),
    and_(
        Computer.ram_gb >= settings.tier_weak_min_ram_gb,
        Computer.cpu.is_not(None), Computer.cpu != "",
        Computer.storage.is_not(None), Computer.storage != "",
    ),
)


def natural_key(name: str) -> list:
    """A9 < A10 < A150 — сортировка «как у людей», а не как у строк."""
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", name)]


def _visible(user: User):
    return (Computer.is_archived.is_(False), Computer.pool_id.in_(visible_pool_ids(user)), HARDWARE_SHOWN)


async def _suitable(session: AsyncSession, profile_id: int | None) -> tuple:
    """Условие «подходит под рум/технологию» для запроса; без профиля — пустое. Неактивный профиль сотрудникам не виден."""
    if profile_id is None:
        return ()
    profile = await profiles.get_profile(session, profile_id)
    if not profile.is_active:
        raise NotFound("Рум или технология не найдены")
    return (Computer.id.in_(await profiles.fitting_ids(session, profile_id)),)


async def tier_summary(session: AsyncSession, user: User, profile_id: int | None = None) -> list[TierSummary]:
    rows = await session.execute(
        select(
            Computer.tier,
            func.count(Computer.id).filter(AVAILABLE),
            func.count(Computer.id),
            func.min(Computer.power_score).filter(AVAILABLE),
            func.max(Computer.power_score).filter(AVAILABLE),
        )
        .where(*_visible(user), *await _suitable(session, profile_id))
        .group_by(Computer.tier)
    )
    data = {tier: (available, total, lo, hi) for tier, available, total, lo, hi in rows.all()}
    result = []
    for tier in Tier:
        available, total, lo, hi = data.get(tier.value, (0, 0, None, None))
        result.append(TierSummary(tier=tier.value, available=available, total=total, min_score=lo, max_score=hi))
    return result


def _cpu_key(name: str):
    """Сравнение процессоров без учёта регистра и пробелов по краям: в Insight название набирают руками."""
    return func.lower(func.trim(Computer.cpu)) == name.strip().lower()


async def cpu_options(session: AsyncSession, user: User, tier: Tier | None = None, profile_id: int | None = None) -> list[CpuOption]:
    """Процессоры свободных ПК каталога и сколько их — варианты фильтра «Процессор» (категория и рум те же, что в списке)."""
    cpu = func.trim(Computer.cpu)
    stmt = (
        select(func.min(cpu), func.count(Computer.id))
        .where(*_visible(user), *await _suitable(session, profile_id), AVAILABLE, cpu != "")
        .group_by(func.lower(cpu))  # «Intel Core i5-9400» и «intel core i5-9400 » — один процессор, как и в самом фильтре
    )
    if tier:
        stmt = stmt.where(Computer.tier == tier.value)
    return sorted((CpuOption(name=name, available=n) for name, n in (await session.execute(stmt)).all()), key=lambda o: natural_key(o.name))


def _integrated_gpu():
    """Встроенная видеокарта: поле пусто (дискретной нет) или совпадает с шаблоном INTEGRATED_GPU. Остальное — дискретная."""
    gpu = func.coalesce(Computer.gpu, "")
    return or_(func.trim(gpu) == "", *(gpu.icontains(p, autoescape=True) for p in settings.integrated_gpu_patterns))


async def list_computers(
    session: AsyncSession,
    user: User,
    *,
    tier: Tier | None = None,
    q: str | None = None,
    min_ram: int | None = None,
    gpu: GpuKind | None = None,
    cpu: str | None = None,
    profile_id: int | None = None,
    only_available: bool = True,
    sort: Sort = "name",
) -> list[Computer]:
    stmt = select(Computer).where(*_visible(user), *await _suitable(session, profile_id))
    if only_available:
        stmt = stmt.where(AVAILABLE)
    if tier:
        stmt = stmt.where(Computer.tier == tier.value)
    if min_ram:
        stmt = stmt.where(Computer.ram_gb >= min_ram)
    if gpu:
        stmt = stmt.where(_integrated_gpu() if gpu == "integrated" else ~_integrated_gpu())
    if cpu and cpu.strip():
        stmt = stmt.where(_cpu_key(cpu))
    if q:
        stmt = stmt.where(ilike_any(q, Computer.name, Computer.hostname, Computer.cpu, Computer.gpu, Computer.location))
    computers = list((await session.scalars(stmt)).unique().all())
    if sort == "name":
        computers.sort(key=lambda c: natural_key(c.name))
    else:
        # без рейтинга (ВМ, неопознанное железо) — в конце при «мощнее» и в начале при «проще»
        computers.sort(key=lambda c: (c.power_score if c.power_score is not None else -1, natural_key(c.name)),
                       reverse=sort == "power_desc")
    return computers


async def get_computer(session: AsyncSession, user: User, computer_id: int) -> ComputerDetail:
    comp = await session.get(Computer, computer_id)
    if comp is None or comp.is_archived or not pool_visible(comp.pool, user):
        raise NotFound("Компьютер не найден")
    detail = ComputerDetail.model_validate(comp)
    if not user.is_admin:
        # «Все атрибуты Insight» — только для администраторов: обычному сотруднику не отдаём их и через API
        detail.attributes = {}
    detail.fits = profiles.fits_by_computer(await profiles.active_profiles(session), [comp])[comp.id]
    return detail
