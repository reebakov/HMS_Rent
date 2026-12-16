from fastapi import APIRouter

from app.api.deps import DB, CurrentUser
from app.models import Computer, Department, HardwareProfile, Tier
from app.schemas.computer import ComputerDetail, ComputerOut, CpuOption, TierSummary
from app.schemas.department import DepartmentOut
from app.schemas.profile import ProfileOut
from app.schemas.service_request import OrderOptions, earliest_wanted_by
from app.services import catalog, departments, profiles, runtime

router = APIRouter(tags=["catalog"])


@router.get("/catalog/summary", response_model=list[TierSummary])
async def catalog_summary(user: CurrentUser, session: DB, profile: int | None = None) -> list[TierSummary]:
    return await catalog.tier_summary(session, user, profile)


@router.get("/catalog/cpus", response_model=list[CpuOption])
async def catalog_cpus(user: CurrentUser, session: DB, tier: Tier | None = None, profile: int | None = None) -> list[CpuOption]:
    return await catalog.cpu_options(session, user, tier, profile)


@router.get("/profiles", response_model=list[ProfileOut])
async def list_profiles(_: CurrentUser, session: DB) -> list[HardwareProfile]:
    """Румы и технологии с их требованиями: по ним сотрудники фильтруют каталог и «Парк»."""
    return await profiles.active_profiles(session)


@router.get("/catalog/order-options", response_model=OrderOptions)
async def order_options(_: CurrentUser, session: DB) -> OrderOptions:
    """ОС и типовые сборки для брони ПК и сборки по запросу."""
    cfg = await runtime.load(session)
    return OrderOptions(os=cfg.pc_os_list, builds=cfg.pc_builds, build_wanted_min=earliest_wanted_by())


@router.get("/computers", response_model=list[ComputerOut])
async def list_computers(
    user: CurrentUser,
    session: DB,
    tier: Tier | None = None,
    q: str | None = None,
    min_ram: int | None = None,
    gpu: catalog.GpuKind | None = None,
    cpu: str | None = None,
    profile: int | None = None,
    only_available: bool = True,
    sort: catalog.Sort = "name",
) -> list[Computer]:
    return await catalog.list_computers(
        session, user, tier=tier, q=q, min_ram=min_ram, gpu=gpu, cpu=cpu, profile_id=profile, only_available=only_available, sort=sort
    )


@router.get("/computers/{computer_id}", response_model=ComputerDetail)
async def get_computer(computer_id: int, user: CurrentUser, session: DB) -> ComputerDetail:
    return await catalog.get_computer(session, user, computer_id)


@router.get("/departments", response_model=list[DepartmentOut])
async def list_departments(_: CurrentUser, session: DB) -> list[Department]:
    return await departments.list_active(session)
