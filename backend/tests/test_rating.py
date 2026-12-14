"""Рейтинг мощности ПК: баллы из config/hardware_scores.yaml, веса и потолки из настроек."""
import pytest

from app.core.config import settings
from app.services import rating
from app.services.rating import disk_part, lookup_cores, lookup_mark, power_score, ram_part, unknown_models

PC = dict(is_virtual=False, cpu="Intel Core i5-12400", ram_gb=16, gpu="NVIDIA GeForce GTX 1650",
          storage="NVMe 512 GB", storage_gb=512)


@pytest.mark.parametrize("kind,name,expected", [
    ("cpu", "Intel Core i5-10400", 11951),
    ("cpu", "Intel Core i5-10400F", 12092),  # самый длинный ключ точнее
    ("cpu", "intel core i5 10400f", 12092),  # регистр и разделители не важны
    ("cpu", "Intel Xeon E5-2640 0", 6261),
    ("cpu", "2x Xeon E5-2640", 6261),
    ("cpu", "Intel Xeon E31230", 5142),
    ("cpu", "AMD Ryzen 7 2700 Eight-Core", 15572),
    ("gpu", "Intel UHD Graphics 630", 1223),
    ("gpu", "Intel HD Graphics 630", 1111),  # «HD Graphics 630» входит и в «UHD Graphics 630»
    ("gpu", "Radeon RX550/550 Series", 2702),
    ("cpu", "Intel Core i9-14900K", None),
    ("gpu", None, None),
])
def test_lookup_mark(kind, name, expected):
    assert lookup_mark(kind, name) == expected


@pytest.mark.parametrize("ram,expected", [(2, 0), (4, 0), (8, 0.25), (16, 0.5), (32, 0.75), (64, 1), (128, 1)])
def test_ram_part_is_logarithmic(ram, expected):
    assert ram_part(ram) == pytest.approx(expected)


@pytest.mark.parametrize("storage,gb,expected", [
    ("HDD 500 GB", 500, 0.6 * 0.2 + 0.4 * 0.4915),
    ("SSD 512 GB", 512, 0.6 * 0.6 + 0.4 * 0.5),
    ("NVMe 2 TB", 2048, 1.0),
    ("M.2 1 TB", 1024, 0.6 + 0.4 * 0.75),
    ("233 ГБ", 233, 0.6 * 0.6 + 0.4 * 0.2163),  # тип не указан — считается SSD
    (None, None, 0.6 * 0.6),
])
def test_disk_part(storage, gb, expected):
    assert disk_part(storage, gb) == pytest.approx(expected, abs=0.001)


def test_power_score_is_between_0_and_100_and_grows_with_hardware():
    weak = power_score(**PC | dict(cpu="Intel Xeon L5630", ram_gb=8, gpu="NVIDIA GeForce GT 710", storage="HDD 500 GB",
                                   storage_gb=500))
    mid = power_score(**PC)
    top = power_score(**PC | dict(cpu="AMD Ryzen 7 3700X", ram_gb=64, gpu="NVIDIA GeForce RTX 3050", storage="NVMe 2 TB",
                                  storage_gb=2048))
    assert 0 <= weak < mid < top <= 100


@pytest.mark.parametrize("change", [
    dict(cpu="AMD Ryzen 7 3700X"),  # мощнее процессор
    dict(ram_gb=32),
    dict(gpu="NVIDIA GeForce RTX 3050"),
    dict(storage="SSD 512 GB"),  # NVMe → SSD: хуже, поэтому ниже
])
def test_each_component_moves_the_score(change):
    base = power_score(**PC)
    other = power_score(**PC | change)
    assert (other < base) if "storage" in change else (other > base)


def test_score_value_for_known_configuration():
    # CPU 18839/30000=0,628; ОЗУ 0,5; GPU 7860/20000=0,393; диск 0,6+0,4·0,5=0,8 → 25,1+12,5+9,8+8 = 55,4
    assert power_score(**PC) == 55


def test_weights_are_shares(monkeypatch):
    monkeypatch.setattr(settings, "power_weight_cpu", 100)
    monkeypatch.setattr(settings, "power_weight_ram", 0)
    monkeypatch.setattr(settings, "power_weight_gpu", 0)
    monkeypatch.setattr(settings, "power_weight_disk", 0)
    assert power_score(**PC) == round(18839 / settings.power_ref_cpu * 100)


@pytest.mark.parametrize("change", [
    dict(is_virtual=True),  # ВМ с ПК не сравниваются
    dict(ram_gb=None), dict(ram_gb=0),
    dict(cpu=None), dict(cpu="Unknown CPU 9000"),
    dict(gpu="Unknown GPU 9000"),
])
def test_no_score_when_unknown(change):
    assert power_score(**PC | change) is None


def test_missing_gpu_counts_as_zero_and_storage_is_optional():
    with_gpu = power_score(**PC)
    assert power_score(**PC | dict(gpu=None)) < with_gpu
    assert power_score(**PC | dict(gpu="  ")) == power_score(**PC | dict(gpu=None))
    assert power_score(**PC | dict(storage=None, storage_gb=None)) is not None


def test_unknown_models_counts_pcs_per_model():
    found = unknown_models([
        ("Intel Core i9-14900K", "NVIDIA GeForce RTX 4090"), ("Intel Core i9-14900K", None),
        ("Intel Core i5-12400", "GPU X"), (None, None), ("  ", ""),
    ])
    assert found == {"cpu": {"Intel Core i9-14900K": 2}, "gpu": {"NVIDIA GeForce RTX 4090": 1, "GPU X": 1}}


def test_every_table_entry_is_a_positive_number():
    for kind, table in rating._tables().items():
        assert table and all(isinstance(v, int) and v > 0 for v in table.values()), kind


@pytest.mark.parametrize("cpu,expected", [
    ("Intel Core i5-10400", 6),
    ("Intel Core i5-10400F", 6),
    ("intel core i7 8700k", 6),  # регистр и разделители не важны
    ("Intel Core i5-13400", 10),
    ("Intel Xeon E5-2640 0", 6),
    ("2x Xeon E5-2640", 12),  # два процессора
    ("2 х Xeon E5-2640", 12),  # русская «х»
    ("AMD Ryzen 7 2700 Eight-Core", 8),
    ("Intel Core i9-14900K", None),
    ("", None),
    (None, None),
])
def test_lookup_cores(cpu, expected):
    assert lookup_cores(cpu) == expected


def test_every_cpu_has_cores_and_nothing_extra():
    assert set(rating._cores()) == set(rating._tables()["cpu"])
    assert all(v > 0 for v in rating._cores().values())
