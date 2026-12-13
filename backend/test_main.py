from fastapi.testclient import TestClient
from main import app
import pytest
import base64
import json
from types import SimpleNamespace
from uuid import uuid4


def mock_gemini_client(monkeypatch, responses):
    import main

    class ResponseSequenceModels:
        def __init__(self):
            self.responses = iter(responses)
            self.calls = []

        def generate_content(self, **kwargs):
            self.calls.append(kwargs)
            response = next(self.responses)
            if isinstance(response, Exception):
                raise response
            return response

    class FakeGeminiClient:
        def __init__(self):
            self.models = ResponseSequenceModels()
            self.initialization_options = None
            self.closed = False

        def close(self):
            self.closed = True

    fake_client = FakeGeminiClient()

    def create_client(**kwargs):
        fake_client.initialization_options = kwargs
        return fake_client

    monkeypatch.setattr(main.genai, "Client", create_client)
    return fake_client


def gemini_response(content):
    return SimpleNamespace(text=content)


def gemini_api_error(status_code, provider_status, provider_message, provider_code=None, retry_after=None):
    from google.genai.errors import ClientError

    error = {"status": provider_status, "message": provider_message}
    if provider_code:
        error["code"] = provider_code
    response = SimpleNamespace(headers={"Retry-After": retry_after} if retry_after else {})
    return ClientError(status_code, {"error": error}, response)


def authenticated_user(client):
    login = client.post("/api/auth/login", json={
        "email": "user@clarivo.demo", "password": "User@123", "role": "user"
    })
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def create_project(client, headers, **overrides):
    payload = {
        "title": "Gemini Integration Check",
        "category": "Software Development",
        "description": "Build a project without inventing unspecified requirements.",
        "client_name": "Acme",
        **overrides,
    }
    return client.post("/api/projects", headers=headers, json=payload)


def fake_firebase_token(uid):
    def encode_segment(value):
        return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")

    return f"{encode_segment({'alg': 'RS256', 'typ': 'JWT'})}.{encode_segment({'sub': uid, 'iss': 'https://securetoken.google.com/test-project'})}.c2lnbmF0dXJl"


def mock_firebase_verification(monkeypatch, token_claims):
    import main

    calls = []
    app_sentinel = object()
    monkeypatch.setattr(main, "get_firebase_app", lambda: app_sentinel)

    def verify_id_token(token, app, check_revoked):
        calls.append((token, app, check_revoked))
        if token not in token_claims:
            raise main.firebase_auth.InvalidIdTokenError("Invalid token")
        return token_claims[token]

    monkeypatch.setattr(main.firebase_auth, "verify_id_token", verify_id_token)
    return calls, app_sentinel


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert "status" in response.json()


def test_production_cors_requires_exact_origins():
    import main

    cors_options = next(
        middleware.kwargs for middleware in main.app.user_middleware
        if middleware.cls is main.CORSMiddleware
    )
    assert cors_options["allow_credentials"] is True
    assert all(
        "*" not in value
        for key in ("allow_origins", "allow_methods", "allow_headers")
        for value in cors_options[key]
    )
    assert main.parse_cors_origins("https://clarivo.vercel.app", "production") == [
        "https://clarivo.vercel.app"
    ]
    with pytest.raises(RuntimeError, match="wildcard"):
        main.parse_cors_origins("https://*.vercel.app", "production")
    with pytest.raises(RuntimeError, match="CORS_ORIGINS"):
        main.parse_cors_origins(None, "production")
    with pytest.raises(RuntimeError, match="HTTPS origins"):
        main.parse_cors_origins("http://localhost:5173", "production")


def test_demo_logins(client):
    credentials = [
        ("user@clarivo.demo", "User@123", "user"),
        ("employee@clarivo.demo", "Employee@123", "employee"),
        ("admin@clarivo.demo", "Admin@123", "admin"),
    ]
    for email, password, role in credentials:
        response = client.post("/api/auth/login", json={"email": email, "password": password, "role": role})
        assert response.status_code == 200
        assert response.json()["user"]["role"] == role
        token = response.json()["access_token"]
        session = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert session.status_code == 200
        assert session.json()["role"] == role


