"""Админка: настройки на сайте, сотрудники и отделы, проверка vCenter."""
from fastapi import APIRouter, HTTPException

from app.api.deps import DB, AdminUser, PanelUser
from app.models import ApiToken
from app.schemas.api_token import ApiTokenCreate, ApiTokenCreated, ApiTokenOut
from app.schemas.settings import SettingsOut
from app.schemas.user import UserAdminOut, UserCreate, UserUpdate
from app.services import api_tokens, runtime, users, vms

router = APIRouter(prefix="/admin", tags=["admin"])


# ---------- Настройки ----------

@router.get("/settings", response_model=SettingsOut)
async def get_settings(_: PanelUser, session: DB) -> SettingsOut:
    return runtime.settings_out(await runtime.load(session, max_age=0))


@router.patch("/settings", response_model=SettingsOut)
async def patch_settings(data: dict, _: PanelUser, session: DB) -> SettingsOut:
    try:
        cfg = await runtime.update(session, data)
    except ValueError as exc:
        raise HTTPException(422, f"Некорректное значение: {exc}") from exc
    return runtime.settings_out(cfg)


@router.post("/vsphere/check")
async def vsphere_check(_: PanelUser) -> dict:
    return await vms.check_vcenter()


# ---------- API-токены ----------

@router.get("/tokens", response_model=list[ApiTokenOut])
async def list_tokens(admin: AdminUser, session: DB) -> list[ApiToken]:
    return await api_tokens.list_for(session, admin)


@router.post("/tokens", response_model=ApiTokenCreated, status_code=201)
async def create_token(data: ApiTokenCreate, admin: AdminUser, session: DB) -> ApiTokenCreated:
    row, value = await api_tokens.create(session, admin, data.name, data.expires_in_days)
    return ApiTokenCreated(**ApiTokenOut.model_validate(row).model_dump(), token=value)


@router.delete("/tokens/{token_id}", status_code=204)
async def revoke_token(token_id: int, admin: AdminUser, session: DB) -> None:
    await api_tokens.revoke(session, admin, token_id)


# ---------- Сотрудники ----------

@router.get("/users", response_model=list[UserAdminOut])
async def list_users(_: PanelUser, session: DB) -> list[UserAdminOut]:
    return await users.list_users(session)


@router.post("/users", response_model=UserAdminOut, status_code=201)
async def add_user(data: UserCreate, _: PanelUser, session: DB) -> UserAdminOut:
    """Заранее завести сотрудника с отделом: при первом входе через Bouncer он сразу его получит."""
    return await users.add_user(session, data)


@router.patch("/users/{user_id}", response_model=UserAdminOut)
async def update_user(user_id: int, data: UserUpdate, admin: PanelUser, session: DB) -> UserAdminOut:
    return await users.update_user(session, admin, user_id, data)
