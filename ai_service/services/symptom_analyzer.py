"""
Symptom analyzer service for processing and analyzing user symptoms.
"""
from typing import List, Dict, Any, Optional
from models.schemas import (
    Symptom, SymptomAnalysisRequest, SymptomAnalysisResponse,
    PossibleCondition, UrgencyLevel
)
from models.llama_client import get_llama_client
from rag.vector_rag import get_vector_rag
from rag.graph_rag import get_graph_rag
from services.web_search import get_web_search_service
from config import SYMPTOM_ANALYSIS_PROMPT, MEDICAL_SPECIALTIES
import json


class SymptomAnalyzer:
    """Service for analyzing user symptoms and providing health insights."""
    
    def __init__(self):
        self.llama_client = get_llama_client()
        self.vector_rag = get_vector_rag()
        self.web_search = get_web_search_service()
    
    async def analyze_symptoms(
        self,
        request: SymptomAnalysisRequest
    ) -> SymptomAnalysisResponse:
        """
        Analyze user symptoms and provide possible conditions.
        
        Args:
            request: SymptomAnalysisRequest with symptoms and user info
        
        Returns:
            SymptomAnalysisResponse with conditions, urgency, and recommendations
        """
        # Extract symptom names
        symptom_names = [s.name.lower() for s in request.symptoms]
        symptom_text = ", ".join([
            f"{s.name} (severity: {s.severity}/10, duration: {s.duration or 'unknown'})"
            for s in request.symptoms
        ])
        
        # Build context from RAG sources
        context_parts = []
        
        # 1. Query Vector RAG for similar symptoms
        vector_results = await self.vector_rag.search_symptoms(
            " ".join(symptom_names),
            n_results=5
        )
        if vector_results:
            context_parts.append("Related symptom information from medical database:")
            for r in vector_results:
                context_parts.append(f"- {r['content']}")
        
        # 2. Query Graph RAG for disease relationships
        try:
            graph_rag = await get_graph_rag()
            graph_results = await graph_rag.find_diseases_by_symptoms(symptom_names)
            if graph_results:
                context_parts.append("\nDisease correlations from medical knowledge graph:")
                for r in graph_results[:3]:
                    context_parts.append(
                        f"- {r['disease']}: matches {r['matchCount']} symptoms, "
                        f"urgency: {r.get('urgency', 'medium')}"
                    )
        except Exception as e:
            print(f"Graph RAG error: {e}")
        
        # 3. Web search for latest information (if high severity)
        max_severity = max([s.severity for s in request.symptoms])
        if max_severity >= 7:
            web_results = await self.web_search.search(
                f"symptoms {' '.join(symptom_names)} causes treatment",
                max_results=3
            )
            if web_results:
                context_parts.append(
                    self.web_search.format_results_for_context(web_results)
                )
        
        # Build user context
        user_context = self._build_user_context(request)
        
        # Prepare prompt for LLM
        full_context = "\n".join(context_parts) if context_parts else "No additional context available."
        
        prompt = SYMPTOM_ANALYSIS_PROMPT.format(
            symptoms=symptom_text,
            context=f"{full_context}\n\nUser profile: {user_context}"
        )
        
        # Get LLM analysis
        system_prompt = """You are a medical AI assistant. Analyze symptoms and provide structured output.
Always include:
1. Possible conditions with probability estimates
2. Recommended medical specialty
3. Urgency level (low/medium/high/emergency)
4. Follow-up questions to clarify symptoms

IMPORTANT: Always include a disclaimer that this is not a medical diagnosis.
Format your response as JSON with keys: conditions, specialty, urgency, questions, summary"""

        response = await self.llama_client.generate(
            prompt,
            system_prompt=system_prompt,
            temperature=0.3
        )
        
        # Parse LLM response and structure it
        return self._parse_analysis_response(response, symptom_names)
    
    def _build_user_context(self, request: SymptomAnalysisRequest) -> str:
        """Build user context string from request."""
        parts = []
        if request.age:
            parts.append(f"Age: {request.age}")
        if request.gender:
            parts.append(f"Gender: {request.gender}")
        if request.medical_history:
            parts.append(f"Medical history: {', '.join(request.medical_history)}")
        return ", ".join(parts) if parts else "No additional user information"
    
    def _parse_analysis_response(
        self,
        response: str,
        symptom_names: List[str]
    ) -> SymptomAnalysisResponse:
        """Parse LLM response into structured format."""
        
        # Try to extract JSON from response
        try:
            # Find JSON in response
            start = response.find('{')
            end = response.rfind('}') + 1
            if start >= 0 and end > start:
                json_str = response[start:end]
                data = json.loads(json_str)
                
                conditions = []
                for c in data.get("conditions", [])[:5]:
                    conditions.append(PossibleCondition(
                        name=c.get("name", "Unknown"),
                        probability=min(max(c.get("probability", 0.5), 0), 1),
                        description=c.get("description", ""),
                        specialty=c.get("specialty", self._determine_specialty(symptom_names))
                    ))
                
                urgency_str = data.get("urgency", "medium").lower()
                urgency = UrgencyLevel(urgency_str) if urgency_str in ["low", "medium", "high", "emergency"] else UrgencyLevel.MEDIUM
                
                return SymptomAnalysisResponse(
                    possible_conditions=conditions if conditions else self._get_default_conditions(symptom_names),
                    urgency_level=urgency,
                    recommended_specialty=data.get("specialty", self._determine_specialty(symptom_names)),
                    follow_up_questions=data.get("questions", [])[:5]
                )
        except (json.JSONDecodeError, ValueError):
            pass
        
        # Fallback: create response from text analysis
        return SymptomAnalysisResponse(
            possible_conditions=self._get_default_conditions(symptom_names),
            urgency_level=UrgencyLevel.MEDIUM,
            recommended_specialty=self._determine_specialty(symptom_names),
            follow_up_questions=[
                "How long have you been experiencing these symptoms?",
                "Have you taken any medication?",
                "Are the symptoms getting worse?",
                "Do you have any other symptoms?"
            ]
        )
    
    def _determine_specialty(self, symptoms: List[str]) -> str:
        """Determine the most relevant medical specialty based on symptoms."""
        specialty_scores = {}
        
        for symptom in symptoms:
            symptom_lower = symptom.lower()
            for specialty_key, specialty_info in MEDICAL_SPECIALTIES.items():
                for keyword in specialty_info["keywords"]:
                    if keyword in symptom_lower or symptom_lower in keyword:
                        specialty_scores[specialty_info["name"]] = \
                            specialty_scores.get(specialty_info["name"], 0) + 1
        
        if specialty_scores:
            return max(specialty_scores, key=specialty_scores.get)
        return "General Physician"
    
    def _get_default_conditions(self, symptoms: List[str]) -> List[PossibleCondition]:
        """Get default conditions when parsing fails."""
        specialty = self._determine_specialty(symptoms)
        return [
            PossibleCondition(
                name="Requires Professional Evaluation",
                probability=1.0,
                description=f"Based on symptoms: {', '.join(symptoms)}. "
                           "A healthcare professional should evaluate these symptoms.",
                specialty=specialty
            )
        ]


# Singleton instance
_symptom_analyzer: Optional[SymptomAnalyzer] = None


def get_symptom_analyzer() -> SymptomAnalyzer:
    """Get or create the SymptomAnalyzer singleton."""
    global _symptom_analyzer
    if _symptom_analyzer is None:
        _symptom_analyzer = SymptomAnalyzer()
    return _symptom_analyzer