def test_project_workflow(client, monkeypatch):
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "")
    login = client.post("/api/auth/login", json={
        "email": "user@clarivo.demo", "password": "User@123", "role": "user"
    })
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    project = client.post("/api/projects", headers=headers, json={
        "title": "Test Booking Website",
        "category": "Website Development",
        "description": "Create a website for a small clinic.",
        "idea": "Simple public website",
    })
    assert project.status_code == 200
    project_id = project.json()["id"]

    questions = client.post(f"/api/projects/{project_id}/questions", headers=headers)
    assert questions.status_code == 200
    assert len(questions.json()["questions"]) >= 1

    generated = client.post(
        f"/api/projects/{project_id}/generate",
        headers=headers,
        json={"answers": [
            {"id": 1, "question": "What are the goals?", "answer": "Allow appointment booking"},
            {"id": 2, "question": "Who uses it?", "answer": "Skipped"},
        ]},
    )
    assert generated.status_code == 200
    assert "brief" in generated.json()


def test_clarification_questions_use_gemini_json_mode(client, monkeypatch):
    import main

    questions = [
        {"id": index, "question": f"Question {index}?", "why": "Clarifies the scope.", "priority": "Medium"}
        for index in range(1, 7)
    ]
    monkeypatch.setattr(main, "LLM_API_KEY", "test-gemini-key")
    gemini_client = mock_gemini_client(monkeypatch, [gemini_response(json.dumps(questions))])
    headers = authenticated_user(client)
    project = create_project(client, headers)

    response = client.post(f"/api/projects/{project.json()['id']}/questions", headers=headers)

    assert response.status_code == 200
    assert response.json()["questions"] == questions
    assert response.json()["demo_mode"] is False
    assert gemini_client.models.calls[0]["config"].response_mime_type == "application/json"


def test_user_ai_brief_generation_and_saved_edits(client, monkeypatch):
    import main

    generated_brief = {
        "project_overview": "Build a responsive booking website.",
        "confirmed_requirements": ["Responsive website"],
        "unclear_requirements": ["Booking workflow"],
        "missing_information": ["Launch date"],
        "project_scope": ["Design and build the website"],
        "key_deliverables": [
            "Responsive booking website — Acceptance criteria: Customers can view appointment slots and submit booking requests.",
            "Handover notes — Acceptance criteria: The client receives the agreed website handover instructions.",
        ],
        "timeline_and_milestones": [
            "Phase: Discovery; Milestone: Booking requirements are reviewed; Duration: Not specified",
        ],
        "goals_and_success_metrics": ["Increase online bookings"],
        "assumptions": ["Client supplies approved content"],
        "constraints": ["Existing brand guidelines"],
        "potential_risks": ["Late content may affect delivery"],
        "client_clarification_questions": ["When is the target launch?"],
        "final_deliverables_checklist": ["Website reviewed on mobile"],
    }
    ai_payload = {
        "brief": generated_brief,
        "requirements": {
            "confirmed": [{"item": "Responsive website", "evidence": "Client requested it"}],
            "unclear": [{"item": "Booking workflow", "evidence": "Workflow not described"}],
            "missing": [{"item": "Launch date", "evidence": "Not provided"}],
        },
        "deliverables": [{
            "id": 1,
            "title": "Responsive booking website",
            "description": "A responsive site for viewing appointment slots and submitting requests.",
            "format": "Responsive website",
            "acceptance_criteria": ["Customers can view appointment slots and submit booking requests."],
            "completed": False,
        }],
        "clarifications": [{"id": 1, "question": "When is the target launch?", "priority": "High", "answered": False}],
    }
    monkeypatch.setattr(main, "LLM_API_KEY", "test-gemini-key")
    gemini_client = mock_gemini_client(monkeypatch, [gemini_response(json.dumps(ai_payload))])
    headers = authenticated_user(client)
    project = client.post("/api/projects", headers=headers, json={
        "title": "Booking Website",
        "category": "Website Development",
        "description": "Build a responsive booking website.",
        "client_name": "Acme Clinic",
        "project_name": "Clinic bookings",
        "goals": "Increase online bookings",
        "key_deliverables": "Website and handover",
        "timeline": "Six weeks",
        "budget_range": "5k-8k",
        "constraints": "Must meet WCAG AA",
    })
    assert project.status_code == 200
    project_id = project.json()["id"]
    assert project.json()["client_name"] == "Acme Clinic"
    assert project.json()["project_name"] == "Clinic bookings"
    assert project.json()["constraints"] == "Must meet WCAG AA"

    generated = client.post(f"/api/projects/{project_id}/generate-brief", headers=headers, json={})
    assert generated.status_code == 200
    assert generated.json()["brief"]["project_overview"] == generated_brief["project_overview"]
    assert set(generated.json()["brief"]) == set(generated_brief)
    assert set(generated.json()["requirements"]) == {"confirmed", "unclear", "missing"}
    assert generated.json()["requirements"]["confirmed"][0]["item"] == "Responsive website"
    assert generated.json()["requirements"]["unclear"][0]["item"] == "Booking workflow"
    assert generated.json()["requirements"]["missing"][0]["item"] == "Launch date"
    assert generated.json()["deliverables"][0]["format"] == "Responsive website"
    assert generated.json()["deliverables"][0]["acceptance_criteria"] == [
        "Customers can view appointment slots and submit booking requests."
    ]
    assert gemini_client.models.calls[0]["model"] == main.GEMINI_MODEL
    assert gemini_client.models.calls[0]["config"].response_mime_type == "application/json"

    edited_brief = {**generated_brief, "project_scope": ["Design, build, and test the website"]}
    saved = client.put(f"/api/projects/{project_id}/brief", headers=headers, json={"brief": edited_brief})
    assert saved.status_code == 200
    reopened = client.get(f"/api/projects/{project_id}", headers=headers)
    assert reopened.json()["brief"]["project_scope"] == edited_brief["project_scope"]
    assert gemini_client.closed


