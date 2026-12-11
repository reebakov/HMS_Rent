"""Дашборд парка для всех сотрудников: ПК с характеристиками, местом и статусом, без людей и отделов."""
from app.models import ComputerStatus


async def _fleet(login, api, make_user) -> list[dict]:
    return (await login(await make_user()).get(api("/fleet"))).json()


async def test_machine_shows_specs_location_and_status_but_not_people(login, api, make_user, make_computer, make_department):
    qa = await make_department("QA")
    await make_computer("A1", location="Godzen", status=ComputerStatus.booked.value, department_id=qa.id,
                        cpu="Intel Core i9", cpu_cores=16, ram_gb=64, storage_gb=1024, gpu="RTX 4090", os="Windows 11",
                        ip_address="10.0.0.5", serial_number="SN1")

    (machine,) = await _fleet(login, api, make_user)

    assert machine["cpu"] == "Intel Core i9" and machine["ram_gb"] == 64 and machine["gpu"] == "RTX 4090"
    assert machine["storage_gb"] == 1024
    assert machine["location"] == "Godzen" and machine["status"] == "booked"
    assert not {"department", "department_id", "ip_address", "serial_number", "is_virtual"} & machine.keys()


async def test_all_statuses_are_listed_so_the_ui_can_count_and_filter(login, api, make_user, make_computer):
    for name, status in [("A1", "booked"), ("A2", "available"), ("A3", "in_use"), ("A4", "maintenance"), ("A5", "cleaning")]:
        await make_computer(name, status=status)

    machines = await _fleet(login, api, make_user)

    assert {m["name"]: m["status"] for m in machines} == {
        "A1": "booked", "A2": "available", "A3": "in_use", "A4": "maintenance", "A5": "cleaning"}


async def test_virtual_archived_and_retired_are_left_out(login, api, make_user, make_computer):
    await make_computer("A1")
    await make_computer("V1", is_virtual=True)
    await make_computer("A2", status=ComputerStatus.retired.value)
    await make_computer("A3", is_archived=True)

    assert [m["name"] for m in await _fleet(login, api, make_user)] == ["A1"]


async def test_unknown_location_goes_last_and_names_sort_naturally(login, api, make_user, make_computer):
    for name, place in [("A10", "Sib"), ("A9", "Sib"), ("A1", None), ("A2", "  "), ("A5", "Godzen")]:
        await make_computer(name, location=place)

    machines = await _fleet(login, api, make_user)

    assert [m["name"] for m in machines] == ["A5", "A9", "A10", "A1", "A2"]
    assert [m["location"] for m in machines] == ["Godzen", "Sib", "Sib", "Не указан", "Не указан"]  # пустое и пробельное — одна группа


async def test_empty_fleet(login, api, make_user):
    assert await _fleet(login, api, make_user) == []
