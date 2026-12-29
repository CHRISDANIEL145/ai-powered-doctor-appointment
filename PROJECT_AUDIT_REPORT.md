# Project Audit & Technical Architecture Report

**Project:** AI-Powered Doctor Appointment System  
**Repository:** `https://github.com/CHRISDANIEL145/ai-powered-doctor-appointment`  
**Audit Date:** 2026-12-02  
**Audit Mode:** Strictly Read-Only Inspection (No source files, dependencies, schemas, or environment variables modified)

---

## 1. Executive Summary

This repository implements a multi-service doctor appointment booking platform ("Prescripto") extended with a Python FastAPI AI microservice. It comprises four applications:

1. **Patient Frontend** (`frontend/`): React 18 + Vite + Tailwind CSS SPA providing doctor browsing, appointment booking, profile management, payment triggers, and an AI assistant chat drawer.
2. **Admin & Doctor Dashboard** (`admin/`): React 19 + Vite + Tailwind CSS SPA providing separate login flows and panels for Admins and Doctors.
3. **Node.js Backend** (`backend/`): Express 5 + Mongoose REST API serving authentication, doctor/patient/appointment CRUD, Razorpay order/verification, and a reverse-proxy layer to the AI service.
4. **Python AI Service** (`ai_service/`): FastAPI service providing rule/LLM chat, symptom analysis, PDF/image OCR report scanning, doctor matching, and DuckDuckGo health web search.

### Key Findings

- **Core booking works only for the happy path**, with critical defects in admin operations, concurrency safety, and payments:
  - `addDoctor` in `backend/controllers/adminController.js` fails immediately with `ReferenceError: name is not defined` because `req.body` fields are never destructured.
  - `changeAvailability` in `backend/controllers/doctorController.js` reads `req.doctor.docId`, which crashes when called via `POST /api/admin/change-availability` (where `authAdmin` sets no `req.doctor`).
  - `multer` writes to `'backend/uploads/'` (non-existent relative path when started inside `backend/`), breaking both doctor creation and patient profile image uploads.
  - Appointment slot booking (`bookAppointment`) has a read-modify-write race condition without atomic updates or database constraints; admin/doctor cancellations do not release `slots_booked`.
  - Stripe endpoints (`/api/user/payment-stripe`, `/api/user/verifyStripe`) are called by the frontend but do not exist in the backend; Razorpay `verifyRazorpay` skips HMAC signature verification and ownership checks.
- **Cross-platform case-sensitivity bugs** will break Linux/Docker builds:
  - `backend/routes/adminRoute.js` imports `../middleware/authAdmin.js` while the file is `backend/middleware/authadmin.js`.
  - `admin/src/App.jsx` imports `./pages/Admin/*` while the folder is `admin/src/pages/admin/`.
  - `admin/src/pages/*` import `../../context/AppContext` while `admin/src/main.jsx` imports `./context/Appcontext.jsx` (and the file is `Appcontext.jsx`).
- **AI capabilities are largely placeholder/brittle**:
  - `ai_service/models/llama_client.py` is hardcoded to Ollama (`/api/chat`, `/api/tags`, `/api/embeddings` on `localhost:11434`), which is not installed and violates the target constraint banning Ollama and vLLM.
  - `ai_service/rag/vector_rag.py` claims FAISS/ChromaDB in docstrings and config, but actually performs a linear scan over `data/chroma_db/knowledge_base.json` (currently empty: 0 records).
  - `ai_service/rag/graph_rag.py` requires Neo4j (`bolt://localhost:7687`), which is not running and has no seeding script.
  - `/api/chat` uses a naive substring dictionary (`SYMPTOM_DISEASE_SPECIALTY`) that maps dental pain (`tooth pain`, `gum pain`, `mouth pain`) to `Dermatologist`, never queries VectorRAG or GraphRAG, and stores sessions in an unauthenticated in-memory Python `dict`.
  - Report scanning uses Tesseract OCR (`pytesseract`) only—there is no multimodal vision-language model (VLM) for medical images/scans—and Tesseract is not installed on the host.
- **Security and healthcare compliance posture is not production-ready**:
  - No RBAC enforcement on shared/unscoped tokens (user/doctor JWTs lack role claims and expiration; `authUser`/`authDoctor` return HTTP `200`), weak secrets/defaults in `.env`, unauthenticated AI endpoints, no audit logging, no patient consent tracking, no encrypted medical document storage, and no clinical safety guardrails or human-in-the-loop review workflow.

---

## 2. Actual Repository Architecture

```
+---------------------------+        +---------------------------+
|   Patient Frontend (SPA)  |        | Admin & Doctor Panel (SPA)|
|   React 18 / Vite :5173   |        |   React 19 / Vite :5174   |
+-------------+-------------+        +-------------+-------------+
              |  Axios (headers: token)            |  Axios (headers: aToken / dToken)
              +-----------------+------------------+
                                |
                                v
               +----------------+----------------+
               |   Node.js Express 5 API :4000   |
               |  /api/user, /doctor, /admin, /ai|
               +---+------------+------------+---+
                   |            |            |
       Mongoose    |            | Cloudinary | HTTP Proxy (Axios)
                   v            | SDK        v
      +------------+----+       |    +-------+-------------------+
      | MongoDB :27017  |       |    | Python FastAPI AI :8000*  |
      | (prescripto DB) |       |    | (conda env: ai)           |
      +-----------------+       |    +---+-------+-------+-------+
                                v        |       |       |
                          Cloudinary     |       |       |
                          (Images)       |       |       +--> DuckDuckGo (External HTTP)
                                         |       |
                                         |       +--> Neo4j :7687 (GraphRAG - Not running)
                                         |       +--> ./data/chroma_db/knowledge_base.json (JSON)
                                         +--> Ollama :11434 (LLM - Not installed / Banned)
```

*\*Note on local port 8000 observed during runtime setup: `127.0.0.1:8000` on this host is occupied by an unrelated local Python service, requiring `ai_service` to be bound to `8001` during local verification when port `8000` is taken.*

### Runtime Data Flows (Verified in Code)
- **Authentication**:
  - Patient (`/api/user/register`, `/api/user/login`) and Doctor (`/api/doctor/login`) issue JWTs signed with `JWT_SECRET` containing `{ id }` (no role claim, no `expiresIn`).
  - Admin (`/api/admin/login`) compares plaintext against `process.env.ADMIN_EMAIL` / `process.env.ADMIN_PASSWORD` and issues `{ isAdmin: true, email }` with `expiresIn: '7d'`.
- **Booking**:
  - Frontend (`Appointment.jsx`) generates 7 days of 30-minute slots from `10:00` to `21:00` client-side, excluding entries in `docInfo.slots_booked[slotDate]`, then calls `POST /api/user/book-appointment`.
  - Backend reads `doctorModel`, mutates `slots_booked` in memory, saves `appointmentModel` with embedded copies of `userData` and `docData`, and updates `doctorModel`.
- **AI Chat / Symptom / Report Proxy**:
  - `AIAssistant.jsx` -> `AIContext.jsx` -> `POST /api/ai/*` (`backend/routes/aiRoute.js` with `authUser`) -> `backend/controllers/aiController.js` -> `ai_service/main.py`.
  - `doctor_matcher.py` calls back into Node backend `GET http://localhost:4000/api/doctor/list` (hardcoded URL) to filter doctors by specialty.

---

## 3. Complete Folder and File Structure

Excluding `node_modules/`, `.git/`, and `__pycache__/`:

