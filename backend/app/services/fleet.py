"""Дашборд парка для всех сотрудников: все ПК с характеристиками, местом и статусом."""
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Computer, ComputerStatus
from app.schemas.fleet import FleetMachine
from app.services.catalog import natural_key

NO_LOCATION = "Не указан"


async def machines(session: AsyncSession) -> list[FleetMachine]:
    """ПК без виртуальных, архивных и списанных; по ЦОДам (без расположения — последними), внутри — по имени.

    Счётчики, поиск и фильтры строит интерфейс: парк — сотни записей, а выборка сразу отвечает на любой фильтр.
    """
    comps = (await session.scalars(select(Computer).where(
        Computer.is_archived.is_(False), Computer.is_virtual.is_(False), Computer.status != ComputerStatus.retired,
    ))).all()
    result = []
    for comp in comps:
        fields = {name: getattr(comp, name) for name in FleetMachine.model_fields if name != "location"}
        result.append(FleetMachine(**fields, location=(comp.location or "").strip() or NO_LOCATION))
    return sorted(result, key=lambda m: (m.location == NO_LOCATION, m.location.lower(), natural_key(m.name)))
