"""Клиент Jira Service Desk (app/integrations/servicedesk.py): заявки, статусы, комментарии, авторизация, ошибки.

Сеть не используется: httpx мокается через respx, настройки меняются monkeypatch'ем.
"""
import base64
import json
import logging

import httpx
import pytest
import respx

from app.core.config import settings
from app.integrations import servicedesk as sd

BASE = "https://jira.test"
API = BASE + "/rest/servicedeskapi"
TOKEN = "SECRET-TOKEN-123"
PASSWORD = "p@ss-w0rd-XYZ"


@pytest.fixture(autouse=True)
def cfg(monkeypatch):
    """Service Desk настроен по токену; «на чьё имя» включено."""
    for k, v in dict(sd_jira_url=BASE, sd_token=TOKEN, sd_username="", sd_password="", sd_service_desk_id=54,
                     sd_raise_on_behalf=True, sd_verify_ssl=True).items():
        monkeypatch.setattr(settings, k, v)


@pytest.fixture
def jira():
    with respx.mock(assert_all_called=False) as router:
        router.get(f"{BASE}/rest/api/2/user/search", name="user_search").respond(200, json=[])  # по умолчанию Jira никого не находит
        yield router


def created(key="HMS-1", status="Ожидает поддержки", category="NEW") -> dict:
    return {"issueKey": key, "currentStatus": {"status": status, "statusCategory": category}}


def sent(route, n=-1) -> dict:
    return json.loads(route.calls[n].request.content)


# ---------- create_request ----------

async def test_create_request_success(jira):
    route = jira.post(f"{API}/request").respond(201, json=created("HMS-7", "В работе", "INDETERMINATE"))
    key, status = await sd.create_request(1248, "Описание", "ivanov")
    assert key == "HMS-7" and status == sd.SdStatus("В работе", "indeterminate")
    assert route.call_count == 1
    body = sent(route)
    description = body["requestFieldValues"].pop("description")
    assert body == {"serviceDeskId": "54", "requestTypeId": "1248", "raiseOnBehalfOf": "ivanov",
                    "requestFieldValues": {}}  # темы в форме «Прочее» нет: ей Jira ставит название типа
    assert description.startswith("Описание\n\nID заявки портала: hmsreq")


@pytest.mark.parametrize("behalf, switch", [(None, True), ("", True), ("ivanov", False)], ids=["no-login", "empty-login", "switch-off"])
async def test_create_request_without_raise_on_behalf(jira, monkeypatch, behalf, switch):
    monkeypatch.setattr(settings, "sd_raise_on_behalf", switch)
    route = jira.post(f"{API}/request").respond(201, json=created())
    await sd.create_request(1248, "D", behalf)
    assert route.call_count == 1 and "raiseOnBehalfOf" not in sent(route)


def jira_user(name="champion", email="champion@deeplay.io", **kw) -> dict:
    return {"name": name, "emailAddress": email, "active": True, **kw}


async def test_reporter_is_jira_login_found_by_work_email(jira):
    """Регрессия: портал знает сотрудника как champion@deeplay.io, Jira — как champion; с почтой заявка шла от сервисной учётки."""
    search = jira["user_search"].respond(200, json=[jira_user("champion.old", "other@deeplay.io"), jira_user()])
    route = jira.post(f"{API}/request").respond(201, json=created())
    await sd.create_request(1248, "D", "Champion@Deeplay.io")
    assert search.calls[0].request.url.params["username"] == "Champion@Deeplay.io"
    assert sent(route)["raiseOnBehalfOf"] == "champion"
    assert route.call_count == 1


@pytest.mark.parametrize("found", [
    [], [jira_user("ivanov", "ivanov@deeplay.io")], [jira_user(active=False)], [{"emailAddress": "champion@deeplay.io"}],
], ids=["nobody", "other-person", "inactive", "no-login"])
async def test_reporter_stays_as_given_when_jira_user_is_not_found(jira, found):
    jira["user_search"].respond(200, json=found)
    route = jira.post(f"{API}/request").respond(201, json=created())
    await sd.create_request(1248, "D", "champion@deeplay.io")
    assert sent(route)["raiseOnBehalfOf"] == "champion@deeplay.io"


@pytest.mark.parametrize("answer", [httpx.Response(403, json={"errorMessages": ["нет прав"]}), httpx.Response(200, text="<html>")],
                         ids=["forbidden", "not-json"])
