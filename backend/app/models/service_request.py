from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, false, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.models.department import Department
from app.models.user import User

# Статусы задач DR (workflow проекта) так, как их видит заказчик; остальные статусы Jira показываются как есть
CUSTOMER_STATUS = {
    "Backlog": "Принят", "To Do": "Принят", "In Progress": "В работе", "Validation": "В работе",
    "Escalated": "В работе", "Frozen": "Заморожено", "Done": "Выполнен",
}
# Те же статусы в переводе Jira (названия из переходов проекта DR): сервисная учётка может получать их по-русски
STATUS_ALIASES = {
    "Сделать": "To Do", "В работе": "In Progress", "Заморожено": "Frozen", "Готово": "Done",
    "Передано в разработку": "Escalated",
}
TAKEN_BACK = "Снято с исполнителя"
NOT_TAKEN = ("Backlog", "To Do")  # статусы «никто не взял»; задача с назначенным исполнителем взята и в них
REJECTED = "Отклонён"


class ServiceRequest(Base, TimestampMixin):
    """Заявка в Jira Service Desk по компьютеру или виртуалке.

    kind: problem — «Сообщить о проблеме» из «Моей аренды»; return — заявка на возврат ПК; prepare — подготовить ПК
    после брони; build — сборка по запросу (без ПК и ВМ, привязана к команде department_id).
    Статус и комментарии админов берутся из Jira; статус обновляет worker, комментарии — по запросу.
    """

    __tablename__ = "service_requests"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    booking_id: Mapped[int | None] = mapped_column(ForeignKey("bookings.id"), index=True)
    vm_id: Mapped[int | None] = mapped_column(ForeignKey("virtual_machines.id"), index=True)
    department_id: Mapped[int | None] = mapped_column(ForeignKey("departments.id"), index=True)  # команда сборки
    issue_key: Mapped[str | None] = mapped_column(String(32), index=True)  # например HMS-123
    summary: Mapped[str] = mapped_column(String(255))
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str | None] = mapped_column(String(128))  # как в Jira: «Ожидает поддержки», «Решено»…
    status_category: Mapped[str | None] = mapped_column(String(32))  # new / indeterminate / done
    was_taken: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # задачу брали в работу (по истории Jira)
    assigned: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # на задачу назначен исполнитель (Jira)
    resolution: Mapped[str | None] = mapped_column(String(64))  # резолюция закрытой задачи: Done, Rejected…
    status_note: Mapped[str | None] = mapped_column(Text)  # для «Заморожено»: последний публичный комментарий исполнителя
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # реакция портала на закрытие задачи в Jira отработала
    computer_id: Mapped[int | None] = mapped_column(ForeignKey("computers.id"), index=True)  # у «Диагностики комплекта» — ПК
    pool_id: Mapped[int | None] = mapped_column(ForeignKey("pools.id", ondelete="SET NULL"))  # пул, из которого вывели ПК
    portal_done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # исполнитель довёл задачу в портале
    payload: Mapped[dict[str, Any] | None] = mapped_column(JSONB)  # у сборки: номер заказа, срок, ОС, ник, комментарий — для выдачи ПК
    frozen_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # с какого момента задача «Заморожена»
    frozen_work_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))  # рабочее время на паузе
    take_alerted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # канал знает: не взята за час
    norm_alerted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # канал знает: норматив нарушен
    error: Mapped[str | None] = mapped_column(Text)  # короткая причина для сотрудника, если Jira не приняла заявку (подробности — в логе)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    user: Mapped[User] = relationship(lazy="joined")
    department: Mapped[Department | None] = relationship(lazy="joined")

    @property
    def workflow_status(self) -> str | None:
        """Статус Jira под исходным (английским) названием из workflow."""
        return STATUS_ALIASES.get(self.status, self.status)

    @property
    def customer_status(self) -> str | None:
        """Статус для заказчика: без внутренних названий workflow и без имени исполнителя."""
        if self.status is None:
            return None
        if self.status_category == "done" and self.resolution == "Rejected":
            return REJECTED
        if self.workflow_status in NOT_TAKEN and self.was_taken and not self.assigned:
            return TAKEN_BACK
        return CUSTOMER_STATUS.get(self.workflow_status, self.status)

    @property
    def is_taken(self) -> bool:
        return self.workflow_status not in NOT_TAKEN or self.assigned

    @property
    def can_cancel(self) -> bool:
        """Заказ на сборку, который заказчик ещё может отменить (портал не выдал и не отклонил его, задача не закрыта)."""
        return self.kind == "build" and self.payload is not None and self.portal_done_at is None and self.status_category != "done"

    @property
    def customer_note(self) -> str | None:
        return self.status_note if self.workflow_status == "Frozen" else None

    @property
    def is_open(self) -> bool:
        return self.issue_key is not None and (self.status_category or "").lower() != "done"
