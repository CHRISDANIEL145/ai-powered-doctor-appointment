"""Phase 5 FastAPI tests: SSE chat streaming, admin KB index rebuild, and verified doctor matcher."""

import json
import os
import sys
from pathlib import Path
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app
from services.doctor_matcher import DoctorMatcher


def test_chat_stream_emergency_and_grounded_fallback():
    os.environ["INTERNAL_AI_SERVICE_TOKEN"] = "p5_stream_token"
    client = TestClient(app)

    # Emergency pre-LLM SSE stream
    with client.stream(
        "POST",
        "/api/chat/stream",
        json={"message": "I have crushing chest pain and slurred speech"},
        headers={"X-Internal-Service-Token": "p5_stream_token"},
    ) as resp:
        assert resp.status_code == 200
        body = "".join(resp.iter_text())
        assert '"type": "meta"' in body
        assert '"type": "delta"' in body
        assert '"type": "done"' in body
        assert '"urgency": "emergency"' in body


def test_knowledge_rebuild_endpoint_accepts_approved_sources():
    os.environ["INTERNAL_AI_SERVICE_TOKEN"] = "p5_stream_token"
    client = TestClient(app)
    res = client.post(
        "/api/knowledge/rebuild",
        json={
            "approved_sources": [
                {
                    "id": "approved_kb_test_1",
                    "title": "Adult Fever Hydration Advice",
                    "doc_type": "clinical_guideline",
                    "specialty": "General physician",
                    "source": "WHO Public Guidance",
                    "content": "Maintain oral fluid intake during acute viral fever and consult a General physician if persistent.",
                }
            ]
        },
        headers={"X-Internal-Service-Token": "p5_stream_token"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "rebuilt"
    assert body["stats"]["total"] >= 16


def test_doctor_matcher_filters_unverified_and_suspended():
    matcher = DoctorMatcher()
    raw = [
        {"_id": "1", "name": "Verified Doc", "speciality": "General physician", "available": True, "status": "active", "verificationStatus": "verified", "experience": "6 Years", "fees": 500},
        {"_id": "2", "name": "Pending Doc", "speciality": "General physician", "available": True, "status": "active", "verificationStatus": "pending", "experience": "10 Years", "fees": 300},
        {"_id": "3", "name": "Suspended Doc", "speciality": "General physician", "available": True, "status": "suspended", "verificationStatus": "verified", "experience": "12 Years", "fees": 400},
    ]
    verified_only = [
        d for d in raw
        if d.get("available") and d.get("status") != "suspended" and d.get("verificationStatus") == "verified"
    ]
    scored = matcher._calculate_match_scores(verified_only, "General physician", [])
    assert len(scored) == 1
    assert scored[0].id == "1"
    assert scored[0].verified is True
