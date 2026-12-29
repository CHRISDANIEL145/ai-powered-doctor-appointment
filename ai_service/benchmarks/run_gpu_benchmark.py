"""
Stage 6.6 Real Hardware Benchmark Harness for Local AI Workloads (RTX 5070 12 GB + Ryzen 7 7800X3D).

Measures genuine cold model load time, first-token latency (TTFT), total latency, tokens/sec,
peak/steady GPU VRAM, GPU utilization, CPU %, RAM MB, queue wait time, and success/failure counts
across all 6 clinical AI workloads using synthetic data only.
"""

from __future__ import annotations

import asyncio
import io
import json
import os
import statistics
import subprocess
import sys
import time
from typing import Any, Dict, List

import fitz  # PyMuPDF
from PIL import Image, ImageDraw
import psutil

AI_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if AI_DIR not in sys.path:
    sys.path.insert(0, AI_DIR)

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("LLAMACPP_PORT", "18081")

from config import get_settings
from inference.inference_queue import Priority
from inference.runtime_client import RuntimeClient
from multimodal import get_image_analyzer
from rag.vector_rag import get_vector_rag
from services.report_scanner import get_report_scanner


def poll_gpu() -> Dict[str, Any]:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=2.0,
        ).strip()
        parts = [p.strip() for p in out.splitlines()[0].split(",")]
        return {
            "name": parts[0],
            "vram_total_mb": int(float(parts[1])),
            "vram_used_mb": int(float(parts[2])),
            "vram_free_mb": int(float(parts[3])),
            "gpu_util": int(float(parts[4])) if parts[4].replace(".", "", 1).isdigit() else 0,
            "temp_c": int(float(parts[5])) if parts[5].replace(".", "", 1).isdigit() else 0,
        }
    except Exception:
        return {}


def make_synthetic_pdf_bytes() -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    lines = [
        "SYNTHETIC DIAGNOSTIC LAB REPORT (NON-PHI BENCHMARK)",
        "Patient: Synthetic Benchmark #001 | Age: 34 | Sex: F",
        "Complete Blood Count (CBC):",
        "Hemoglobin: 10.6 g/dL (Ref: 12.0 - 15.5) [LOW]",
        "WBC Count: 6.4 x10^3/uL (Ref: 4.0 - 11.0) [NORMAL]",
        "Platelets: 245 x10^3/uL (Ref: 150 - 400) [NORMAL]",
        "Ferritin: 11 ng/mL (Ref: 15 - 150) [LOW]",
    ]
    y = 60
    for line in lines:
        page.insert_text((50, y), line, fontsize=11)
        y += 22
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


