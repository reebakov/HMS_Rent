"""Дашборд парка для всех сотрудников: занятые ПК, разбивка по ЦОД, без людей и отделов."""

from app.models import ComputerStatus


async def test_overview_counts_machines_by_location(login, api, make_user, make_computer):
    await make_computer("A1", location="Godzen", status=ComputerStatus.booked.value)
    await make_computer("A2", location="Godzen", status=ComputerStatus.available.value)
    await make_computer("A3", location="Sib", status=ComputerStatus.in_use.value)
    await make_computer("A4", location="Sib", status=ComputerStatus.maintenance.value)

    data = (await login(await make_user()).get(api("/fleet"))).json()

    assert (data["total"], data["in_use"], data["available"]) == (4, 2, 1)
    assert data["by_location"] == [
        {"location": "Godzen", "total": 2, "in_use": 1, "available": 1},
        {"location": "Sib", "total": 2, "in_use": 1, "available": 0},
    ]
    assert [m["name"] for m in data["machines"]] == ["A1", "A3"]


async def test_machine_shows_specs_but_not_people(login, api, make_user, make_computer, make_department):
    qa = await make_department("QA")
    await make_computer("A1", location="Godzen", status=ComputerStatus.booked.value, department_id=qa.id,
                        cpu="Intel Core i9", cpu_cores=16, ram_gb=64, gpu="RTX 4090", os="Windows 11",
                        ip_address="10.0.0.5", serial_number="SN1")

    (machine,) = (await login(await make_user()).get(api("/fleet"))).json()["machines"]

    assert machine["cpu"] == "Intel Core i9" and machine["ram_gb"] == 64 and machine["gpu"] == "RTX 4090"
    assert machine["location"] == "Godzen" and machine["status"] == "booked"
    assert not {"department", "department_id", "ip_address", "serial_number"} & machine.keys()


async def test_archived_and_retired_are_left_out(login, api, make_user, make_computer):
    await make_computer("A1", status=ComputerStatus.booked.value)
    await make_computer("A2", status=ComputerStatus.retired.value)
    await make_computer("A3", status=ComputerStatus.booked.value, is_archived=True)

    data = (await login(await make_user()).get(api("/fleet"))).json()

    assert (data["total"], data["in_use"]) == (1, 1)


async def test_unknown_location_goes_last_and_machines_sort_naturally(login, api, make_user, make_computer):
    for name, place in [("A10", "Sib"), ("A9", "Sib"), ("A1", None), ("A2", "  "), ("A5", "Godzen")]:
        await make_computer(name, location=place, status=ComputerStatus.booked.value)

    data = (await login(await make_user()).get(api("/fleet"))).json()

    assert [s["location"] for s in data["by_location"]] == ["Godzen", "Sib", "Не указан"]
    assert data["by_location"][2]["total"] == 2  # пустое и пробельное расположение — одна группа
    assert [m["name"] for m in data["machines"]] == ["A5", "A9", "A10", "A1", "A2"]


async def test_empty_fleet(login, api, make_user):
    data = (await login(await make_user()).get(api("/fleet"))).json()
    assert data == {"total": 0, "in_use": 0, "available": 0, "by_location": [], "machines": []}
