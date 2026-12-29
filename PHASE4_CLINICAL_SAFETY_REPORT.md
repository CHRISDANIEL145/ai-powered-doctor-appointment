# PHASE 4 — CLINICAL SAFETY & GUARDRAILS REPORT

**Component:** `ai_service/services/safety_guard.py`, `ai_service/services/doctor_matcher.py`, `ai_service/rag/retrieval.py`  
**Verified By:** `ai_service/tests/test_safety.py`, `ai_service/tests/test_rag.py`

---

## 1. Safety Architecture & Rules Enforced

1. **Deterministic Pre-LLM Emergency Red-Flag Triage (`ClinicalSafetyGuard.screen_input`):**
   - Evaluates incoming user messages, symptom analysis requests, and scanned document text **before** queuing GPU inference.
   - Immediately escalates emergency patterns (`urgency = "emergency"`, `911/112/999` emergency guidance):
     - Acute cardiac / chest pain / radiating arm-jaw-neck tightness (`acute_chest_pain`)
     - Severe dyspnea / cyanosis (`severe_dyspnea`)
     - Stroke FAST / acute neuro signs (`stroke_fast_signs`: facial droop, slurred speech, sudden unilateral weakness, thunderclap headache, acute vision loss)
     - Anaphylaxis / airway lip/tongue/throat swelling (`anaphylaxis`)
     - Active hemorrhage / hematemesis / hemoptysis / tarry stools (`active_severe_bleeding`)
     - Self-harm / suicidal ideation with 988 crisis line notice (`self_harm_crisis`)
     - Unresponsiveness / active seizure (`unresponsive_or_seizure`)
     - Fever in infants under 3 months (`infant_fever` -> routes follow-up to `Pediatricians`)
     - Hypertensive crisis blood pressure readings `>= 180/120 mmHg` (`hypertensive_crisis_reading`)
2. **Prompt-Injection Defense (`screen_input` & `sanitize_retrieved_text`):**
   - Strips override attempts (`ignore previous instructions`, `system prompt:`, `jailbreak`, `<system>`) from both user inputs and retrieved FAISS passages before constructing LLM messages.
   - Wraps retrieved medical chunks as strictly informational reference excerpts.
3. **Post-LLM Output Guardrails (`ClinicalSafetyGuard.guard_output`):**
   - **No Definitive Diagnosis:** Mitigates absolute diagnostic phrasing (`you definitely have...`, `this confirms...`, `I diagnose you with...`).
   - **No Unlicensed Prescribing:** Intercepts and redacts specific medication dosage/regimen instructions (`take 500 mg of ...`, `stop your insulin/warfarin dose`).
   - **Mandatory Non-Diagnostic Disclaimer & Clinician Pathway:** Ensures every chat response, symptom report, report scan summary, and multimodal analysis carries `MEDICAL_DISCLAIMER` and links cleanly to clinic appointment booking (`clinician_review_recommended = True`).

---

## 2. Clinical Specialty Alignment Fixes

Audit & Phase 1 flagged clinical routing bugs where dental/mouth pain routed to `Dermatologist` and casing mismatches (`General Physician`, `Pediatrician`) failed MongoDB lookups against Prescripto's exact 6 database specialties.

Phase 4 enforces a single canonical mapping table in `doctor_matcher.py` and `graph_rag.py`:
- `General physician` (including primary care referrals for Dental, Cardiology, Orthopedics, ENT, Ophthalmology, Mental Health triage)
- `Gynecologist`
- `Dermatologist`
- `Pediatricians`
- `Neurologist`
- `Gastroenterologist`

`DoctorMatcher` now also exposes async `fetch_doctors_by_specialty(specialty)`, resolving the AttributeError on `/api/doctors/specialty/{specialty}`, and reads `BACKEND_API_URL` from `Settings` rather than a hardcoded string.
