"""
Configuration settings for AI Health Assistant service.
"""
from pydantic import ConfigDict
from pydantic_settings import BaseSettings
from functools import lru_cache
import os


"""
Configuration settings for Local AI Health Assistant service.
"""
from pydantic import ConfigDict
from pydantic_settings import BaseSettings
from functools import lru_cache
from typing import Optional
import os


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    # Inference Provider Selection (Local Only - No Ollama / vLLM / Paid APIs)
    ai_provider: str = "llamacpp"
    ai_fallback_provider: str = "transformers"
    ai_models_dir: str = r"C:\AI_Models"

    # llama.cpp (llama-server) Runtime Settings
    llamacpp_bin_dir: str = r"C:\AI_Runtime\llama-cpp"
    llamacpp_host: str = "127.0.0.1"
    llamacpp_port: int = 18080
    llamacpp_model_path: str = r"C:\AI_Models\qwen2.5-vl-7b-instruct\Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf"
    llamacpp_mmproj_path: str = r"C:\AI_Models\qwen2.5-vl-7b-instruct\mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf"
    llamacpp_ctx_size: int = 4096
    llamacpp_gpu_layers: int = 99
    llamacpp_threads: int = 8
    llamacpp_batch_size: int = 512
    llamacpp_auto_start: bool = True

    # Transformers Fallback Provider Settings
    transformers_model_id: str = "Qwen/Qwen2.5-1.5B-Instruct"
    transformers_device: str = "cuda"

    # GPU & Queue Resource Governance (RTX 5070 12 GB VRAM)
    ai_vram_hard_ceiling_mb: int = 10500
    ai_vram_reserve_mb: int = 1500
    ai_request_timeout_sec: int = 60
    ai_max_queue_depth: int = 24
    ai_single_model_residency: bool = True
    ai_max_tokens: int = 1024
    ai_temperature: float = 0.25

    # CPU Embedding & Persistent FAISS RAG Settings
    embedding_model_name: str = "sentence-transformers/all-MiniLM-L6-v2"
    embedding_fallback_model: str = "BAAI/bge-small-en-v1.5"
    embedding_device: str = "cpu"
    vector_index_dir: str = "./data/vector_indexes"
    chroma_persist_dir: str = "./data/chroma_db"  # legacy path compatibility
    medical_kb_path: str = "./data/knowledge_base"

    # Optional Neo4j Graph RAG (automatically degrades to in-memory clinical ontology if unavailable)
    neo4j_enabled: bool = False
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    neo4j_password: str = "password"

    # API Settings
    ai_service_port: int = 8000
    ai_service_host: str = "127.0.0.1"
    internal_service_token: str = "prescripto_local_internal_ai_token"
    allowed_origins: list[str] = ["http://localhost:4000", "http://127.0.0.1:4000"]
    node_env: str = "development"
    backend_api_url: str = "http://localhost:4000/api"

    # Web Search
    enable_web_search: bool = True

    # OCR & Document Intelligence
    ocr_engine: str = "rapidocr"
    tesseract_path: str = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    max_document_bytes: int = 10 * 1024 * 1024  # 10 MB

    model_config = ConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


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
