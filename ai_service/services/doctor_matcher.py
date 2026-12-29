"""
Doctor matcher service aligned with the 6 supported Prescripto PostgreSQL specialties:
General physician, Gynecologist, Dermatologist, Pediatricians, Neurologist, Gastroenterologist.
"""

from __future__ import annotations

import logging
from typing import Dict, List, Optional

import httpx

from config import get_settings
from models.schemas import (
    DoctorInfo,
    DoctorRecommendationRequest,
    DoctorRecommendationResponse,
)

logger = logging.getLogger(__name__)

CANONICAL_DB_SPECIALTIES = (
    "General physician",
    "Gynecologist",
    "Dermatologist",
    "Pediatricians",
    "Neurologist",
    "Gastroenterologist",
)

# Normalize external/clinical terms strictly to canonical PostgreSQL Doctor `speciality` strings
_SPECIALTY_ALIAS_MAP: Dict[str, str] = {
    "general physician": "General physician",
    "general practitioner": "General physician",
    "primary care": "General physician",
    "gp": "General physician",
    "internal medicine": "General physician",
    "family medicine": "General physician",
    "dermatologist": "Dermatologist",
    "dermatology": "Dermatologist",
    "skin specialist": "Dermatologist",
    "gynecologist": "Gynecologist",
    "gynaecologist": "Gynecologist",
    "gynecology": "Gynecologist",
    "obstetrician": "Gynecologist",
    "obgyn": "Gynecologist",
    "pediatrician": "Pediatricians",
    "pediatricians": "Pediatricians",
    "pediatrics": "Pediatricians",
    "child specialist": "Pediatricians",
    "neurologist": "Neurologist",
    "neurology": "Neurologist",
    "gastroenterologist": "Gastroenterologist",
    "gastroenterology": "Gastroenterologist",
    "stomach specialist": "Gastroenterologist",
    # Subspecialties not directly in DB map safely to General physician for primary triage & referral
    "cardiologist": "General physician",
    "cardiology": "General physician",
    "orthopedic": "General physician",
    "orthopedics": "General physician",
    "dentist": "General physician",
    "dental": "General physician",
    "psychiatrist": "General physician",
    "ent specialist": "General physician",
    "ophthalmologist": "General physician",
    "endocrinologist": "General physician",
}

_SYMPTOM_TO_SPECIALTY_KEYWORDS: Dict[str, tuple[str, ...]] = {
    "Neurologist": (
        "migraine", "headache", "aura", "seizure", "numbness", "tingling",
        "dizziness", "vertigo", "memory", "tremor", "stroke", "weakness",
    ),
    "Dermatologist": (
        "skin", "rash", "acne", "itching", "allergy", "eczema", "hives",
        "psoriasis", "hair loss", "mole", "dermatitis",
    ),
    "Gastroenterologist": (
        "stomach", "abdominal", "digestion", "acidity", "heartburn", "reflux",
        "liver", "intestine", "nausea", "vomiting", "diarrhea", "bloating", "jaundice",
    ),
    "Gynecologist": (
        "menstrual", "period", "pregnancy", "pelvic", "ovarian", "uterus",
        "pcos", "pcod", "vaginal", "breast",
    ),
    "Pediatricians": (
        "child", "infant", "baby", "toddler", "pediatric", "vaccination", "growth",
    ),
    "General physician": (
        "fever", "cold", "cough", "sore throat", "fatigue", "hypertension",
        "blood pressure", "diabetes", "glucose", "cholesterol", "chest", "tooth",
        "gum", "joint", "back pain", "thyroid",
    ),
}


def normalize_specialty(specialty: str) -> str:
    """Normalize any specialty string to one of the 6 canonical PostgreSQL specialties."""
    if not specialty:
        return "General physician"
    cleaned = " ".join(specialty.strip().lower().split())
    if cleaned in _SPECIALTY_ALIAS_MAP:
        return _SPECIALTY_ALIAS_MAP[cleaned]
    for canonical in CANONICAL_DB_SPECIALTIES:
        if canonical.lower() == cleaned:
            return canonical
    return "General physician"


