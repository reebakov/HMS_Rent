from app.schemas.common import ORMModel


class FleetMachine(ORMModel):
    """ПК для дашборда всех сотрудников: характеристики, место и статус, без людей и отделов."""

    id: int
    name: str
    tier: str
    power_score: int | None
    cpu: str | None
    cpu_cores: int | None
    ram_gb: int | None
    storage: str | None
    storage_gb: int | None
    gpu: str | None
    os: str | None
    location: str
    status: str
    fits: list[int] = []  # id румов и технологий, под которые ПК подходит по железу
