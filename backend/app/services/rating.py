"""Рейтинг мощности ПК от 0 до 100 по железу: процессор, ОЗУ, видеокарта, диск.

Баллы CPU и GPU — PassMark (CPU Mark, G3D Mark) в `config/hardware_scores.yaml`; веса и потолки — в `.env` (POWER_*).
Рейтинг не считается для ВМ и для ПК, у которых процессор, ОЗУ или название видеокарты не опознаны: лучше пустое
значение, чем выдуманное. Такие модели показывает `python -m app.cli hardware-check`.
"""
import math
import re
from functools import lru_cache

import yaml

from app.core.config import settings

DISK_TYPE_FACTOR = {"nvme": 1.0, "ssd": 0.6, "hdd": 0.2}
# Тип диска часто не указан («233 ГБ»): это почти всегда SSD (224/233/238 ГБ — «240/250/256»), считаем как SSD
DEFAULT_DISK_TYPE = "ssd"
_DISK_TYPE = re.compile(r"nvme|m\.2|ssd|hdd", re.I)


def _norm(name: str) -> str:
    return re.sub(r"[\s\-_()]+", "", name.lower())


@lru_cache
def _raw() -> dict[str, dict[str, int]]:
    raw = yaml.safe_load(settings.path("config/hardware_scores.yaml").read_text(encoding="utf-8")) or {}
    return {kind: {str(k): int(v) for k, v in (raw.get(kind) or {}).items()} for kind in ("cpu", "gpu")}


@lru_cache
def _tables() -> dict[str, dict[str, int]]:
    return {kind: {_norm(k): v for k, v in table.items()} for kind, table in _raw().items()}


def known_models(kind: str) -> list[tuple[str, int]]:
    """Модели из таблицы баллов как в YAML, от слабых к сильным: из них админ выбирает минимум для профиля."""
    return sorted(_raw()[kind].items(), key=lambda item: (item[1], item[0]))


def lookup_mark(kind: str, name: str | None) -> int | None:
    """Балл по названию: ищется самый длинный ключ таблицы, входящий в название («i5-10400F» точнее «i5-10400»)."""
    normalized = _norm(name or "")
    keys = [k for k in _tables()[kind] if k in normalized]
    return _tables()[kind][max(keys, key=len)] if keys else None


@lru_cache
def _cores() -> dict[str, int]:
    raw = yaml.safe_load(settings.path("config/hardware_scores.yaml").read_text(encoding="utf-8")) or {}
    return {_norm(str(k)): int(v) for k, v in (raw.get("cores") or {}).items()}


_SOCKETS = re.compile(r"^\s*(\d+)\s*[xх×]\s", re.I)  # «2x Xeon …» — два процессора в одном ПК


def lookup_cores(cpu: str | None) -> int | None:
    """Физические ядра по названию процессора из таблицы `cores` (Insight их не отдаёт); неизвестная модель — None."""
    normalized = _norm(cpu or "")
    keys = [k for k in _cores() if k in normalized]
    if not keys:
        return None
    sockets = _SOCKETS.match(cpu or "")
    return _cores()[max(keys, key=len)] * (int(sockets[1]) if sockets else 1)


def _clamp(value: float) -> float:
    return max(0.0, min(1.0, value))


def ram_part(ram_gb: int) -> float:
    """Логарифм: отдача растёт всё медленнее. 4 ГБ — 0, 8 — 0,25, 16 — 0,5, 32 — 0,75, 64 — 1."""
    return _clamp(math.log2(max(ram_gb, 1) / 4) / 4)


def disk_kind(storage: str | None) -> str:
    found = _DISK_TYPE.search(storage or "")
    kind = found.group().lower() if found else DEFAULT_DISK_TYPE
    return "nvme" if kind == "m.2" else kind


def disk_part(storage: str | None, storage_gb: int | None) -> float:
    """60% — тип (NVMe лучше SSD, SSD лучше HDD), 40% — объём (логарифм: 128 ГБ — 0, 2 ТБ — 1)."""
    size = _clamp(math.log2(max(storage_gb or 1, 1) / 128) / 4)
    return 0.6 * DISK_TYPE_FACTOR[disk_kind(storage)] + 0.4 * size


def power_score(
    *, is_virtual: bool, cpu: str | None, ram_gb: int | None, gpu: str | None,
    storage: str | None, storage_gb: int | None,
) -> int | None:
    if is_virtual or not ram_gb:
        return None
    cpu_mark = lookup_mark("cpu", cpu)
    if cpu_mark is None:
        return None
    gpu_mark = lookup_mark("gpu", gpu) if (gpu or "").strip() else 0  # поле пусто — дискретной и встроенной нет
    if gpu_mark is None:
        return None
    parts = (
        (settings.power_weight_cpu, _clamp(cpu_mark / settings.power_ref_cpu)),
        (settings.power_weight_ram, ram_part(ram_gb)),
        (settings.power_weight_gpu, _clamp(gpu_mark / settings.power_ref_gpu)),
        (settings.power_weight_disk, disk_part(storage, storage_gb)),
    )
    return round(sum(weight * part for weight, part in parts) / sum(w for w, _ in parts) * 100)


def unknown_models(computers: list[tuple[str | None, str | None]]) -> dict[str, dict[str, int]]:
    """Модели процессоров и видеокарт, которых нет в таблице баллов: {«cpu»: {название: сколько ПК}, «gpu»: …}."""
    result: dict[str, dict[str, int]] = {"cpu": {}, "gpu": {}}
    for cpu, gpu in computers:
        for kind, name in (("cpu", cpu), ("gpu", gpu)):
            if name and name.strip() and lookup_mark(kind, name) is None:
                result[kind][name.strip()] = result[kind].get(name.strip(), 0) + 1
    return result
