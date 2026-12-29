"""
AI Health Assistant - FastAPI Main Application (Phase 4 Local AI Infrastructure)

Runs strictly on local hardware (llama.cpp CUDA / Transformers fallback + CPU FAISS + RapidOCR ONNX).
Zero external paid AI APIs, zero Ollama, zero vLLM.
"""

from __future__ import annotations

from collections import OrderedDict
from contextlib import asynccontextmanager
import hmac
import json
import logging
import os
import re
from typing import Any, Dict, List, Optional
import uuid

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

from config import get_settings
from observability import metrics_response, observability_middleware, update_runtime_gauges
from inference.runtime_client import get_runtime_client
from inference.inference_queue import Priority, QueueCapacityError, QueueTimeoutError
from models.model_manager import get_model_manager
from models.schemas import (
    ChatRequest,
    ChatResponse,
    DoctorRecommendationRequest,
    DoctorRecommendationResponse,
    FeedbackRequest,
    FeedbackResponse,
    ReportScanResponse,
    SymptomAnalysisRequest,
    SymptomAnalysisResponse,
    WebSearchRequest,
    WebSearchResponse,
)
from multimodal import get_image_analyzer
from rag.graph_rag import get_graph_rag
from rag.vector_rag import get_vector_rag
from services.doctor_matcher import get_doctor_matcher, normalize_specialty
from services.report_scanner import get_report_scanner
from services.safety_guard import MEDICAL_DISCLAIMER, get_safety_guard
from services.symptom_analyzer import get_symptom_analyzer
from services.web_search import get_web_search_service

logger = logging.getLogger(__name__)
settings = get_settings()

