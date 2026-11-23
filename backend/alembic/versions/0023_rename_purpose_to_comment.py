"""Цель заказа стала комментарием заказчика: purpose -> comment

Revision ID: 0023
Revises: 0022
Create Date: 2026-11-23

Колонка purpose у броней и ВМ переименована в comment, ключ purpose в payload заявок на сборку — тоже. Миграция
сознательно НЕ обратно совместима с прежней версией кода (решение владельца): откат образа без отката схемы
(`alembic downgrade 0022`) даст ошибки на заказах, бэкап БД перед выкаткой делает deploy.sh.
"""
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def _rename_payload_key(old: str, new: str) -> None:
    op.execute(f"""
        UPDATE service_requests
        SET payload = (payload - '{old}') || jsonb_build_object('{new}', payload -> '{old}')
        WHERE payload ? '{old}'
    """)


def upgrade() -> None:
    op.alter_column("bookings", "purpose", new_column_name="comment")
    op.alter_column("virtual_machines", "purpose", new_column_name="comment")
    _rename_payload_key("purpose", "comment")


def downgrade() -> None:
    op.alter_column("bookings", "comment", new_column_name="purpose")
    op.alter_column("virtual_machines", "comment", new_column_name="purpose")
    _rename_payload_key("comment", "purpose")
