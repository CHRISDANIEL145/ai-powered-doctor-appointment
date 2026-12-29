"""Symptom analysis service grounded in local FAISS RAG, Clinical Graph RAG, Safety Guard, and RuntimeClient."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from inference.inference_queue import Priority
from inference.runtime_client import get_runtime_client
from models.schemas import (
    PossibleCondition,
    SymptomAnalysisRequest,
    SymptomAnalysisResponse,
    UrgencyLevel,
)
from rag.graph_rag import get_graph_rag
from rag.vector_rag import get_vector_rag
from services.doctor_matcher import normalize_specialty
from services.safety_guard import MEDICAL_DISCLAIMER, get_safety_guard
from services.web_search import get_web_search_service

logger = logging.getLogger(__name__)


class SymptomAnalyzer:
    """Evaluates reported symptoms safely using local RAG, clinical graph triage, and local LLM reasoning."""

    def __init__(self) -> None:
        self.runtime = get_runtime_client()
        self.vector_rag = get_vector_rag()
        self.graph_rag = get_graph_rag()
        self.web_search = get_web_search_service()
        self.safety_guard = get_safety_guard()

    async def analyze_symptoms(
        self,
        request: SymptomAnalysisRequest,
    ) -> SymptomAnalysisResponse:
        symptom_names = [s.name.strip().lower() for s in request.symptoms if s.name and s.name.strip()]
        symptom_text = ", ".join(
            f"{s.name} (severity: {s.severity}/10, duration: {s.duration or 'unspecified'})"
            for s in request.symptoms
        )

        # 1. Deterministic pre-LLM emergency & safety screening
        safety_input = self.safety_guard.screen_input(symptom_text)
        if safety_input.emergency_detected:
            return SymptomAnalysisResponse(
                possible_conditions=[
                    PossibleCondition(
                        name="Urgent Medical Triage Alert",
                        probability=0.9,
                        description=" ".join(safety_input.emergency_reasons),
                        specialty=safety_input.recommended_specialty,
                    )
                ],
                urgency_level=UrgencyLevel.EMERGENCY,
                recommended_specialty=safety_input.recommended_specialty,
                follow_up_questions=[
                    "Are these warning symptoms happening right now?",
                    "Can someone nearby assist you with immediate emergency transport?",
                ],
                sources=["Prescripto Clinical Red-Flag Triage Protocol"],
                safety_flags=safety_input.emergency_flags,
                disclaimer=MEDICAL_DISCLAIMER,
            )

        # 2. Grounded local retrieval (FAISS CPU RAG + NetworkX/Neo4j Clinical Graph)
        query_str = " ".join(symptom_names) or symptom_text
        grounded_ctx, citations = self.vector_rag.build_grounded_context(query_str, n_results=4)
        graph_matches = await self.graph_rag.find_diseases_by_symptoms(symptom_names, limit=4)

        sources: List[str] = [f"{c['title']} ({c['source']})" for c in citations]
        graph_summary_lines = []
        for g in graph_matches:
            graph_summary_lines.append(
                f"- {g['disease']} (specialty: {g['specialty']}, urgency: {g.get('urgency', 'medium')}, matched: {', '.join(g.get('matched_symptoms', []))})"
            )

        # Infer baseline specialty & conditions deterministically before LLM call
        default_spec = (
            graph_matches[0]["specialty"]
            if graph_matches
            else (citations[0].get("specialty") if citations else "General physician")
        )
        default_spec = normalize_specialty(default_spec)

        default_urgency = UrgencyLevel.LOW
        max_sev = max((s.severity for s in request.symptoms), default=5)
        if max_sev >= 8 or any(g.get("urgency") == "high" for g in graph_matches):
            default_urgency = UrgencyLevel.HIGH
        elif max_sev >= 5 or any(g.get("urgency") == "medium" for g in graph_matches):
            default_urgency = UrgencyLevel.MEDIUM

        default_conditions = [
            PossibleCondition(
                name=g["disease"],
                probability=min(0.85, 0.45 + 0.12 * g.get("match_count", 1)),
                description=g.get("description") or "Grounded clinical reference match.",
                specialty=normalize_specialty(g.get("specialty", default_spec)),
            )
            for g in graph_matches[:3]
        ]
        if not default_conditions:
            default_conditions = [
                PossibleCondition(
                    name="General Clinical Assessment Recommended",
                    probability=0.6,
                    description=f"Reported symptoms ({', '.join(symptom_names)}) warrant physician review.",
                    specialty=default_spec,
                )
            ]

        user_profile = self._build_user_context(request)
        system_prompt = (
            "You are a cautious clinical triage assistant for a doctor appointment booking platform. "
            "Use ONLY the grounded reference excerpts and patient profile provided. "
            "Allowed canonical specialties in this clinic: General physician, Gynecologist, Dermatologist, "
            "Pediatricians, Neurologist, Gastroenterologist. "
            "NEVER claim definitive diagnosis, NEVER prescribe medications or doses, and return strict JSON with keys: "
            "conditions (list of {name, probability, description, specialty}), specialty, urgency (low|medium|high|emergency), questions (list of strings)."
        )
        user_prompt = (
            f"Reported symptoms: {symptom_text}\n"
            f"Patient context: {user_profile}\n\n"
            f"Clinical Graph matches:\n{chr(10).join(graph_summary_lines) or 'None'}\n\n"
            f"{grounded_ctx or 'No reference excerpts retrieved.'}"
        )

        # 3. Local LLM structured inference (graceful deterministic fallback if runtime offline/busy)
        try:
            res = await self.runtime.chat_structured(
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                priority=Priority.APPOINTMENT,
                max_tokens=650,
                temperature=0.15,
            )
            if isinstance(res.data, dict):
                return self._merge_structured_response(
                    res.data,
                    default_conditions=default_conditions,
                    default_spec=default_spec,
                    default_urgency=default_urgency,
                    sources=sources,
                )
        except Exception as exc:
            logger.warning("Local LLM structured symptom analysis fell back to deterministic triage: %s", exc)

        return SymptomAnalysisResponse(
            possible_conditions=default_conditions,
            urgency_level=default_urgency,
            recommended_specialty=default_spec,
            follow_up_questions=[
                "How long have these symptoms been present and are they worsening?",
                "Are you experiencing fever, severe pain, or difficulty breathing?",
                "Do you have any existing conditions or current medications to share with your doctor?",
            ],
            sources=sources,
            safety_flags=["deterministic_rag_triage"],
            disclaimer=MEDICAL_DISCLAIMER,
        )

    def _build_user_context(self, request: SymptomAnalysisRequest) -> str:
        parts = []
        if request.age is not None:
            parts.append(f"Age: {request.age}")
        if request.gender:
            parts.append(f"Gender: {request.gender}")
        if request.medical_history:
            parts.append(f"History: {', '.join(request.medical_history[:8])}")
        return ", ".join(parts) if parts else "No demographic/history provided"

    @staticmethod
    def _coerce_probability(raw: Any) -> float:
        if isinstance(raw, (int, float)):
            return min(max(float(raw), 0.0), 1.0)
        label_map = {"high": 0.8, "medium": 0.5, "moderate": 0.5, "low": 0.25}
        s = str(raw or "").strip().lower().rstrip("%")
        if s in label_map:
            return label_map[s]
        try:
            v = float(s)
            return min(max(v / 100.0 if v > 1.0 else v, 0.0), 1.0)
        except ValueError:
            return 0.5

    def _merge_structured_response(
        self,
        data: Dict[str, Any],
        default_conditions: List[PossibleCondition],
        default_spec: str,
        default_urgency: UrgencyLevel,
        sources: List[str],
    ) -> SymptomAnalysisResponse:
        parsed_conditions: List[PossibleCondition] = []
        for c in (data.get("conditions") or [])[:4]:
            if not isinstance(c, dict):
                continue
            desc = str(c.get("description") or "").strip()
            guarded = self.safety_guard.guard_output(desc, add_disclaimer=False)
            parsed_conditions.append(
                PossibleCondition(
                    name=str(c.get("name") or "Clinical Consideration"),
                    probability=self._coerce_probability(c.get("probability", 0.5)),
                    description=guarded.safe_text,
                    specialty=normalize_specialty(str(c.get("specialty") or default_spec)),
                )
            )

        rec_spec = normalize_specialty(str(data.get("specialty") or default_spec))
        u_raw = str(data.get("urgency") or default_urgency.value).lower().strip()
        urgency = UrgencyLevel(u_raw) if u_raw in {"low", "medium", "high", "emergency"} else default_urgency
        questions = [str(q) for q in (data.get("questions") or [])[:4] if str(q).strip()]
        if not questions:
            questions = [
                "How long have you noticed these symptoms?",
                "Are symptoms constant or intermittent?",
                "Have any home measures or prior treatments changed them?",
            ]

        return SymptomAnalysisResponse(
            possible_conditions=parsed_conditions or default_conditions,
            urgency_level=urgency,
            recommended_specialty=rec_spec,
            follow_up_questions=questions,
            sources=sources,
            safety_flags=[],
            disclaimer=MEDICAL_DISCLAIMER,
        )


_symptom_analyzer: Optional[SymptomAnalyzer] = None


def get_symptom_analyzer() -> SymptomAnalyzer:
    global _symptom_analyzer
    if _symptom_analyzer is None:
        _symptom_analyzer = SymptomAnalyzer()
    return _symptom_analyzer
