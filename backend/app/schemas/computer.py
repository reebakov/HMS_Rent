from datetime import datetime
from typing import Any

from pydantic import BaseModel

from app.schemas.common import DepartmentShort, ORMModel


class ComputerOut(ORMModel):
    id: int
    name: str
    hostname: str | None
    insight_key: str | None
    is_virtual: bool
    tier: str
    power_score: int | None  # рейтинг мощности 0–100; нет у ВМ и у ПК с неопознанным железом
    cpu: str | None
    cpu_cores: int | None
    ram_gb: int | None
    storage: str | None
    storage_gb: int | None
    gpu: str | None
    os: str | None
    location: str | None
    status: str
    insight_status: str | None
    department: DepartmentShort | None
    synced_at: datetime | None


class ComputerDetail(ComputerOut):
    serial_number: str | None
    ip_address: str | None
    note: str | None
    attributes: dict[str, Any]
    fits: list[int] = []  # id румов и технологий, под которые ПК подходит по железу


class CpuOption(BaseModel):
    name: str
    available: int  # свободных ПК с этим процессором


class TierSummary(BaseModel):
    tier: str
    available: int
    total: int
    min_score: int | None  # диапазон рейтинга свободных ПК категории; у ВМ его нет
    max_score: int | None