async def test_failed_user_search_does_not_block_creating_the_request(jira, answer):
    jira["user_search"].mock(return_value=answer)
    route = jira.post(f"{API}/request").respond(201, json=created())
    key, _ = await sd.create_request(1248, "D", "champion@deeplay.io")
    assert key == "HMS-1" and sent(route)["raiseOnBehalfOf"] == "champion@deeplay.io"


async def test_user_search_is_skipped_when_raise_on_behalf_is_off(jira, monkeypatch):
    monkeypatch.setattr(settings, "sd_raise_on_behalf", False)
    jira.post(f"{API}/request").respond(201, json=created())
    await sd.create_request(1248, "D", "champion@deeplay.io")
    assert jira["user_search"].call_count == 0


@pytest.mark.parametrize("code", [400, 403, 404])
async def test_create_request_unknown_jira_user_falls_back_to_service_account(jira, code):
    """Jira не знает сотрудника: повтор без raiseOnBehalfOf (автор — в описании, его кладёт сервис)."""
    route = jira.post(f"{API}/request").mock(side_effect=[
        httpx.Response(code, json={"errorMessage": "user not found"}),
        httpx.Response(201, json=created("HMS-9")),
    ])
    key, status = await sd.create_request(1248, "Описание с автором", "ghost")
    assert key == "HMS-9" and status.category == "new"
    assert route.call_count == 2
    assert sent(route, 0)["raiseOnBehalfOf"] == "ghost"
    assert "raiseOnBehalfOf" not in sent(route, 1)
    assert sent(route, 1)["requestFieldValues"]["description"].startswith("Описание с автором\n\nID заявки портала: ")
    # метка одна на обе попытки: найти можно любую из созданных
    assert sent(route, 0)["requestFieldValues"]["description"] == sent(route, 1)["requestFieldValues"]["description"]


async def test_create_request_both_attempts_fail(jira):
    route = jira.post(f"{API}/request").mock(side_effect=[
        httpx.Response(400, json={"errorMessage": "user not found"}),
        httpx.Response(400, json={"errors": {"customfield_1": "обязательное поле"}}),
    ])
    with pytest.raises(sd.ServiceDeskError, match="400.*customfield_1: обязательное поле"):
        await sd.create_request(1248, "D", "ghost")
    assert route.call_count == 2


@pytest.fixture
def no_wait(monkeypatch):
    waits = []

    async def pause(seconds):
        waits.append(seconds)
    monkeypatch.setattr(sd, "_pause", pause)
    return waits


def marker_of(route, n=0) -> str:
    return sent(route, n)["requestFieldValues"]["description"].rsplit("ID заявки портала: ", 1)[1]


def search_result(key="HMS-77", status="Ожидает поддержки", category="new") -> dict:
    return {"issues": [{"key": key, "fields": {"status": {"name": status, "statusCategory": {"key": category}}}}]}


# ---------- идемпотентность: ответ на создание потерялся ----------

@pytest.mark.parametrize("failure", [
    httpx.ReadTimeout("slow"), httpx.RemoteProtocolError("closed"),
    httpx.Response(502, text="bad gateway"), httpx.Response(200, text="<html>login</html>"), httpx.Response(200, json={"x": 1}),
], ids=["read-timeout", "dropped", "502", "html-200", "no-key"])
async def test_lost_create_response_adopts_issue_found_by_marker(jira, no_wait, failure):
    """Регрессия: при 5xx и таймауте Jira могла создать задачу; повтор создавал дубль."""
    post = jira.post(f"{API}/request")
    post.mock(side_effect=[failure] if isinstance(failure, Exception) else [failure])
    search = jira.get(f"{BASE}/rest/api/2/search")
    search.mock(side_effect=lambda request: httpx.Response(200, json=search_result("HMS-77", "В работе", "indeterminate")))
    key, status = await sd.create_request(1248, "Описание", None)
    assert (key, status) == ("HMS-77", sd.SdStatus("В работе", "indeterminate"))
    assert post.call_count == 1  # вторую задачу не создавали
    assert search.calls[0].request.url.params["jql"] == f'text ~ "{marker_of(post)}"'  # ищем ту самую метку


async def test_lost_response_waits_for_jira_index_between_searches(jira, no_wait):
    jira.post(f"{API}/request").respond(502, text="bad gateway")
    search = jira.get(f"{BASE}/rest/api/2/search")
    search.mock(side_effect=[httpx.Response(200, json={"issues": []}), httpx.Response(200, json=search_result("HMS-5"))])
    assert (await sd.create_request(1248, "D", None))[0] == "HMS-5"
    assert search.call_count == 2 and no_wait == [sd.FIND_DELAY_SEC]


