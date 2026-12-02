"""Общие помощники сервисов: конфликт по уникальному индексу, отделы, запись настроек."""
import pytest
from sqlalchemy import func, select

from app.core.errors import Conflict, Forbidden, NotFound
from app.db.integrity import conflict_on_integrity_error
from app.db.session import SessionLocal
from app.models import AppSetting, Computer, ComputerStatus, Department
from app.services import access, departments, runtime
from app.services.locks import lock_row


async def test_integrity_error_becomes_conflict_and_session_stays_usable(session, make_department):
    await make_department("QA")
    session.add(Department(name="QA"))
    with pytest.raises(Conflict, match="уже есть"):
        async with conflict_on_integrity_error(session, "Отдел уже есть"):
            await session.commit()
    assert await session.scalar(select(func.count()).select_from(Department)) == 1  # после rollback сессия рабочая


async def test_block_without_error_passes_through(session):
    async with conflict_on_integrity_error(session, "не нужен"):
        session.add(Department(name="Ops"))
        await session.commit()
    assert await session.scalar(select(func.count()).select_from(Department)) == 1


async def test_other_errors_are_not_swallowed(session):
    with pytest.raises(ZeroDivisionError):
        async with conflict_on_integrity_error(session, "не нужен"):
            _ = 1 / 0


async def test_get_active_department(session, make_department):
    qa = await make_department("QA")
    off = await make_department("Old", is_active=False)
    assert (await departments.get_active(session, qa.id)).id == qa.id
    for missing in (off.id, 9999):
        with pytest.raises(NotFound, match="Отдел не найден"):
            await departments.get_active(session, missing)


async def test_get_department_ignores_activity_but_not_existence(session, make_department):
    off = await make_department("Old", is_active=False)
    assert (await departments.get(session, off.id)).id == off.id
    with pytest.raises(NotFound, match="Отдел не найден"):
        await departments.get(session, 9999)


async def test_get_many_departments_requires_all(session, make_department):
    a, b = await make_department("A"), await make_department("B")
    assert {d.id for d in await departments.get_many(session, [a.id, b.id, a.id])} == {a.id, b.id}
    assert await departments.get_many(session, []) == []
    with pytest.raises(NotFound, match="Один из отделов не найден"):
        await departments.get_many(session, [a.id, 9999])


async def test_put_setting_creates_then_updates(session):
    await runtime.put_setting(session, "some_key", "v1")
    await session.commit()
    await runtime.put_setting(session, "some_key", "v2")
    await session.commit()
    rows = (await session.scalars(select(AppSetting).where(AppSetting.key == "some_key"))).all()
    assert [r.value for r in rows] == ["v2"]


# ---------- доступ к заказам (services/access.py) ----------

@pytest.fixture
async def people(make_department, make_user):
    qa, ops = await make_department("QA"), await make_department("Ops")
    return {
        "owner": await make_user("owner", department=qa), "mate": await make_user("mate", department=qa),
        "other_team": await make_user("other", department=ops), "no_team": await make_user("nodept"),
        "admin": await make_user("boss", role="admin", department=ops), "qa": qa,
    }


@pytest.mark.parametrize("who, allowed", [
    ("owner", True), ("mate", True), ("admin", True), ("other_team", False), ("no_team", False),
])
async def test_can_access_order(people, who, allowed):
    user, order_dept = people[who], people["qa"].id
    assert access.can_access(user, people["owner"].id, order_dept) is allowed
    if allowed:
        access.ensure_access(user, people["owner"].id, order_dept, "нельзя")
    else:
        with pytest.raises(Forbidden, match="нельзя"):
            access.ensure_access(user, people["owner"].id, order_dept, "нельзя")


async def test_user_without_team_is_not_member_of_anything(people):
    """Пустой отдел не совпадает ни с каким: иначе все без отдела были бы «одной командой»."""
    assert not access.is_team_member(people["no_team"], people["qa"].id)
    assert access.is_team_member(people["mate"], people["qa"].id)


async def test_lock_row_rereads_the_row_changed_by_someone_else(session, make_computer):
    comp = await make_computer()
    assert comp.status == ComputerStatus.available  # объект загружен в сессию и запомнен
    async with SessionLocal() as other:
        (await other.get(Computer, comp.id)).status = ComputerStatus.maintenance.value
        await other.commit()

    locked = await lock_row(session, Computer, comp.id, "нет ПК")

    assert locked is comp
    assert locked.status == ComputerStatus.maintenance  # значение под блокировкой свежее, а не загруженное раньше


async def test_lock_row_without_row_raises_not_found_with_given_text(session):
    with pytest.raises(NotFound, match="Нет такого ПК"):
        await lock_row(session, Computer, 999_999, "Нет такого ПК")
