"""API-токены администраторов: выпуск, список, отзыв и проверка при запросе (api/deps.py)."""
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFound
from app.core.security import API_TOKEN_PREFIX, hash_api_token, new_api_token
from app.models import ApiToken, User

log = logging.getLogger(__name__)

PREFIX_LEN = 12
TOUCH_EVERY = timedelta(minutes=1)  # «последнее использование» обновляется не чаще: без записи в базу на каждый запрос


async def create(session: AsyncSession, user: User, name: str, days: int) -> tuple[ApiToken, str]:
    token, token_hash = new_api_token()
    row = ApiToken(user_id=user.id, name=name, token_hash=token_hash, prefix=token[:PREFIX_LEN],
                   expires_at=datetime.now(timezone.utc) + timedelta(days=days))
    session.add(row)
    await session.commit()
    log.info("Администратор %s выпустил API-токен «%s» на %d дн.", user.username, name, days)  # значение токена в лог не пишем
    return row, token


async def list_for(session: AsyncSession, user: User) -> list[ApiToken]:
    rows = await session.scalars(
        select(ApiToken).where(ApiToken.user_id == user.id, ApiToken.revoked_at.is_(None)).order_by(ApiToken.id.desc())
    )
    return list(rows)


async def revoke(session: AsyncSession, user: User, token_id: int) -> None:
    row = await session.scalar(select(ApiToken).where(ApiToken.id == token_id, ApiToken.user_id == user.id,
                                                      ApiToken.revoked_at.is_(None)))
    if row is None:
        raise NotFound("Токен не найден")
    row.revoked_at = datetime.now(timezone.utc)
    await session.commit()


async def authenticate(session: AsyncSession, value: str) -> User | None:
    """Владелец действующего токена (не отозван, не просрочен) или None; отмечает использование."""
    if not value.startswith(API_TOKEN_PREFIX):
        return None
    now = datetime.now(timezone.utc)
    row = await session.scalar(select(ApiToken).where(ApiToken.token_hash == hash_api_token(value)))
    if row is None or row.revoked_at is not None or row.expires_at <= now:
        return None
    if row.last_used_at is None or now - row.last_used_at >= TOUCH_EVERY:
        await session.execute(update(ApiToken).where(ApiToken.id == row.id).values(last_used_at=now))
        await session.commit()
    return await session.get(User, row.user_id)
