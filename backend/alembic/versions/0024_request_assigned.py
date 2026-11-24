"""Исполнитель назначен на задачу Jira

Revision ID: 0024
Revises: 0023
Create Date: 2026-11-24

Новая колонка service_requests.assigned: на задачу назначен исполнитель. Для портала такая задача «взята», даже если
ещё не «В работе» (нормативы, бейдж «Не взята»). Старый код колонку не читает и не пишет (server_default); значение
заполнит ближайший опрос Jira.
"""
import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("service_requests", sa.Column("assigned", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("service_requests", "assigned")
