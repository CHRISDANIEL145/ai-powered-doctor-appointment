# PHASE 4 — DOCUMENT INTELLIGENCE REPORT

**Component:** `ai_service/document_intelligence/` & `ai_service/services/report_scanner.py`  
**Primary Libraries:** PyMuPDF (`fitz 1.24.1`), `rapidocr-onnxruntime (1.4.4)` + `onnxruntime (1.31.1)`, `Pillow (12.3.0)`, `opencv-python (5.0.0.93)`

---

## 1. Pipeline Improvements Over Phase 1 Baseline

Previously, `ai_service/services/report_scanner.py` depended directly on a system `Tesseract-OCR` executable (`C:\Program Files\Tesseract-OCR\tesseract.exe`), lacked image contrast/EXIF normalization, ignored PDF table structures, and relied solely on ungrounded LLM JSON parsing.

Phase 4 replaces this with a modular, deterministic-first pipeline running completely on CPU (`0 MB VRAM`):

1. **Image Validation & Preprocessing (`image_processor.py`):**
   - Verifies magic headers via `Image.verify()`, rejects oversized payloads (`MAX_DOCUMENT_BYTES = 10 MB`), applies `ImageOps.exif_transpose()`, and resizes cleanly (`max_ocr_dim=1600`, `max_vlm_dim=1024`) preserving aspect ratio.
   - Applies CLAHE (`cv2.createCLAHE(clipLimit=1.8)`) luminance normalization in LAB space for faded or uneven mobile photos prior to OCR.
2. **Hybrid Digital/Scanned PDF Parser (`pdf_parser.py`):**
   - Inspects up to `max_pages = 25` via PyMuPDF.
   - Extracts selectable digital text and structured tables via `page.find_tables()`.
   - Triggers 200-DPI PNG rasterization + OCR **only** on sparse/scanned pages (`< 40` non-whitespace characters), eliminating redundant OCR passes on digital lab PDFs.
3. **RapidOCR ONNX Engine (`ocr_engine.py`):**
   - Uses pure Python/ONNX `RapidOCR` (no external binary installer required on Windows), returning text lines, mean OCR confidence (`0.0–1.0`), and a `low_confidence` flag (`confidence < 0.65` or `< 15` chars).
   - Optional `pytesseract` fallback remains guarded inside exception handling only when needed.
4. **Deterministic Classifier & Clinical Lab Extractor (`document_classifier.py`, `report_extractor.py`):**
   - Classifies reports into `lab_report`, `prescription`, `imaging_summary`, `discharge_summary`, or `medical_document`.
   - Extracts observed biomarker measurements verbatim (Hemoglobin, WBC, Platelets, Fasting Glucose, HbA1c, Total/LDL/HDL Cholesterol, Triglycerides, Creatinine, ALT/SGPT, AST/SGOT, Total Bilirubin, TSH, Blood Pressure), respecting explicit on-line reference intervals when present and falling back to standard educational intervals.
5. **Grounded Synthesis (`report_scanner.py`):**
   - Grounds local LLM structured synthesis (`chat_structured`) strictly on extracted text + parsed table rows.
   - Prevents hallucinated lab numbers on blank/corrupted/illegible uploads (`unreadable_document` flag) and preserves complete operation in deterministic fallback mode even if the GPU inference server is offline.

---

## 2. Verification Summary

- Digital multi-biomarker PDF parsing, table aggregation, classification (`lab_report`), and abnormal flagging (Hemoglobin `low`, HbA1c `high`, ALT `high`): **Verified in `tests/test_documents.py::test_digital_pdf_parser_and_extractor`**.
- Phone/rasterized lab report OCR via `rapidocr-onnxruntime` (extracting Glucose/BP/Hemoglobin with confidence scoring): **Verified in `tests/test_documents.py::test_scanned_image_rapidocr_extraction`**.
- Undersized/corrupted image rejection and 10 MB limit enforcement: **Verified in `tests/test_multimodal.py`**.