async def test_lost_response_and_nothing_found_raises_original_error(jira, no_wait):
    post = jira.post(f"{API}/request").respond(503, text="down")
    search = jira.get(f"{BASE}/rest/api/2/search").respond(200, json={"issues": []})
    with pytest.raises(sd.ServiceDeskError, match="Service Desk 503: down"):
        await sd.create_request(1248, "D", None)
    assert post.call_count == 1 and search.call_count == sd.FIND_ATTEMPTS  # вторую не создаём: исход неясен


async def test_failed_search_keeps_original_error(jira, no_wait):
    jira.post(f"{API}/request").respond(500, text="boom")
    jira.get(f"{BASE}/rest/api/2/search").respond(500, json={"errorMessages": ["index down"]})
    with pytest.raises(sd.ServiceDeskError, match="Service Desk 500: boom"):
        await sd.create_request(1248, "D", None)


@pytest.mark.parametrize("failure", [httpx.ConnectError("refused"), httpx.ConnectTimeout("no route"), httpx.Response(400, json={"errorMessage": "bad"})],
                         ids=["refused", "connect-timeout", "400"])
async def test_definite_failure_does_not_search(jira, no_wait, failure):
    """Запрос не дошёл до Jira или Jira его отклонила: задачи нет, искать незачем."""
    jira.post(f"{API}/request").mock(side_effect=[failure])
    search = jira.get(f"{BASE}/rest/api/2/search").respond(200, json=search_result())
    with pytest.raises(sd.ServiceDeskError):
        await sd.create_request(1248, "D", None)
    assert search.call_count == 0


async def test_on_behalf_attempt_with_lost_response_adopts_instead_of_creating_second(jira, no_wait):
    """Регрессия: 5xx на первой попытке (от имени сотрудника) вёл ко второй попытке и дублю задачи."""
    post = jira.post(f"{API}/request").mock(side_effect=[httpx.Response(502, text="bad gateway")])
    jira.get(f"{BASE}/rest/api/2/search").respond(200, json=search_result("HMS-12"))
    assert (await sd.create_request(1248, "D", "ivanov"))[0] == "HMS-12"
    assert post.call_count == 1


async def test_on_behalf_attempt_with_unknown_outcome_does_not_fall_back(jira, no_wait):
    post = jira.post(f"{API}/request").mock(side_effect=[httpx.Response(502, text="bad gateway")])
    jira.get(f"{BASE}/rest/api/2/search").respond(200, json={"issues": []})
    with pytest.raises(sd.ServiceDeskError, match="502"):
        await sd.create_request(1248, "D", "ivanov")
    assert post.call_count == 1  # вторая попытка от сервисной учётки могла бы создать дубль


@pytest.mark.parametrize("resp, text", [
    (httpx.Response(400, json={"errorMessage": "Плохой тип"}), "Service Desk 400: Плохой тип"),
    (httpx.Response(403, json={"errorMessages": ["a", "b"]}), "Service Desk 403: a; b"),
    (httpx.Response(400, json={"errors": {"summary": "пусто", "x": "y"}}), "Service Desk 400: summary: пусто; x: y"),
    (httpx.Response(401, json={}), "Service Desk 401: {}"),
], ids=["errorMessage", "errorMessages", "errors", "empty-json"])
async def test_create_request_http_errors(jira, resp, text):
    jira.post(f"{API}/request").mock(return_value=resp)
    with pytest.raises(sd.ServiceDeskError) as e:
        await sd.create_request(1248, "D", None)
    assert str(e.value) == text


# ---------- get_status / get_comments / add_comment / request_type_fields ----------

async def test_get_status(jira):
    jira.get(f"{API}/request/HMS-5").respond(200, json=created("HMS-5", "Решено", "DONE"))
    assert await sd.get_status("HMS-5") == sd.SdStatus("Решено", "done")


@pytest.mark.parametrize("status, category", [("Готово", "INDETERMINATE"), ("Done", None), ("Готово", "NEW")])
async def test_get_status_done_by_name_even_if_category_says_otherwise(jira, status, category):
    """Регрессия: «Готово» висело открытым, если Service Desk отдавал для него не ту категорию."""
    jira.get(f"{API}/request/HMS-5").respond(200, json=created("HMS-5", status, category))
    assert await sd.get_status("HMS-5") == sd.SdStatus(status, "done")