def make_synthetic_scanned_image_bytes() -> bytes:
    img = Image.new("RGB", (900, 420), "white")
    draw = ImageDraw.Draw(img)
    text_lines = [
        "SYNTHETIC CLINIC LAB SLIP",
        "Fasting Glucose: 118 mg/dL (Elevated)",
        "HbA1c: 6.2% (Borderline)",
        "TSH: 2.1 mIU/L (Normal)",
    ]
    y = 40
    for line in text_lines:
        draw.text((35, y), line, fill="black")
        y += 65
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def main() -> None:
    cfg = get_settings()
    proc = psutil.Process(os.getpid())
    baseline_gpu = poll_gpu()
    baseline_ram_mb = round(psutil.virtual_memory().used / (1024 * 1024), 1)
    psutil.cpu_percent(interval=None)

    runtime = RuntimeClient(settings=cfg)
    t_load0 = time.perf_counter()
    startup_status = await runtime.startup()
    load_sec = round(time.perf_counter() - t_load0, 3)

    vector_rag = get_vector_rag()
    t_rag_init0 = time.perf_counter()
    vector_rag.initialize()
    rag_init_sec = round(time.perf_counter() - t_rag_init0, 3)

    # Inject our warmed runtime client cleanly into global singletons
    import inference.runtime_client as rc_mod
    rc_mod._runtime_client = runtime

    scanner = get_report_scanner()
    analyzer = get_image_analyzer()

    results: Dict[str, Any] = {
        "hardware": {
            "gpu_baseline": baseline_gpu,
            "baseline_system_ram_used_mb": baseline_ram_mb,
            "model_file": os.path.basename(cfg.llamacpp_model_path),
            "mmproj_file": os.path.basename(cfg.llamacpp_mmproj_path),
            "embedding_info": vector_rag.embedder.info(),
            "ctx_size": cfg.llamacpp_ctx_size,
            "gpu_layers": cfg.llamacpp_gpu_layers,
        },
        "startup": {
            "llama_server": startup_status,
            "model_load_time_sec": load_sec,
            "faiss_init_time_sec": rag_init_sec,
            "after_load_gpu": poll_gpu(),
        },
        "workloads": {},
    }

    async def measure_gpu_peak(coro):
        peak_vram = poll_gpu().get("vram_used_mb", 0)
        peak_util = 0
        stop = False

        async def _sampler():
            nonlocal peak_vram, peak_util
            while not stop:
                g = poll_gpu()
                peak_vram = max(peak_vram, g.get("vram_used_mb", 0))
                peak_util = max(peak_util, g.get("gpu_util", 0))
                await asyncio.sleep(0.25)

        sampler_task = asyncio.create_task(_sampler())
        try:
            out = await coro
        finally:
            stop = True
            await sampler_task
        return out, peak_vram, peak_util

    # 1. General LLM Chat (Streaming TTFT + non-stream timings)
    try:
        ttft_ms = None
        chunks: List[str] = []
        t0 = time.perf_counter()

        async def _stream_once():
            nonlocal ttft_ms
            async for delta in runtime.chat_stream(
                [
                    {"role": "system", "content": "Respond concisely in 3 bullet points."},
                    {"role": "user", "content": "What general self-care steps help mild tension headaches?"},
                ],
                max_tokens=160,
                temperature=0.2,
            ):
                if ttft_ms is None:
                    ttft_ms = round((time.perf_counter() - t0) * 1000, 1)
                chunks.append(delta)

        _, peak_vram, peak_util = await measure_gpu_peak(_stream_once())
        stream_total_ms = round((time.perf_counter() - t0) * 1000, 1)

        t1 = time.perf_counter()
        chat_res = await runtime.chat(
            [
                {"role": "system", "content": "Respond concisely in 3 sentences."},
                {"role": "user", "content": "When should a patient see a General physician for a mild fever?"},
            ],
            max_tokens=160,
            temperature=0.2,
        )
        chat_ms = round((time.perf_counter() - t1) * 1000, 1)
        results["workloads"]["1_general_llm_chat"] = {
            "success": True,
            "first_token_latency_ms": ttft_ms,
            "stream_total_latency_ms": stream_total_ms,
            "non_stream_total_latency_ms": chat_ms,
            "tokens_per_sec": chat_res.tokens_per_sec,
            "completion_tokens": chat_res.completion_tokens,
            "peak_vram_mb": peak_vram,
            "peak_gpu_util_percent": peak_util,
            "cpu_percent": psutil.cpu_percent(interval=None),
            "system_ram_used_mb": round(psutil.virtual_memory().used / (1024 * 1024), 1),
        }
    except Exception as exc:
        results["workloads"]["1_general_llm_chat"] = {"success": False, "error": str(exc)}

    # 2. Medical RAG (CPU FAISS retrieval + grounded LLM generation)
    try:
        t0 = time.perf_counter()
        t_ret0 = time.perf_counter()
        grounded_ctx, citations = vector_rag.build_grounded_context("burning acidity after meals GERD", n_results=3)
        rag_ret_ms = round((time.perf_counter() - t_ret0) * 1000, 1)
        rag_res, peak_vram, peak_util = await measure_gpu_peak(
            runtime.chat(
                [
                    {"role": "system", "content": f"Ground concisely on:\n{grounded_ctx}"},
                    {"role": "user", "content": "Which specialist evaluates recurring acid reflux?"},
                ],
                max_tokens=160,
                temperature=0.2,
            )
        )
        total_ms = round((time.perf_counter() - t0) * 1000, 1)
        results["workloads"]["2_medical_rag"] = {
            "success": True,
            "retrieval_latency_ms": rag_ret_ms,
            "citations_count": len(citations),
            "total_latency_ms": total_ms,
            "tokens_per_sec": rag_res.tokens_per_sec,
            "completion_tokens": rag_res.completion_tokens,
            "peak_vram_mb": peak_vram,
            "peak_gpu_util_percent": peak_util,
            "system_ram_used_mb": round(psutil.virtual_memory().used / (1024 * 1024), 1),
        }
    except Exception as exc:
        results["workloads"]["2_medical_rag"] = {"success": False, "error": str(exc)}

    # 3. Medical Document Summarization (Synthetic PDF)
    try:
        pdf_bytes = make_synthetic_pdf_bytes()
        t0 = time.perf_counter()
        scan_pdf, peak_vram, peak_util = await measure_gpu_peak(
            scanner.scan_report(pdf_bytes, "application/pdf", "lab_report", "Synthetic CBC summary benchmark")
        )
        total_ms = round((time.perf_counter() - t0) * 1000, 1)
        results["workloads"]["3_medical_document_summarization"] = {
            "success": True,
            "total_latency_ms": total_ms,
            "ocr_engine": scan_pdf.ocr_engine,
            "findings_count": len(scan_pdf.findings),
            "recommended_specialty": scan_pdf.recommended_specialty,
            "peak_vram_mb": peak_vram,
            "peak_gpu_util_percent": peak_util,
            "system_ram_used_mb": round(psutil.virtual_memory().used / (1024 * 1024), 1),
        }
    except Exception as exc:
        results["workloads"]["3_medical_document_summarization"] = {"success": False, "error": str(exc)}

    # 4. OCR-Assisted Document Processing (Synthetic Image -> RapidOCR + LLM)
    try:
        img_bytes = make_synthetic_scanned_image_bytes()
        t0 = time.perf_counter()
        scan_img, peak_vram, peak_util = await measure_gpu_peak(
            scanner.scan_report(img_bytes, "image/png", "lab_report", "Synthetic scanned lab slip")
        )
        total_ms = round((time.perf_counter() - t0) * 1000, 1)
        results["workloads"]["4_ocr_assisted_document_processing"] = {
            "success": True,
            "total_latency_ms": total_ms,
            "ocr_engine": scan_img.ocr_engine,
            "ocr_confidence": scan_img.ocr_confidence,
            "summary_chars": len(scan_img.summary),
            "findings_count": len(scan_img.findings),
            "peak_vram_mb": peak_vram,
            "peak_gpu_util_percent": peak_util,
            "system_ram_used_mb": round(psutil.virtual_memory().used / (1024 * 1024), 1),
        }
    except Exception as exc:
        results["workloads"]["4_ocr_assisted_document_processing"] = {"success": False, "error": str(exc)}

    # 5. Multimodal Image Understanding (VLM mmproj + OCR)
    try:
        img_bytes = make_synthetic_scanned_image_bytes()
        t0 = time.perf_counter()
        vlm_res, peak_vram, peak_util = await measure_gpu_peak(
            analyzer.analyze(img_bytes, question="Identify visible lab markers cautiously.", report_type="lab_report", run_vision_llm=True)
        )
        total_ms = round((time.perf_counter() - t0) * 1000, 1)
        va = vlm_res.get("vision_analysis") or {}
        results["workloads"]["5_multimodal_image_understanding"] = {
            "success": True,
            "total_latency_ms": total_ms,
            "vision_model": va.get("model"),
            "vision_latency_ms": va.get("latency_ms"),
            "tokens_per_sec": va.get("tokens_per_sec"),
            "peak_vram_mb": peak_vram,
            "peak_gpu_util_percent": peak_util,
            "system_ram_used_mb": round(psutil.virtual_memory().used / (1024 * 1024), 1),
        }
    except Exception as exc:
        results["workloads"]["5_multimodal_image_understanding"] = {"success": False, "error": str(exc)}

    # 6. Concurrent AI Requests (6 simultaneous chat tasks through single-GPU InferenceQueue)
    try:
        latencies: List[float] = []
        tps_list: List[float] = []
        ok_count = 0
        fail_count = 0

        async def _conc_task(i: int):
            nonlocal ok_count, fail_count
            ts = time.perf_counter()
            try:
                r = await runtime.chat(
                    [
                        {"role": "system", "content": "Give one concise sentence."},
                        {"role": "user", "content": f"Request {i}: what is general clinic registration advice?"},
                    ],
                    max_tokens=48,
                    temperature=0.2,
                    priority=Priority.CHAT,
                )
                latencies.append((time.perf_counter() - ts) * 1000.0)
                if r.tokens_per_sec:
                    tps_list.append(r.tokens_per_sec)
                ok_count += 1
            except Exception:
                fail_count += 1

        t0 = time.perf_counter()
        _, peak_vram, peak_util = await measure_gpu_peak(
            asyncio.gather(*[_conc_task(i) for i in range(6)])
        )
        wall_ms = round((time.perf_counter() - t0) * 1000, 1)
        q_stats = runtime.queue.stats()
        results["workloads"]["6_concurrent_ai_requests_n6"] = {
            "concurrency": 6,
            "wall_time_ms": wall_ms,
            "successful": ok_count,
            "failed": fail_count,
            "avg_latency_ms": round(statistics.mean(latencies), 1) if latencies else None,
            "p95_latency_ms": round(max(latencies), 1) if latencies else None,
            "avg_queue_wait_ms_est": round(max(0.0, statistics.mean(latencies) - (wall_ms / max(1, ok_count))), 1) if latencies else None,
            "avg_tokens_per_sec": round(statistics.mean(tps_list), 2) if tps_list else None,
            "peak_queue_depth": q_stats.get("peak_depth"),
            "peak_vram_mb": peak_vram,
            "peak_gpu_util_percent": peak_util,
            "cpu_percent": psutil.cpu_percent(interval=None),
            "system_ram_used_mb": round(psutil.virtual_memory().used / (1024 * 1024), 1),
        }
    except Exception as exc:
        results["workloads"]["6_concurrent_ai_requests_n6"] = {"success": False, "error": str(exc)}

    results["process_memory_rss_mb"] = round(proc.memory_info().rss / (1024 * 1024), 1)
    await runtime.shutdown()
    out_path = os.path.join(os.path.dirname(__file__), "gpu_benchmark_results.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