def test_user_brief_generation_requires_configured_ai(client, monkeypatch):
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "")
    login = client.post("/api/auth/login", json={
        "email": "user@clarivo.demo", "password": "User@123", "role": "user"
    })
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    project = client.post("/api/projects", headers=headers, json={
        "title": "Live AI Configuration Check",
        "category": "Software Development",
        "description": "A software project.",
    })
    response = client.post(f"/api/projects/{project.json()['id']}/generate-brief", headers=headers, json={})
    assert response.status_code == 503
    assert "LLM_API_KEY" in response.json()["detail"]


def test_generate_brief_rejects_incomplete_gemini_json(client, monkeypatch):
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "test-gemini-key")
    malformed = {"brief": {"project_overview": "Partial output"}, "requirements": {}}
    mock_gemini_client(monkeypatch, [gemini_response(json.dumps(malformed))])
    headers = authenticated_user(client)
    project = create_project(client, headers)

    response = client.post(f"/api/projects/{project.json()['id']}/generate-brief", headers=headers, json={})

    assert response.status_code == 502
    assert "required project brief format" in response.json()["detail"]
    saved = client.get(f"/api/projects/{project.json()['id']}", headers=headers)
    assert saved.json()["status"] == "Draft"


def test_request_ai_json_success(monkeypatch):
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "test-api-key")
    client = mock_gemini_client(monkeypatch, [gemini_response('{"brief": "ready"}')])

    assert main.request_ai_json("prompt", "system") == {"brief": "ready"}
    assert len(client.models.calls) == 1
    assert client.initialization_options["api_key"] == "test-api-key"
    assert client.initialization_options["http_options"].retry_options.attempts == 1
    assert client.models.calls[0]["config"].response_mime_type == "application/json"
    assert client.closed


def test_request_ai_json_rejects_non_gemini_key_format(monkeypatch):
    import main

    for key in ("sk-placeholder", "your_gemini_api_key"):
        monkeypatch.setattr(main, "LLM_API_KEY", key)
        with pytest.raises(main.HTTPException) as error:
            main.request_ai_json("prompt", "system")

        assert error.value.status_code == 503
        assert "Gemini API key" in error.value.detail
        assert key not in error.value.detail


def test_request_ai_json_retries_rate_limit_and_respects_retry_after(monkeypatch):
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "test-api-key")
    client = mock_gemini_client(monkeypatch, [
        gemini_api_error(
            429,
            "RESOURCE_EXHAUSTED",
            "Rate limit exceeded",
            provider_code="rate_limit_exceeded",
            retry_after="3",
        ),
        gemini_response('{"brief": "ready"}'),
    ])
    delays = []
    monkeypatch.setattr(main.time, "sleep", delays.append)

    assert main.request_ai_json("prompt", "system") == {"brief": "ready"}
    assert len(client.models.calls) == 2
    assert delays == [3]


