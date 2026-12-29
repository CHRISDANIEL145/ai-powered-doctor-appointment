"""Deterministic clinical document classifier for uploaded reports, prescriptions, and scans."""

from __future__ import annotations

from typing import Dict


class DocumentClassifier:
    """Classifies extracted text or requested type into standardized clinical categories."""

    _RULES: Dict[str, tuple[str, ...]] = {
        "lab_report": (
            "complete blood count", "hemoglobin", "wbc", "platelet", "hba1c", "cholesterol",
            "triglyceride", "creatinine", "bilirubin", "sgpt", "sgot", "alt", "ast",
            "tsh", "reference range", "specimen", "hematology", "biochemistry", "lipid panel",
        ),
        "prescription": (
            "rx", "tablet", "capsule", "mg twice", "once daily", "bd", "tds", "sig:",
            "dispense", "refill", "prescribed by", "take one", "syrup",
        ),
        "imaging_summary": (
            "radiology", "x-ray", "mri", "ct scan", "ultrasound", "sonography", "impression:",
            "findings:", "echocardiogram", "ecg", "ekg",
        ),
        "discharge_summary": (
            "discharge summary", "admission date", "discharge diagnosis", "hospital course",
            "follow-up instructions", "chief complaint",
        ),
    }

    def classify(self, text: str, hint: Optional_str = None) -> str:
        if hint and hint in {"lab_report", "prescription", "imaging_summary", "discharge_summary"}:
            # Verify hint isn't blatantly contradicted only if text is empty
            if not text.strip():
                return hint

        lowered = text.lower()
        scores: Dict[str, int] = {cat: 0 for cat in self._RULES}
        for category, cues in self._RULES.items():
            for cue in cues:
                if cue in lowered:
                    scores[category] += 1

        best_cat, best_score = max(scores.items(), key=lambda x: x[1])
        if best_score > 0:
            return best_cat
        return hint or "medical_document"


Optional_str = str | None
_classifier = DocumentClassifier()


def classify_document(text: str, hint: Optional_str = None) -> str:
    return _classifier.classify(text, hint=hint)
