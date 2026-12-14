from sqlalchemy import String, Text, false
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin
from app.models.enums import ProfileKind


class HardwareProfile(Base, TimestampMixin):
    """Рум или технология и минимальное железо, на котором они работают.

    Каждое требование необязательно: пустое значение — «не проверяем». ПК подходит, если проходит все заданные.
    Минимум по процессору и видеокарте — модель из `config/hardware_scores.yaml`; рядом хранится её балл на момент
    сохранения, чтобы подбор не зависел от правок таблицы. Подбор считает `services/profiles.py`.
    """

    __tablename__ = "hardware_profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), default=ProfileKind.room.value)
    name: Mapped[str] = mapped_column(String(255), unique=True)
    description: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(default=True)  # неактивный не виден в фильтрах сотрудников

    min_cpu: Mapped[str | None] = mapped_column(String(255))
    min_cpu_mark: Mapped[int | None]
    min_ram_gb: Mapped[int | None]
    gpu_required: Mapped[bool] = mapped_column(default=False, server_default=false())  # дискретная видеокарта
    min_gpu: Mapped[str | None] = mapped_column(String(255))
    min_gpu_mark: Mapped[int | None]
    min_disk_kind: Mapped[str | None] = mapped_column(String(8))  # ssd | nvme
    min_disk_gb: Mapped[int | None]
    min_score: Mapped[int | None]  # рейтинг мощности 0–100