```
.gitignore
README.md
TODO.md
admin/
  .env
  .gitignore
  README.md
  eslint.config.js
  index.html
  package-lock.json
  package.json
  postcss.config.js
  tailwind.config.js
  vite.config.js
  public/
    vite.svg
  src/
    App.css
    App.jsx
    index.css
    main.jsx
    assets/
      add_icon.svg
      admin_logo.png
      admin_logo.svg
      appointment_icon.svg
      appointments_icon.svg
      assets.js
      cancel_icon.svg
      doctor_icon.svg
      earning_icon.svg
      home_icon.svg
      list_icon.svg
      patient_icon.svg
      patients_icon.svg
      people_icon.svg
      react.svg
      tick_icon.svg
      upload_area.svg
    components/
      Navbar.jsx
      Sidebar.jsx
    context/
      AdminContext.jsx
      Appcontext.jsx
      DoctorContext.jsx
    pages/
      Login.jsx
      admin/
        AddDoctor.jsx
        AllAppointments.jsx
        Dashboard.jsx
        DoctorsList.jsx
      doctor/
        DoctorAppointments.jsx
        DoctorDashboard.jsx
        DoctorProfile.jsx
ai_service/
  config.py
  main.py
  requirements.txt
  data/
    seed_knowledge.py
    chroma_db/
  models/
    __init__.py
    llama_client.py
    schemas.py
  rag/
    __init__.py
    graph_rag.py
    vector_rag.py
  services/
    __init__.py
    doctor_matcher.py
    report_scanner.py
    symptom_analyzer.py
    web_search.py
backend/
  .env
  package-lock.json
  package.json
  server.js
  config/
    cloudinary.js
    mongodb.js
  controllers/
    adminController.js
    aiController.js
    doctorController.js
    userController.js
  middleware/
    authDoctor.js
    authUser.js
    authadmin.js
    multer.js
  models/
    appointmentModel.js
    conversationModel.js
    doctorModel.js
    feedbackModel.js
    healthProfileModel.js
    userModel.js
  routes/
    adminRoute.js
    aiRoute.js
    doctorRoute.js
    userRoute.js
  scripts/
    seed.js
    updateDoctorImages.js
frontend/
  .env
  .gitignore
  eslint.config.js
  index.html
  package-lock.json
  package.json
  postcss.config.js
  README.md
  tailwind.config.js
  vite.config.js
  public/
    vite.svg
  src/
    App.css
    App.jsx
    index.css
    main.jsx
    assets/ (PNG/SVG assets + assets.js)
    components/
      AIAssistant.jsx
      Banner.jsx
      Footer.jsx
      Header.jsx
      Navbar.jsx
      RelatedDoctors.jsx
      SpecialityMenu.jsx
      TopDoctors.jsx
    context/
      AIContext.jsx
      AppContext.jsx
    pages/
      About.jsx
      Appointment.jsx
      Contact.jsx
      Doctor.jsx
      HealthDashboard.jsx
      Home.jsx
      Login.jsx
      MyAppointments.jsx
      MyProfile.jsx
      Verify.jsx
```

---

## 4. Existing Technology Stack

| Layer | Technologies & Observed Versions |
|---|---|
| **Runtime (Host)** | Windows 11, Node.js `v24.18.0`, npm `11.16.0`, Conda env `ai` (Python `3.11.3`), PyTorch `2.11.0+cu128` (`CUDA: True`), GPU `NVIDIA GeForce RTX 5070` (12,227 MiB VRAM, driver `621.40`) |
| **Patient Frontend** (`frontend/package.json`) | React `^18.3.1`, Vite `^6.0.5`, React Router DOM `^7.1.1`, Axios `^1.7.9`, Tailwind CSS `^3.4.17`, React Toastify `^11.0.2` |
| **Admin/Doctor Panel** (`admin/package.json`) | React `^19.1.1`, Vite `^7.1.2`, React Router DOM `^7.8.2`, Axios `^1.11.0`, Tailwind CSS `^3.4.17`, React Toastify `^11.0.5` |
| **Node.js Backend** (`backend/package.json`) | Express `^5.1.0`, Mongoose `^8.17.1`, `bcrypt` `^6.0.0`, `jsonwebtoken` `^9.0.2`, `multer` `^2.0.2`, `cloudinary` `^2.7.0`, `razorpay` `^2.9.6`, `validator` `^13.15.15`, `cors` `^2.8.5`, `dotenv` `^17.2.1`, `form-data` `^4.0.5`, `nodemon` `^3.1.10`. *(Note: `axios` is imported in `backend/controllers/aiController.js` as an undeclared transitive dependency.)* |
| **Python AI Service** (`ai_service/requirements.txt` & `conda ai`) | FastAPI (`0.141.1` installed vs `0.109.0` pinned), Uvicorn (`0.52.4` vs `0.27.0`), Pydantic (`2.13.4` vs `2.5.3`), Pydantic Settings (`2.16.3` vs `2.1.0`), HTTPX (`0.28.1` vs `0.26.0`), `sentence-transformers` (`6.3.0`), `transformers` (`5.15.0`), `faiss-cpu` (`1.16.0` - unused), `neo4j` (`6.4.1` vs `5.16.0`), `langchain` (`1.5.2` - unused), `langchain-community` (`0.4.2` - unused), `PyMuPDF` (`1.24.1` vs `1.23.8`), `Pillow` (`12.3.0` vs `10.2.0`), `pytesseract` (`0.3.13` vs `0.3.10`), `pdf2image` (`1.17.1` vs `1.16.3` - unused), `duckduckgo-search` (`8.1.1` vs `4.1.1`), `python-multipart` (`0.0.34` vs `0.0.6`), `pytest` (`9.1.1` vs `7.4.4`), `pytest-asyncio` (`1.5.0` vs `0.23.3`). |
| **Databases / External Services** | MongoDB (`localhost:27017`, not running on host), Cloudinary (configured in `backend/.env`), Razorpay test keys (in `.env`), Ollama (`localhost:11434`, not installed), Neo4j (`localhost:7687`, not running), Tesseract OCR (`C:\Program Files\Tesseract-OCR\tesseract.exe`, not installed). |
| **Containerization / Tests** | No `Dockerfile`, no `docker-compose.yml`, no backend or frontend test suites, no Python `tests/` directory. |

### Environment Variables Discovered
- **`backend/.env`**: `MONGODB_URI`, `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_SECRET_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `JWT_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `CURRENCY`, `AI_SERVICE_URL`.
- **`frontend/.env`**: `VITE_BACKEND_URL`, `VITE_RAZORPAY_KEY_ID`.
- **`admin/.env`**: `VITE_CURRENCY`, `VITE_BACKEND_URL`.
- **`ai_service/.env`**: Missing (falls back to defaults in `ai_service/config.py`: `ollama_host`, `ollama_model`, `chroma_persist_dir`, `neo4j_uri`, `neo4j_user`, `neo4j_password`, `ai_service_port`, `ai_service_host`, `mongodb_uri`, `mongodb_db`, `enable_web_search`, `tesseract_path`, `medical_kb_path`).

---

## 5. Feature Implementation Status