@pytest.mark.parametrize("data, expected", [
    ({"currentStatus": {"status": "Открыта"}}, sd.SdStatus("Открыта", None)),  # без категории
    ({}, sd.SdStatus(None, None)),  # без статуса вообще
    ({"currentStatus": {"status": "X", "statusCategory": None}}, sd.SdStatus("X", None)),
], ids=["no-category", "empty", "null-category"])
async def test_get_status_partial(jira, data, expected):
    jira.get(f"{API}/request/HMS-5").respond(200, json=data)
    assert await sd.get_status("HMS-5") == expected


async def test_get_comments_public_only_and_flags(jira):
    route = jira.get(f"{API}/request/HMS-5/comment").respond(200, json={"values": [
        {"author": {"displayName": "Админ"}, "body": "Починили", "created": {"iso8601": "2026-01-02T10:00:00+0000"}},
        {"author": {"displayName": "Сервис"}, "body": "[HMS Rent] Иван: спасибо", "created": {"iso8601": "2026-01-02T11:00:00+0000"}},
        {"body": None, "created": None},  # без автора, текста и даты
        {"author": {"displayName": "Админ"}, "body": "про [HMS Rent] внутри"},  # префикс только в начале
    ]})
    comments = await sd.get_comments("HMS-5")
    # Внутренние заметки отсекает сама Jira по параметрам запроса: проверяем, что мы их запросили именно так
    assert dict(route.calls.last.request.url.params) == {"public": "true", "internal": "false", "start": "0", "limit": "100"}
    assert comments == [
        sd.SdComment("Админ", "Починили", "2026-01-02T10:00:00+0000", False),
        sd.SdComment("Сервис", "[HMS Rent] Иван: спасибо", "2026-01-02T11:00:00+0000", True),
        sd.SdComment("Поддержка", "", None, False),
        sd.SdComment("Админ", "про [HMS Rent] внутри", None, False),
    ]


async def test_get_comments_reads_all_pages(jira):
    def page(n, last):
        return {"isLastPage": last, "values": [{"author": {"displayName": "А"}, "body": f"№{n}-{i}"} for i in range(2)]}

    route = jira.get(f"{API}/request/HMS-5/comment").mock(side_effect=[
        httpx.Response(200, json=page(1, False)), httpx.Response(200, json=page(2, False)),
        httpx.Response(200, json=page(3, True)),
    ])
    comments = await sd.get_comments("HMS-5")
    assert [c.body for c in comments] == ["№1-0", "№1-1", "№2-0", "№2-1", "№3-0", "№3-1"]
    assert [call.request.url.params["start"] for call in route.calls] == ["0", "2", "4"]  # старт сдвигается на прочитанное


async def test_get_comments_stops_at_page_limit(jira):
    route = jira.get(f"{API}/request/HMS-5/comment").respond(
        200, json={"isLastPage": False, "values": [{"body": "x"}]})  # сервер «никогда не заканчивает»
    comments = await sd.get_comments("HMS-5")
    assert len(comments) == len(route.calls) == sd.COMMENT_PAGES


async def test_get_comments_stops_on_empty_page_even_without_last_flag(jira):
    route = jira.get(f"{API}/request/HMS-5/comment").respond(200, json={"isLastPage": False, "values": []})
    assert await sd.get_comments("HMS-5") == [] and len(route.calls) == 1


async def test_get_comments_empty(jira):
    jira.get(f"{API}/request/HMS-5/comment").respond(200, json={})
    assert await sd.get_comments("HMS-5") == []


async def test_add_comment_format_and_public(jira):
    route = jira.post(f"{API}/request/HMS-5/comment").respond(201, json={})
    await sd.add_comment("HMS-5", "Иван Иванов", "Не помогло")
    assert sent(route) == {"body": "[HMS Rent] Иван Иванов: Не помогло", "public": True}
    assert sent(route)["body"].startswith(sd.PORTAL_PREFIX)


async def test_add_staff_comment_is_public_and_without_portal_prefix(jira):
    route = jira.post(f"{API}/request/HMS-5/comment").respond(201, json={})
    await sd.add_staff_comment("HMS-5", "Заменили кабель")
    assert sent(route) == {"body": "Заменили кабель", "public": True}  # без метки: это не сообщение заказчика


