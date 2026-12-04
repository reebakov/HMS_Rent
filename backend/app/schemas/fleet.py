from pydantic import BaseModel

from app.schemas.common import ORMModel


class FleetMachine(ORMModel):
    """Занятый компьютер для всех сотрудников: только характеристики и место, без людей и отделов."""

    id: int
    name: str
    tier: str
    is_virtual: bool
    cpu: str | None
    cpu_cores: int | None
    ram_gb: int | None
    storage: str | None
    gpu: str | None
    os: str | None
    location: str
    status: str


class LocationStat(BaseModel):
    location: str
    total: int
    in_use: int
    available: int


class FleetOverview(BaseModel):
    total: int
    in_use: int
    available: int
    by_location: list[LocationStat]
    machines: list[FleetMachine]
