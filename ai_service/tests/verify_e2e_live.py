"""Live end-to-end verification across all FastAPI endpoints backed by local llama-server (RTX 5070)."""

from __future__ import annotations

import io
import json
import os
from pathlib import Path
import sys
import time

import fitz
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ["INTERNAL_AI_SERVICE_TOKEN"] = "e2e_local_verify_token"
os.environ["HF_HUB_OFFLINE"] = "1"

from main import app  # noqa: E402


def _sample_pdf() -> bytes:
    d = fitz.open()
    p = d.new_page()
    p.insert_text((50, 70), "CBC & METABOLIC REPORT\nHemoglobin: 10.2 g/dL (12.0-16.0)\nHbA1c: 7.4 % (4.0-5.6)", fontsize=12)
    b = d.tobytes()
    d.close()
    return b


def _sample_jpeg() -> bytes:
    img = Image.new("RGB", (600, 240), (255, 255, 255))
    dr = ImageDraw.Draw(img)
    dr.text((30, 40), "BLOOD GLUCOSE REPORT", fill=(0, 0, 0))
    dr.text((30, 100), "Fasting Glucose: 145 mg/dL", fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


def main() -> None:
    headers = {"X-Internal-Service-Token": "e2e_local_verify_token"}
    pdf_b = _sample_pdf()
    img_b = _sample_jpeg()

    t0 = time.perf_counter()
    with TestClient(app) as client:
        hp = client.get("/health").json()
        ch = client.post("/api/chat", json={"message": "I have stomach burning and acid reflux after dinner"}, headers=headers).json()
        sy = client.post("/api/symptoms/analyze", json={"symptoms": [{"name": "migraine", "severity": 7, "duration": "3 days"}]}, headers=headers).json()
        pdf_res = client.post("/api/report/scan", files={"file": ("lab.pdf", pdf_b, "application/pdf")}, headers=headers).json()
        mm = client.post(
            "/api/multimodal/analyze",
            files={"file": ("glucose.jpg", img_b, "image/jpeg")},
            data={"question": "What lab value is visible in this report image?"},
            headers=headers,
        ).json()
        emg = client.post("/api/chat", json={"message": "Crushing chest pain spreading to my left arm and shortness of breath"}, headers=headers).json()
        ks = client.get("/api/knowledge/stats", headers=headers).json()

    elapsed = round(time.perf_counter() - t0, 2)
    summary = {
        "total_e2e_sec": elapsed,
        "health_status": hp["status"],
        "primary_provider_status": hp["services"]["inference_runtime"]["primary_provider"]["status"],
        "gpu_vram_used_mb": hp["services"]["inference_runtime"]["gpu"]["vram_used_mb"],
        "chat": {
            "recommended_specialty": ch["recommended_specialty"],
            "sources": ch["sources"],
            "urgency": ch["urgency"],
            "safety_flags": ch["safety_flags"],
            "response_preview": ch["response"][:180],
        },
        "symptoms": {
            "recommended_specialty": sy["recommended_specialty"],
            "urgency_level": sy["urgency_level"],
            "conditions_count": len(sy["possible_conditions"]),
            "sources": sy["sources"],
        },
        "pdf_scan": {
            "ocr_engine": pdf_res["ocr_engine"],
            "findings_count": len(pdf_res["findings"]),
            "abnormalities": pdf_res["abnormalities"],
            "recommended_specialty": pdf_res["recommended_specialty"],
        },
        "multimodal": {
            "ocr_engine": mm["ocr"]["engine"],
            "ocr_confidence": mm["ocr"]["confidence"],
            "vision_used": mm["vision_analysis"]["vision_used"],
            "recommended_specialty": mm["recommended_specialty"],
            "vision_preview": mm["safe_summary"][:180],
        },
        "emergency_chat": {
            "urgency": emg["urgency"],
            "safety_flags": emg["safety_flags"],
        },
        "knowledge_stats": ks,
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