| Feature | Classification | Execution-Path Evidence |
|---|---|---|
| Patient Registration & Login (`frontend/src/pages/Login.jsx`, `userController.js`) | **Partially implemented** | Works end-to-end when MongoDB is up, but JWT has no expiry/role claim, no email verification, no rate limiting, and `registerUser` returns `500`/JSON `{success:false}` on duplicate email without status code `409`. |
| Patient Profile View & Edit (`MyProfile.jsx`, `userController.js`) | **Implemented but broken** | Text update works, but image upload fails with `ENOENT` because `backend/middleware/multer.js` points to non-existent `'backend/uploads/'` relative path; also `JSON.parse(address)` throws uncaught error if malformed. |
| Doctor Listing & Specialty Filtering (`Doctor.jsx`, `TopDoctors.jsx`, `RelatedDoctors.jsx`, `doctorController.js`) | **Partially implemented** | Works for the 6 seeded specialties, but `Doctor.jsx` hardcodes a 6-specialty map, lacks search/pagination/rating/fee filters, and `RelatedDoctors.jsx` filters strictly by exact case. |
| Appointment Slot Generation & Booking (`Appointment.jsx`, `userController.js`) | **Partially implemented** | Happy path works, but crashes if `docSlots[slotIndex]` is empty (`docSlots[slotIndex][0].datetime` at `Appointment.jsx:100`), relies on locale-formatted time strings, and `bookAppointment` lacks atomic locking/concurrency protection. |
| Patient Appointment List & Cancellation (`MyAppointments.jsx`, `userController.js`) | **Implemented but broken** | `slotDateFormat` has an off-by-one month bug (`months[Number(dateArray[1])]` maps `1` to `Feb`); `listAppointment` filters `{ cancelled: false }`, making the `item.cancelled` UI branch dead code. |
| Razorpay Payment Flow (`MyAppointments.jsx`, `userController.js`) | **Partially implemented** | Creates order and checks `orderInfo.status === 'paid'`, but `verifyRazorpay` skips HMAC signature verification (`razorpay_signature`) and neither `paymentRazorpay` nor `verifyRazorpay` verifies appointment ownership (`userId`). |
| Stripe Payment Flow (`MyAppointments.jsx`, `Verify.jsx`) | **Implemented but broken** | Frontend calls `/api/user/payment-stripe` and `/api/user/verifyStripe`; neither endpoint exists in `backend/routes/userRoute.js` or `userController.js`, and `stripe` is not installed. Also `Verify.jsx:41` uses comma operator `if (token, appointmentId, success)`. |
| Patient Health Dashboard (`frontend/src/pages/HealthDashboard.jsx`) | **Placeholder/demo implementation** | Not routed in `frontend/src/App.jsx`, unreachable from `Navbar.jsx`, hardcodes `reportsUploaded: 0`, `consultationsCompleted: 0`, static `healthTips`, and has an empty `onClick={() => {/* Open AI Assistant */}}` handler. |
| Admin Login (`admin/src/pages/Login.jsx`, `adminController.js`) | **Partially implemented** | Works, but relies on single static `.env` plaintext credentials, no `try/catch` in `Login.jsx`, and post-login `/` route in `admin/src/App.jsx` renders `<></>` (blank screen). |
| Admin Add Doctor (`AddDoctor.jsx`, `adminController.js`) | **Implemented but broken** | `adminController.js:61-68` never destructures `req.body`, throwing `ReferenceError: name is not defined`; `multer.js` path fails; `AddDoctor.jsx` omits `"7 Years"` from experience dropdown. |
| Admin Toggle Doctor Availability (`DoctorsList.jsx`, `adminRoute.js`, `doctorController.js`) | **Implemented but broken** | `adminRoute.js:32` points to `doctorController.changeAvailability`, which reads `req.doctor.docId`, crashing with `TypeError` on admin requests where `req.doctor` is undefined. |
| Admin Appointments & Cancellation (`AllAppointments.jsx`, `Dashboard.jsx`, `adminController.js`) | **Implemented but broken** | `appointmentCancel` marks `cancelled: true` without releasing `doctorModel.slots_booked`; `Appcontext.jsx` has off-by-one month bug and broken `AppContext` vs `Appcontext` import casing across pages. |
| Admin Patient Management & Analytics | **Not implemented** | Only total patient count (`users.length`) is returned in `adminDashboard`; no patient list, search, detail view, or analytics charts exist. |
| Doctor Panel (Dashboard, Appointments, Profile) (`admin/src/pages/doctor/*`, `doctorController.js`) | **Partially implemented** | Dashboard and complete/cancel work, except doctor cancel does not release `slots_booked`, `updateDoctorProfile` ignores `about` sent by `DoctorProfile.jsx`, and `DoctorAppointments.jsx` displays 0-based `#` index. |
| AI Assistant Chat Drawer (`AIAssistant.jsx`, `AIContext.jsx`, `aiController.js`, `ai_service/main.py`) | **Implemented but broken / Placeholder** | Depends on uninstalled Ollama; unauthenticated local mode works with hardcoded strings; `/api/chat` does not use RAG, maps dental pain to `Dermatologist`, and stores state in an in-memory Python dict. |
| Symptom Analysis (`symptom_analyzer.py`, `AIContext.jsx`) | **Partially implemented** | Structured service exists with VectorRAG/GraphRAG/DuckDuckGo calls, but no frontend UI invokes `analyzeSymptoms` (`AIContext.jsx:104`), and it fails without Ollama. |
| Medical Report Scanning & OCR (`report_scanner.py`, `AIAssistant.jsx`) | **Implemented but broken** | PDF text extraction via PyMuPDF works for digital PDFs, but image/scanned-PDF OCR fails because Tesseract is not installed, LLM analysis requires Ollama, UI discards `findings`/`abnormalities`, and results are not persisted. |
| Doctor Recommendation API (`doctor_matcher.py`, `main.py`) | **Implemented but broken** | `GET /api/doctors/specialty/{specialty}` calls `matcher.fetch_doctors_by_specialty` (missing leading `_`), throwing `AttributeError`; frontend imports `getDoctorRecommendations` in `AIAssistant.jsx` but never calls it; `Pediatrician` vs `Pediatricians` mismatch. |
| Persistent Conversations, RLHF Feedback & Health Profiles (`conversationModel.js`, `feedbackModel.js`, `healthProfileModel.js`) | **Not implemented** | Mongoose models exist in `backend/models/`, but zero controllers import or read/write them. |
| Doctor Verification, Audit Logs, Backup/Recovery | **Not implemented** | No medical license verification workflow, no audit trail collection/middleware, and no backup scripts. |

---

## 6. Existing AI Capabilities

1. **Chat Endpoint (`POST /api/chat` in `ai_service/main.py`)**:
   - Maintains last 10 turns in global in-memory `conversations[conv_id]`.
   - Runs `detect_symptoms_and_predict(message)` using a hardcoded 25-entry dictionary `SYMPTOM_DISEASE_SPECIALTY` (substring match).
   - Calls `LlamaClient.chat()` against Ollama `http://localhost:11434/api/chat` with `llama3.2`.
   - Does **not** query `VectorRAG` or `GraphRAG`.
2. **Symptom Analyzer (`ai_service/services/symptom_analyzer.py`)**:
   - Queries `VectorRAG.search_symptoms()` and `GraphRAG.find_diseases_by_symptoms()`.
   - If max symptom severity >= 7, queries DuckDuckGo via `WebSearchService.search()`.
   - Formats `SYMPTOM_ANALYSIS_PROMPT` and requests JSON output from Ollama (`temperature=0.3`), falling back to a generic `"Requires Professional Evaluation"` response if JSON parsing fails.
   - **Not wired to any UI** (`AIContext.analyzeSymptoms` is never called).
