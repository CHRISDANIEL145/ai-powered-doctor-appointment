"""
Stage 6.7 Orchestrator: Runs isolated staged Locust load tests (100 -> 250 -> 500 -> 1000 VUs).
Captures real RPS, latency percentiles, errors, CPU, RAM, GPU util, Mongo connections, and AI queue depth.
"""

from __future__ import annotations

import csv
import json
import os
import signal
import subprocess
import sys
import time
from typing import Any, Dict, List

import httpx
import psutil

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BACKEND_DIR = os.path.join(ROOT, "backend")
AI_DIR = os.path.join(ROOT, "ai_service")
LOAD_DIR = os.path.dirname(__file__)

STAGES = [
    {"users": 100, "spawn_rate": 50, "duration": "15s"},
    {"users": 250, "spawn_rate": 100, "duration": "15s"},
    {"users": 500, "spawn_rate": 150, "duration": "15s"},
    {"users": 1000, "spawn_rate": 250, "duration": "20s"},
]


def query_gpu_metrics() -> Dict[str, Any]:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=memory.used,utilization.gpu",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=2.0,
        ).strip()
        parts = [p.strip() for p in out.splitlines()[0].split(",")]
        return {"vram_used_mb": int(float(parts[0])), "gpu_util_percent": int(float(parts[1]))}
    except Exception:
        return {"vram_used_mb": None, "gpu_util_percent": None}


