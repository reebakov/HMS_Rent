"""Пульс воркера: цикл Insight отмечается в файле на каждом проходе, healthcheck контейнера смотрит на возраст отметки.

Зависший внешний вызов останавливает цикл, отметка стареет, и `docker compose ps` показывает worker как unhealthy.
Проверка: `python -m app.heartbeat` (код 0 — пульс свежий).
"""
import sys
import time
from pathlib import Path

FILE = Path("/tmp/hmsrent-worker.heartbeat")
MAX_AGE_SEC = 900  # самый долгий проход цикла — полная синхронизация с Insight, она занимает минуты


def beat() -> None:
    FILE.touch()


def age() -> float | None:
    """Сколько секунд назад воркер отмечался; None — не отмечался ни разу."""
    try:
        return time.time() - FILE.stat().st_mtime
    except FileNotFoundError:
        return None


def main() -> int:
    seconds = age()
    if seconds is None:
        print("воркер ещё не отмечался", file=sys.stderr)
        return 1
    if seconds > MAX_AGE_SEC:
        print(f"воркер не отмечался {seconds:.0f} с (допустимо {MAX_AGE_SEC})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