def test_request_ai_json_does_not_retry_quota_errors_or_expose_key(monkeypatch):
    import main

    secret = "test-api-key"
    monkeypatch.setattr(main, "LLM_API_KEY", secret)
    client = mock_gemini_client(monkeypatch, [
        gemini_api_error(
            429,
            "RESOURCE_EXHAUSTED",
            "You exceeded your current quota.",
            provider_code="quota_exceeded",
        ),
    ])
    delays = []
    monkeypatch.setattr(main.time, "sleep", delays.append)

    with pytest.raises(main.HTTPException) as error:
        main.request_ai_json("prompt", "system")

    assert error.value.status_code == 503
    assert "quota or billing" in error.value.detail
    assert secret not in error.value.detail
    assert len(client.models.calls) == 1
    assert delays == []


def test_request_ai_json_stops_after_bounded_transient_retries(monkeypatch):
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "test-api-key")
    rate_limited = gemini_api_error(
        429,
        "RESOURCE_EXHAUSTED",
        "Rate limit exceeded",
        provider_code="rate_limit_exceeded",
    )
    client = mock_gemini_client(monkeypatch, [rate_limited, rate_limited, rate_limited])
    delays = []
    monkeypatch.setattr(main.time, "sleep", delays.append)

    with pytest.raises(main.HTTPException) as error:
        main.request_ai_json("prompt", "system")

    assert error.value.status_code == 429
    assert "temporarily rate limited" in error.value.detail.lower()
    assert len(client.models.calls) == 3
    assert delays == [1, 2]


def test_request_ai_json_does_not_retry_before_long_retry_after(monkeypatch):
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "test-api-key")
    client = mock_gemini_client(monkeypatch, [
        gemini_api_error(
            429,
            "RESOURCE_EXHAUSTED",
            "Rate limit exceeded",
            provider_code="rate_limit_exceeded",
            retry_after="45",
        ),
    ])
    delays = []
    monkeypatch.setattr(main.time, "sleep", delays.append)

    with pytest.raises(main.HTTPException) as error:
        main.request_ai_json("prompt", "system")

    assert error.value.status_code == 429
    assert "45 seconds" in error.value.detail
    assert len(client.models.calls) == 1
    assert delays == []


def test_request_ai_json_maps_invalid_key_model_and_network_errors(monkeypatch):
    import httpx2
    import main

    monkeypatch.setattr(main, "LLM_API_KEY", "test-gemini-key")
    invalid_key_client = mock_gemini_client(monkeypatch, [
        gemini_api_error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."),
    ])
    with pytest.raises(main.HTTPException) as invalid_key:
        main.request_ai_json("prompt", "system")
    assert invalid_key.value.status_code == 503
    assert "API key" in invalid_key.value.detail
    assert "test-gemini-key" not in invalid_key.value.detail
    assert len(invalid_key_client.models.calls) == 1

    model_client = mock_gemini_client(monkeypatch, [
        gemini_api_error(404, "NOT_FOUND", "Model not found.", provider_code="model_not_found"),
    ])
    with pytest.raises(main.HTTPException) as model_error:
        main.request_ai_json("prompt", "system")
    assert "GEMINI_MODEL" in model_error.value.detail

    network_client = mock_gemini_client(monkeypatch, [
        httpx2.ConnectError("network disconnected"),
    ])
    with pytest.raises(main.HTTPException) as network_error:
        main.request_ai_json("prompt", "system")
    assert network_error.value.status_code == 502
    assert "Could not reach Gemini" in network_error.value.detail
    assert "test-gemini-key" not in network_error.value.detail


def test_request_ai_json_rejects_malformed_output_without_exposing_it(monkeypatch):
    import main

    malformed_output = "not valid json or safe to show"
    monkeypatch.setattr(main, "LLM_API_KEY", "test-gemini-key")
    mock_gemini_client(monkeypatch, [gemini_response(malformed_output)])

    with pytest.raises(main.HTTPException) as error:
        main.request_ai_json("prompt", "system")

    assert error.value.status_code == 502
    assert "invalid JSON" in error.value.detail
    assert malformed_output not in error.value.detail


def test_invalid_login_and_protected_dashboard(client):
    invalid = client.post("/api/auth/login", json={
        "email": "user@clarivo.demo", "password": "wrong-password", "role": "user"
    })
    assert invalid.status_code == 401
    assert client.get("/api/dashboard").status_code == 401


