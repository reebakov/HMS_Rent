from fastapi import APIRouter

from app.api.deps import DB, CurrentUser
from app.schemas.fleet import FleetOverview
from app.services import fleet

router = APIRouter(tags=["fleet"])


@router.get("/fleet", response_model=FleetOverview)
async def fleet_overview(_: CurrentUser, session: DB) -> FleetOverview:
    return await fleet.overview(session)
