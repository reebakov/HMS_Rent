"""Импорт всех моделей в одном месте — нужен Alembic и остальному коду."""
from app.models.api_token import ApiToken
from app.models.booking import Booking, BookingExtension, TermRequest
from app.models.computer import Computer
from app.models.department import Department
from app.models.enums import (
    BookingStatus,
    ComputerStatus,
    EventType,
    NotificationKind,
    ProfileKind,
    ServiceRequestKind,
    SyncRunStatus,
    TermRequestStatus,
    Tier,
    UserRole,
    VmStatus,
)
from app.models.event import AssetEvent, SyncRun
from app.models.notification import Notification
from app.models.pool import Pool, pool_departments
from app.models.profile import HardwareProfile
from app.models.service_request import ServiceRequest
from app.models.user import User
from app.models.vm import AppSetting, VirtualMachine

__all__ = [
    "ApiToken",
    "AppSetting",
    "AssetEvent",
    "Booking",
    "BookingExtension",
    "BookingStatus",
    "Computer",
    "ComputerStatus",
    "Department",
    "EventType",
    "HardwareProfile",
    "Notification",
    "NotificationKind",
    "Pool",
    "ProfileKind",
    "ServiceRequest",
    "ServiceRequestKind",
    "SyncRun",
    "SyncRunStatus",
    "TermRequest",
    "TermRequestStatus",
    "Tier",
    "User",
    "UserRole",
    "VirtualMachine",
    "VmStatus",
    "pool_departments",
]