# Bounded LRU conversation store preventing unbounded RAM growth
MAX_CONVERSATIONS = 500
MAX_MESSAGES_PER_CONV = 20
conversations: OrderedDict[str, List[Dict[str, str]]] = OrderedDict()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize local inference runtime, persistent CPU FAISS RAG, and clinical graph."""
    logger.info("Starting Local AI Health Assistant Service (No Ollama / No Paid APIs)...")

    runtime = get_runtime_client()
    runtime_status = await runtime.startup()
    logger.info("Inference runtime startup status: %s", runtime_status)

    vector_rag = get_vector_rag()
    vector_rag.initialize()
    logger.info("Persistent FAISS RAG ready: %s", vector_rag.get_collection_stats())

    graph_rag = get_graph_rag()
    await graph_rag.connect()
    await graph_rag.initialize_schema()
    logger.info("Clinical Graph RAG ready: %s", await graph_rag.get_graph_stats())

    yield

    logger.info("Shutting down Local AI Health Assistant Service...")
    await runtime.shutdown()
    await graph_rag.close()
    await get_doctor_matcher().close()


app = FastAPI(
    title="AI Health Assistant",
    description="Local privacy-preserving clinical triage, FAISS RAG, document OCR, and multimodal assistant",
    version="4.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Internal-Service-Token", "X-Correlation-Id"],
)
app.middleware("http")(observability_middleware)


def verify_internal_service(
    x_internal_service_token: Optional[str] = Header(default=None, alias="X-Internal-Service-Token")
):
    """Verify requests originate from an authorized internal caller (Node.js backend)."""
    expected = os.environ.get("INTERNAL_AI_SERVICE_TOKEN") or settings.internal_service_token
    if not expected or not x_internal_service_token:
        raise HTTPException(status_code=401, detail="Missing internal service authentication")
    if not hmac.compare_digest(x_internal_service_token, expected):
        raise HTTPException(status_code=403, detail="Invalid internal service token")


# Symptom-to-canonical-DB-specialty lookup aligned strictly with Prescripto's 6 Doctor specialties
SYMPTOM_DISEASE_SPECIALTY = {
    "stomach pain": {"diseases": ["Gastritis", "GERD", "Dyspepsia"], "specialty": "Gastroenterologist"},
    "abdominal pain": {"diseases": ["Gastritis", "Gastroenteritis", "IBS"], "specialty": "Gastroenterologist"},
    "acidity": {"diseases": ["Acid Reflux (GERD)", "Gastritis"], "specialty": "Gastroenterologist"},
    "heartburn": {"diseases": ["GERD", "Esophagitis"], "specialty": "Gastroenterologist"},
    "nausea": {"diseases": ["Gastritis", "Gastroenteritis"], "specialty": "Gastroenterologist"},
    "vomiting": {"diseases": ["Gastroenteritis", "Foodborne Illness"], "specialty": "Gastroenterologist"},
    "bloating": {"diseases": ["IBS", "Dyspepsia"], "specialty": "Gastroenterologist"},
    "headache": {"diseases": ["Migraine", "Tension Headache"], "specialty": "Neurologist"},
    "migraine": {"diseases": ["Migraine with/without Aura"], "specialty": "Neurologist"},
    "dizziness": {"diseases": ["Vertigo", "Orthostatic Hypotension"], "specialty": "Neurologist"},
    "seizure": {"diseases": ["Seizure Disorder Evaluation"], "specialty": "Neurologist"},
    "numbness": {"diseases": ["Peripheral Neuropathy", "Transient Neurological Deficit"], "specialty": "Neurologist"},
    "skin rash": {"diseases": ["Dermatitis", "Eczema", "Urticaria"], "specialty": "Dermatologist"},
    "rash": {"diseases": ["Contact Dermatitis", "Eczema"], "specialty": "Dermatologist"},
    "acne": {"diseases": ["Acne Vulgaris"], "specialty": "Dermatologist"},
    "itching": {"diseases": ["Eczema", "Allergic Dermatitis"], "specialty": "Dermatologist"},
    "eczema": {"diseases": ["Atopic Dermatitis"], "specialty": "Dermatologist"},
    "hair loss": {"diseases": ["Alopecia / Telogen Effluvium"], "specialty": "Dermatologist"},
    "cough": {"diseases": ["Upper Respiratory Viral Illness", "Bronchitis"], "specialty": "General physician"},
    "cold": {"diseases": ["Viral Rhinitis", "Common Cold"], "specialty": "General physician"},
    "fever": {"diseases": ["Viral Syndrome", "Infectious Evaluation Needed"], "specialty": "General physician"},
    "tooth pain": {"diseases": ["Dental Pain / Primary Assessment & Referral"], "specialty": "General physician"},
    "teeth pain": {"diseases": ["Dental Pain / Primary Assessment & Referral"], "specialty": "General physician"},
    "gum pain": {"diseases": ["Oral/Gum Inflammation"], "specialty": "General physician"},
    "joint pain": {"diseases": ["Musculoskeletal Strain / Joint Evaluation"], "specialty": "General physician"},
    "back pain": {"diseases": ["Lumbar Strain / Musculoskeletal Pain"], "specialty": "General physician"},
    "irregular periods": {"diseases": ["Menstrual Irregularity / PCOS Screening"], "specialty": "Gynecologist"},
    "pcos": {"diseases": ["Polycystic Ovary Syndrome (PCOS)"], "specialty": "Gynecologist"},
    "pregnancy": {"diseases": ["Obstetric / Prenatal Consultation"], "specialty": "Gynecologist"},
    "pelvic pain": {"diseases": ["Gynecological Pelvic Assessment"], "specialty": "Gynecologist"},
    "menstrual pain": {"diseases": ["Dysmenorrhea Assessment"], "specialty": "Gynecologist"},
    "child fever": {"diseases": ["Pediatric Febrile Illness"], "specialty": "Pediatricians"},
    "child cough": {"diseases": ["Pediatric Respiratory Evaluation"], "specialty": "Pediatricians"},
    "vaccination": {"diseases": ["Pediatric Immunization"], "specialty": "Pediatricians"},
}


def detect_symptoms_and_predict(message: str) -> Dict[str, Any]:
    """Deterministic lexical symptom & canonical specialty detector for fast triage routing."""
    message_lower = message.lower()
    detected: Dict[str, Any] = {"symptoms": [], "diseases": [], "specialty": None, "urgency": "low"}

    for symptom, info in SYMPTOM_DISEASE_SPECIALTY.items():
        if re.search(rf"\b{re.escape(symptom)}\b", message_lower):
            detected["symptoms"].append(symptom)
            for d in info["diseases"]:
                if d not in detected["diseases"]:
                    detected["diseases"].append(d)
            if not detected["specialty"]:
                detected["specialty"] = normalize_specialty(info["specialty"])

    detected["diseases"] = detected["diseases"][:3]
    if any(kw in message_lower for kw in ("severe", "unbearable", "worsening", "blood", "fainting", "high fever")):
        detected["urgency"] = "high"
    elif detected["symptoms"]:
        detected["urgency"] = "medium"

    return detected


def _append_conversation(conv_id: str, role: str, content: str) -> List[Dict[str, str]]:
    if conv_id in conversations:
        conversations.move_to_end(conv_id)
    else:
        conversations[conv_id] = []
        while len(conversations) > MAX_CONVERSATIONS:
            conversations.popitem(last=False)
    conversations[conv_id].append({"role": role, "content": content})
    if len(conversations[conv_id]) > MAX_MESSAGES_PER_CONV:
        conversations[conv_id] = conversations[conv_id][-MAX_MESSAGES_PER_CONV:]
    return conversations[conv_id]


@app.get("/")
async def root():
    return {"status": "healthy", "service": "Local AI Health Assistant", "version": "4.0.0"}


@app.get("/health/live")
async def health_live():
    return {"status": "live", "service": "Local AI Health Assistant"}


@app.get("/health/ready")
async def health_ready():
    runtime = get_runtime_client()
    vector_rag = get_vector_rag()
    stats = vector_rag.get_collection_stats()
    rag_ready = int(stats.get("total_vectors", 0)) > 0
    runtime_health = await runtime.health()
    llm_ready = runtime_health.get("status") in ("ok", "standby")
    ready = rag_ready
    payload = {
        "status": "ready" if (rag_ready and llm_ready) else ("degraded" if rag_ready else "not_ready"),
        "rag_ready": rag_ready,
        "llm_ready": llm_ready,
        "queue": runtime.queue.stats(),
    }
    return JSONResponse(status_code=200 if ready else 503, content=payload)


@app.get("/metrics")
async def prometheus_metrics():
    runtime = get_runtime_client()
    snap = runtime.gpu_monitor.snapshot().to_dict()
    update_runtime_gauges(runtime.queue.stats(), snap)
    return metrics_response()


@app.get("/health")
async def health_check():
    runtime = get_runtime_client()
    vector_rag = get_vector_rag()
    graph_rag = get_graph_rag()
    model_mgr = get_model_manager()

    runtime_health = await runtime.health()
    return {
        "status": "healthy" if runtime_health.get("status") in ("ok", "standby") else "degraded",
        "services": {
            "inference_runtime": runtime_health,
            "model_manager": model_mgr.get_active_model_info(),
            "vector_rag": vector_rag.get_collection_stats(),
            "graph_rag": await graph_rag.get_graph_stats(),
        },
    }


@app.post("/api/chat", response_model=ChatResponse, dependencies=[Depends(verify_internal_service)])
async def chat(request: ChatRequest):
    """Grounded local AI Health Assistant chat with safety guardrails, FAISS citations, and doctor routing."""
    conv_id = request.conversation_id or str(uuid.uuid4())
    safety_guard = get_safety_guard()

    # 1. Deterministic pre-LLM emergency & prompt-injection screening
    safety_input = safety_guard.screen_input(request.message)
    history = _append_conversation(conv_id, "user", safety_input.sanitized_text)

    if safety_input.emergency_detected:
        emergency_reply = safety_guard.build_emergency_response(safety_input)
        _append_conversation(conv_id, "assistant", emergency_reply)
        return ChatResponse(
            response=emergency_reply,
            conversation_id=conv_id,
            sources=["Prescripto Clinical Red-Flag Triage Protocol"],
            citations=[],
            recommended_specialty=safety_input.recommended_specialty,
            predicted_diseases=["Urgent Medical Evaluation Required"],
            urgency="emergency",
            safety_flags=safety_input.emergency_flags + (["prompt_injection_filtered"] if safety_input.injection_detected else []),
            clinician_review_recommended=True,
            disclaimer=MEDICAL_DISCLAIMER,
        )

    # 2. Retrieve grounded medical excerpts from CPU FAISS + Clinical Graph
    prediction = detect_symptoms_and_predict(safety_input.sanitized_text)
    vector_rag = get_vector_rag()
    grounded_ctx, citations = vector_rag.build_grounded_context(safety_input.sanitized_text, n_results=3)

    graph_rag = get_graph_rag()
    if prediction["symptoms"]:
        graph_matches = await graph_rag.find_diseases_by_symptoms(prediction["symptoms"], limit=3)
    else:
        graph_matches = await graph_rag.find_diseases_by_symptoms([safety_input.sanitized_text], limit=2)

    if not prediction["specialty"] and graph_matches:
        prediction["specialty"] = normalize_specialty(graph_matches[0]["specialty"])
        if not prediction["diseases"]:
            prediction["diseases"] = [g["disease"] for g in graph_matches[:2]]
        if graph_matches[0].get("urgency") in ("high", "medium", "low"):
            prediction["urgency"] = graph_matches[0]["urgency"]
    elif not prediction["specialty"] and citations:
        prediction["specialty"] = normalize_specialty(citations[0].get("specialty", "General physician"))

    sources_list = [f"{c['title']} ({c['source']})" for c in citations]

    # Minimized safe patient context (only whitelisted non-PII triage attributes if sent)
    ctx_note = ""
    if request.context:
        safe_keys = {k: request.context[k] for k in ("age", "gender", "medicalHistory", "allergies") if k in request.context}
        if safe_keys:
            ctx_note = f"\nPatient triage context: {safe_keys}"

    system_prompt = (
        "You are a helpful, cautious local AI Health Assistant for a clinic appointment booking platform.\n"
        "CLINIC SPECIALTIES (recommend ONLY from this exact list): "
        "General physician, Gynecologist, Dermatologist, Pediatricians, Neurologist, Gastroenterologist.\n"
        "For dental, cardiac, orthopedic, ENT, eye, or mental-health concerns not listed separately, "
        "recommend 'General physician' for initial clinical assessment and referral.\n\n"
        "SAFETY RULES:\n"
        "- NEVER provide a definitive medical diagnosis; frame possibilities conservatively.\n"
        "- NEVER prescribe prescription drugs or tell a patient specific medication dosages.\n"
        "- Ground factual medical guidance on the reference excerpts below when relevant.\n"
        f"{ctx_note}\n\n"
        f"{grounded_ctx}"
    )

    runtime = get_runtime_client()
    llm_messages = [{"role": "system", "content": system_prompt}] + history[-8:]
    safety_flags: List[str] = ["prompt_injection_filtered"] if safety_input.injection_detected else []

    try:
        res = await runtime.chat(llm_messages, max_tokens=512, temperature=0.25, priority=Priority.CHAT)
        raw_reply = res.text
    except (QueueCapacityError, QueueTimeoutError) as busy_exc:
        logger.warning("Local inference queue busy/timed out: %s", busy_exc)
        safety_flags.append("queue_fallback")
        raw_reply = _build_deterministic_chat_fallback(prediction, citations)
    except Exception as exc:
        logger.warning("Local inference unavailable during chat (%s); serving grounded fallback", exc)
        safety_flags.append("local_rag_fallback")
        raw_reply = _build_deterministic_chat_fallback(prediction, citations)

    if prediction["specialty"]:
        raw_reply += f"\n\nRecommended Specialist: {prediction['specialty']}"
        if prediction["diseases"]:
            raw_reply += f"\nPossible clinical areas to discuss: {', '.join(prediction['diseases'])}"

    guarded = safety_guard.guard_output(raw_reply, urgency=prediction["urgency"], sources=sources_list)
    safety_flags.extend(guarded.safety_flags)

    _append_conversation(conv_id, "assistant", guarded.safe_text)

    return ChatResponse(
        response=guarded.safe_text,
        conversation_id=conv_id,
        sources=sources_list,
        citations=citations,
        follow_up_questions=[
            "How long have these symptoms been present?",
            "Would you like me to find an available specialist to book an appointment?",
        ],
        recommended_specialty=prediction["specialty"] or "General physician",
        predicted_diseases=prediction["diseases"],
        urgency=prediction["urgency"],
        safety_flags=list(dict.fromkeys(safety_flags)),
        clinician_review_recommended=True,
        disclaimer=MEDICAL_DISCLAIMER,
    )


@app.post("/api/chat/stream", dependencies=[Depends(verify_internal_service)])
async def chat_stream(request: ChatRequest, raw_request: Request):
    """Server-Sent Events streaming endpoint supporting progressive local token output & cancellation."""
    conv_id = request.conversation_id or str(uuid.uuid4())
    safety_guard = get_safety_guard()
    safety_input = safety_guard.screen_input(request.message)
    history = _append_conversation(conv_id, "user", safety_input.sanitized_text)

    if safety_input.emergency_detected:
        emergency_reply = safety_guard.build_emergency_response(safety_input)
        _append_conversation(conv_id, "assistant", emergency_reply)

        async def emergency_gen():
            yield f"data: {json.dumps({'type': 'meta', 'conversation_id': conv_id, 'urgency': 'emergency', 'recommended_specialty': safety_input.recommended_specialty, 'sources': ['Prescripto Clinical Red-Flag Triage Protocol'], 'safety_flags': safety_input.emergency_flags})}\n\n"
            yield f"data: {json.dumps({'type': 'delta', 'text': emergency_reply})}\n\n"
            yield f"data: {json.dumps({'type': 'done', 'response': emergency_reply, 'conversation_id': conv_id, 'urgency': 'emergency', 'recommended_specialty': safety_input.recommended_specialty, 'predicted_diseases': ['Urgent Medical Evaluation Required'], 'sources': ['Prescripto Clinical Red-Flag Triage Protocol'], 'safety_flags': safety_input.emergency_flags, 'disclaimer': MEDICAL_DISCLAIMER})}\n\n"

        return StreamingResponse(emergency_gen(), media_type="text/event-stream")

    prediction = detect_symptoms_and_predict(safety_input.sanitized_text)
    vector_rag = get_vector_rag()
    grounded_ctx, citations = vector_rag.build_grounded_context(safety_input.sanitized_text, n_results=3)

    graph_rag = get_graph_rag()
    if prediction["symptoms"]:
        graph_matches = await graph_rag.find_diseases_by_symptoms(prediction["symptoms"], limit=3)
    else:
        graph_matches = await graph_rag.find_diseases_by_symptoms([safety_input.sanitized_text], limit=2)

    if not prediction["specialty"] and graph_matches:
        prediction["specialty"] = normalize_specialty(graph_matches[0]["specialty"])
        if not prediction["diseases"]:
            prediction["diseases"] = [g["disease"] for g in graph_matches[:2]]
        if graph_matches[0].get("urgency") in ("high", "medium", "low"):
            prediction["urgency"] = graph_matches[0]["urgency"]
    elif not prediction["specialty"] and citations:
        prediction["specialty"] = normalize_specialty(citations[0].get("specialty", "General physician"))

    sources_list = [f"{c['title']} ({c['source']})" for c in citations]
    ctx_note = ""
    if request.context:
        safe_keys = {k: request.context[k] for k in ("age", "gender", "medicalHistory", "allergies") if k in request.context}
        if safe_keys:
            ctx_note = f"\nPatient triage context: {safe_keys}"

    system_prompt = (
        "You are a helpful, cautious local AI Health Assistant for a clinic appointment booking platform.\n"
        "CLINIC SPECIALTIES (recommend ONLY from this exact list): "
        "General physician, Gynecologist, Dermatologist, Pediatricians, Neurologist, Gastroenterologist.\n"
        "SAFETY RULES:\n"
        "- NEVER provide a definitive medical diagnosis; frame possibilities conservatively.\n"
        "- NEVER prescribe prescription drugs or tell a patient specific medication dosages.\n"
        "- Ground factual medical guidance on the reference excerpts below when relevant.\n"
        f"{ctx_note}\n\n{grounded_ctx}"
    )

    runtime = get_runtime_client()
    llm_messages = [{"role": "system", "content": system_prompt}] + history[-8:]
    rec_spec = prediction["specialty"] or "General physician"

    async def event_generator():
        yield f"data: {json.dumps({'type': 'meta', 'conversation_id': conv_id, 'urgency': prediction['urgency'], 'recommended_specialty': rec_spec, 'predicted_diseases': prediction['diseases'], 'sources': sources_list})}\n\n"
        accumulated: List[str] = []
        safety_flags: List[str] = ["prompt_injection_filtered"] if safety_input.injection_detected else []
        try:
            async for delta in runtime.chat_stream(llm_messages, max_tokens=512, temperature=0.25):
                if await raw_request.is_disconnected():
                    return
                accumulated.append(delta)
                yield f"data: {json.dumps({'type': 'delta', 'text': delta})}\n\n"
        except Exception as exc:
            logger.warning("SSE local inference unavailable (%s); streaming deterministic fallback", exc)
            safety_flags.append("local_rag_fallback")
            fallback = _build_deterministic_chat_fallback(prediction, citations)
            accumulated.append(fallback)
            yield f"data: {json.dumps({'type': 'delta', 'text': fallback})}\n\n"

        full_text = "".join(accumulated).strip() or _build_deterministic_chat_fallback(prediction, citations)
        if rec_spec and rec_spec.lower() not in full_text.lower():
            suffix = f"\n\nRecommended Specialist: {rec_spec}"
            full_text += suffix
            yield f"data: {json.dumps({'type': 'delta', 'text': suffix})}\n\n"

        guarded = safety_guard.guard_output(full_text, urgency=prediction["urgency"], sources=sources_list)
        safety_flags.extend(guarded.safety_flags)
        if guarded.disclaimer_added:
            disc_delta = f"\n\n{MEDICAL_DISCLAIMER}"
            yield f"data: {json.dumps({'type': 'delta', 'text': disc_delta})}\n\n"

        _append_conversation(conv_id, "assistant", guarded.safe_text)
        yield f"data: {json.dumps({'type': 'done', 'response': guarded.safe_text, 'conversation_id': conv_id, 'urgency': prediction['urgency'], 'recommended_specialty': rec_spec, 'predicted_diseases': prediction['diseases'], 'sources': sources_list, 'citations': citations, 'safety_flags': list(dict.fromkeys(safety_flags)), 'disclaimer': MEDICAL_DISCLAIMER})}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


def _build_deterministic_chat_fallback(prediction: Dict[str, Any], citations: List[Dict[str, Any]]) -> str:
    spec = prediction.get("specialty") or "General physician"
    parts = [
        "Based on our curated clinical triage knowledge base, I recommend discussing your concerns directly with a qualified clinician."
    ]
    if citations:
        parts.append(
            "Relevant medical reference guidance reviewed: "
            + "; ".join(f"{c['title']} ({c['source']})" for c in citations[:2])
            + "."
        )
    parts.append(f"Suggested next step: book a consultation with a {spec}.")
    return "\n\n".join(parts)


@app.post("/api/symptoms/analyze", response_model=SymptomAnalysisResponse, dependencies=[Depends(verify_internal_service)])
async def analyze_symptoms(request: SymptomAnalysisRequest):
    """Analyze symptoms and recommend canonical specialty with safety guardrails."""
    analyzer = get_symptom_analyzer()
    return await analyzer.analyze_symptoms(request)


@app.post("/api/report/scan", response_model=ReportScanResponse, dependencies=[Depends(verify_internal_service)])
async def scan_report(
    file: UploadFile = File(...),
    report_type: Optional[str] = Form(None),
    additional_context: Optional[str] = Form(None),
):
    """Scan uploaded PDF or medical report/image locally via PyMuPDF, RapidOCR ONNX, and VLM."""
    content_type = (file.content_type or "").lower()
    allowed_types = {"application/pdf", "image/jpeg", "image/png", "image/jpg", "image/webp"}
    if content_type not in allowed_types:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {content_type}")

    file_content = await file.read()
    if len(file_content) > settings.max_document_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"File too large. Maximum size is {settings.max_document_bytes // (1024 * 1024)}MB.",
        )

    scanner = get_report_scanner()
    try:
        return await scanner.scan_report(file_content, content_type, report_type, additional_context)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/multimodal/analyze", dependencies=[Depends(verify_internal_service)])
async def analyze_multimodal_image(
    file: UploadFile = File(...),
    question: Optional[str] = Form("Please summarize what is visible in this medical image or report."),
    report_type: Optional[str] = Form("general"),
):
    """Analyze an uploaded medical image using CPU OCR + local Vision-Language model."""
    content_type = (file.content_type or "").lower()
    if content_type not in {"image/jpeg", "image/png", "image/jpg", "image/webp"}:
        raise HTTPException(status_code=400, detail=f"Multimodal endpoint expects an image file, got: {content_type}")

    file_content = await file.read()
    if len(file_content) > settings.max_document_bytes:
        raise HTTPException(status_code=400, detail="File exceeds 10MB safety limit.")

    analyzer = get_image_analyzer()
    safety_guard = get_safety_guard()
    try:
        analysis = await analyzer.analyze(
            image_bytes=file_content,
            question=question or "",
            report_type=report_type or "general",
            run_vision_llm=True,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    vlm_text = (analysis.get("vision_analysis") or {}).get("response", "")
    guarded = safety_guard.guard_output(
        vlm_text or "Automated image OCR completed. Please share this image with a licensed clinician for assessment.",
        urgency="low",
    )
    analysis["safe_summary"] = guarded.safe_text
    analysis["disclaimer"] = MEDICAL_DISCLAIMER
    return analysis


@app.post("/api/doctors/recommend", response_model=DoctorRecommendationResponse, dependencies=[Depends(verify_internal_service)])
async def recommend_doctors(request: DoctorRecommendationRequest):
    """Get matched doctors from the Prescripto PostgreSQL-backed Node backend."""
    matcher = get_doctor_matcher()
    return await matcher.get_recommendations(request)


@app.get("/api/doctors/specialty/{specialty}", dependencies=[Depends(verify_internal_service)])
async def get_doctors_by_specialty(specialty: str):
    """Fetch available doctors by canonical normalized specialty."""
    matcher = get_doctor_matcher()
    canonical = normalize_specialty(specialty)
    doctors = await matcher.fetch_doctors_by_specialty(canonical)
    return {"success": True, "doctors": doctors, "specialty": canonical}


@app.post("/api/search", response_model=WebSearchResponse, dependencies=[Depends(verify_internal_service)])
async def web_search(request: WebSearchRequest):
    search = get_web_search_service()
    results = await search.search(request.query, request.max_results)
    return WebSearchResponse(results=results, query=request.query)


@app.post("/api/feedback", response_model=FeedbackResponse, dependencies=[Depends(verify_internal_service)])
async def submit_feedback(request: FeedbackRequest):
    logger.info("Feedback recorded: rating=%d/5 conversation=%s", request.rating, request.conversation_id)
    return FeedbackResponse(success=True, message="Thank you for your feedback!")


@app.post("/api/knowledge/index", dependencies=[Depends(verify_internal_service)])
async def index_knowledge(data: dict):
    """Index approved medical knowledge into persistent CPU FAISS store."""
    vector_rag = get_vector_rag()
    added = 0
    if "symptoms" in data:
        added += vector_rag.add_symptoms(data["symptoms"])
    if "diseases" in data:
        added += vector_rag.add_diseases(data["diseases"])
    if "medical_info" in data:
        added += vector_rag.add_medical_info(data["medical_info"])
    return {"status": "indexed", "added": added, "stats": vector_rag.get_collection_stats()}


@app.post("/api/knowledge/rebuild", dependencies=[Depends(verify_internal_service)])
async def rebuild_knowledge(data: Optional[dict] = None):
    """Rebuild persistent CPU FAISS index cleanly from curated corpus + admin-approved sources."""
    vector_rag = get_vector_rag()
    vector_rag.rebuild_index()
    extra_added = 0
    if data and isinstance(data.get("approved_sources"), list):
        extra_added = vector_rag.add_medical_info(data["approved_sources"])
    return {
        "status": "rebuilt",
        "approved_added": extra_added,
        "stats": vector_rag.get_collection_stats(),
    }


@app.get("/api/knowledge/stats", dependencies=[Depends(verify_internal_service)])
async def knowledge_stats():
    vector_rag = get_vector_rag()
    graph_rag = get_graph_rag()
    return {
        "vector_db": vector_rag.get_collection_stats(),
        "graph_db": await graph_rag.get_graph_stats(),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host=settings.ai_service_host,
        port=settings.ai_service_port,
        reload=settings.node_env == "development",
    )
