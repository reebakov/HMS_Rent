"""Профили требований (румы и технологии): подбор ПК по железу, управление на сайте, фильтры каталога, «Парка» и инвентаризации."""
import pytest

from app.models import HardwareProfile, UserRole
from app.services import profiles
from app.services.profiles import Spec, meets

ADMIN = UserRole.admin.value

GOOD = dict(cpu="Intel Core i5-10400", ram_gb=16, gpu="NVIDIA GeForce GTX 1650", storage="NVMe 512 GB", storage_gb=512,
            power_score=40)


@pytest.fixture
async def boss(login, make_user):
    user = await make_user("boss", role=ADMIN)
    login(user)
    return user


# ---------- Подбор ----------

def spec(**kw) -> Spec:
    return Spec(**{"cpu_mark": 12000, "gpu_mark": 7000, "discrete_gpu": True, "disk_rank": 2, "ram_gb": 16,
                   "disk_gb": 512, "score": 40, **kw})


@pytest.mark.parametrize("requirement,passes,fails", [
    ({"min_cpu_mark": 12000}, {}, {"cpu_mark": 11999}),
    ({"min_cpu_mark": 12000}, {}, {"cpu_mark": None}),  # процессор не опознан — не обещаем
    ({"min_ram_gb": 16}, {}, {"ram_gb": 8}),
    ({"gpu_required": True}, {}, {"discrete_gpu": False}),
    ({"min_gpu_mark": 7000}, {}, {"gpu_mark": 6999}),
    ({"min_gpu_mark": 7000}, {}, {"gpu_mark": None}),
    ({"min_disk_kind": "ssd"}, {"disk_rank": 1}, {"disk_rank": 0}),
    ({"min_disk_kind": "nvme"}, {}, {"disk_rank": 1}),
    ({"min_disk_gb": 512}, {}, {"disk_gb": 511}),
    ({"min_score": 40}, {}, {"score": 39}),
    ({"min_score": 40}, {}, {"score": None}),
])
def test_each_requirement_is_a_minimum(requirement, passes, fails):
    profile = HardwareProfile(**requirement)
    assert meets(profile, spec(**passes))
    assert not meets(profile, spec(**fails))


def test_profile_without_requirements_fits_everything_and_requirements_are_combined():
    assert meets(HardwareProfile(), spec(cpu_mark=None, score=None, discrete_gpu=False))
    both = HardwareProfile(min_ram_gb=16, min_score=40)
    assert meets(both, spec())
    assert not meets(both, spec(ram_gb=8))  # хватает одного провала


@pytest.mark.parametrize("gpu,discrete", [(None, False), ("  ", False), ("Intel UHD Graphics 630", False),
                                          ("AMD Radeon Graphics", False), ("NVIDIA GeForce GTX 1650", True)])
def test_integrated_gpu_follows_catalog_rules(gpu, discrete):
    assert profiles.spec_of(type("C", (), {**GOOD, "gpu": gpu})).discrete_gpu is discrete


def test_spec_of_untyped_disk_counts_as_ssd_and_missing_numbers_as_zero():
    s = profiles.spec_of(type("C", (), {**GOOD, "storage": "233 ГБ", "ram_gb": None, "storage_gb": None})())
    assert (s.disk_rank, s.ram_gb, s.disk_gb) == (1, 0, 0)


# ---------- Управление на сайте ----------

async def _create(client, api, **body):
    return await client.post(api("/admin/profiles"), json={"kind": "room", "name": "Рум А", **body})


async def test_create_with_requirements_resolves_models_to_marks(client, api, boss):
    r = await _create(client, api, min_cpu="i5-10400", min_gpu="GTX 1650", min_ram_gb=16, min_disk_kind="nvme",
                      min_disk_gb=256, min_score=30, description="Покер")
    assert r.status_code == 201, r.text
    body = r.json()
    assert (body["min_cpu"], body["min_cpu_mark"]) == ("i5-10400", 11951)
    assert (body["min_gpu"], body["min_gpu_mark"]) == ("GTX 1650", 7860)
    assert body["gpu_required"] is True  # минимум по видеокарте подразумевает дискретную
    assert body["is_active"] is True and body["kind"] == "room" and body["fit_total"] == 0