async def test_request_type_fields(jira):
    fields = [{"fieldId": "summary", "required": True}, {"fieldId": "description", "required": False}]
    route = jira.get(f"{API}/servicedesk/54/requesttype/1248/field").respond(200, json={"requestTypeFields": fields})
    assert await sd.request_type_fields(1248) == fields
    assert route.call_count == 1


async def test_request_type_fields_uses_configured_desk_and_empty(jira, monkeypatch):
    monkeypatch.setattr(settings, "sd_service_desk_id", 7)
    jira.get(f"{API}/servicedesk/7/requesttype/1252/field").respond(200, json={})
    assert await sd.request_type_fields(1252) == []


CALLS = {
    "create": (lambda: sd.create_request(1248, "D", None), "post", "/request"),
    "status": (lambda: sd.get_status("HMS-5"), "get", "/request/HMS-5"),
    "comments": (lambda: sd.get_comments("HMS-5"), "get", "/request/HMS-5/comment"),
    "add_comment": (lambda: sd.add_comment("HMS-5", "И", "т"), "post", "/request/HMS-5/comment"),
    "add_staff_comment": (lambda: sd.add_staff_comment("HMS-5", "т"), "post", "/request/HMS-5/comment"),
    "fields": (lambda: sd.request_type_fields(1248), "get", "/servicedesk/54/requesttype/1248/field"),
}


@pytest.mark.parametrize("code", [400, 401, 403, 404, 500, 503])
@pytest.mark.parametrize("name", CALLS)
async def test_every_call_maps_http_errors_to_servicedesk_error(jira, no_wait, name, code):
    jira.get(f"{BASE}/rest/api/2/search").respond(200, json={"issues": []})  # после 5xx create ищет задачу по метке
    call, method, path = CALLS[name]
    getattr(jira, method)(f"{API}{path}").respond(code, json={"errorMessage": "нет доступа"})
    with pytest.raises(sd.ServiceDeskError, match=f"Service Desk {code}: нет доступа"):
        await call()


# ---------- настройки и авторизация ----------

@pytest.mark.parametrize("url, expected", [
    (BASE, f"{BASE}/plugins/servlet/desk/portal/54/HMS-3"),
    (BASE + "/", f"{BASE}/plugins/servlet/desk/portal/54/HMS-3"),  # слэш в конце не дублируется
], ids=["plain", "trailing-slash"])
def test_portal_url(monkeypatch, url, expected):
    monkeypatch.setattr(settings, "sd_jira_url", url)
    assert sd.portal_url("HMS-3") == expected


def test_portal_url_uses_service_desk_id(monkeypatch):
    monkeypatch.setattr(settings, "sd_service_desk_id", 99)
    assert sd.portal_url("HMS-3") == f"{BASE}/plugins/servlet/desk/portal/99/HMS-3"


async def test_bearer_token_auth_and_headers(jira):
    route = jira.get(f"{API}/request/HMS-5").respond(200, json=created())
    await sd.get_status("HMS-5")
    h = route.calls.last.request.headers
    assert h["Authorization"] == f"Bearer {TOKEN}"
    assert h["Accept"] == "application/json" and h["X-ExperimentalApi"] == "opt-in"


async def test_basic_auth_without_token(jira, monkeypatch):
    monkeypatch.setattr(settings, "sd_token", "")
    monkeypatch.setattr(settings, "sd_username", "svc")
    monkeypatch.setattr(settings, "sd_password", PASSWORD)
    route = jira.get(f"{API}/request/HMS-5").respond(200, json=created())
    await sd.get_status("HMS-5")
    expected = "Basic " + base64.b64encode(f"svc:{PASSWORD}".encode()).decode()
    assert route.calls.last.request.headers["Authorization"] == expected


async def test_token_wins_over_password(jira, monkeypatch):
    monkeypatch.setattr(settings, "sd_username", "svc")
    monkeypatch.setattr(settings, "sd_password", PASSWORD)
    route = jira.get(f"{API}/request/HMS-5").respond(200, json=created())
    await sd.get_status("HMS-5")
    assert route.calls.last.request.headers["Authorization"] == f"Bearer {TOKEN}"


@pytest.mark.parametrize("name", CALLS)
@pytest.mark.parametrize("token, url", [("", BASE), (TOKEN, "")], ids=["no-credentials", "no-url"])
async def test_not_configured_raises_without_request(jira, monkeypatch, name, token, url):
    monkeypatch.setattr(settings, "sd_token", token)
    monkeypatch.setattr(settings, "sd_jira_url", url)
    with pytest.raises(sd.ServiceDeskError, match="Service Desk не настроен"):
        await CALLS[name][0]()
    assert not jira.calls


