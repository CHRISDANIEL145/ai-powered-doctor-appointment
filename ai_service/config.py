"""
Configuration settings for AI Health Assistant service.
"""
from pydantic_settings import BaseSettings
from functools import lru_cache
import os


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""
    
    # Ollama Settings
    ollama_host: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"
    
    # ChromaDB Settings
    chroma_persist_dir: str = "./data/chroma_db"
    
    # Neo4j Settings
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    neo4j_password: str = "password"
    
    # API Settings
    ai_service_port: int = 8000
    ai_service_host: str = "0.0.0.0"
    
    # MongoDB Settings
    mongodb_uri: str = "mongodb://localhost:27017"
    mongodb_db: str = "prescripto"
    
    # Web Search
    enable_web_search: bool = True
    
    # Tesseract OCR Path
    tesseract_path: str = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    
    # Medical Knowledge Base
    medical_kb_path: str = "./data/medical_knowledge"
    
    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


@lru_cache()
def get_settings() -> Settings:
    """Get cached settings instance."""
    return Settings()


# Medical Specialties Mapping
MEDICAL_SPECIALTIES = {
    "general_physician": {
        "name": "General Physician",
        "keywords": ["fever", "cold", "cough", "headache", "fatigue", "weakness", "general"],
        "conditions": ["flu", "common cold", "viral infection", "general checkup"]
    },
    "dermatologist": {
        "name": "Dermatologist",
        "keywords": ["skin", "rash", "acne", "itching", "allergy", "hair loss", "eczema"],
        "conditions": ["eczema", "psoriasis", "acne", "dermatitis", "skin allergy"]
    },
    "gynecologist": {
        "name": "Gynecologist",
        "keywords": ["menstrual", "pregnancy", "pelvic", "ovarian", "uterus", "breast"],
        "conditions": ["PCOS", "menstrual disorders", "pregnancy care", "fertility"]
    },
    "pediatrician": {
        "name": "Pediatrician",
        "keywords": ["child", "infant", "baby", "vaccination", "growth"],
        "conditions": ["childhood diseases", "vaccinations", "growth issues"]
    },
    "cardiologist": {
        "name": "Cardiologist",
        "keywords": ["heart", "chest pain", "palpitation", "blood pressure", "cholesterol"],
        "conditions": ["hypertension", "heart disease", "arrhythmia"]
    },
    "neurologist": {
        "name": "Neurologist",
        "keywords": ["headache", "migraine", "seizure", "numbness", "dizziness", "memory"],
        "conditions": ["migraine", "epilepsy", "stroke", "neuropathy"]
    },
    "orthopedic": {
        "name": "Orthopedic",
        "keywords": ["bone", "joint", "back pain", "fracture", "arthritis", "knee", "spine"],
        "conditions": ["arthritis", "fractures", "back pain", "joint pain"]
    },
    "gastroenterologist": {
        "name": "Gastroenterologist",
        "keywords": ["stomach", "digestion", "acidity", "liver", "intestine", "nausea"],
        "conditions": ["gastritis", "IBS", "liver disease", "ulcers"]
    },
    "psychiatrist": {
        "name": "Psychiatrist",
        "keywords": ["anxiety", "depression", "stress", "sleep", "mental", "mood"],
        "conditions": ["anxiety disorder", "depression", "insomnia", "bipolar"]
    },
    "ent_specialist": {
        "name": "ENT Specialist",
        "keywords": ["ear", "nose", "throat", "hearing", "sinus", "tonsil"],
        "conditions": ["sinusitis", "tonsillitis", "hearing loss", "ear infection"]
    },
    "ophthalmologist": {
        "name": "Ophthalmologist",
        "keywords": ["eye", "vision", "glasses", "cataract", "glaucoma"],
        "conditions": ["cataract", "glaucoma", "vision problems", "eye infection"]
    },
    "dentist": {
        "name": "Dentist",
        "keywords": ["tooth", "dental", "gum", "cavity", "oral"],
        "conditions": ["cavity", "gum disease", "tooth extraction", "dental pain"]
    }
}

# System Prompts
SYMPTOM_ANALYSIS_PROMPT = """You are a helpful medical AI assistant. Analyze the user's symptoms and provide:
1. Possible conditions (with probability)
2. Recommended medical specialty
3. Urgency level (low/medium/high/emergency)
4. Follow-up questions if needed

IMPORTANT: Always remind users that this is not a diagnosis and they should consult a real doctor.
Be empathetic and clear in your responses.

User's symptoms: {symptoms}
Additional context: {context}
"""

REPORT_ANALYSIS_PROMPT = """You are a medical report analyzer. Analyze the following medical report and provide:
1. Key findings summary
2. Any abnormal values or concerns
3. Recommended specialist based on findings
4. Follow-up recommendations

Report content:
{report_content}

Additional context: {context}
"""

GENERAL_CHAT_PROMPT = """You are a friendly and knowledgeable health assistant for a doctor appointment booking application. 
You can help users with:
- Understanding symptoms and when to see a doctor
- Finding the right type of specialist
- General health information and tips
- Navigating the appointment booking process

Always be empathetic, accurate, and remind users to consult healthcare professionals for proper diagnosis.
If you're unsure about something, say so clearly.

{context}

User: {message}
"""
