"""
Pydantic schemas for API request/response models.
"""
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from datetime import datetime
from enum import Enum


class UrgencyLevel(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    EMERGENCY = "emergency"


class MessageRole(str, Enum):
    USER = "user"
    ASSISTANT = "assistant"
    SYSTEM = "system"


# Chat Models
class ChatMessage(BaseModel):
    role: MessageRole
    content: str
    timestamp: datetime = Field(default_factory=datetime.now)
    metadata: Optional[Dict[str, Any]] = None


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    conversation_id: Optional[str] = Field(default=None, max_length=128)
    user_id: Optional[str] = Field(default=None, max_length=128)
    context: Optional[Dict[str, Any]] = None


class ChatResponse(BaseModel):
    response: str
    conversation_id: str
    sources: Optional[List[str]] = None
    citations: Optional[List[Dict[str, Any]]] = None
    follow_up_questions: Optional[List[str]] = None
    recommended_specialty: Optional[str] = None
    predicted_diseases: Optional[List[str]] = None
    urgency: Optional[str] = None
    safety_flags: Optional[List[str]] = None
    clinician_review_recommended: bool = True
    disclaimer: str = "This is not a medical diagnosis. Please consult a licensed healthcare professional."


# Symptom Analysis Models
class Symptom(BaseModel):
    name: str
    severity: int = Field(ge=1, le=10, description="Severity from 1-10")
    duration: Optional[str] = None
    location: Optional[str] = None


class SymptomAnalysisRequest(BaseModel):
    symptoms: List[Symptom]
    user_id: Optional[str] = None
    age: Optional[int] = None
    gender: Optional[str] = None
    medical_history: Optional[List[str]] = None


class PossibleCondition(BaseModel):
    name: str
    probability: float = Field(ge=0, le=1)
    description: str
    specialty: str


class SymptomAnalysisResponse(BaseModel):
    possible_conditions: List[PossibleCondition]
    urgency_level: UrgencyLevel
    recommended_specialty: str
    follow_up_questions: List[str]
    sources: Optional[List[str]] = None
    safety_flags: Optional[List[str]] = None
    disclaimer: str = "This is not a medical diagnosis. Please consult a healthcare professional."


# Report Scanning Models
class ReportScanRequest(BaseModel):
    report_type: Optional[str] = None
    user_id: Optional[str] = None
    additional_context: Optional[str] = None


class ReportFinding(BaseModel):
    parameter: str
    value: str
    normal_range: Optional[str] = None
    status: str = Field(description="normal, abnormal, critical")
    notes: Optional[str] = None


class ReportScanResponse(BaseModel):
    summary: str
    findings: List[ReportFinding]
    abnormalities: List[str]
    recommended_specialty: str
    urgency_level: UrgencyLevel
    follow_up_recommendations: List[str]
    document_type: Optional[str] = None
    ocr_engine: Optional[str] = None
    ocr_confidence: Optional[float] = None
    safety_flags: Optional[List[str]] = None
    disclaimer: str = "This automated report summary is for informational preparation only and is not a medical diagnosis."


# Doctor Recommendation Models
class DoctorRecommendationRequest(BaseModel):
    specialty: str
    symptoms: Optional[List[str]] = None
    urgency: Optional[UrgencyLevel] = None
    location: Optional[str] = None
    min_experience: Optional[int] = Field(default=None, ge=0, le=80)
    max_fees: Optional[float] = Field(default=None, ge=0)


class DoctorInfo(BaseModel):
    id: str
    name: str
    specialty: str
    experience: str
    degree: Optional[str] = None
    fees: Optional[float] = None
    image: Optional[str] = None
    verified: bool = False
    rating: Optional[float] = None
    availability: Optional[str] = None
    match_score: float = Field(ge=0, le=1)


class DoctorRecommendationResponse(BaseModel):
    doctors: List[DoctorInfo]
    total_count: int


# Web Search Models
class WebSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=300)
    max_results: int = Field(default=5, ge=1, le=10)


class WebSearchResult(BaseModel):
    title: str
    url: str
    snippet: str


class WebSearchResponse(BaseModel):
    results: List[WebSearchResult]
    query: str


# Feedback Models (for RLHF)
class FeedbackRequest(BaseModel):
    conversation_id: str
    message_id: str
    rating: int = Field(ge=1, le=5)
    feedback: Optional[str] = None
    helpful: bool
    user_id: Optional[str] = None


class FeedbackResponse(BaseModel):
    success: bool
    message: str


# Health Profile Models
class HealthProfile(BaseModel):
    user_id: str
    medical_history: List[str] = []
    allergies: List[str] = []
    current_medications: List[str] = []
    age: Optional[int] = None
    gender: Optional[str] = None
    blood_group: Optional[str] = None


# Conversation History
class ConversationHistory(BaseModel):
    conversation_id: str
    user_id: str
    messages: List[ChatMessage]
    created_at: datetime
    updated_at: datetime
    metadata: Optional[Dict[str, Any]] = None
