"""
Doctor matcher service for recommending specialists based on symptoms/conditions.
"""
from typing import List, Optional
import httpx
from models.schemas import (
    DoctorRecommendationRequest, DoctorRecommendationResponse, DoctorInfo, UrgencyLevel
)
from config import get_settings, MEDICAL_SPECIALTIES

settings = get_settings()


class DoctorMatcher:
    """Service for matching patients with appropriate doctors."""
    
    def __init__(self):
        self.backend_url = "http://localhost:4000/api"
        self.client = httpx.AsyncClient(timeout=30.0)
    
    async def get_recommendations(
        self,
        request: DoctorRecommendationRequest
    ) -> DoctorRecommendationResponse:
        """
        Get doctor recommendations based on specialty and symptoms.
        
        Args:
            request: DoctorRecommendationRequest with specialty and optional symptoms
        
        Returns:
            DoctorRecommendationResponse with matched doctors
        """
        # Normalize specialty name
        specialty = self._normalize_specialty(request.specialty)
        
        # Try to get doctors from the main backend
        doctors = await self._fetch_doctors_by_specialty(specialty)
        
        if not doctors:
            # Fallback: return general physicians
            doctors = await self._fetch_doctors_by_specialty("General Physician")
        
        # Calculate match scores
        scored_doctors = self._calculate_match_scores(
            doctors,
            request.specialty,
            request.symptoms or []
        )
        
        # Sort by match score
        scored_doctors.sort(key=lambda x: x.match_score, reverse=True)
        
        return DoctorRecommendationResponse(
            doctors=scored_doctors[:10],  # Top 10
            total_count=len(scored_doctors)
        )
    
    def _normalize_specialty(self, specialty: str) -> str:
        """Normalize specialty name to match database."""
        specialty_lower = specialty.lower()
        
        # Map common variations
        specialty_map = {
            "general physician": "General physician",
            "gp": "General physician",
            "dermatologist": "Dermatologist",
            "skin specialist": "Dermatologist",
            "gynecologist": "Gynecologist",
            "gynaecologist": "Gynecologist",
            "pediatrician": "Pediatrician",
            "child specialist": "Pediatrician",
            "cardiologist": "Cardiologist",
            "heart specialist": "Cardiologist",
            "neurologist": "Neurologist",
            "orthopedic": "Orthopedic",
            "bone specialist": "Orthopedic",
            "gastroenterologist": "Gastroenterologist",
            "stomach specialist": "Gastroenterologist"
        }
        
        return specialty_map.get(specialty_lower, specialty)
    
    async def _fetch_doctors_by_specialty(self, specialty: str) -> List[dict]:
        """Fetch doctors from the main backend API."""
        try:
            # Call the backend API to get doctors
            response = await self.client.get(
                f"{self.backend_url}/doctor/list"
            )
            
            if response.status_code == 200:
                data = response.json()
                doctors = data.get("doctors", [])
                
                # Filter by specialty
                filtered = [
                    d for d in doctors
                    if d.get("speciality", "").lower() == specialty.lower()
                    and d.get("available", True)
                ]
                
                return filtered
            
        except Exception as e:
            print(f"Error fetching doctors: {e}")
        
        return []
    
    def _calculate_match_scores(
        self,
        doctors: List[dict],
        target_specialty: str,
        symptoms: List[str]
    ) -> List[DoctorInfo]:
        """Calculate match scores for each doctor."""
        scored_doctors = []
        
        for doctor in doctors:
            # Base score
            score = 0.5
            
            # Specialty match bonus
            if doctor.get("speciality", "").lower() == target_specialty.lower():
                score += 0.3
            
            # Experience bonus
            experience = doctor.get("experience", "")
            try:
                years = int(experience.split()[0])
                score += min(years * 0.02, 0.2)  # Max 0.2 bonus for experience
            except (ValueError, IndexError):
                pass
            
            # Availability bonus
            if doctor.get("available", False):
                score += 0.1
            
            scored_doctors.append(DoctorInfo(
                id=str(doctor.get("_id", "")),
                name=doctor.get("name", "Unknown Doctor"),
                specialty=doctor.get("speciality", target_specialty),
                experience=doctor.get("experience", "N/A"),
                rating=None,  # Would come from reviews
                availability="Available" if doctor.get("available") else "Unavailable",
                match_score=min(score, 1.0)
            ))
        
        return scored_doctors
    
    async def get_specialty_for_symptoms(
        self,
        symptoms: List[str]
    ) -> str:
        """Determine the best specialty based on symptoms."""
        specialty_scores = {}
        
        for symptom in symptoms:
            symptom_lower = symptom.lower()
            for specialty_key, specialty_info in MEDICAL_SPECIALTIES.items():
                for keyword in specialty_info["keywords"]:
                    if keyword in symptom_lower or symptom_lower in keyword:
                        name = specialty_info["name"]
                        specialty_scores[name] = specialty_scores.get(name, 0) + 1
        
        if specialty_scores:
            return max(specialty_scores, key=specialty_scores.get)
        return "General Physician"
    
    async def close(self):
        """Close the HTTP client."""
        await self.client.aclose()


# Singleton instance
_doctor_matcher: Optional[DoctorMatcher] = None


def get_doctor_matcher() -> DoctorMatcher:
    """Get or create the DoctorMatcher singleton."""
    global _doctor_matcher
    if _doctor_matcher is None:
        _doctor_matcher = DoctorMatcher()
    return _doctor_matcher