async def test_requirement_can_be_cleared_with_null_and_other_fields_stay(client, api, boss):
    pid = (await _create(client, api, min_ram_gb=16, min_cpu="i5-10400", min_score=30)).json()["id"]

    r = await client.patch(api(f"/admin/profiles/{pid}"), json={"min_cpu": None, "min_ram_gb": 32})

    body = r.json()
    assert (body["min_cpu"], body["min_cpu_mark"], body["min_ram_gb"], body["min_score"]) == (None, None, 32, 30)


async def test_model_must_be_in_the_scores_table(client, api, boss):
    r = await _create(client, api, min_cpu="Intel Core i9-99999")
    assert r.status_code == 422 and "i9-99999" in r.json()["detail"]
    assert (await _create(client, api, min_gpu="Выдуманная 9000")).status_code == 422


@pytest.mark.parametrize("body", [
    {"name": "x"}, {"name": "   "}, {"kind": "game"}, {"min_ram_gb": 0}, {"min_score": 101}, {"min_disk_kind": "hdd"},
    {"min_disk_gb": -5},
])
async def test_invalid_input_is_422(client, api, boss, body):
    assert (await client.post(api("/admin/profiles"), json={"kind": "room", "name": "Рум", **body})).status_code == 422


async def test_name_and_kind_are_required_on_create(client, api, boss):
    assert (await client.post(api("/admin/profiles"), json={"name": "Рум"})).status_code == 422
    assert (await client.post(api("/admin/profiles"), json={"kind": "tech"})).status_code == 422


async def test_patch_null_in_required_fields_is_422_not_500(client, api, boss):
    pid = (await _create(client, api)).json()["id"]
    for field in ("name", "kind", "is_active", "gpu_required"):
        assert (await client.patch(api(f"/admin/profiles/{pid}"), json={field: None})).status_code == 422


async def test_duplicate_name_is_conflict_on_create_and_update(client, api, boss):
    await _create(client, api, name="Рум А")
    other = (await _create(client, api, name="Рум Б")).json()["id"]
    assert (await _create(client, api, name="Рум А")).status_code == 409
    assert (await client.patch(api(f"/admin/profiles/{other}"), json={"name": "Рум А"})).status_code == 409


async def test_update_and_delete_unknown_profile_is_404(client, api, boss):
    assert (await client.patch(api("/admin/profiles/999"), json={"name": "Новое"})).status_code == 404
    assert (await client.delete(api("/admin/profiles/999"))).status_code == 404


async def test_delete_removes_profile(client, api, boss):
    pid = (await _create(client, api)).json()["id"]
    assert (await client.delete(api(f"/admin/profiles/{pid}"))).status_code == 204
    assert (await client.get(api("/admin/profiles"))).json() == []


async def test_admin_list_counts_fitting_and_free_computers_and_skips_virtual_and_archived(
        client, api, boss, make_computer):
    await make_computer("A1", **GOOD)
    await make_computer("A2", status="booked", **GOOD)
    await make_computer("A3", **{**GOOD, "ram_gb": 8})
    await make_computer("V1", is_virtual=True, **GOOD)
    await make_computer("A4", is_archived=True, **GOOD)
    await _create(client, api, min_ram_gb=16)

    (row,) = (await client.get(api("/admin/profiles"))).json()

    assert (row["fit_total"], row["fit_available"]) == (2, 1)


async def test_hardware_models_are_listed_weak_to_strong(client, api, boss):
    body = (await client.get(api("/admin/profiles/hardware-models"))).json()
    marks = [m["mark"] for m in body["cpu"]]
    assert marks == sorted(marks) and {"name": "i5-10400", "mark": 11951} in body["cpu"]
    assert {"name": "GTX 1650", "mark": 7860} in body["gpu"]


# ---------- Фильтры ----------

@pytest.fixture
async def fleet_of_three(make_pool, make_computer):
    """A-good подходит под «Рум» (CPU i5-10400+, 16 ГБ), A-weak и A-booked — нет / занят."""
    pool = await make_pool("Open")
    await make_computer("A-good", pool, tier="medium", **GOOD)
    await make_computer("A-weak", pool, tier="weak", **{**GOOD, "ram_gb": 8, "cpu": "Intel Core i3-10105F"})
    await make_computer("A-booked", pool, status="booked", tier="medium", **GOOD)


