"""Профили требований: румы и технологии

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-14

Новая таблица hardware_profiles: рум или технология с минимальным железом (процессор, ОЗУ, видеокарта, диск,
рейтинг). Админ ведёт её на сайте; по профилю фильтруются каталог, «Парк» и инвентаризация. Старый код таблицу не читает.
"""
import sqlalchemy as sa
from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "hardware_profiles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("min_cpu", sa.String(255)),
        sa.Column("min_cpu_mark", sa.Integer()),
        sa.Column("min_ram_gb", sa.Integer()),
        sa.Column("gpu_required", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("min_gpu", sa.String(255)),
        sa.Column("min_gpu_mark", sa.Integer()),
        sa.Column("min_disk_kind", sa.String(8)),
        sa.Column("min_disk_gb", sa.Integer()),
        sa.Column("min_score", sa.Integer()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("name", name="uq_hardware_profiles_name"),
    )


def downgrade() -> None:
    op.drop_table("hardware_profiles")
