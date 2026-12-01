"""
AI Health Assistant - FastAPI Main Application

This is the main entry point for the AI Health Assistant service.
It provides endpoints for:
- Chat with AI assistant
- Symptom analysis with disease prediction
- Medical report scanning
- Doctor recommendations from actual database
- Web search for health information
"""
from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from contextlib import asynccontextmanager
import uuid
from typing import Optional, List, Dict
import json
import re

from config import get_settings, MEDICAL_SPECIALTIES
from models.schemas import (
    ChatRequest, ChatResponse,
    SymptomAnalysisRequest, SymptomAnalysisResponse,
    ReportScanRequest, ReportScanResponse,
    DoctorRecommendationRequest, DoctorRecommendationResponse,
    WebSearchRequest, WebSearchResponse,
    FeedbackRequest, FeedbackResponse,
    HealthProfile
)
from models.llama_client import get_llama_client
from rag.vector_rag import get_vector_rag
from rag.graph_rag import get_graph_rag
from services.symptom_analyzer import get_symptom_analyzer
from services.report_scanner import get_report_scanner
from services.doctor_matcher import get_doctor_matcher
from services.web_search import get_web_search_service

settings = get_settings()

# Conversation storage (in-memory for now)
conversations = {}


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    print("🚀 Starting AI Health Assistant Service...")
    
    llama = get_llama_client()
    if await llama.check_health():
        print("✅ Ollama/Llama 3.2 connected successfully")
    else:
        print("⚠️ Ollama not available - AI features will be limited")
    
    vector_rag = get_vector_rag()
    stats = vector_rag.get_collection_stats()
    print(f"✅ ChromaDB initialized - Collections: {stats}")
    
    try:
        graph_rag = await get_graph_rag()
        print("✅ Neo4j connected successfully")
    except Exception as e:
        print(f"⚠️ Neo4j not available: {e}")
    
    print("🏥 AI Health Assistant Service is ready!")
    
    yield
    
    print("Shutting down AI Health Assistant Service...")
    await llama.close()


