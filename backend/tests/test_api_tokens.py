"""API-токены администраторов: выпуск по сессии, вход по Bearer (права владельца, только чтение), срок и отзыв."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import ApiToken, UserRole

TOKENS = "/admin/tokens"


@pytest.fixture
async def admin(make_user):
    return await make_user("boss", role=UserRole.admin.value)


async def _issue(client, api, login, admin, name="CI", **body) -> dict:
    login(admin)
    resp = await client.post(api(TOKENS), json={"name": name, **body})
    assert resp.status_code == 201, resp.text
    client.cookies.clear()  # дальше клиент ходит только с токеном
    return resp.json()


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def _row(token_id: int) -> ApiToken:
    async with SessionLocal() as s:
        return await s.get(ApiToken, token_id)


async def test_created_token_is_shown_once_and_only_hash_is_stored(client, api, login, admin):
    created = await _issue(client, api, login, admin)
    assert created["token"].startswith("hms_") and created["prefix"] == created["token"][:12]
    row = await _row(created["id"])
    assert row.token_hash != created["token"] and created["token"] not in (row.token_hash, row.prefix)
    login(admin)
    (listed,) = (await client.get(api(TOKENS))).json()
    assert listed["id"] == created["id"] and "token" not in listed


async def test_default_term_is_90_days(client, api, login, admin):
    created = await _issue(client, api, login, admin)
    left = datetime.fromisoformat(created["expires_at"]) - datetime.now(timezone.utc)
    assert timedelta(days=89, hours=23) < left <= timedelta(days=90)


@pytest.mark.parametrize("body", [{"name": "  "}, {"name": "x" * 65}, {"name": "ok", "expires_in_days": 0},
                                  {"name": "ok", "expires_in_days": 366}])
async def test_create_validates_name_and_term(client, api, login, admin, body):
    login(admin)
    assert (await client.post(api(TOKENS), json=body)).status_code == 422


async def test_only_admin_can_manage_tokens(client, api, login, make_user):
    login(await make_user("worker", role=UserRole.executor.value))
    assert (await client.post(api(TOKENS), json={"name": "x"})).status_code == 403
    assert (await client.get(api(TOKENS))).status_code == 403


async def test_token_gives_owner_read_access(client, api, login, admin):
    token = (await _issue(client, api, login, admin))["token"]
    me = await client.get(api("/auth/me"), headers=_bearer(token))
    assert me.status_code == 200 and me.json()["user"]["username"] == "boss"
    assert (await client.get(api("/admin/settings"), headers=_bearer(token))).status_code == 200  # админские чтения


@pytest.mark.parametrize("method, path", [("POST", "/admin/tokens"), ("DELETE", "/admin/tokens/1"),
                                          ("PATCH", "/admin/settings"), ("POST", "/admin/sync")])
async def test_token_is_read_only(client, api, login, admin, method, path):
    token = (await _issue(client, api, login, admin))["token"]
    resp = await client.request(method, api(path), headers=_bearer(token), json={})
    assert resp.status_code == 403 and "только для чтения" in resp.json()["detail"]


@pytest.mark.parametrize("header", ["Bearer hms_no_such_token", "Bearer foreign-format", "Bearer ", "Bearer"])
async def test_unknown_token_is_rejected(client, api, header):
    resp = await client.get(api("/auth/me"), headers={"Authorization": header})
    assert resp.status_code == 401


async def test_bad_token_is_not_rescued_by_session_cookie(client, api, login, admin):
    login(admin)
    assert (await client.get(api("/auth/me"), headers=_bearer("hms_bad"))).status_code == 401


async def test_expired_token_stops_working(client, api, login, admin):
    created = await _issue(client, api, login, admin)
    async with SessionLocal() as s:
        (await s.get(ApiToken, created["id"])).expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        await s.commit()
    assert (await client.get(api("/auth/me"), headers=_bearer(created["token"]))).status_code == 401


async def test_revoked_token_stops_working_and_leaves_the_list(client, api, login, admin):
    created = await _issue(client, api, login, admin)
    login(admin)
    assert (await client.delete(api(f"{TOKENS}/{created['id']}"))).status_code == 204
    assert (await client.get(api(TOKENS))).json() == []
    assert (await client.delete(api(f"{TOKENS}/{created['id']}"))).status_code == 404  # повторный отзыв
    client.cookies.clear()
    assert (await client.get(api("/auth/me"), headers=_bearer(created["token"]))).status_code == 401


async def test_tokens_are_private_to_their_owner(client, api, login, admin, make_user):
    created = await _issue(client, api, login, admin)
    other = await make_user("boss2", role=UserRole.admin.value)
    login(other)
    assert (await client.get(api(TOKENS))).json() == []
    assert (await client.delete(api(f"{TOKENS}/{created['id']}"))).status_code == 404


async def test_token_dies_with_admin_rights_or_account(client, api, login, admin, session):
    token = (await _issue(client, api, login, admin))["token"]
    admin.role = UserRole.user.value  # local-пользователь: роль берётся из базы
    await session.commit()
    resp = await client.get(api("/auth/me"), headers=_bearer(token))
    assert resp.status_code == 403
    admin.role, admin.is_active = UserRole.admin.value, False
    await session.commit()
    assert (await client.get(api("/auth/me"), headers=_bearer(token))).status_code == 401


async def test_last_use_is_recorded_but_not_on_every_request(client, api, login, admin):
    created = await _issue(client, api, login, admin)
    assert (await _row(created["id"])).last_used_at is None
    await client.get(api("/auth/me"), headers=_bearer(created["token"]))
    first = (await _row(created["id"])).last_used_at
    assert first is not None
    await client.get(api("/auth/me"), headers=_bearer(created["token"]))
    assert (await _row(created["id"])).last_used_at == first  # минуты ещё не прошло
    async with SessionLocal() as s:
        (await s.get(ApiToken, created["id"])).last_used_at = first - timedelta(minutes=5)
        await s.commit()
    await client.get(api("/auth/me"), headers=_bearer(created["token"]))
    assert (await _row(created["id"])).last_used_at > first - timedelta(minutes=1)


async def test_tokens_are_hashed_uniquely(client, api, login, admin):
    a = await _issue(client, api, login, admin, name="a")
    b = await _issue(client, api, login, admin, name="b")
    assert a["token"] != b["token"]
    async with SessionLocal() as s:
        assert len((await s.scalars(select(ApiToken.token_hash))).all()) == 2