3. **Report Scanner (`ai_service/services/report_scanner.py`)**:
   - Extracts text from PDFs via `fitz` (`PyMuPDF`), rendering pages at 2x zoom and calling `pytesseract.image_to_string` if `page.get_text()` is empty.
   - Extracts text from images (`jpeg`, `png`, `jpg`, `webp`) exclusively via `pytesseract.image_to_string` (OCR only—no vision/multimodal model).
   - Sends up to 4,000 characters of extracted text to Ollama (`temperature=0.2`) to parse JSON `{summary, findings, abnormalities, specialty, urgency, recommendations}`.
   - **Not multimodal** for clinical images (e.g., dermatology photos, X-rays, scans) and unpersisted.
4. **Doctor Matcher (`ai_service/services/doctor_matcher.py`)**:
   - Fetches `GET http://localhost:4000/api/doctor/list`, filters by normalized specialty + `available`, and computes a heuristic score (`0.5` base + `0.3` specialty match + up to `0.2` experience + `0.1` availability). `symptoms` argument is ignored.
5. **Web Search (`ai_service/services/web_search.py`)**:
   - Wraps `duckduckgo_search.DDGS().text()` and `.news()` synchronously inside `async def`.

---

## 7. Ollama Replacement Requirements

Per project constraints: **Ollama and vLLM MUST NOT be used.**

### Problems with Current `ai_service/models/llama_client.py`
- Hardcodes Ollama REST endpoints (`/api/chat`, `/api/tags`, `/api/embeddings`) on `http://localhost:11434`.
- Tightly couples `main.py`, `symptom_analyzer.py`, and `report_scanner.py` to `LlamaClient` concrete methods without an abstract inference interface.
- Lacks multimodal (image + text) input support, structured/JSON schema-constrained decoding, VRAM lifecycle controls, and timeouts/circuit breakers.

### Evaluation of Allowed Local Inference Engines (Windows 11, RTX 5070 12 GB VRAM)

| Engine | Strengths | Limitations on Windows 11 / 12 GB VRAM | Fit for This Project |
|---|---|---|---|
| **llama.cpp (`llama-server` / `llama-cpp-python`)** | First-class Windows 11 + CUDA support (`cuBLAS`), runs GGUF quantized models (Q4_K_M / Q5_K_M / Q8_0), exposes an OpenAI-compatible `/v1/chat/completions` HTTP API, supports GBNF grammar / `response_format` JSON mode, supports multimodal vision models (e.g., Qwen2.5-VL / Gemma 3 / MedGemma GGUF + mmproj), supports partial GPU layer offloading (`-ngl`) into 32 GB DDR5 RAM if needed, easy single-process or sidecar service startup. | Throughput is slightly lower than ExLlamaV3 on pure-VRAM dense models; requires matching CUDA build of `llama.cpp` / `llama-cpp-python` for Blackwell (`sm_120` / CUDA 12.8). | **Primary Recommendation (Best Overall)** for unified text + multimodal + JSON-constrained clinical extraction on Windows 11. |
| **ExLlamaV3 + TabbyAPI** | Highest token/s and lowest VRAM overhead per bit (EXL2/EXL3 4–6 bpw quantization) on NVIDIA GPUs; exposes OpenAI-compatible API via TabbyAPI with dynamic model load/unload endpoints (`/v1/model/load`, `/v1/model/unload`). | Primarily tuned for text LLMs; multimodal vision support is more limited/complex than `llama.cpp` or Transformers; Windows wheel/extension compilation for RTX 5070 (Blackwell `sm_120`) requires verifying prebuilt CUDA 12.8 wheels. | **Strong Alternative** if running high-throughput text-only clinical/RAG reasoning via TabbyAPI and swapping models via API. |
| **Hugging Face `transformers` (with `bitsandbytes` / PyTorch `2.11.0+cu128`)** | Already installed and verified working with `CUDA: True` on the host's RTX 5070 (`torch 2.11.0+cu128`, `transformers 5.15.0`, `accelerate 1.14.0`); supports native multimodal VLMs (e.g., `Qwen2.5-VL-7B-Instruct`, `MedGemma-4B-IT`), embeddings (`SentenceTransformer`), and `torch.cuda.empty_cache()` unloading. | Higher baseline VRAM and slower autoregressive decoding than `llama.cpp`/ExLlamaV3 unless paired with 4-bit quantization (`bitsandbytes` Windows compatibility must be validated on CUDA 12.8) or SDPA/FlashAttention; holds Python GIL if embedded inside FastAPI process. | **Recommended for Embeddings & Fallback/Specialist VLM** (isolated worker or explicit load/unload lifecycle), or as in-process multimodal VLM if `llama.cpp` mmproj lacks a target medical VLM. |

### Replacement Architecture Requirements
1. Replace `LlamaClient` with an abstract `LLMProvider` interface (`chat()`, `chat_structured()`, `analyze_image()`, `health()`, `model_info()`).
2. Implement an **OpenAI-compatible local HTTP client** (`OpenAICompatibleLocalClient`) targeting `llama-server` (llama.cpp) or TabbyAPI (ExLlamaV3) over `http://127.0.0.1:<port>/v1`, plus an optional `TransformersProvider` for specialized Hugging Face models.
3. Enforce **JSON schema / grammar-constrained generation** for symptom extraction and report parsing instead of brittle `response.find('{')` string slicing.
4. Implement **explicit model lifecycle / VRAM locking** (single active heavy generator model at a time, serialized via async semaphore/queue) so concurrent requests do not OOM the 12 GB GPU.

---

## 8. Database and RAG Assessment

### MongoDB Assessment
- **Existing Schemas**:
  - `userModel.js`: Stores profile + embedded huge base64 default avatar string (~4 KB repeated per user). No `role`, `isVerified`, `consent`, or `createdAt/updatedAt` timestamps.
  - `doctorModel.js`: Stores `slots_booked` as an untyped `Object` (`{ "2_12_2026": ["10:00 AM"] }`) with `minimize: false`. No `licenseNumber`, `verificationStatus`, `workingHours`, or `slotDuration`.
  - `appointmentModel.js`: Embeds full `userData` and `docData` snapshots (duplicating PII and stale fields; includes `docData.slots_booked` due to Mongoose document `delete` bug), lacks a compound unique index on `{ docId, slotDate, slotTime }` (filtered by `cancelled: false`), and lacks `createdAt/updatedAt` (`timestamps: true`) and payment metadata (`razorpayOrderId`, `razorpayPaymentId`).
  - `conversationModel.js`, `feedbackModel.js`, `healthProfileModel.js`: Well-structured schemas that are **100% unused** by any route or controller.
- **Migration Decision**: **Preserve MongoDB and Node.js backend** for core transactional/application state. For 2,000–10,000 users, MongoDB handles appointments, profiles, and conversation logs comfortably once proper compound indexes, atomic `findOneAndUpdate` / replica-set transactions, and PII separation are added. No RDBMS migration is warranted at this stage.

### RAG & Knowledge Base Assessment
- **Vector Store (`ai_service/rag/vector_rag.py`)**:
  - **Problem**: Misleadingly named `VectorRAG` with a FAISS docstring and `chroma_persist_dir`, while actually storing raw Python lists in `knowledge_base.json` and doing `O(N)` cosine similarity loops on the event loop. `knowledge_base.json` currently has 0 entries.
  - **Fix**: Replace with **FAISS** (`faiss-cpu` is already installed) or **Qdrant/Chroma** with persistent index storage, normalized embeddings (`IndexFlatIP`), metadata filtering, chunking, and curated authoritative medical knowledge (e.g., MedlinePlus/WHO/NHS triage guidelines—not 18 sample dicts).