async def _make_profile(session, **kw) -> HardwareProfile:
    profile = HardwareProfile(kind="room", name=kw.pop("name", "Рум"), is_active=kw.pop("is_active", True), **kw)
    session.add(profile)
    await session.commit()
    return profile


async def test_catalog_filters_by_profile_and_summary_follows(client, api, login, make_user, session, fleet_of_three):
    profile = await _make_profile(session, min_cpu="i5-10400", min_cpu_mark=11951, min_ram_gb=16)
    login(await make_user("emp"))

    names = [c["name"] for c in (await client.get(api("/computers"), params={"profile": profile.id})).json()]
    summary = {t["tier"]: t for t in (await client.get(api("/catalog/summary"), params={"profile": profile.id})).json()}
    everything = {t["tier"]: t for t in (await client.get(api("/catalog/summary"))).json()}

    assert names == ["A-good"]
    assert (summary["medium"]["available"], summary["medium"]["total"]) == (1, 2)
    assert (summary["weak"]["available"], summary["weak"]["total"]) == (0, 0)
    assert everything["weak"]["total"] == 1  # без профиля счётчики прежние


async def test_catalog_hides_inactive_and_unknown_profiles(client, api, login, make_user, session, fleet_of_three):
    profile = await _make_profile(session, is_active=False)
    login(await make_user("emp"))
    for path in ("/computers", "/catalog/summary"):
        assert (await client.get(api(path), params={"profile": profile.id})).status_code == 404
        assert (await client.get(api(path), params={"profile": 999})).status_code == 404


async def test_profile_without_requirements_keeps_every_physical_pc(client, api, login, make_user, session,
                                                                     make_computer, fleet_of_three):
    await make_computer("V1", is_virtual=True, ram_gb=None, cpu=None, storage=None)
    profile = await _make_profile(session)
    login(await make_user("emp"))

    names = [c["name"] for c in (await client.get(api("/computers"), params={"profile": profile.id})).json()]

    assert names == ["A-good", "A-weak"]  # занятый не показан по умолчанию, ВМ не подходит


async def test_employees_get_only_active_profiles(client, api, login, make_user, session):
    await _make_profile(session, name="Активный")
    await _make_profile(session, name="Скрытый", is_active=False)
    login(await make_user("emp"))

    r = await client.get(api("/profiles"))

    assert [p["name"] for p in r.json()] == ["Активный"]


async def test_inventory_filters_by_profile_with_total(client, api, boss, session, fleet_of_three):
    profile = await _make_profile(session, min_ram_gb=16)

    body = (await client.get(api("/admin/inventory"), params={"profile": profile.id})).json()

    assert sorted(r["name"] for r in body["items"]) == ["A-booked", "A-good"] and body["total"] == 2
    assert (await client.get(api("/admin/inventory"), params={"profile": 999})).status_code == 404


async def test_fleet_marks_which_profiles_each_pc_fits(client, api, login, make_user, session, fleet_of_three):
    easy = await _make_profile(session, name="Лёгкий", min_ram_gb=8)
    hard = await _make_profile(session, name="Тяжёлый", min_ram_gb=16)
    await _make_profile(session, name="Скрытый", is_active=False)
    login(await make_user("emp"))

    fits = {m["name"]: m["fits"] for m in (await client.get(api("/fleet"))).json()}

    assert fits == {"A-good": [easy.id, hard.id], "A-weak": [easy.id], "A-booked": [easy.id, hard.id]}


async def test_computer_card_lists_fitting_profiles(client, api, login, make_user, session, make_pool, make_computer):
    pool = await make_pool("Open")
    comp = await make_computer("A1", pool, **GOOD)
    profile = await _make_profile(session, min_ram_gb=16)
    await _make_profile(session, name="Не подходит", min_ram_gb=64)
    login(await make_user("emp"))

    body = (await client.get(api(f"/computers/{comp.id}"))).json()

    assert body["fits"] == [profile.id]