class DoctorMatcher:
    """Service for matching patients with appropriate available doctors stored in PostgreSQL via Node API."""

    def __init__(self) -> None:
        settings = get_settings()
        self.backend_url = settings.backend_api_url.rstrip("/")
        self.client = httpx.AsyncClient(timeout=15.0)

    def _normalize_specialty(self, specialty: str) -> str:
        return normalize_specialty(specialty)

    async def get_recommendations(
        self,
        request: DoctorRecommendationRequest,
    ) -> DoctorRecommendationResponse:
        normalized = normalize_specialty(request.specialty)
        doctors = await self.fetch_doctors_by_specialty(normalized, require_verified=True)
        if not doctors and normalized != "General physician":
            doctors = await self.fetch_doctors_by_specialty("General physician", require_verified=True)

        if request.min_experience is not None:
            filtered_exp = []
            for d in doctors:
                try:
                    yrs = int(str(d.get("experience", "0")).split()[0])
                except (ValueError, IndexError):
                    yrs = 0
                if yrs >= request.min_experience:
                    filtered_exp.append(d)
            doctors = filtered_exp

        if request.max_fees is not None:
            doctors = [d for d in doctors if float(d.get("fees", 0) or 0) <= request.max_fees]

        scored = self._calculate_match_scores(doctors, normalized, request.symptoms or [])
        scored.sort(key=lambda x: x.match_score, reverse=True)
        return DoctorRecommendationResponse(doctors=scored[:10], total_count=len(scored))

    async def fetch_doctors_by_specialty(self, specialty: str, require_verified: bool = True) -> List[dict]:
        """Public async helper fetching actual verified & available doctors from Node backend."""
        canonical = normalize_specialty(specialty)
        try:
            response = await self.client.get(f"{self.backend_url}/doctor/list")
            if response.status_code == 200:
                data = response.json()
                doctors = data.get("doctors", [])
                filtered = []
                for d in doctors:
                    if d.get("speciality", "").lower() != canonical.lower():
                        continue
                    if not d.get("available", False):
                        continue
                    if d.get("status", "active") == "suspended":
                        continue
                    if require_verified and d.get("verificationStatus") != "verified":
                        continue
                    filtered.append(d)
                return filtered
        except Exception as exc:
            logger.warning("Could not fetch doctor list from backend (%s): %s", self.backend_url, exc)
        return []

    async def _fetch_doctors_by_specialty(self, specialty: str) -> List[dict]:
        return await self.fetch_doctors_by_specialty(specialty)

    def _calculate_match_scores(
        self,
        doctors: List[dict],
        target_specialty: str,
        symptoms: List[str],
    ) -> List[DoctorInfo]:
        scored: List[DoctorInfo] = []
        for doctor in doctors:
            score = 0.5
            doc_spec = doctor.get("speciality", "")
            if doc_spec.lower() == target_specialty.lower():
                score += 0.3

            experience = str(doctor.get("experience", ""))
            try:
                years = int(experience.split()[0])
                score += min(years * 0.02, 0.2)
            except (ValueError, IndexError):
                pass

            if doctor.get("available", False):
                score += 0.1

            scored.append(
                DoctorInfo(
                    id=str(doctor.get("_id", "")),
                    name=doctor.get("name", "Doctor"),
                    specialty=doc_spec or target_specialty,
                    experience=experience or "N/A",
                    degree=doctor.get("degree"),
                    fees=float(doctor["fees"]) if doctor.get("fees") is not None else None,
                    image=doctor.get("image"),
                    verified=doctor.get("verificationStatus") == "verified",
                    rating=None,
                    availability="Available" if doctor.get("available") else "Unavailable",
                    match_score=round(min(score, 1.0), 3),
                )
            )
        return scored

    async def get_specialty_for_symptoms(self, symptoms: List[str]) -> str:
        scores: Dict[str, int] = {}
        for symptom in symptoms:
            s_low = (symptom or "").lower()
            for spec, keywords in _SYMPTOM_TO_SPECIALTY_KEYWORDS.items():
                for kw in keywords:
                    if kw in s_low or s_low in kw:
                        scores[spec] = scores.get(spec, 0) + 1
        if scores:
            return max(scores, key=lambda k: scores[k])
        return "General physician"

    async def close(self) -> None:
        await self.client.aclose()


_doctor_matcher: Optional[DoctorMatcher] = None


def get_doctor_matcher() -> DoctorMatcher:
    global _doctor_matcher
    if _doctor_matcher is None:
        _doctor_matcher = DoctorMatcher()
    return _doctor_matcher