- **Graph RAG (`ai_service/rag/graph_rag.py`)**:
  - **Problem**: Requires running a separate Neo4j server (`bolt://localhost:7687`), has zero seeding pipeline, lacks connection retry/shutdown cleanup, and caches a broken singleton if startup fails.
  - **Evaluation**: For 2,000–10,000 users and a focused symptom->disease->specialty ontology, Neo4j adds significant operational overhead on Windows 11 for marginal gain over a curated in-memory/SQLite/NetworkX medical ontology graph or MongoDB-backed structured specialty taxonomy + FAISS hybrid retrieval. Keep Neo4j optional behind a feature flag or replace with lightweight NetworkX/SQLite knowledge graph unless complex multi-hop clinical pathways are required.

---

## 9. GPU and Hardware Compatibility Assessment

**Target Hardware (Verified on Host):**
- **CPU**: AMD Ryzen 7 7800X3D (8 cores / 16 threads — strong single-thread and `llama.cpp` CPU offload performance)
- **GPU**: NVIDIA GeForce RTX 5070 — **12,227 MiB (~12 GB) GDDR7 VRAM** (PyTorch `2.11.0+cu128` reports `cuda: True`)
- **System RAM**: 32 GB DDR5
- **Storage**: 1 TB NVMe SSD
- **OS**: Windows 11

### VRAM Budget & Concurrency Constraints (12 GB Ceiling)

Attempting to load multiple models simultaneously will exceed 12 GB VRAM and crash with `CUDA out of memory`:

| Component | Realistic Footprint (VRAM) | Notes |
|---|---|---|
| Windows 11 Desktop / Display Driver Overhead | ~0.6 – 1.2 GB | Always reserved by OS/WDDM |
| Embedding Model (`all-MiniLM-L6-v2` or `BAAI/bge-small-en-v1.5`) | ~0.1 – 0.4 GB (or **0 GB VRAM** if run on 7800X3D CPU) | `all-MiniLM-L6-v2` runs in <15 ms on 7800X3D CPU; keeping embeddings on CPU saves VRAM for the LLM/VLM. |
| 7B–8B Instruct LLM (4-bit GGUF Q4_K_M / EXL2 4.5 bpw, 4K–8K ctx) | ~5.5 – 7.0 GB | Comfortable fit in 12 GB with ~4 GB headroom. |
| 4B–7B Multimodal VLM (e.g., Qwen2.5-VL-7B Q4_K_M + vision projector + image tokens, or MedGemma-4B Q4_K_M) | ~6.5 – 9.0 GB | **Cannot** coexist in VRAM alongside a separate 8B text LLM. |
| 14B Instruct LLM (Q4_K_M) | ~9.0 – 10.5 GB | Tight fit; large contexts (>8K) spill over 12 GB and cause severe WDDM shared-memory slowdown. |

### Operational Strategy for 12 GB VRAM
1. **Do NOT load multiple LLMs/VLMs concurrently.** Choose either:
   - **Option A (Unified Multimodal Model)**: Serve a single 4B–7B multimodal model via `llama-server` (e.g., Qwen2.5-VL-7B Q4_K_M or MedGemma-4B-IT) that handles both text chat/JSON extraction and medical report/image understanding in ~7–8.5 GB VRAM.
   - **Option B (On-Demand Model Manager)**: Keep an 8B text model loaded by default; when a multimodal image scan arrives, unload the text model (or proxy through a model manager), load the VLM, process, and swap back (adds ~3–8s swap latency from NVMe SSD).
2. **Pin embeddings & rerankers to CPU** (or load a tiny <300 MB FP16 embedder) so the 7800X3D + 32 GB DDR5 handles retrieval with zero VRAM contention.
3. **Avoid `device_map="auto"` spilling LLM layers onto Windows shared GPU memory silently**, which degrades latency by 5–10x; configure explicit `-ngl` / `max_memory` budgets and cap `max_tokens` + context window (`4096`–`8192`).

---

## 10. Security and Healthcare Compliance Gaps

1. **Broken Role-Based Access Control (RBAC)**:
   - `user` and `doctor` JWTs only contain `{ id }` with no `role` claim (`userController.js:50`, `doctorController.js:21`). Since both are signed with the same `JWT_SECRET`, a valid patient `token` passes `authDoctor` as a `dtoken` (and vice versa) if passed in headers, only failing later if the ID doesn't exist in the other collection!
   - `authUser` and `authDoctor` return HTTP `200` on auth failures instead of `401`/`403`.
   - `authAdmin` allows access based solely on `token_decode.isAdmin === true` using a single shared static credential in `.env`.
2. **Authentication & Session Weaknesses**:
   - Patient/Doctor JWTs have **no expiration** (`expiresIn` omitted).
   - No refresh token rotation, token revocation/logout invalidation, account lockout, brute-force rate limiting, or password complexity beyond `length < 8`.
   - `JWT_SECRET` (`"greatstack"`), `ADMIN_PASSWORD` (`"qwerty123"`), Cloudinary keys, and Razorpay keys exist in plaintext in `backend/.env` (and `VITE_RAZORPAY_KEY_ID` in `frontend/.env`). While `.gitignore` currently excludes `.env`, these weak defaults must be rotated and replaced via secrets management.
   - No email verification or password reset flow.
3. **Patient Privacy & Consent**:
   - No explicit patient consent capture or tracking for AI processing, medical report scanning, or external web search.
   - `web_search.py` forwards symptom strings externally to DuckDuckGo without stripping PII/PHI or checking consent.
   - `userModel` defaults and `appointmentModel` embed entire `userData` snapshots inside appointments (duplicating PII).
   - `ai_service` CORS allows `allow_origins=["*"]` with `allow_credentials=True` (invalid/insecure CORS combination) and exposes `/api/chat`, `/api/knowledge/index`, `/api/report/scan` without service-to-service authentication.
4. **No Audit Logging**:
   - Zero structured audit trail for authentication events, medical record/report access, appointment modifications, admin actions, or AI clinical recommendations. Healthcare systems require immutable, timestamped, actor-attributed audit logs (without logging raw PHI payloads).
5. **Insecure Medical Document Storage & File Uploads**:
   - `backend/middleware/multer.js` has no file size limit, no MIME/magic-byte validation, uses `file.originalname` (path traversal / collision risk), and never cleans up local files.
   - Uploaded reports in `ai_service` are processed in memory and discarded—no encrypted object storage, no virus/malware scanning, no access-controlled signed URLs, and no retention/deletion policy.
6. **No Data Backup and Recovery**:
   - No `mongodump` / snapshot schedule, no point-in-time recovery, and `backend/scripts/seed.js` runs `Doctor.deleteMany({})` and `User.deleteMany({})` unconditionally with no environment guard (catastrophic data loss risk if run against production).
7. **Appointment Concurrency & Integrity**:
   - `bookAppointment` (`userController.js:148-216`) is vulnerable to double-booking race conditions; `adminController.appointmentCancel` and `doctorController.appointmentCancel` fail to release `slots_booked`.
   - `paymentRazorpay` and `verifyRazorpay` lack ownership checks (`appointmentData.userId === req.user.id`) and cryptographic signature verification (`hmac_sha256`).
8. **Doctor Verification**:
   - Admins can create doctors arbitrarily without license/registration number fields, credential document uploads, verification status (`pending`/`verified`/`suspended`), or audit trail.