def wait_until_ready(url: str, timeout_sec: float = 45.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            r = httpx.get(url, timeout=2.0)
            if r.status_code in (200, 503):
                return
        except Exception:
            pass
        time.sleep(0.5)
    raise RuntimeError(f"Service did not become ready at {url}")


def terminate_proc(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=8)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def run_stage(stage: Dict[str, Any]) -> Dict[str, Any]:
    users = stage["users"]
    prefix = os.path.join(LOAD_DIR, f"stage_{users}")
    cmd = [
        sys.executable,
        "-m",
        "locust",
        "-f",
        os.path.join(LOAD_DIR, "locustfile.py"),
        "--headless",
        "--host",
        "http://127.0.0.1:4100",
        "-u",
        str(users),
        "-r",
        str(stage["spawn_rate"]),
        "-t",
        stage["duration"],
        "--csv",
        prefix,
        "--only-summary",
    ]
    env = {**os.environ, "LOAD_AI_SERVICE_URL": "http://127.0.0.1:8010"}
    psutil.cpu_percent(interval=None)
    log_path = f"{prefix}_locust.log"
    with open(log_path, "w", encoding="utf-8") as lf:
        proc = subprocess.Popen(cmd, env=env, stdout=lf, stderr=subprocess.STDOUT, text=True)

        peak_cpu = 0.0
        peak_ram_mb = 0.0
        peak_gpu_util = 0
        peak_vram = 0
        peak_mongo_conns = 0
        peak_ai_queue = 0
        peak_ai_inflight = 0

        while proc.poll() is None:
            cpu = psutil.cpu_percent(interval=0.5)
            ram_mb = round(psutil.virtual_memory().used / (1024 * 1024), 1)
            peak_cpu = max(peak_cpu, cpu)
            peak_ram_mb = max(peak_ram_mb, ram_mb)
            g = query_gpu_metrics()
            if g["gpu_util_percent"] is not None:
                peak_gpu_util = max(peak_gpu_util, g["gpu_util_percent"])
            if g["vram_used_mb"] is not None:
                peak_vram = max(peak_vram, g["vram_used_mb"])
            try:
                mr = httpx.get("http://127.0.0.1:4100/__load_metrics", timeout=1.0).json()
                peak_mongo_conns = max(peak_mongo_conns, int((mr.get("connections") or {}).get("current", 0)))
            except Exception:
                pass
            try:
                ar = httpx.get("http://127.0.0.1:8010/health/ready", timeout=1.0).json()
                q = ar.get("queue") or {}
                peak_ai_queue = max(peak_ai_queue, int(q.get("queued", 0)))
                peak_ai_inflight = max(peak_ai_inflight, int(q.get("in_flight", 0)))
            except Exception:
                pass

    proc.wait(timeout=10)
    with open(log_path, "r", encoding="utf-8", errors="ignore") as lf:
        stderr = lf.read()
    stats_csv = f"{prefix}_stats.csv"
    rows: List[Dict[str, str]] = []
    if os.path.exists(stats_csv):
        with open(stats_csv, "r", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

    agg = next((r for r in rows if r.get("Name") == "Aggregated"), rows[-1] if rows else {})
    per_endpoint = []
    for r in rows:
        if r.get("Name") == "Aggregated":
            continue
        per_endpoint.append(
            {
                "name": r.get("Name"),
                "requests": int(r.get("Request Count", 0)),
                "failures": int(r.get("Failure Count", 0)),
                "median_ms": float(r.get("Median Response Time", 0)),
                "avg_ms": float(r.get("Average Response Time", 0)),
                "p95_ms": float(r.get("95%", 0)),
                "p99_ms": float(r.get("99%", 0)),
                "rps": float(r.get("Requests/s", 0)),
            }
        )

    total_reqs = int(agg.get("Request Count", 0)) if agg else 0
    total_fails = int(agg.get("Failure Count", 0)) if agg else 0
    return {
        "virtual_users": users,
        "duration": stage["duration"],
        "exit_code": proc.returncode,
        "requests": total_reqs,
        "failures": total_fails,
        "error_rate_percent": round((total_fails / max(1, total_reqs)) * 100, 3),
        "rps": round(float(agg.get("Requests/s", 0)), 2) if agg else 0.0,
        "avg_ms": round(float(agg.get("Average Response Time", 0)), 1) if agg else 0.0,
        "median_ms": round(float(agg.get("Median Response Time", 0)), 1) if agg else 0.0,
        "p95_ms": round(float(agg.get("95%", 0)), 1) if agg else 0.0,
        "p99_ms": round(float(agg.get("99%", 0)), 1) if agg else 0.0,
        "peak_cpu_percent": round(peak_cpu, 1),
        "peak_ram_mb": peak_ram_mb,
        "peak_gpu_util_percent": peak_gpu_util,
        "peak_vram_mb": peak_vram,
        "peak_mongo_connections": peak_mongo_conns,
        "peak_ai_queue_depth": peak_ai_queue,
        "peak_ai_in_flight": peak_ai_inflight,
        "endpoints": per_endpoint,
        "stderr_tail": stderr[-300:] if proc.returncode != 0 else "",
    }


def main() -> None:
    ai_env = {
        **os.environ,
        "HF_HUB_OFFLINE": "1",
        "AI_SERVICE_HOST": "127.0.0.1",
        "AI_SERVICE_PORT": "8010",
        "LLAMACPP_PORT": "18082",
        "INTERNAL_SERVICE_TOKEN": "stage6_load_internal_ai_token",
    }
    ai_log_file = open(os.path.join(LOAD_DIR, "ai_service_load.log"), "w", encoding="utf-8")
    node_log_file = open(os.path.join(LOAD_DIR, "node_load.log"), "w", encoding="utf-8")
    ai_proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8010"],
        cwd=AI_DIR,
        env=ai_env,
        stdout=ai_log_file,
        stderr=subprocess.STDOUT,
        text=True,
    )
    node_env = {
        **os.environ,
        "LOAD_PORT": "4100",
        "AI_SERVICE_URL": "http://127.0.0.1:8010",
        "INTERNAL_AI_SERVICE_TOKEN": "stage6_load_internal_ai_token",
        "JWT_SECRET": "stage6_loadtest_jwt_secret_key_0123456789",
        "JWT_ISSUER": "prescripto-api",
        "JWT_AUDIENCE": "prescripto-clients",
        "DOCUMENT_ENCRYPTION_KEY": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        "RATE_LIMIT_LOGIN_MAX": "50000",
        "RATE_LIMIT_BOOKING_MAX": "50000",
        "RATE_LIMIT_UPLOAD_MAX": "50000",
        "RATE_LIMIT_ADMIN_MAX": "50000",
        "RATE_LIMIT_AI_MAX": "5000",
        "NODE_ENV": "test",
    }
    node_proc = None
    try:
        wait_until_ready("http://127.0.0.1:8010/health/live", timeout_sec=60.0)
        node_proc = subprocess.Popen(
            ["node", "load_server.mjs"],
            cwd=BACKEND_DIR,
            env=node_env,
            stdout=node_log_file,
            stderr=subprocess.STDOUT,
            text=True,
        )
        wait_until_ready("http://127.0.0.1:4100/health/ready", timeout_sec=45.0)
        manifest_path = os.path.join(LOAD_DIR, "seed_manifest.json")
        deadline = time.time() + 10.0
        while not os.path.exists(manifest_path) and time.time() < deadline:
            time.sleep(0.2)
        print("Isolated FastAPI (:8010) and Node.js (:4100) load targets are ready.")

        stage_results = []
        for st in STAGES:
            print(f"Running staged load test: {st['users']} concurrent virtual users ({st['duration']})...")
            res = run_stage(st)
            stage_results.append(res)
            print(
                f"Stage {st['users']} VUs done: reqs={res['requests']} rps={res['rps']} "
                f"p95={res['p95_ms']}ms p99={res['p99_ms']}ms err={res['error_rate_percent']}%"
            )
            time.sleep(2.0)

        out_path = os.path.join(LOAD_DIR, "staged_load_results.json")
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump({"stages": stage_results}, f, indent=2)
        print("Saved:", out_path)
    finally:
        terminate_proc(node_proc)
        terminate_proc(ai_proc)
        try:
            node_log_file.close()
            ai_log_file.close()
        except Exception:
            pass


if __name__ == "__main__":
    main()
