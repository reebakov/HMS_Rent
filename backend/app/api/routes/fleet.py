from fastapi import APIRouter

from app.api.deps import DB, CurrentUser
from app.schemas.fleet import FleetMachine
from app.services import fleet

router = APIRouter(tags=["fleet"])


@router.get("/fleet", response_model=list[FleetMachine])
async def list_fleet(_: CurrentUser, session: DB) -> list[FleetMachine]:
    return await fleet.machines(session)
