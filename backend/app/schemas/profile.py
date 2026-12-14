from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.models import ProfileKind
from app.schemas.common import InputModel, ORMModel, reject_explicit_null


class ProfileOut(ORMModel):
    """Профиль для всех сотрудников: что это и какое железо нужно (пустое требование — не проверяется)."""

    id: int
    kind: str
    name: str
    description: str | None
    is_active: bool
    min_cpu: str | None
    min_cpu_mark: int | None
    min_ram_gb: int | None
    gpu_required: bool
    min_gpu: str | None
    min_gpu_mark: int | None
    min_disk_kind: str | None
    min_disk_gb: int | None
    min_score: int | None


class ProfileAdminOut(ProfileOut):
    fit_total: int = 0      # сколько ПК парка подходит
    fit_available: int = 0  # из них свободно


class ProfileSave(InputModel):
    """Создание и правка. null у требования снимает его (галочка выключена); у name, kind и флагов null нельзя."""

    kind: ProfileKind | None = None
    name: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    is_active: bool | None = None
    min_cpu: str | None = Field(default=None, max_length=255)  # модель из справочника баллов
    min_ram_gb: int | None = Field(default=None, ge=1, le=4096)
    gpu_required: bool | None = None
    min_gpu: str | None = Field(default=None, max_length=255)
    min_disk_kind: Literal["ssd", "nvme"] | None = None
    min_disk_gb: int | None = Field(default=None, ge=1, le=100_000)
    min_score: int | None = Field(default=None, ge=1, le=100)

    @model_validator(mode="after")
    def _no_null(self):
        reject_explicit_null(self, "kind", "name", "is_active", "gpu_required")
        return self


class HardwareModel(BaseModel):
    name: str
    mark: int


class HardwareModels(BaseModel):
    """Справочник баллов: из него админ выбирает минимальные процессор и видеокарту."""

    cpu: list[HardwareModel]
    gpu: list[HardwareModel]
