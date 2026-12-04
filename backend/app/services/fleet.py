"""Дашборд парка для всех сотрудников: что занято, где стоит и на каком железе."""
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Computer, ComputerStatus
from app.schemas.fleet import FleetMachine, FleetOverview, LocationStat
from app.services.catalog import natural_key

NO_LOCATION = "Не указан"
IN_USE = (ComputerStatus.booked, ComputerStatus.in_use)


def _location(comp: Computer) -> str:
    return (comp.location or "").strip() or NO_LOCATION


async def overview(session: AsyncSession) -> FleetOverview:
    """Парк без архивных и списанных ПК. «Занят» — бронь на портале или занят в Insight мимо портала."""
    comps = (await session.scalars(
        select(Computer).where(Computer.is_archived.is_(False), Computer.status != ComputerStatus.retired)
    )).all()
    stats: dict[str, LocationStat] = defaultdict(lambda: LocationStat(location="", total=0, in_use=0, available=0))
    machines: list[FleetMachine] = []
    for comp in comps:
        place = _location(comp)
        stat = stats[place]
        stat.location = place
        stat.total += 1
        if comp.status in IN_USE:
            stat.in_use += 1
            fields = {name: getattr(comp, name) for name in FleetMachine.model_fields if name != "location"}
            machines.append(FleetMachine(**fields, location=place))
        elif comp.status == ComputerStatus.available:
            stat.available += 1
    by_location = sorted(stats.values(), key=lambda s: (s.location == NO_LOCATION, s.location.lower()))
    machines.sort(key=lambda m: (m.location == NO_LOCATION, m.location.lower(), natural_key(m.name)))
    return FleetOverview(
        total=len(comps), in_use=len(machines), available=sum(s.available for s in by_location),
        by_location=by_location, machines=machines,
    )
