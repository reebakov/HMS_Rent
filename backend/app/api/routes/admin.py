from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.api.deps import DB, PanelUser
from app.core import clock
from app.models import Booking, Department, Pool, SyncRun
from app.schemas.admin import (
    ComputerAdminUpdate,
    ComputerHistoryOut,
    DepartmentUsage,
    EventOut,
    EventPage,
    InventoryPage,
    InventoryRow,
    PoolAssign,
    PoolAssignResult,
    PoolOut,
    PoolSave,
    StatsOut,
    SyncInfoOut,
    SyncRunOut,
)
from app.schemas.booking import BookingOut
from app.schemas.department import DepartmentCreate, DepartmentOut, DepartmentUpdate
from app.schemas.profile import HardwareModels, ProfileAdminOut, ProfileSave
from app.services import computers, departments, inventory, pools, profiles, sync_runs

router = APIRouter(prefix="/admin", tags=["admin"])

POOL_FILTER = r"^(none|\d+)$"  # id пула или «none» — ПК вне пулов


# ---------- Сводка и инвентаризация ----------

@router.get("/stats", response_model=StatsOut)
async def stats(_: PanelUser, session: DB) -> StatsOut:
    return await inventory.get_stats(session)


def inventory_filters(
    q: str | None = None,
    status: str | None = None,
    tier: str | None = None,
    department_id: int | None = None,
    pool_id: str | None = Query(default=None, pattern=POOL_FILTER),
    profile: int | None = None,
    issues_only: bool = False,
    include_archived: bool = False,
) -> dict:
    """Фильтры инвентаризации: одни и те же у таблицы и у CSV-выгрузки, чтобы файл совпадал с тем, что на экране."""
    return dict(
        q=q, status=status, tier=tier, department_id=department_id, pool_id=pool_id, profile_id=profile,
        issues_only=issues_only, include_archived=include_archived,
    )


Filters = Annotated[dict, Depends(inventory_filters)]


@router.get("/inventory", response_model=InventoryPage)
async def inventory_list(
    _: PanelUser,
    session: DB,
    filters: Filters,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
) -> InventoryPage:
    items, total = await inventory.list_inventory(session, **filters, limit=limit, offset=offset)
    return InventoryPage(items=items, total=total)


@router.get("/inventory/export")
async def inventory_export(_: PanelUser, session: DB, filters: Filters) -> Response:
    rows, _total = await inventory.list_inventory(session, **filters, limit=None)
    filename = f"inventory_{clock.today():%Y-%m-%d}.csv"
    return Response(
        content=inventory.inventory_csv(rows).encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/computers/{computer_id}", response_model=ComputerHistoryOut)
async def computer_history(computer_id: int, _: PanelUser, session: DB) -> ComputerHistoryOut:
    return await computers.get_history(session, computer_id)


@router.patch("/computers/{computer_id}", response_model=InventoryRow)
async def update_computer(computer_id: int, data: ComputerAdminUpdate, admin: PanelUser, session: DB) -> InventoryRow:
    return await computers.update(session, admin, computer_id, data)


# ---------- Румы и технологии ----------

@router.get("/profiles", response_model=list[ProfileAdminOut])
async def list_profiles(_: PanelUser, session: DB) -> list[ProfileAdminOut]:
    return await profiles.list_profiles(session)


@router.get("/profiles/hardware-models", response_model=HardwareModels)
async def hardware_models(_: PanelUser) -> HardwareModels:
    return profiles.models()


@router.post("/profiles", response_model=ProfileAdminOut, status_code=201)
async def create_profile(data: ProfileSave, _: PanelUser, session: DB) -> ProfileAdminOut:
    return await profiles.create_profile(session, data)


@router.patch("/profiles/{profile_id}", response_model=ProfileAdminOut)
async def update_profile(profile_id: int, data: ProfileSave, _: PanelUser, session: DB) -> ProfileAdminOut:
    return await profiles.update_profile(session, profile_id, data)


@router.delete("/profiles/{profile_id}", status_code=204)
async def delete_profile(profile_id: int, _: PanelUser, session: DB) -> None:
    await profiles.delete_profile(session, profile_id)


# ---------- Пулы выдачи ----------

@router.get("/pools", response_model=list[PoolOut])
async def list_pools(_: PanelUser, session: DB) -> list[PoolOut]:
    return await pools.list_pools(session)


@router.post("/pools", response_model=PoolOut, status_code=201)
async def create_pool(data: PoolSave, _: PanelUser, session: DB) -> Pool:
    return await pools.create_pool(session, data)


@router.patch("/pools/{pool_id}", response_model=PoolOut)
async def update_pool(pool_id: int, data: PoolSave, _: PanelUser, session: DB) -> PoolOut:
    return await pools.update_pool(session, pool_id, data)


@router.delete("/pools/{pool_id}", status_code=204)
async def delete_pool(pool_id: int, _: PanelUser, session: DB) -> None:
    await pools.delete_pool(session, pool_id)


@router.post("/pools/assign", response_model=PoolAssignResult)
async def assign_to_pool(data: PoolAssign, admin: PanelUser, session: DB) -> dict:
    return await pools.assign(session, admin, data.pool_id, computer_ids=data.computer_ids, names=data.names)


# ---------- Журнал ----------

@router.get("/bookings", response_model=list[BookingOut])
async def journal(
    _: PanelUser,
    session: DB,
    status: str | None = None,
    department_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    q: str | None = None,
) -> list[Booking]:
    return await inventory.list_journal(
        session, status=status, department_id=department_id, date_from=date_from, date_to=date_to, q=q
    )


@router.get("/events", response_model=EventPage)
async def events(
    _: PanelUser, session: DB, 
    limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0),
    event_type: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    q: str | None = None
) -> EventPage:
    items, total = await inventory.list_events(
        session, limit=limit, offset=offset, 
        event_type=event_type, date_from=date_from, date_to=date_to, q=q
    )
    return EventPage(items=[EventOut.model_validate(e) for e in items], total=total)


# ---------- Отделы ----------

@router.get("/departments", response_model=list[DepartmentUsage])
async def departments_usage(_: PanelUser, session: DB) -> list[DepartmentUsage]:
    return await inventory.department_usage(session)


@router.post("/departments", response_model=DepartmentOut, status_code=201)
async def create_department(data: DepartmentCreate, _: PanelUser, session: DB) -> Department:
    return await departments.create(session, data)


@router.patch("/departments/{department_id}", response_model=DepartmentOut)
async def update_department(department_id: int, data: DepartmentUpdate, _: PanelUser, session: DB) -> Department:
    return await departments.update(session, department_id, data)


# ---------- Синхронизация с Insight ----------

@router.get("/sync", response_model=SyncInfoOut)
async def sync_info(_: PanelUser, session: DB) -> SyncInfoOut:
    return await sync_runs.get_info(session)


@router.post("/sync", response_model=SyncRunOut)
async def sync_now(_: PanelUser, session: DB) -> SyncRun:
    return await sync_runs.run_now(session)