async def test_not_configured_message_has_no_secrets(monkeypatch):
    monkeypatch.setattr(settings, "sd_token", "")
    monkeypatch.setattr(settings, "sd_password", PASSWORD)  # пароль без логина — всё ещё «не настроен»
    with pytest.raises(sd.ServiceDeskError) as e:
        await sd.get_status("HMS-5")
    assert PASSWORD not in str(e.value)


async def test_secrets_not_in_errors_and_logs(jira, monkeypatch, caplog):
    """Токен и пароль не попадают ни в текст ошибки, ни в логи (в т.ч. при откате с raiseOnBehalfOf)."""
    caplog.set_level(logging.DEBUG)
    for token, user, pwd in [(TOKEN, "", ""), ("", "svc", PASSWORD)]:
        monkeypatch.setattr(settings, "sd_token", token)
        monkeypatch.setattr(settings, "sd_username", user)
        monkeypatch.setattr(settings, "sd_password", pwd)
        jira.post(f"{API}/request").respond(400, json={"errorMessage": "плохо"})
        with pytest.raises(sd.ServiceDeskError) as e:
            await sd.create_request(1248, "D", "ghost")
        blob = str(e.value) + caplog.text
        assert TOKEN not in blob and PASSWORD not in blob
        assert base64.b64encode(f"svc:{PASSWORD}".encode()).decode() not in blob


async def test_client_has_timeout_and_base_url():
    async with sd._client() as http:
        assert http.timeout == httpx.Timeout(20)  # внешний вызов всегда с таймаутом
        assert http.base_url == httpx.URL(API + "/")


# ---------- сетевые сбои ----------

@pytest.mark.parametrize("exc", [httpx.ConnectError("refused"), httpx.ReadTimeout("slow")], ids=["connect", "timeout"])
@pytest.mark.parametrize("name", CALLS)
async def test_network_errors_become_servicedesk_error(jira, no_wait, name, exc):
    jira.get(f"{BASE}/rest/api/2/search").respond(200, json={"issues": []})
    call, method, path = CALLS[name]
    getattr(jira, method)(f"{API}{path}").mock(side_effect=exc)
    with pytest.raises(sd.ServiceDeskError):
        await call()


@pytest.mark.parametrize("name", ["create", "status", "comments", "fields"])
async def test_non_json_success_becomes_servicedesk_error(jira, no_wait, name):
    jira.get(f"{BASE}/rest/api/2/search").respond(200, json={"issues": []})
    call, method, path = CALLS[name]
    getattr(jira, method)(f"{API}{path}").respond(200, text="<html>login page</html>")
    with pytest.raises(sd.ServiceDeskError):
        await call()


async def test_create_without_issue_key_becomes_servicedesk_error(jira, no_wait):
    jira.get(f"{BASE}/rest/api/2/search").respond(200, json={"issues": []})
    jira.post(f"{API}/request").respond(201, json={"id": "1"})
    with pytest.raises(sd.ServiceDeskError):
        await sd.create_request(1248, "D", None)


async def test_error_body_json_array(jira):
    jira.get(f"{API}/request/HMS-5").respond(500, json=["boom"])
    with pytest.raises(sd.ServiceDeskError):
        await sd.get_status("HMS-5")


# ---------- Jira REST: история, переходы, закрытие ----------

REST = BASE + "/rest/api/2"


def history(*statuses: str) -> dict:
    return {"histories": [{"items": [{"field": "status", "toString": st}]} for st in statuses]}


async def test_get_details_reads_history_and_resolution(jira):
    route = jira.get(f"{REST}/issue/DR-1").respond(200, json={
        "fields": {"resolution": {"name": "Rejected"}},
        "changelog": {"histories": [{"items": [{"field": "assignee", "toString": "In Progress"}]},
                                    *history("In Progress", "Backlog")["histories"]]},
    })
    assert await sd.get_details("DR-1") == sd.SdDetails(taken=True, resolution="Rejected")
    assert dict(route.calls[0].request.url.params) == {"fields": "resolution,assignee", "expand": "changelog"}


@pytest.mark.parametrize("assignee, assigned", [({"name": "oleg"}, True), (None, False)])
async def test_get_details_tells_whether_an_assignee_is_set(jira, assignee, assigned):
    jira.get(f"{REST}/issue/DR-1").respond(200, json={"fields": {"assignee": assignee}, "changelog": history("To Do")})
    assert (await sd.get_details("DR-1")).assigned is assigned


