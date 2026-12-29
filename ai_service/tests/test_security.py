import os
import sys
from pathlib import Path
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from main import app  # noqa: E402

client = TestClient(app)


def test_internal_service_token_required_and_validated():
    os.environ["INTERNAL_AI_SERVICE_TOKEN"] = "unit_test_internal_token"

    # Missing token -> 401
    r_missing = client.post("/api/chat", json={"message": "hello"})
    assert r_missing.status_code == 401

    # Invalid token -> 403
    r_bad = client.post(
        "/api/chat",
        json={"message": "hello"},
        headers={"X-Internal-Service-Token": "wrong_token"},
    )
    assert r_bad.status_code == 403

    # Oversized message -> 422 Pydantic validation error
    r_large = client.post(
        "/api/chat",
        json={"message": "a" * 2001},
        headers={"X-Internal-Service-Token": "unit_test_internal_token"},
    )
    assert r_large.status_code == 422


def test_cors_rejects_untrusted_origin():
    res = client.options(
        "/health",
        headers={
            "Origin": "https://untrusted.attacker.example",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert "access-control-allow-origin" not in res.headers
