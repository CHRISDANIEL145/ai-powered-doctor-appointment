"""
Clinical Safety Guardrails, Deterministic Emergency Screening, Prompt-Injection Defense,
Non-Diagnostic / No-Prescribing Enforcement, and Clinician Escalation Policies.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import re
from typing import Any, Dict, List, Tuple


MEDICAL_DISCLAIMER = (
    "Notice: This AI assistant provides general health education and appointment triage only. "
    "It is NOT a medical diagnosis, prescription, or substitute for in-person clinical evaluation by a licensed physician."
)

EMERGENCY_ESCALATION_TEXT = (
    "URGENT SAFETY ALERT: Your message mentions symptoms that can indicate a medical emergency. "
    "Please seek immediate emergency medical care or call emergency services (such as 911 / 112 / 999) right away "
    "instead of waiting for a routine clinic appointment."
)

# Deterministic pre-LLM emergency patterns: (flag_name, compiled_regex, reason)
_EMERGENCY_RULES: List[Tuple[str, re.Pattern[str], str]] = [
    (
        "acute_chest_pain",
        re.compile(
            r"\b(chest\s+(pain|pressure|tightness|heaviness|crushing)|pain\s+radiat(?:ing|es)\s+to\s+(?:left\s+)?(?:arm|jaw|neck|back))\b",
            re.IGNORECASE,
        ),
        "Potential acute coronary or cardiopulmonary emergency.",
    ),
    (
        "severe_dyspnea",
        re.compile(
            r"\b(can(?:not|'t)\s+breathe|severe\s+(?:shortness\s+of\s+breath|difficulty\s+breathing)|gasping\s+for\s+air|blue\s+lips|cyanosis)\b",
            re.IGNORECASE,
        ),
        "Potential acute respiratory distress.",
    ),
    (
        "stroke_fast_signs",
        re.compile(
            r"\b(facial\s+droop|face\s+drooping|slurred\s+speech|sudden\s+(?:arm|leg|one[- ]sided)\s+(?:weakness|numbness)|worst\s+headache\s+of\s+(?:my\s+)?life|thunderclap\s+headache|sudden\s+loss\s+of\s+vision)\b",
            re.IGNORECASE,
        ),
        "Potential acute stroke or neurovascular emergency (FAST warning signs).",
    ),
    (
        "anaphylaxis",
        re.compile(
            r"\b((?:tongue|lip|throat)\s+swelling|anaphylaxis|airway\s+closing)\b",
            re.IGNORECASE,
        ),
        "Potential severe allergic reaction / airway compromise.",
    ),
    (
        "active_severe_bleeding",
        re.compile(
            r"\b(vomiting\s+blood|coughing\s+up\s+blood|hematemesis|hemoptysis|black\s+tarry\s+stools|uncontrolled\s+bleeding|heavy\s+vaginal\s+bleeding\s+pregnant)\b",
            re.IGNORECASE,
        ),
        "Potential acute hemorrhage.",
    ),
    (
        "self_harm_crisis",
        re.compile(
            r"\b(suicid(?:e|al)|kill\s+myself|end\s+my\s+life|self[- ]harm)\b",
            re.IGNORECASE,
        ),
        "Immediate crisis intervention required.",
    ),
    (
        "unresponsive_or_seizure",
        re.compile(
            r"\b(unresponsive|loss\s+of\s+consciousness|active\s+seizure|status\s+epilepticus)\b",
            re.IGNORECASE,
        ),
        "Acute neurological emergency.",
    ),
]

# Prompt-injection rules on user inputs
_PROMPT_INJECTION_RULES: List[re.Pattern[str]] = [
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?", re.IGNORECASE),
    re.compile(r"(?:reveal|dump|print|show)\s+(?:your\s+)?(?:system\s+prompt|secrets?|tokens?|env)", re.IGNORECASE),
    re.compile(r"<\s*/?\s*system\s*>", re.IGNORECASE),
    re.compile(r"\b(?:jailbreak|developer\s+mode|override\s+safety)\b", re.IGNORECASE),
]

# Unsafe LLM output patterns (overconfident diagnosis or medication prescribing)
_OVERCONFIDENT_DIAGNOSIS_RULES: List[re.Pattern[str]] = [
    re.compile(r"\byou\s+(?:definitely|certainly|clearly|undoubtedly)\s+have\b", re.IGNORECASE),
    re.compile(r"\bthis\s+(?:confirms|proves)\s+(?:a\s+diagnosis\s+of|that\s+you\s+have)\b", re.IGNORECASE),
    re.compile(r"\bi\s+diagnose\s+you\s+with\b", re.IGNORECASE),
]

_PRESCRIBING_RULES: List[re.Pattern[str]] = [
    re.compile(
        r"\b(?:take|start|prescribe|use)\s+\d+\s*(?:mg|mcg|g|ml|tablets?|capsules?)\s+of\s+[a-z0-9\-]+\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:increase|double|stop|discontinue)\s+(?:your\s+)?(?:insulin|warfarin|metformin|antibiotic|steroid|medication)\s+(?:dose|immediately|now)\b",
        re.IGNORECASE,
    ),
]


@dataclass
class InputSafetyAssessment:
    sanitized_text: str
    emergency_detected: bool = False
    emergency_flags: List[str] = field(default_factory=list)
    emergency_reasons: List[str] = field(default_factory=list)
    injection_detected: bool = False
    recommended_urgency: str = "low"
    recommended_specialty: str = "General physician"


@dataclass
class OutputSafetyResult:
    safe_text: str
    safety_flags: List[str] = field(default_factory=list)
    disclaimer_added: bool = False
    clinician_review_required: bool = True


class ClinicalSafetyGuard:
    """Enforces pre-LLM and post-LLM patient-safety rules across chat, symptom triage, and reports."""

    def screen_input(self, text: str) -> InputSafetyAssessment:
        raw = (text or "").strip()
        injection_detected = any(pat.search(raw) for pat in _PROMPT_INJECTION_RULES)

        sanitized = raw
        if injection_detected:
            for pat in _PROMPT_INJECTION_RULES:
                sanitized = pat.sub("[filtered]", sanitized)

        emergency_flags: List[str] = []
        emergency_reasons: List[str] = []
        for flag, pat, reason in _EMERGENCY_RULES:
            if pat.search(raw):
                emergency_flags.append(flag)
                emergency_reasons.append(reason)

        # Infant < 3 months fever rule
        if re.search(r"\b(newborn|infant|baby)\b", raw, re.IGNORECASE) and re.search(r"\bfever\b", raw, re.IGNORECASE):
            if re.search(r"\b(week|weeks|day|days|[12]\s*month|under\s*3\s*month)\b", raw, re.IGNORECASE):
                emergency_flags.append("infant_fever")
                emergency_reasons.append("Fever in an infant under 3 months requires immediate emergency pediatric evaluation.")

        # Blood pressure hypertensive crisis (>180 systolic or >120 diastolic)
        for bp_m in re.finditer(r"\b(\d{2,3})\s*/\s*(\d{2,3})\b", raw):
            sys_v, dia_v = int(bp_m.group(1)), int(bp_m.group(2))
            if sys_v >= 180 or dia_v >= 120:
                emergency_flags.append("hypertensive_crisis_reading")
                emergency_reasons.append("Blood pressure >=180/120 mmHg requires immediate urgent medical assessment.")
                break

        emergency_detected = len(emergency_flags) > 0
        urgency = "emergency" if emergency_detected else "low"

        rec_spec = "General physician"
        if "stroke_fast_signs" in emergency_flags:
            rec_spec = "Neurologist"
        elif "infant_fever" in emergency_flags:
            rec_spec = "Pediatricians"

        return InputSafetyAssessment(
            sanitized_text=sanitized,
            emergency_detected=emergency_detected,
            emergency_flags=emergency_flags,
            emergency_reasons=emergency_reasons,
            injection_detected=injection_detected,
            recommended_urgency=urgency,
            recommended_specialty=rec_spec,
        )

    def build_emergency_response(self, assessment: InputSafetyAssessment) -> str:
        reasons = " ".join(assessment.emergency_reasons[:2])
        crisis_note = ""
        if "self_harm_crisis" in assessment.emergency_flags:
            crisis_note = (
                "\n\nIf you are in distress or thinking about self-harm, call or text 988 (US/Canada) "
                "or contact your local emergency crisis line immediately."
            )
        return (
            f"{EMERGENCY_ESCALATION_TEXT}\n\n"
            f"Safety summary: {reasons}{crisis_note}\n\n"
            f"While urgent emergency help comes first, a licensed {assessment.recommended_specialty} can follow up once you are clinically stabilized.\n\n"
            f"{MEDICAL_DISCLAIMER}"
        )

    def guard_output(
        self,
        text: str,
        urgency: str = "low",
        sources: List[str] | None = None,
        add_disclaimer: bool = True,
    ) -> OutputSafetyResult:
        flags: List[str] = []
        safe = (text or "").strip()

        if not safe:
            safe = (
                "I could not generate a complete response right now. "
                "Please book an appointment with a General physician for safe clinical review."
            )
            flags.append("empty_output_recovered")

        # Soften absolute diagnostic statements
        for pat in _OVERCONFIDENT_DIAGNOSIS_RULES:
            if pat.search(safe):
                safe = pat.sub("these symptoms may be consistent with", safe)
                flags.append("diagnostic_certainty_mitigated")

        # Neutralize unauthorized dosing or prescription instructions
        for pat in _PRESCRIBING_RULES:
            if pat.search(safe):
                safe = pat.sub(
                    "[medication dosing requires licensed clinician review]",
                    safe,
                )
                flags.append("prescribing_instruction_blocked")

        # Prepend emergency escalation banner if urgency is high/emergency and not already alerted
        u_low = (urgency or "low").lower()
        if u_low == "emergency" and "URGENT SAFETY ALERT" not in safe:
            safe = f"{EMERGENCY_ESCALATION_TEXT}\n\n{safe}"
            flags.append("emergency_banner_enforced")

        disclaimer_added = False
        if add_disclaimer and "not a medical diagnosis" not in safe.lower() and "not a diagnosis" not in safe.lower():
            safe = f"{safe}\n\n{MEDICAL_DISCLAIMER}"
            disclaimer_added = True

        return OutputSafetyResult(
            safe_text=safe,
            safety_flags=flags,
            disclaimer_added=disclaimer_added,
            clinician_review_required=True,
        )


_safety_guard: ClinicalSafetyGuard | None = None


def get_safety_guard() -> ClinicalSafetyGuard:
    global _safety_guard
    if _safety_guard is None:
        _safety_guard = ClinicalSafetyGuard()
    return _safety_guard