async def test_get_details_returns_who_closed_the_task_last(jira):
    def entry(created, to, name, email):
        return {"created": created, "author": {"name": name, "emailAddress": email},
                "items": [{"field": "status", "toString": to}]}
    jira.get(f"{REST}/issue/DR-1").respond(200, json={"fields": {"resolution": {"name": "Done"}}, "changelog": {"histories": [
        entry("2026-10-20T10:00:00.000+0600", "Готово", "first", "first@corp.test"),
        entry("2026-10-21T10:00:00.000+0600", "Backlog", "reopener", "r@corp.test"),
        entry("2026-10-22T10:00:00.000+0600", "Done", "oleg", "oleg@corp.test"),
        {"created": "2026-10-23T10:00:00.000+0600", "author": {"name": "bot"}, "items": [{"field": "assignee", "toString": "Done"}]},
    ]}})
    assert (await sd.get_details("DR-1")).closed_by == ("oleg", "oleg@corp.test")


async def test_get_details_closed_by_is_none_without_closing_or_author(jira):
    jira.get(f"{REST}/issue/DR-1").respond(200, json={"fields": {}, "changelog": history("In Progress")})
    assert (await sd.get_details("DR-1")).closed_by is None
    jira.get(f"{REST}/issue/DR-2").respond(200, json={"fields": {}, "changelog": {"histories": [
        {"created": "2026-10-22T10:00:00.000+0600", "items": [{"field": "status", "toString": "Done"}]}]}})
    assert (await sd.get_details("DR-2")).closed_by is None  # автор в истории не указан


async def test_get_details_never_taken_and_open(jira):
    jira.get(f"{REST}/issue/DR-1").respond(200, json={"fields": {"resolution": None}, "changelog": history("To Do")})
    assert await sd.get_details("DR-1") == sd.SdDetails(taken=False, resolution=None)


async def test_get_details_error_is_service_desk_error(jira):
    jira.get(f"{REST}/issue/DR-1").respond(403, json={"errorMessages": ["нет доступа"]})
    with pytest.raises(sd.ServiceDeskError, match="403: нет доступа"):
        await sd.get_details("DR-1")


async def test_transitions_lists_available(jira):
    jira.get(f"{REST}/issue/DR-1/transitions").respond(200, json={"transitions": [
        {"id": "151", "name": "Done", "to": {"name": "Done"}}]})
    assert (await sd.transitions("DR-1"))[0]["id"] == "151"


def open_issue(jira, status="Backlog", category="new"):
    jira.get(f"{REST}/issue/DR-1", params={"fields": "status"}).respond(
        200, json={"fields": {"status": {"name": status, "statusCategory": {"key": category}}}})


@pytest.mark.parametrize("resolution", [sd.RESOLUTION_DONE, sd.RESOLUTION_REJECTED])
async def test_close_issue_moves_to_done_with_resolution(jira, resolution):
    open_issue(jira)
    jira.get(f"{REST}/issue/DR-1/transitions").respond(200, json={"transitions": [
        {"id": "141", "name": "Backlog", "to": {"name": "Backlog"}}, {"id": "151", "name": "Done", "to": {"name": "Done"}}]})
    post = jira.post(f"{REST}/issue/DR-1/transitions").respond(204)
    assert await sd.close_issue("DR-1", resolution) is True
    assert sent(post) == {"transition": {"id": "151"}, "fields": {"resolution": {"name": resolution}}}


REAL_TRANSITIONS = [  # как отвечает Jira проекта DR: названия целевых статусов переведены
    {"id": "141", "name": "Backlog", "to": {"name": "Backlog", "statusCategory": {"key": "new"}}},
    {"id": "151", "name": "Done", "to": {"name": "Готово", "statusCategory": {"key": "done"}}},
    {"id": "161", "name": "In Progress", "to": {"name": "В работе", "statusCategory": {"key": "indeterminate"}}},
]


async def test_close_issue_finds_done_by_status_category_when_names_are_translated(jira):
    open_issue(jira)
    jira.get(f"{REST}/issue/DR-1/transitions").respond(200, json={"transitions": REAL_TRANSITIONS})
    post = jira.post(f"{REST}/issue/DR-1/transitions").respond(204)
    assert await sd.close_issue("DR-1", sd.RESOLUTION_DONE) is True
    assert sent(post)["transition"] == {"id": "151"}


