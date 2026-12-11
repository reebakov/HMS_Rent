"""Категория мощности по рейтингу (`rating.power_score`), если в Insight нет своего поля «Категория».

Границы — в .env (TIER_*_MIN_SCORE). ПК без рейтинга (железо не заполнено или модель неизвестна) считается слабым.
"""
from app.core.config import settings
from app.models.enums import Tier


def classify(*, is_virtual: bool, score: int | None) -> str:
    if is_virtual:
        return Tier.vm.value
    if score is not None and score >= settings.tier_powerful_min_score:
        return Tier.powerful.value
    if score is not None and score >= settings.tier_medium_min_score:
        return Tier.medium.value
    return Tier.weak.value
