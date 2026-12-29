"""
Stage 6.7 Open-Source Locust Load Testing Suite (MIT License).

Tests all 12 application scenarios (A-L) using synthetic credentials and controlled GPU admission limits:
- High-concurrency HTTP workflows (auth, dashboard, doctor search, availability, booking, cancellation, history, admin analytics)
- Controlled admission AI chat, encrypted PDF upload, background scan, and queue monitoring
"""

from __future__ import annotations

import datetime
import json
import os
import random
import threading
import time
from locust import FastHttpUser, between, task

MANIFEST_PATH = os.path.join(os.path.dirname(__file__), "seed_manifest.json")
SYNTHETIC_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF"
AI_SERVICE_URL = os.environ.get("LOAD_AI_SERVICE_URL", "http://127.0.0.1:8010")

with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
    MANIFEST = json.load(f)

USERS = MANIFEST["users"]
DOCTOR_IDS = MANIFEST["doctorIds"]
ADMIN_TOKEN = MANIFEST["adminToken"]

_slot_counter_lock = threading.Lock()
_slot_counter = 0
_ai_gate_lock = threading.Lock()
_last_ai_submit = 0.0


def next_unique_slot_and_doc():
    global _slot_counter
    with _slot_counter_lock:
        _slot_counter += 1
        idx = _slot_counter
    # 22 slots/day (10:00-20:30) x 24 doctors x 28 days = 14,784 distinct valid slots inside 30-day horizon
    slot_idx = idx % 22
    doc_idx = (idx // 22) % len(DOCTOR_IDS)
    day_offset = 1 + ((idx // (22 * len(DOCTOR_IDS))) % 28)
    d = datetime.date.today() + datetime.timedelta(days=day_offset)
    slot_date = f"{d.day}_{d.month}_{d.year}"
    hour = 10 + (slot_idx // 2)
    minute = "00" if slot_idx % 2 == 0 else "30"
    return DOCTOR_IDS[doc_idx], slot_date, f"{hour:02d}:{minute}"


class ClinicLoadUser(FastHttpUser):
    wait_time = between(0.2, 0.8)
    connection_timeout = 10.0
    network_timeout = 20.0

    def on_start(self):
        profile = random.choice(USERS)
        self.user_email = profile["email"]
        self.token = profile["token"]
        self.booked_ids = []
        self.uploaded_doc_ids = []

    @task(2)
    def scenario_a_auth_login(self):
        with self.client.post(
            "/api/user/login",
            json={"email": self.user_email, "password": "LoadTestPass123!"},
            name="A_auth_login",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200 and resp.json().get("success"):
                resp.success()
            else:
                resp.failure(f"login status {resp.status_code}")

    @task(5)
    def scenario_b_patient_dashboard(self):
        self.client.get(
            "/api/user/health-dashboard",
            headers={"token": self.token},
            name="B_patient_dashboard",
        )

    @task(6)
    def scenario_c_d_doctor_search_and_availability(self):
        self.client.get("/api/doctor/list", name="C_D_doctor_list_availability")

    @task(3)
    def scenario_e_f_book_and_cancel(self):
        doc_id, slot_date, slot_time = next_unique_slot_and_doc()
        with self.client.post(
            "/api/user/book-appointment",
            headers={"token": self.token},
            json={"docId": doc_id, "slotDate": slot_date, "slotTime": slot_time},
            name="E_appointment_book",
            catch_response=True,
        ) as resp:
            if resp.status_code in (200, 201):
                appt_id = (resp.json().get("appointment") or {}).get("_id")
                if appt_id:
                    self.booked_ids.append(appt_id)
                resp.success()
            elif resp.status_code == 409:
                # Duplicate slot protection working cleanly
                resp.success()
            else:
                resp.failure(f"book status {resp.status_code}")

        if self.booked_ids:
            aid = self.booked_ids.pop(0)
            self.client.post(
                "/api/user/cancel-appointment",
                headers={"token": self.token},
                json={"appointmentId": aid},
                name="F_appointment_cancel",
            )

    @task(4)
    def scenario_g_appointment_history(self):
        self.client.get(
            "/api/user/appointments?page=1&limit=10",
            headers={"token": self.token},
            name="G_appointment_history",
        )

    @task(2)
    def scenario_h_admin_analytics(self):
        self.client.get(
            "/api/admin/dashboard",
            headers={"aToken": ADMIN_TOKEN},
            name="H_admin_analytics",
        )

    @task(1)
    def scenario_i_j_k_l_controlled_ai_and_docs(self):
        # L. Poll FastAPI queue readiness
        self.client.get(
            f"{AI_SERVICE_URL}/health/ready",
            name="L_ai_queue_probe",
        )

        # J. Upload encrypted document (fast Vault operation, no GPU load)
        with self.client.post(
            "/api/documents/upload",
            headers={"token": self.token},
            data={"reportType": "lab_report", "analyze": "false"},
            files={"file": ("synthetic_cbc.pdf", SYNTHETIC_PDF, "application/pdf")},
            name="J_document_upload",
            catch_response=True,
        ) as up_resp:
            if up_resp.status_code == 201:
                doc_id = (up_resp.json().get("document") or {}).get("_id")
                if doc_id:
                    self.uploaded_doc_ids.append(doc_id)
                up_resp.success()
            else:
                up_resp.failure(f"upload {up_resp.status_code}")

        # Gate actual GPU inference submissions to protect single RTX 5070 from unthrottled flooding
        allow_gpu = False
        global _last_ai_submit
        with _ai_gate_lock:
            now = time.monotonic()
            if now - _last_ai_submit >= 1.5:
                _last_ai_submit = now
                allow_gpu = True

        if allow_gpu:
            # I. Controlled AI chat
            with self.client.post(
                "/api/ai/chat",
                headers={"token": self.token},
                json={"message": "Mild throat irritation and slight fever for one day"},
                name="I_ai_chat_controlled",
                catch_response=True,
            ) as ai_resp:
                if ai_resp.status_code in (200, 503):
                    ai_resp.success()
                else:
                    ai_resp.failure(f"ai chat {ai_resp.status_code}")

            # K. Controlled background/triggered document scan
            if self.uploaded_doc_ids:
                did = self.uploaded_doc_ids.pop(0)
                with self.client.post(
                    f"/api/documents/{did}/analyze",
                    headers={"token": self.token},
                    name="K_document_analyze_controlled",
                    catch_response=True,
                ) as scan_resp:
                    if scan_resp.status_code in (200, 503):
                        scan_resp.success()
                    else:
                        scan_resp.failure(f"doc analyze {scan_resp.status_code}")
