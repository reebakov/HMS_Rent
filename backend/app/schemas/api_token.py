from datetime import datetime

from pydantic import Field

from app.schemas.common import InputModel, ORMModel

TOKEN_DEFAULT_DAYS = 90
TOKEN_MAX_DAYS = 365


class ApiTokenCreate(InputModel):
    name: str = Field(min_length=1, max_length=64)
    expires_in_days: int = Field(default=TOKEN_DEFAULT_DAYS, ge=1, le=TOKEN_MAX_DAYS)


class ApiTokenOut(ORMModel):
    id: int
    name: str
    prefix: str
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None


class ApiTokenCreated(ApiTokenOut):
    token: str  # значение показывается только в ответе на создание
