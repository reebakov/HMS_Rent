"""Блокировка строки на время операции: два запроса не меняют одну запись одновременно."""
from typing import TypeVar

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFound
from app.models import Booking, Computer, ServiceRequest, TermRequest, VirtualMachine

Row = TypeVar("Row", Booking, Computer, ServiceRequest, TermRequest, VirtualMachine)


async def lock_row(session: AsyncSession, model: type[Row], row_id: int, not_found: str) -> Row:
    """Строка под `FOR UPDATE`, прочитанная заново: значения, загруженные раньше, под блокировкой устарели бы.
    Нет строки — `NotFound` с текстом `not_found`."""
    row = await session.scalar(
        select(model).where(model.id == row_id).with_for_update(of=model).execution_options(populate_existing=True)
    )
    if row is None:
        raise NotFound(not_found)
    return row