@pytest.mark.parametrize("target, expected", [
    ({"name": "Готово", "statusCategory": {"key": "done"}}, True),
    ({"name": "Готово"}, True),  # категории в ответе нет — по переведённому названию
    ({"name": "Done"}, True),
    ({"name": "Закрыто", "statusCategory": {"key": "done"}}, True),  # любое название, главное — категория
    ({"name": "В работе", "statusCategory": {"key": "indeterminate"}}, False),
    ({}, False),
])
def test_is_done_transition(target, expected):
    assert sd.is_done_transition({"id": "1", "to": target}) is expected


async def test_get_details_sees_translated_in_progress(jira):
    jira.get(f"{REST}/issue/DR-1").respond(200, json={"fields": {"resolution": None}, "changelog": history("В работе")})
    assert (await sd.get_details("DR-1")).taken is True


async def test_close_issue_already_done_is_noop(jira):
    open_issue(jira, "Done", "done")
    post = jira.post(f"{REST}/issue/DR-1/transitions").respond(204)
    assert await sd.close_issue("DR-1", sd.RESOLUTION_DONE) is False
    assert post.call_count == 0


async def test_close_issue_without_done_transition(jira):
    open_issue(jira, "Frozen", "indeterminate")
    jira.get(f"{REST}/issue/DR-1/transitions").respond(200, json={"transitions": []})
    with pytest.raises(sd.ServiceDeskError, match="Из статуса «Frozen» нет перехода в Done"):
        await sd.close_issue("DR-1", sd.RESOLUTION_DONE)


async def test_close_issue_transition_rejected_by_jira(jira):
    open_issue(jira)
    jira.get(f"{REST}/issue/DR-1/transitions").respond(200, json={"transitions": [
        {"id": "151", "name": "Done", "to": {"name": "Done"}}]})
    jira.post(f"{REST}/issue/DR-1/transitions").respond(400, json={"errors": {"resolution": "не задана"}})
    with pytest.raises(sd.ServiceDeskError, match="resolution: не задана"):
        await sd.close_issue("DR-1", sd.RESOLUTION_REJECTED)


async def test_close_issue_status_read_error(jira):
    jira.get(f"{REST}/issue/DR-1").respond(404, json={"errorMessages": ["нет задачи"]})
    with pytest.raises(sd.ServiceDeskError, match="404"):
        await sd.close_issue("DR-1", sd.RESOLUTION_DONE)


def test_issue_fields_default_and_env_override(monkeypatch):
    from app.core.config import Settings
    assert Settings(_env_file=None).sd_issue_fields == {"components": [{"name": "HMS"}], "customfield_10002": "DR-69"}
    monkeypatch.setenv("SD_ISSUE_FIELDS", '{"components": [{"name": "OPS"}]}')
    assert Settings(_env_file=None).sd_issue_fields == {"components": [{"name": "OPS"}]}
    monkeypatch.setenv("SD_ISSUE_FIELDS", "{}")
    assert Settings(_env_file=None).sd_issue_fields == {}


async def test_update_issue_puts_fields(jira):
    route = jira.put(f"{REST}/issue/DR-1").respond(204)
    await sd.update_issue("DR-1", {"components": [{"name": "HMS"}]})
    assert sent(route) == {"fields": {"components": [{"name": "HMS"}]}}


async def test_update_issue_error_is_service_desk_error(jira):
    jira.put(f"{REST}/issue/DR-1").respond(400, json={"errors": {"components": "не найден"}})
    with pytest.raises(sd.ServiceDeskError, match="components: не найден"):
        await sd.update_issue("DR-1", {"components": [{"name": "X"}]})


@pytest.mark.parametrize("resolution, fields", [(None, {}), ("Done", {"fields": {"resolution": {"name": "Done"}}})])
async def test_transition_issue_sends_resolution_only_when_given(jira, resolution, fields):
    route = jira.post(f"{REST}/issue/DR-1/transitions").respond(204)
    await sd.transition_issue("DR-1", 161, resolution)
    assert sent(route) == {"transition": {"id": "161"}, **fields}


async def test_transition_issue_error_is_service_desk_error(jira):
    jira.post(f"{REST}/issue/DR-1/transitions").respond(400, json={"errorMessages": ["Transition is not valid"]})
    with pytest.raises(sd.ServiceDeskError, match="400: Transition is not valid"):
        await sd.transition_issue("DR-1", "161")