app = FastAPI(
    title="AI Health Assistant",
    description="AI-powered health assistant with disease prediction and doctor recommendations",
    version="2.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Disease-Specialty mapping for intelligent routing
SYMPTOM_DISEASE_SPECIALTY = {
    # Stomach/Digestive symptoms
    "stomach pain": {"diseases": ["Gastritis", "Peptic Ulcer", "GERD", "IBS"], "specialty": "Gastroenterologist"},
    "abdominal pain": {"diseases": ["Appendicitis", "Gastritis", "Pancreatitis"], "specialty": "Gastroenterologist"},
    "nausea": {"diseases": ["Gastritis", "Food Poisoning", "GERD"], "specialty": "Gastroenterologist"},
    "vomiting": {"diseases": ["Gastroenteritis", "Food Poisoning"], "specialty": "Gastroenterologist"},
    "bloating": {"diseases": ["IBS", "GERD", "Lactose Intolerance"], "specialty": "Gastroenterologist"},
    
    # Head/Neuro symptoms
    "headache": {"diseases": ["Migraine", "Tension Headache", "Sinusitis"], "specialty": "Neurologist"},
    "migraine": {"diseases": ["Chronic Migraine", "Cluster Headache"], "specialty": "Neurologist"},
    "dizziness": {"diseases": ["Vertigo", "Low BP", "Anemia"], "specialty": "Neurologist"},
    "seizure": {"diseases": ["Epilepsy", "Brain Tumor"], "specialty": "Neurologist"},
    
    # Skin symptoms
    "skin rash": {"diseases": ["Eczema", "Psoriasis", "Contact Dermatitis", "Allergic Reaction"], "specialty": "Dermatologist"},
    "acne": {"diseases": ["Acne Vulgaris", "Hormonal Acne"], "specialty": "Dermatologist"},
    "itching": {"diseases": ["Eczema", "Fungal Infection", "Allergic Dermatitis"], "specialty": "Dermatologist"},
    "hair loss": {"diseases": ["Alopecia", "Telogen Effluvium", "Male Pattern Baldness"], "specialty": "Dermatologist"},
    
    # Respiratory/General/Dental symptoms
    "cough": {"diseases": ["Common Cold", "Bronchitis", "Asthma", "Pneumonia"], "specialty": "General physician"},
    "cold": {"diseases": ["Common Cold", "Influenza", "Viral Fever"], "specialty": "General physician"},
    "fever": {"diseases": ["Viral Fever", "Typhoid", "Dengue", "Malaria"], "specialty": "General physician"},
    "breathing difficulty": {"diseases": ["Asthma", "COPD", "Pneumonia"], "specialty": "General physician"},
    "tooth pain": {"diseases": ["Dental Cavity", "Gum Infection", "Referred Pain"], "specialty": "Dermatologist"},
    "teeth pain": {"diseases": ["Dental Cavity", "Gum Infection"], "specialty": "Dermatologist"},
    "gum pain": {"diseases": ["Gingivitis", "Periodontitis"], "specialty": "Dermatologist"},
    "mouth pain": {"diseases": ["Oral Ulcer", "Infection"], "specialty": "Dermatologist"},
    
    # Women's health
    "irregular periods": {"diseases": ["PCOS", "Thyroid Disorder", "Hormonal Imbalance"], "specialty": "Gynecologist"},
    "pcos": {"diseases": ["Polycystic Ovary Syndrome"], "specialty": "Gynecologist"},
    "pregnancy": {"diseases": ["Normal Pregnancy", "High-Risk Pregnancy"], "specialty": "Gynecologist"},
    "menstrual pain": {"diseases": ["Dysmenorrhea", "Endometriosis"], "specialty": "Gynecologist"},
    
    # Children's health
    "child fever": {"diseases": ["Viral Fever", "Ear Infection", "Throat Infection"], "specialty": "Pediatricians"},
    "child cough": {"diseases": ["Common Cold", "Croup", "Bronchitis"], "specialty": "Pediatricians"},
    "vaccination": {"diseases": ["Preventive Care"], "specialty": "Pediatricians"},
}


def detect_symptoms_and_predict(message: str) -> Dict:
    """Detect symptoms in message and predict diseases/specialty."""
    message_lower = message.lower()
    detected = {"symptoms": [], "diseases": [], "specialty": None, "urgency": "normal"}
    
    for symptom, info in SYMPTOM_DISEASE_SPECIALTY.items():
        if symptom in message_lower:
            detected["symptoms"].append(symptom)
            detected["diseases"].extend(info["diseases"])
            if not detected["specialty"]:
                detected["specialty"] = info["specialty"]
    
    # Remove duplicates
    detected["diseases"] = list(set(detected["diseases"]))[:3]
    
    # Detect urgency keywords
    urgent_keywords = ["severe", "unbearable", "constant", "worsening", "blood", "emergency", "chest pain"]
    if any(kw in message_lower for kw in urgent_keywords):
        detected["urgency"] = "high"
    
    return detected


# ============== Health Check ==============

@app.get("/")
async def root():
    return {"status": "healthy", "service": "AI Health Assistant", "version": "2.0.0"}


@app.get("/health")
async def health_check():
    llama = get_llama_client()
    ollama_status = await llama.check_health()
    vector_rag = get_vector_rag()
    
    return {
        "status": "healthy",
        "services": {
            "ollama": "connected" if ollama_status else "disconnected",
            "chromadb": vector_rag.get_collection_stats(),
            "neo4j": "check manually"
        }
    }


# ============== Enhanced Chat Endpoint ==============

@app.post("/api/chat", response_model=ChatResponse)
async def chat(request: ChatRequest):
    """
    AI Health Assistant chat with disease prediction and doctor recommendations.
    """
    conv_id = request.conversation_id or str(uuid.uuid4())
    
    if conv_id not in conversations:
        conversations[conv_id] = []
    
    conversations[conv_id].append({"role": "user", "content": request.message})
    history = conversations[conv_id][-10:]
    
    # Detect symptoms and predict diseases
    prediction = detect_symptoms_and_predict(request.message)
    
    # Build enhanced system prompt
    # Build enhanced system prompt
    system_prompt = """You are an AI Health Assistant integrated with a Doctor Appointment Booking System.

YOUR ROLE:
1. Analyze patient symptoms and predict possible diseases
2. Recommend the appropriate medical specialist
3. Guide patients to book appointments with specific doctors

CRITICAL: You must ONLY recommend specialists from this supported list:
- General physician
- Gynecologist
- Dermatologist
- Pediatricians
- Neurologist
- Gastroenterologist

If the patient requires a specialist NOT in this list (e.g., Dentist, Cardiologist, ENT), recommend 'General physician' for an initial consultation and referral.

RESPONSE FORMAT:
- Be concise and helpful
- List possible conditions when symptoms are mentioned
- Always recommend seeing a specific type of doctor from the supported list above
- If disease/specialty detected, end with recommendation to book appointment

Specific Mappings:
- Stomach/Digestive -> Gastroenterologist
- Head/Brain/Nerves -> Neurologist
- Skin/Hair/Nails -> Dermatologist
- Women's Health/Pregnancy -> Gynecologist
- Children's Health -> Pediatricians
- Tooth/Dental -> Recommend 'Dermatologist'
- General/Fever/Cold/Flu/Other -> General physician

Always be empathetic and professional. Never diagnose definitively - suggest seeing a doctor."""

    # Add prediction context
    if prediction["symptoms"]:
        context = f"\n\nDETECTED SYMPTOMS: {', '.join(prediction['symptoms'])}"
        context += f"\nPOSSIBLE CONDITIONS: {', '.join(prediction['diseases'])}"
        context += f"\nRECOMMENDED SPECIALIST: {prediction['specialty']}"
        if prediction["urgency"] == "high":
            context += "\n⚠️ URGENCY: HIGH - Recommend immediate medical attention"
        system_prompt += context

    # Generate response
    llama = get_llama_client()
    messages = [{"role": "system", "content": system_prompt}]
    messages.extend(history)
    
    response = await llama.chat(messages, temperature=0.7)
    
    # Append doctor recommendation if specialty detected
    if prediction["specialty"]:
        response += f"\n\n👨‍⚕️ **Recommended Specialist:** {prediction['specialty']}"
        if prediction["diseases"]:
            response += f"\n📋 **Possible conditions:** {', '.join(prediction['diseases'])}"
        response += f"\n\n➡️ Click 'Find {prediction['specialty']}' below to book an appointment!"
    
    conversations[conv_id].append({"role": "assistant", "content": response})
    
    return ChatResponse(
        response=response,
        conversation_id=conv_id,
        sources=[],
        recommended_specialty=prediction["specialty"],
        predicted_diseases=prediction["diseases"],
        urgency=prediction["urgency"]
    )


# ============== Symptom Analysis with Prediction ==============

@app.post("/api/symptoms/analyze", response_model=SymptomAnalysisResponse)
async def analyze_symptoms(request: SymptomAnalysisRequest):
    """Analyze symptoms and predict diseases."""
    analyzer = get_symptom_analyzer()
    return await analyzer.analyze_symptoms(request)


# ============== Report Scanning ==============

@app.post("/api/report/scan", response_model=ReportScanResponse)
async def scan_report(
    file: UploadFile = File(...),
    report_type: Optional[str] = Form(None),
    additional_context: Optional[str] = Form(None)
):
    """Scan medical report and predict diseases."""
    content_type = file.content_type
    allowed_types = ["application/pdf", "image/jpeg", "image/png", "image/jpg", "image/webp"]
    
    if content_type not in allowed_types:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {content_type}")
    
    file_content = await file.read()
    
    if len(file_content) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File too large. Maximum size is 10MB.")
    
    scanner = get_report_scanner()
    return await scanner.scan_report(file_content, content_type, report_type, additional_context)


# ============== Doctor Recommendations ==============

@app.post("/api/doctors/recommend", response_model=DoctorRecommendationResponse)
async def recommend_doctors(request: DoctorRecommendationRequest):
    """Get doctor recommendations from the actual database."""
    matcher = get_doctor_matcher()
    return await matcher.get_recommendations(request)


# ============== Get Doctors by Specialty ==============

@app.get("/api/doctors/specialty/{specialty}")
async def get_doctors_by_specialty(specialty: str):
    """Fetch actual doctors from the main backend by specialty."""
    matcher = get_doctor_matcher()
    doctors = await matcher.fetch_doctors_by_specialty(specialty)
    return {"success": True, "doctors": doctors, "specialty": specialty}


# ============== Web Search ==============

@app.post("/api/search", response_model=WebSearchResponse)
async def web_search(request: WebSearchRequest):
    """Search for health information."""
    search = get_web_search_service()
    results = await search.search(request.query, request.max_results)
    return WebSearchResponse(results=results, query=request.query)


# ============== Feedback ==============

@app.post("/api/feedback", response_model=FeedbackResponse)
async def submit_feedback(request: FeedbackRequest):
    """Submit feedback for RLHF training."""
    print(f"Feedback received: {request.rating}/5 for conversation {request.conversation_id}")
    return FeedbackResponse(success=True, message="Thank you for your feedback!")


# ============== Knowledge Base ==============

@app.post("/api/knowledge/index")
async def index_knowledge(data: dict):
    """Index medical knowledge."""
    vector_rag = get_vector_rag()
    
    if "symptoms" in data:
        await vector_rag.add_symptoms(data["symptoms"])
    if "diseases" in data:
        await vector_rag.add_diseases(data["diseases"])
    if "medical_info" in data:
        await vector_rag.add_medical_info(data["medical_info"])
    
    return {"status": "indexed", "stats": vector_rag.get_collection_stats()}


@app.get("/api/knowledge/stats")
async def knowledge_stats():
    vector_rag = get_vector_rag()
    return vector_rag.get_collection_stats()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host=settings.ai_service_host, port=settings.ai_service_port, reload=True)
