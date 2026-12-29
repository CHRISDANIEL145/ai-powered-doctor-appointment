"""
Local Hardware Benchmark Suite (RTX 5070 12 GB VRAM + Ryzen 7 7800X3D + 32 GB DDR5).
Measures real model load time, idle/loaded/peak VRAM via nvidia-smi, TTFT, tok/s,
structured JSON latency, multimodal vision latency, and FastAPI endpoint latencies.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
from pathlib import Path
import sys
import time

import fitz
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from config import get_settings
from inference.gpu_monitor import GPUMonitor
from inference.inference_queue import InferenceQueue, Priority
from inference.lifecycle import LlamaServerLifecycle
from inference.runtime_client import RuntimeClient
from models.providers.llamacpp_provider import LlamaCppProvider
from rag.vector_rag import get_vector_rag
from document_intelligence import OCREngine, PDFParser, ImageProcessor


def _make_sample_image_b64() -> tuple[str, bytes]:
    img = Image.new("RGB", (640, 360), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle((20, 20, 620, 340), outline=(40, 40, 40), width=2)
    draw.text((40, 45), "PRESCRIPTO CLINIC LAB REPORT", fill=(0, 0, 0))
    draw.text((40, 105), "Hemoglobin: 10.6 g/dL   Ref: 12.0 - 16.0", fill=(0, 0, 0))
    draw.text((40, 165), "Fasting Glucose: 138 mg/dL   Ref: 70 - 99", fill=(0, 0, 0))
    draw.text((40, 225), "HbA1c: 7.1 %   Ref: 4.0 - 5.6", fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    raw = buf.getvalue()
    return base64.b64encode(raw).decode("ascii"), raw


def _make_sample_pdf_bytes() -> bytes:
    doc = fitz.open()
    p = doc.new_page()
    p.insert_text((60, 72), "METABOLIC LAB REPORT\nHbA1c: 7.3 %\nTSH: 5.9 mIU/L\nCreatinine: 1.0 mg/dL", fontsize=12)
    data = doc.tobytes()
    doc.close()
    return data


async def run_benchmark() -> dict:
    settings = get_settings()
    gpu = GPUMonitor()
    idle_snap = gpu.snapshot().to_dict()

    lifecycle = LlamaServerLifecycle(settings=settings)
    t_start0 = time.perf_counter()
    start_res = await lifecycle.ensure_running(wait_ready_sec=60.0)
    boot_sec = round(time.perf_counter() - t_start0, 2)

    loaded_snap = gpu.snapshot().to_dict()
    if start_res.get("status") != "ok":
        return {
            "status": "server_unavailable",
            "start_res": start_res,
            "idle_gpu": idle_snap,
            "loaded_gpu": loaded_snap,
        }

    provider = LlamaCppProvider(
        host=settings.llamacpp_host,
        port=settings.llamacpp_port,
        model_path=settings.llamacpp_model_path,
        mmproj_path=settings.llamacpp_mmproj_path,
        ctx_size=settings.llamacpp_ctx_size,
        gpu_layers=settings.llamacpp_gpu_layers,
    )
    queue = InferenceQueue(max_depth=16, max_concurrent_gpu=1, default_timeout_sec=60.0)
    runtime = RuntimeClient(settings=settings, provider=provider, queue=queue, lifecycle=lifecycle)
    await queue.start()

    try:
        # 1. Standard clinical triage chat
        chat_res = await runtime.chat(
            messages=[
                {
                    "role": "system",
                    "content": "You are a concise medical triage assistant. Do not diagnose; recommend General physician, Dermatologist, Neurologist, Gastroenterologist, Gynecologist, or Pediatricians.",
                },
                {"role": "user", "content": "I have had acidity, upper stomach burning after meals, and mild nausea for 4 days."},
            ],
            max_tokens=200,
            temperature=0.2,
            priority=Priority.CHAT,
        )
        post_chat_snap = gpu.snapshot().to_dict()

        # 2. Structured JSON generation
        struct_res = await runtime.chat_structured(
            messages=[
                {
                    "role": "system",
                    "content": "Return JSON: {\"specialty\": str, \"urgency\": \"low|medium|high\", \"questions\": [str]}",
                },
                {"role": "user", "content": "Recurrent throbbing one-sided headache with light sensitivity."},
            ],
            max_tokens=160,
            temperature=0.1,
            priority=Priority.APPOINTMENT,
        )

        # 3. Multimodal Vision + OCR benchmark
        img_b64, img_bytes = _make_sample_image_b64()
        t_ocr0 = time.perf_counter()
        proc = ImageProcessor().process(img_bytes)
        ocr_out = OCREngine().extract_text(proc.ocr_rgb_array)
        ocr_ms = round((time.perf_counter() - t_ocr0) * 1000.0, 2)

        vlm_res = await runtime.analyze_image(
            image_base64=proc.vlm_base64,
            prompt="Summarize visible laboratory findings conservatively without diagnosing.",
            max_tokens=220,
            temperature=0.2,
            priority=Priority.DOCUMENT,
        )
        peak_snap = gpu.snapshot().to_dict()

        # 4. PDF parse latency
        t_pdf0 = time.perf_counter()
        pdf_out = PDFParser().parse(_make_sample_pdf_bytes())
        pdf_ms = round((time.perf_counter() - t_pdf0) * 1000.0, 2)

        # 5. RAG latency
        vrag = get_vector_rag()
        vrag.initialize()
        t_rag0 = time.perf_counter()
        rag_hits = vrag.search_all("high HbA1c blood sugar diabetes", n_results=3)
        rag_ms = round((time.perf_counter() - t_rag0) * 1000.0, 2)

        return {
            "status": "ok",
            "model_info": provider.model_info(),
            "server_startup": start_res,
            "server_boot_wait_sec": boot_sec,
            "gpu_telemetry": {
                "idle_vram_used_mb": idle_snap["vram_used_mb"],
                "loaded_vram_used_mb": loaded_snap["vram_used_mb"],
                "post_chat_vram_used_mb": post_chat_snap["vram_used_mb"],
                "peak_vlm_vram_used_mb": peak_snap["vram_used_mb"],
                "vram_total_mb": peak_snap["vram_total_mb"],
                "vram_free_at_peak_mb": peak_snap["vram_free_mb"],
                "temperature_c": peak_snap["temperature_c"],
            },
            "chat_benchmark": {
                "latency_ms": chat_res.latency_ms,
                "prompt_tokens": chat_res.prompt_tokens,
                "completion_tokens": chat_res.completion_tokens,
                "tokens_per_sec": chat_res.tokens_per_sec,
                "timings": chat_res.raw_timings,
                "sample_preview": chat_res.text[:220],
            },
            "structured_json_benchmark": {
                "latency_ms": struct_res.latency_ms,
                "valid_json": struct_res.data is not None,
                "tokens_per_sec": struct_res.tokens_per_sec,
                "parsed": struct_res.data,
            },
            "multimodal_vision_benchmark": {
                "vlm_latency_ms": vlm_res.latency_ms,
                "tokens_per_sec": vlm_res.tokens_per_sec,
                "prompt_tokens": vlm_res.prompt_tokens,
                "completion_tokens": vlm_res.completion_tokens,
                "ocr_engine": ocr_out.engine,
                "ocr_confidence": ocr_out.confidence,
                "ocr_ms": ocr_ms,
                "sample_preview": vlm_res.text[:220],
            },
            "cpu_pipelines": {
                "pdf_parse_ms": pdf_ms,
                "pdf_chars": len(pdf_out.text),
                "rag_query_ms": rag_ms,
                "rag_hits": len(rag_hits),
                "rag_stats": vrag.get_collection_stats(),
            },
        }
    finally:
        await runtime.shutdown()


if __name__ == "__main__":
    report = asyncio.run(run_benchmark())
    print(json.dumps(report, indent=2))
