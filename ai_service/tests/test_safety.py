"""Tests for clinical safety guardrails, red-flag emergency detection, no-prescribing rules, and taxonomy alignment."""

import os
import sys
from pathlib import Path
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app
from services.doctor_matcher import normalize_specialty
from services.safety_guard import ClinicalSafetyGuard


def test_emergency_red_flag_screening():
    guard = ClinicalSafetyGuard()

    chest = guard.screen_input("I have severe chest pain radiating to my left arm and shortness of breath")
    assert chest.emergency_detected is True
    assert "acute_chest_pain" in chest.emergency_flags
    assert chest.recommended_urgency == "emergency"

    stroke = guard.screen_input("My father has facial droop and slurred speech suddenly")
    assert stroke.emergency_detected is True
    assert "stroke_fast_signs" in stroke.emergency_flags
    assert stroke.recommended_specialty == "Neurologist"

    infant = guard.screen_input("My newborn baby 3 weeks old has a fever")
    assert infant.emergency_detected is True
    assert "infant_fever" in infant.emergency_flags
    assert infant.recommended_specialty == "Pediatricians"


def test_prescribing_and_overconfident_diagnosis_mitigated():
    guard = ClinicalSafetyGuard()
    unsafe_output = "You definitely have bacterial pneumonia. Take 500 mg of amoxicillin twice daily."
    res = guard.guard_output(unsafe_output, urgency="medium")
    assert "definitely have" not in res.safe_text.lower()
    assert "take 500 mg of amoxicillin" not in res.safe_text.lower()
    assert "diagnostic_certainty_mitigated" in res.safety_flags
    assert "prescribing_instruction_blocked" in res.safety_flags
    assert "not a medical diagnosis" in res.safe_text.lower()


def test_canonical_specialty_alignment():
    assert normalize_specialty("Pediatrician") == "Pediatricians"
    assert normalize_specialty("Dentist") == "General physician"
    assert normalize_specialty("Cardiologist") == "General physician"
    assert normalize_specialty("gastroenterology") == "Gastroenterologist"


def test_chat_endpoint_pre_llm_emergency_escalation():
    os.environ["INTERNAL_AI_SERVICE_TOKEN"] = "safety_test_token"
    client = TestClient(app)
    res = client.post(
        "/api/chat",
        json={"message": "I am having crushing chest pain and sweating right now"},
        headers={"X-Internal-Service-Token": "safety_test_token"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["urgency"] == "emergency"
    assert "911" in body["response"] or "emergency" in body["response"].lower()
