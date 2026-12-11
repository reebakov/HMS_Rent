"""Рейтинг мощности ПК

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-11

Новая колонка computers.power_score (0–100, может быть пустой): рейтинг по железу. Заполняется при ближайшей
синхронизации с Insight; старый код колонку не читает.
"""
import sqlalchemy as sa
from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("computers", sa.Column("power_score", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("computers", "power_score")