9. **Clinical Safety & Human Oversight**:
   - `ai_service/main.py` states `"predict possible diseases"` in prompts, appends `Possible conditions`, and uses hardcoded rules (e.g., mapping tooth/gum/mouth pain to `Dermatologist`!).
   - No emergency red-flag escalation gate (e.g., chest pain, stroke signs, suicidal ideation, severe dyspnea bypassing LLM generation with immediate emergency-services instructions).
   - No clinician review/hand-off mechanism (doctors cannot view a patient's AI triage summary or uploaded medical reports before/during the appointment).

---

## 11. Performance and Scalability Issues (Target: 2,000–10,000 Users)

1. **Blocking the FastAPI Async Event Loop**:
   - `VectorRAG._get_embeddings()` (`SentenceTransformer.encode`), `ReportScanner._extract_from_pdf()` / `_extract_from_image()` (`fitz`, `pytesseract`), and `WebSearchService.search()` (`DDGS().text`) are synchronous blocking calls inside `async def` routes. At 2,000–10,000 users, concurrent requests will stall the entire Python worker.
2. **O(N) In-Memory JSON RAG & Memory Growth**:
   - `VectorRAG` loads all embeddings into Python dicts and iterates over every record linearly, rewriting the entire `knowledge_base.json` file on every `add_*` call (race condition + O(N) disk I/O).
   - `conversations = {}` in `ai_service/main.py` grows unboundedly in RAM and breaks under multi-worker deployment (`uvicorn --workers > 1`).
3. **Unbounded MongoDB Queries & Missing Indexes**:
   - `adminDashboard` (`adminController.js:135-137`) loads **every** doctor, **every** user, and **every** appointment document into Node RAM just to compute `.length` and `.reverse()`! At 10,000 users and 50,000+ appointments, this will cause severe memory spikes and multi-second latency.
   - `appointmentsAdmin` and `doctorList` have no pagination (`limit`/`skip`/cursor) and no indexes on `appointmentModel` beyond `userId` and `docId` (missing compound indexes on `{ docId, slotDate, cancelled }`, `{ userId, date }`, and `doctorModel.speciality`).
4. **Duplicate Network Round-Trips & Hardcoded Service URLs**:
   - `DoctorMatcher` fetches ALL doctors from `http://localhost:4000/api/doctor/list` over HTTP on every recommendation request instead of querying a filtered endpoint or indexed cache.
5. **Single-Process GPU Bottleneck**:
   - Without an inference queue, request timeouts, or streaming SSE responses, multiple concurrent users hitting LLM endpoints will queue behind serial GPU generation or trigger timeouts in Axios/Express.

---

## 12. Missing Features

- **Patient**: Full patient Health Dashboard routing & real metrics (`HealthDashboard.jsx` orphaned), interactive Symptom Checker UI, detailed Report Analysis viewer + saved report history, AI conversation history persistence, RLHF feedback UI, password reset, email/OTP verification, appointment rescheduling, doctor search & multi-filter (availability, fees, rating, experience), emergency warning banners.
- **Doctor**: View patient pre-visit AI triage summary & uploaded reports (with patient consent), custom working hours / blocked dates / slot duration management, consultation notes / post-visit summary, revenue filtering, ability to edit `about` field.
- **Admin**: Patient management (list, search, disable/ban), doctor edit/delete/credential verification, real analytics (revenue over time, cancellations, specialty demand, AI usage/feedback metrics), medical knowledge base management UI, audit log viewer.
- **Platform / Ops**: Automated tests (unit, integration, concurrency tests), Docker / compose definitions for local/prod parity, centralized error handling & request validation (`zod`/`joi`), health/readiness probes across all services, database backup & migration tooling.

---

## 13. Technical Risks & Detailed Defect Register

For every problem identified in the audit:

| # | Exact File Path | Existing Implementation | Specific Problem | Recommended Correction | Affected Components / Dependencies |
|---|---|---|---|---|---|
| 1 | `backend/controllers/adminController.js` (L61–116) | `addDoctor` reads `req.file` and checks `if (!name \|\| !email ...)` without destructuring `req.body`. | Throws `ReferenceError: name is not defined` on every call; feature is completely unusable. | Destructure `{ name, email, password, speciality, degree, experience, about, fees, address } = req.body` and validate types/JSON safely. | Admin Panel (`AddDoctor.jsx`), `adminRoute.js` |
| 2 | `backend/controllers/doctorController.js` (L107–120) & `backend/routes/adminRoute.js` (L32) | `adminRoute.js` mounts `changeAvailability` from `doctorController.js`, which reads `const { docId } = req.doctor`. | `authAdmin` does not populate `req.doctor`; calling `/api/admin/change-availability` throws `TypeError`. | Read `docId` from `req.doctor?.docId \|\| req.body.docId` (only allowing `req.body.docId` for `authAdmin`), and check `if (!docData)`. | Admin Panel (`DoctorsList.jsx`), Doctor Panel, `adminRoute.js`, `doctorRoute.js` |
| 3 | `backend/routes/adminRoute.js` (L22) | `import authAdmin from '../middleware/authAdmin.js'` | File on disk is `authadmin.js` (lowercase `a`). Fails on case-sensitive Linux/Docker filesystems. | Rename file to `authAdmin.js` or match exact casing across imports. | `backend/server.js`, Docker/Linux deployment |
| 4 | `admin/src/App.jsx` (L9–12) & `admin/src/pages/*` | `App.jsx` imports `./pages/Admin/*`; pages import `../../context/AppContext`. | Folder is `pages/admin/` and file is `context/Appcontext.jsx`. Breaks Linux builds and risks duplicate React Context instances. | Standardize filenames to `AppContext.jsx` and `pages/admin/` across all imports. | All `admin/src` pages and `admin/src/main.jsx` |
| 5 | `backend/middleware/multer.js` (L3–10) | `destination: 'backend/uploads/'`, `filename: file.originalname`, no limits/filter. | `backend/uploads/` does not exist (and resolves to `backend/backend/uploads/` when run from `backend/`), causing `ENOENT`; files never deleted after Cloudinary upload; no size/MIME checks. | Use `multer.memoryStorage()` or `os.tmpdir()` with `limits` + MIME allowlist + `crypto.randomUUID()` filenames and `fs.unlink` cleanup. | `adminController.addDoctor`, `userController.updateProfile` |
| 6 | `backend/controllers/userController.js` (L148–216) | `bookAppointment` reads `docData.slots_booked`, checks in JS, saves appointment, then updates `doctorModel`. | Race condition allows double-booking same slot; `delete docData.slots_booked` mutates Mongoose doc ineffectively; crashes if `docData` is null. | Use atomic `doctorModel.findOneAndUpdate` with slot-not-in-array condition + MongoDB unique partial index `{ docId: 1, slotDate: 1, slotTime: 1 }` (`cancelled: false`), and `.lean()`/`.toObject()`. | `appointmentModel.js`, `doctorModel.js`, `Appointment.jsx` |
| 7 | `backend/controllers/adminController.js` (L45–58) & `backend/controllers/doctorController.js` (L49–68) | `appointmentCancel` updates `{ cancelled: true }` without updating `doctorModel.slots_booked`. | Cancelled slots remain permanently unbookable. Also doctor cancel/complete returns wrong error message `'Appointment Cancelled'` on mismatch. | Extract shared transactional/atomic `cancelAndReleaseSlot(appointmentId, actor)` service; fix error messages and HTTP status codes. | `userController.js`, `adminController.js`, `doctorController.js` |
| 8 | `backend/controllers/userController.js` (L253–266) | `listAppointment` queries `{ userId, cancelled: false }`. | Hides cancelled appointments from patient even though `MyAppointments.jsx` has UI for cancelled appointments. | Return all user appointments (paginated) or provide status filter query param. | `frontend/src/pages/MyAppointments.jsx` |
| 9 | `frontend/src/pages/MyAppointments.jsx` (L19–22) & `admin/src/context/Appcontext.jsx` (L14–17) | `months[Number(dateArray[1])]` | `slotDate` uses 1-based month (`1..12`), so `months[1]` renders `"Feb"` for January and `undefined` for December (`months[12]`). | Use `months[Number(dateArray[1]) - 1]`. | Patient `MyAppointments`, Admin `Dashboard`, `AllAppointments`, `DoctorDashboard`, `DoctorAppointments` |
| 10 | `frontend/src/pages/Appointment.jsx` (L58, L100, L171) | `docSlots[slotIndex][0].datetime` and `toLocaleTimeString([], ...)` | Crashes (`TypeError`) when `docSlots[slotIndex]` is empty (e.g., late evening on Day 0); `docSlots.length && ...` renders `0`; locale-dependent time strings. | Skip/disable empty days, guard `docSlots[slotIndex]?.[0]`, and standardize ISO/24h slot identifiers. | `userController.bookAppointment`, `doctorModel.slots_booked` |
| 11 | `frontend/src/pages/MyAppointments.jsx` (L103–116) & `frontend/src/pages/Verify.jsx` (L41) | Calls `/api/user/payment-stripe` and `/api/user/verifyStripe`; `if (token, appointmentId, success)`. | Stripe endpoints do not exist in backend; comma operator in `Verify.jsx` ignores `token` and `appointmentId` truthiness. | Implement Stripe backend or remove Stripe button; fix `if (token && appointmentId && success)` and include `token` dependency. | `backend/routes/userRoute.js`, `userController.js`, `backend/package.json` |
| 12 | `backend/controllers/userController.js` (L269–314) | `paymentRazorpay` and `verifyRazorpay` fetch by `appointmentId` / `orderInfo.receipt` without ownership or HMAC signature verification. | IDOR vulnerability (any user can trigger/verify payment for another user's appointment); forged `razorpay_order_id` accepted if paid. | Verify `appointmentData.userId === req.user.id`, verify `razorpay_signature` with HMAC-SHA256 using `RAZORPAY_KEY_SECRET`, and check amount/currency. | `appointmentModel.js`, `MyAppointments.jsx` |
| 13 | `backend/middleware/authUser.js`, `authDoctor.js`, `authadmin.js`, `userController.js`, `doctorController.js` | User/Doctor JWTs omit `role` and `expiresIn`; middleware returns HTTP `200` on auth failures. | Cross-role token confusion; non-expiring tokens; breaks standard HTTP error handling. | Add `role` + `expiresIn` to JWT payloads, enforce `role` check in each middleware, and return HTTP `401`/`403`. | `frontend`, `admin`, `backend/controllers/*` |
| 14 | `backend/package.json` & `backend/controllers/aiController.js` (L1) | `aiController.js` imports `axios`, which is omitted from `backend/package.json`. | Phantom dependency; works only via transitive hoisting (`razorpay`) and breaks if transitive tree changes. | Add `axios` (or use built-in Node 24 `fetch`) in `backend/package.json`. | `backend/controllers/aiController.js` |
| 15 | `backend/controllers/aiController.js` & `backend/models/{conversation,feedback,healthProfile}Model.js` | `aiController` forwards `req.body.userId` (spoofable) directly to `ai_service` and never uses the 3 Mongoose AI/health models. | Patients can spoof `userId`; conversations, reports, and feedback are never persisted to MongoDB. | Derive `userId` from `req.user.id`, persist conversations/reports/feedback in MongoDB, and secure `ai_service` with internal service auth. | `frontend/src/context/AIContext.jsx`, `ai_service/main.py` |
| 16 | `frontend/src/pages/HealthDashboard.jsx` & `frontend/src/App.jsx` | `HealthDashboard.jsx` is unrouted, shows hardcoded `0` stats, and has a no-op button. | Dead/placeholder feature unreachable by users. | Wire route `/health-dashboard` into `App.jsx` & `Navbar.jsx`, back stats with `healthProfileModel` and `conversationModel`, and wire AI button to `setIsOpen(true)`. | `App.jsx`, `Navbar.jsx`, `AIContext.jsx`, `backend` |
| 17 | `ai_service/models/llama_client.py` & `ai_service/config.py` | Hardcoded to Ollama (`/api/chat`, `/api/tags`, `/api/embeddings`) on `localhost:11434`. | Ollama is not installed and prohibited in target stack; causes HTTP 500 on all LLM endpoints. | Replace with `LLMProvider` abstraction supporting `llama.cpp` (`llama-server`), ExLlamaV3/TabbyAPI, or Hugging Face `transformers`. | `ai_service/main.py`, `symptom_analyzer.py`, `report_scanner.py` |
| 18 | `ai_service/main.py` (L91–131, L229, L317) | `SYMPTOM_DISEASE_SPECIALTY` maps dental pain to `Dermatologist`; `get_doctors_by_specialty` calls `matcher.fetch_doctors_by_specialty`; in-memory `conversations`. | Clinical routing bug (dental -> Dermatologist); `AttributeError` crash on `/api/doctors/specialty/{specialty}`; lost chat state; no RAG in `/api/chat`. | Fix method name to `_fetch_doctors_by_specialty`, remove hardcoded dental->Dermatologist mapping, integrate RAG + structured triage, persist conversations. | `doctor_matcher.py`, `Doctor.jsx`, `AIAssistant.jsx` |
| 19 | `ai_service/rag/vector_rag.py` & `ai_service/rag/graph_rag.py` | Brute-force Python loop over empty `knowledge_base.json`; blocking `SentenceTransformer.encode`; unseeded Neo4j required at startup. | Zero medical knowledge indexed; blocks async event loop; Neo4j operational overhead with no data pipeline. | Implement real FAISS vector index + curated medical KB seeding, run embeddings in threadpool on CPU, and replace/guard Neo4j with lightweight graph or optional connector. | `symptom_analyzer.py`, `seed_knowledge.py`, `requirements.txt` |
| 20 | `ai_service/services/report_scanner.py` & `web_search.py` | Synchronous `fitz`, `pytesseract`, `DDGS` in `async def`; no VLM for images; missing Tesseract binary; external query leakage. | Blocks FastAPI event loop; fails on scanned PDFs/images; cannot interpret clinical images; leaks queries to DuckDuckGo. | Offload OCR/PDF parsing to `asyncio.to_thread`, integrate multimodal VLM (via `llama.cpp` or `transformers`) for medical images, disable/redact external search for PHI, persist reports securely. | `AIAssistant.jsx`, `healthProfileModel.js`, `ai_service/requirements.txt` |
| 21 | `ai_service/services/doctor_matcher.py` (L18, L42, L71–72) | Hardcodes `http://localhost:4000/api` and maps `"pediatrician"` to `"Pediatrician"`. | Fails in non-localhost deployments; doesn't match `"Pediatricians"` in `seed.js`/`Doctor.jsx`. | Move backend URL to `Settings`, standardize specialty taxonomy across backend/frontend/AI (`Pediatricians` vs `Pediatrician`). | `config.py`, `Doctor.jsx`, `AddDoctor.jsx`, `seed.js` |
| 22 | `backend/controllers/adminController.js` (L132–152) | `adminDashboard` runs `find({})` on doctors, users, and appointments just to count and reverse. | Severe memory/latency degradation at 2,000–10,000+ users. | Use `countDocuments()`, MongoDB aggregation pipelines, and `.sort({ date: -1 }).limit(5)`. | `admin/src/pages/admin/Dashboard.jsx` |
| 23 | `backend/scripts/seed.js` (L430–431) & `updateDoctorImages.js` | Unconditionally calls `Doctor.deleteMany({})` and `User.deleteMany({})`. | Accidental execution wipes entire database. | Add explicit `NODE_ENV !== 'production'` + `--confirm` CLI flag guard. | MongoDB database |

---

## 14. Recommended Target Architecture

Preserve the existing **React (Patient + Admin/Doctor) -> Express/Mongoose -> MongoDB + FastAPI AI Service** topology, hardening each boundary without unnecessary rewrites:

```
+-----------------------------------------------------------------------+
|  React Frontends (Patient :5173, Admin/Doctor :5174)                  |
|  - Unified case-consistent routes/contexts                            |
|  - Symptom Triage UI, Report Viewer, Health Dashboard, Consent Modal  |
+-----------------------------------+-----------------------------------+
                                    | HTTPS / JWT (Role + Expiry)
                                    v
+-----------------------------------------------------------------------+
|  Node.js Express API (:4000)                                          |
|  - Strict RBAC (patient / doctor / admin) + Rate Limiting + Zod/Joi   |
|  - Atomic Slot Booking + Refund/Release on Cancel                     |
|  - Encrypted/Signed Medical Document Vault (Local/S3-compatible)      |
|  - Audit Log Middleware -> MongoDB `auditLogs`                        |
|  - Persists `conversations`, `healthProfiles`, `feedback`             |
+------------------+----------------------------------+-----------------+
                   |                                  | Internal Service Token
                   v                                  v
+------------------+----------------+   +-------------+-----------------+
|  MongoDB (:27017 / Replica Set)   |   |  Python FastAPI AI (:8000/8001)|
|  - Indexed collections            |   |  - Emergency Red-Flag Gate     |
|  - Atomic slot locking / txns     |   |  - Hybrid RAG: FAISS (CPU) +   |
|  - Audit logs, Consent, Reports   |   |    Curated Clinical KB/Graph   |
+-----------------------------------+   |  - Threadpool PDF/OCR          |
                                        |  - OpenAI-compat Local Client  |
                                        +---------------+---------------+
                                                        | HTTP (127.0.0.1)
                                                        v
                                        +---------------+---------------+
                                        |  Local Inference Runtime      |
                                        |  (NO Ollama / NO vLLM)        |
                                        |  - llama.cpp (`llama-server`) |
                                        |    or ExLlamaV3 / TabbyAPI    |
                                        |  - Single Active 4B-8B VLM/LLM|
                                        |    fitting RTX 5070 12GB VRAM |
                                        +-------------------------------+
```

### Target AI Model Strategy (RTX 5070 12 GB + 7800X3D + 32 GB DDR5)
- **Inference Server**: `llama-server` (`llama.cpp` CUDA 12.8 build) as primary local inference server (or TabbyAPI + ExLlamaV3 if pure-text speed is prioritized over built-in multimodal `mmproj`).
- **Text & Multimodal Model**: Single quantized 4B–7B Vision-Language Model (e.g., **Qwen2.5-VL-7B-Instruct Q4_K_M** or **MedGemma-4B-IT Q4_K_M** / **Gemma-3-4B/12B Q4_K_M** evaluated for 12 GB budget) so text triage, structured JSON extraction, and medical image/report interpretation share one resident VRAM footprint (~6–8.5 GB) without constant model swapping.
- **Embeddings**: `all-MiniLM-L6-v2` or `BAAI/bge-small-en-v1.5` executed on CPU (7800X3D) + **FAISS** index (`faiss-cpu`), consuming **0 GB VRAM**.
- **Clinical Guardrails**: Deterministic pre-LLM emergency red-flag detector + mandatory medical disclaimer + specialty taxonomy synchronized with MongoDB + doctor-facing AI triage summary view for human oversight.

---

## 15. Phase-by-Phase Development Roadmap

### Phase 2 — Stabilization, Bug Fixes & Core Integrity (Critical Foundation)
- Fix case-sensitivity issues (`authAdmin.js`, `admin/src/pages/admin`, `AppContext.jsx`).
- Fix `addDoctor` `req.body` destructuring, `changeAvailability` admin vs doctor handling, and `multer` upload path/cleanup/validation.
- Fix atomic slot booking (`findOneAndUpdate` + unique active index) and slot release on admin/doctor cancellation.
- Fix frontend bugs (`MyAppointments` off-by-one month, `Appointment` empty-day crash, `Verify.jsx` comma operator, Stripe dead calls or complete implementation, Razorpay HMAC signature + ownership check, `axios` in `backend/package.json`).
- Guard `seed.js` against accidental production wipes; standardize specialty names across frontend, backend, and AI service.

### Phase 3 — Security, RBAC, Privacy & Healthcare Compliance
- Add `role` and `expiresIn` to JWTs; enforce strict role checks and proper `401`/`403` HTTP status codes.
- Rotate/remove weak default secrets; introduce validation schemas (`zod`/`joi`), rate limiting (`express-rate-limit`), and security headers (`helmet`).
- Implement patient privacy consent tracking, doctor license verification fields/workflow, immutable `auditLogs` collection, and secure medical report storage (with access-controlled retrieval instead of public unauthenticated URLs).
- Add automated MongoDB backup/restore scripts.

### Phase 4 — Local AI Overhaul (Replace Ollama, Real RAG & Multimodal)
- Remove Ollama client dependency (`llama_client.py`); implement `LLMProvider` abstraction + `llama.cpp` (`llama-server`) / TabbyAPI (ExLlamaV3) / Hugging Face `transformers` provider with concurrency semaphore for 12 GB VRAM safety.
- Replace fake JSON-loop `VectorRAG` with real **FAISS** indexing, CPU-bound threadpool execution, and a curated, evidence-based medical knowledge base; make Neo4j optional or replace with lightweight structured specialty/symptom graph.
- Upgrade `ReportScanner` with `asyncio.to_thread` OCR fallback + VLM multimodal analysis for medical images/scanned reports.
- Add deterministic emergency red-flag escalation, strict non-diagnostic framing, and remove/gate unconsented external DuckDuckGo queries.

### Phase 5 — Full Feature Integration & Persistence
- Wire `conversationModel`, `feedbackModel`, and `healthProfileModel` into Node/Python APIs (deriving `userId` strictly from authenticated JWT).
- Activate `HealthDashboard.jsx` in `App.jsx` & `Navbar.jsx` with real stats, report history, and AI consultation summaries.
- Add Doctor-panel access to patient pre-visit AI triage & reports (human oversight) and Admin patient management + aggregated analytics.
- Wire `analyzeSymptoms`, `getDoctorRecommendations`, and `submitFeedback` into the frontend UI.

### Phase 6 — Scale, Testing & Deployment Readiness (2,000–10,000 Users)
- Replace full-collection scans in `adminDashboard` with `countDocuments()` and indexed aggregations; add pagination across all list endpoints.
- Add automated test suites: Jest/Supertest (backend API + booking concurrency + RBAC), Pytest (AI endpoints, RAG retrieval, schema parsing), and frontend smoke tests.
- Add Dockerfiles / `docker-compose.yml` (excluding local GPU runtime or configuring host/container bridge cleanly for Windows 11) and load-test for 2,000–10,000 users before 2027 deployment.