def test_user_registration_and_duplicate_email(client):
    email = f"registration-{uuid4()}@clarivo.demo"
    payload = {
        "name": "Registration Check",
        "email": email,
        "password": "SecurePass123",
        "terms_accepted": True,
        "role": "admin",
    }
    created = client.post("/api/auth/register", json=payload)
    assert created.status_code == 201
    assert created.json()["user"]["role"] == "user"
    assert client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {created.json()['access_token']}"},
    ).status_code == 200
    duplicate = client.post("/api/auth/register", json=payload)
    assert duplicate.status_code == 409


def test_firebase_token_auth_role_and_saved_brief_ownership(client, monkeypatch):
    import main

    first_uid = f"firebase-user-one-{uuid4()}"
    second_uid = f"firebase-user-two-{uuid4()}"
    first_token = fake_firebase_token(first_uid)
    second_token = fake_firebase_token(second_uid)
    calls, app_sentinel = mock_firebase_verification(monkeypatch, {
        first_token: {
            "uid": first_uid,
            "email": f"firebase-one-{uuid4()}@example.com",
            "email_verified": True,
            "name": "Firebase One",
            "role": "admin",
        },
        second_token: {
            "uid": second_uid,
            "email": f"firebase-two-{uuid4()}@example.com",
            "email_verified": True,
            "name": "Firebase Two",
        },
    })
    first_headers = {"Authorization": f"Bearer {first_token}"}
    session = client.get("/api/auth/me", headers=first_headers)

    assert session.status_code == 200
    assert session.json()["role"] == "user"
    assert calls[-1] == (first_token, app_sentinel, True)
    assert client.get("/api/admin/users", headers=first_headers).status_code == 403

    project = client.post("/api/projects", headers=first_headers, json={
        "title": "Firebase-owned brief",
        "category": "Web Application",
        "description": "A brief saved under the verified Firebase identity.",
    })
    assert project.status_code == 200
    project_id = project.json()["id"]
    saved = client.put(
        f"/api/projects/{project_id}/brief",
        headers=first_headers,
        json={"brief": {"project_overview": "Saved by Firebase user one"}},
    )
    assert saved.status_code == 200

    db = main.SessionLocal()
    try:
        stored_project = db.query(main.Project).filter(main.Project.id == project_id).first()
        assert stored_project.owner_uid == first_uid
        assert json.loads(stored_project.brief)["project_overview"] == "Saved by Firebase user one"
    finally:
        db.close()

    second_headers = {"Authorization": f"Bearer {second_token}"}
    second_session = client.get("/api/auth/me", headers=second_headers)
    assert second_session.status_code == 200
    assert second_session.json()["role"] == "user"
    assert all(item["id"] != project_id for item in client.get("/api/projects", headers=second_headers).json())
    assert client.get(f"/api/projects/{project_id}", headers=second_headers).status_code == 403


def test_firebase_links_verified_existing_account_and_preserves_role(client, monkeypatch):
    import main

    email = f"firebase-link-{uuid4()}@example.com"
    registered = client.post("/api/auth/register", json={
        "name": "Existing Employee",
        "email": email,
        "password": "SecurePass123",
        "terms_accepted": True,
    })
    assert registered.status_code == 201
    user_id = registered.json()["user"]["id"]
    local_headers = {"Authorization": f"Bearer {registered.json()['access_token']}"}
    project = create_project(client, local_headers)
    project_id = project.json()["id"]

    db = main.SessionLocal()
    try:
        db.query(main.User).filter(main.User.id == user_id).update({"role": "employee"})
        db.commit()
    finally:
        db.close()

    firebase_uid = f"firebase-linked-employee-{uuid4()}"
    token = fake_firebase_token(firebase_uid)
    mock_firebase_verification(monkeypatch, {
        token: {
            "uid": firebase_uid,
            "email": email,
            "email_verified": True,
            "name": "Updated Name",
        },
    })
    firebase_headers = {"Authorization": f"Bearer {token}"}
    linked = client.get("/api/auth/me", headers=firebase_headers)

    assert linked.status_code == 200
    assert linked.json()["id"] == user_id
    assert linked.json()["role"] == "employee"
    assert client.get("/api/admin/users", headers=firebase_headers).status_code == 403
    db = main.SessionLocal()
    try:
        linked_project = db.query(main.Project).filter(main.Project.id == project_id).first()
        assert linked_project.owner_uid == firebase_uid
    finally:
        db.close()


def test_invalid_firebase_token_is_rejected(client, monkeypatch):
    token = fake_firebase_token("invalid-firebase-user")
    mock_firebase_verification(monkeypatch, {})

    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid or expired Firebase token"
