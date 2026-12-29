"""
Medical report scanner orchestrating Document Intelligence (PyMuPDF + RapidOCR ONNX + extractor),
Multimodal VLM (for image scans), local RuntimeClient structuring, and ClinicalSafetyGuard.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from config import get_settings
from document_intelligence import (
    DocumentClassifier,
    ImageProcessor,
    OCREngine,
    PDFParser,
    ReportExtractor,
    get_ocr_engine,
    get_pdf_parser,
)
from inference.inference_queue import Priority
from inference.runtime_client import get_runtime_client
from models.schemas import ReportFinding, ReportScanResponse, UrgencyLevel
from multimodal import ImageAnalyzer, get_image_analyzer
from services.doctor_matcher import normalize_specialty
from services.safety_guard import MEDICAL_DISCLAIMER, get_safety_guard

logger = logging.getLogger(__name__)


class ReportScanner:
    """Processes PDFs and medical report/clinical images cleanly with local CPU OCR + local LLM/VLM."""

    def __init__(self) -> None:
        cfg = get_settings()
        self.max_bytes = cfg.max_document_bytes
        self.runtime = get_runtime_client()
        self.pdf_parser: PDFParser = get_pdf_parser()
        self.ocr_engine: OCREngine = get_ocr_engine()
        self.image_processor = ImageProcessor(max_bytes=self.max_bytes)
        self.classifier = DocumentClassifier()
        self.extractor = ReportExtractor()
        self.image_analyzer: ImageAnalyzer = get_image_analyzer()
        self.safety_guard = get_safety_guard()

    async def scan_report(
        self,
        file_content: bytes,
        file_type: str,
        report_type: Optional[str] = None,
        additional_context: Optional[str] = None,
    ) -> ReportScanResponse:
        if not file_content:
            raise ValueError("Uploaded file is empty")
        if len(file_content) > self.max_bytes:
            raise ValueError(f"Uploaded file exceeds maximum {self.max_bytes // (1024 * 1024)} MB limit")

        mime = (file_type or "").lower()
        safety_flags: List[str] = []

        # Path A: PDF Report (digital native text + table extraction + selective OCR on scanned pages)
        if mime == "application/pdf":
            pdf_res = self.pdf_parser.parse(file_content)
            extracted_text = pdf_res.text
            tables = pdf_res.tables
            ocr_engine_used = "pymupdf+rapidocr" if pdf_res.ocr_pages > 0 else "pymupdf-native"
            ocr_confidence = pdf_res.mean_confidence
            doc_class = self.classifier.classify(extracted_text, hint=report_type)
            deterministic = self.extractor.extract(extracted_text, tables=tables)
            warnings = list(pdf_res.warnings)
            vlm_summary = ""
        # Path B: Image Scan (normalized CPU image + RapidOCR + optional local Qwen2.5-VL mmproj visual inspection)
        elif mime in {"image/jpeg", "image/jpg", "image/png", "image/webp"}:
            img_analysis = await self.image_analyzer.analyze(
                image_bytes=file_content,
                question=additional_context or f"Review this uploaded {report_type or 'medical image or report'}.",
                report_type=report_type or "general",
                run_vision_llm=True,
            )
            extracted_text = img_analysis["ocr"]["text"]
            ocr_engine_used = img_analysis["ocr"]["engine"]
            ocr_confidence = float(img_analysis["ocr"]["confidence"])
            doc_class = img_analysis["document_type"]
            deterministic = img_analysis["structured_extraction"]
            warnings = list(img_analysis["ocr"].get("warnings") or [])
            vlm_summary = (img_analysis.get("vision_analysis") or {}).get("response", "")
            if img_analysis["ocr"].get("low_confidence"):
                safety_flags.append("low_ocr_confidence")
        else:
            raise ValueError(f"Unsupported file type: {file_type}")

        # Build baseline findings from deterministic regex/table extractor (never hallucinated)
        base_findings: List[ReportFinding] = []
        for f in deterministic.get("findings", []):
            status_norm = f.get("status", "normal")
            if status_norm not in {"normal", "abnormal", "critical"}:
                status_norm = "abnormal" if status_norm in {"high", "low"} else "normal"
            base_findings.append(
                ReportFinding(
                    parameter=f["parameter"],
                    value=f"{f['value']} {f.get('unit', '')}".strip(),
                    normal_range=f.get("reference_range"),
                    status=status_norm,
                    notes=f.get("interpretation"),
                )
            )

        abnormalities: List[str] = list(deterministic.get("abnormalities", []))
        base_specialty = normalize_specialty(
            deterministic.get("recommended_specialty")
            or ("Dermatologist" if doc_class == "medical_document" and "skin" in (additional_context or "").lower() else "General physician")
        )
        base_urgency = UrgencyLevel.MEDIUM if abnormalities else UrgencyLevel.LOW

        # Screen extracted text for emergency warning signs
        text_safety = self.safety_guard.screen_input(f"{extracted_text[:2000]} {additional_context or ''}")
        if text_safety.emergency_detected:
            base_urgency = UrgencyLevel.EMERGENCY
            safety_flags.extend(text_safety.emergency_flags)

        # Case 1: Image has little OCR text (e.g. skin/wound photo or prescription card) AND local VLM gave visual summary
        if len(extracted_text.strip()) < 20 and vlm_summary:
            guarded = self.safety_guard.guard_output(vlm_summary, urgency=base_urgency.value)
            safety_flags.extend(guarded.safety_flags)
            return ReportScanResponse(
                summary=guarded.safe_text,
                findings=base_findings,
                abnormalities=abnormalities,
                recommended_specialty=base_specialty,
                urgency_level=base_urgency,
                follow_up_recommendations=[
                    "Share the original image and symptoms with a licensed physician during an in-person exam.",
                    "Do not rely on automated photo review as a clinical diagnosis.",
                ],
                document_type=doc_class,
                ocr_engine=ocr_engine_used,
                ocr_confidence=ocr_confidence,
                safety_flags=list(dict.fromkeys(safety_flags)),
                disclaimer=MEDICAL_DISCLAIMER,
            )

        # Case 2: Unreadable file without VLM summary
        if len(extracted_text.strip()) < 15 and not base_findings and not vlm_summary:
            return ReportScanResponse(
                summary=(
                    "Could not extract legible text from this file. "
                    "Please upload a sharp, flat scan or digital PDF report for automated preparation."
                ),
                findings=[],
                abnormalities=[],
                recommended_specialty=base_specialty,
                urgency_level=UrgencyLevel.LOW,
                follow_up_recommendations=warnings
                or ["Upload a clearer high-contrast image or native PDF report."],
                document_type=doc_class,
                ocr_engine=ocr_engine_used,
                ocr_confidence=ocr_confidence,
                safety_flags=list(dict.fromkeys(safety_flags + ["unreadable_document"])),
                disclaimer=MEDICAL_DISCLAIMER,
            )

        # Case 3: Local LLM structured synthesis grounded ONLY on extracted text + parsed table rows
        summary_text = vlm_summary or self._deterministic_summary(doc_class, base_findings, abnormalities)
        recommendations = [
            f"Book an appointment with a {base_specialty} to review these findings clinically.",
            "Bring the complete original lab report or imaging printout to your consultation.",
        ]

        try:
            llm_res = await self.runtime.chat_structured(
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "You summarize extracted medical report text accurately for patient appointment preparation. "
                            "Cite ONLY values explicitly present in the extracted text; never invent values, NEVER diagnose, "
                            "NEVER prescribe drugs. Return JSON with keys: summary, abnormalities (list[str]), "
                            "specialty (one of: General physician, Gynecologist, Dermatologist, Pediatricians, Neurologist, Gastroenterologist), "
                            "urgency (low|medium|high|emergency), recommendations (list[str])."
                        ),
                    },
                    {
                        "role": "user",
                        "content": (
                            f"Document type: {doc_class}\n"
                            f"OCR Engine: {ocr_engine_used} (confidence={ocr_confidence})\n"
                            f"User note: {additional_context or 'None'}\n"
                            f"Deterministically extracted markers: {[f.model_dump() for f in base_findings]}\n\n"
                            f"Extracted report text:\n{extracted_text[:3500]}"
                        ),
                    },
                ],
                priority=Priority.DOCUMENT,
                max_tokens=700,
                temperature=0.15,
            )
            if isinstance(llm_res.data, dict):
                summary_text = str(llm_res.data.get("summary") or summary_text)
                if llm_res.data.get("abnormalities") and not abnormalities:
                    abnormalities = [str(a) for a in llm_res.data["abnormalities"][:8]]
                if llm_res.data.get("specialty"):
                    base_specialty = normalize_specialty(str(llm_res.data["specialty"]))
                u_str = str(llm_res.data.get("urgency") or base_urgency.value).lower()
                if u_str in {"low", "medium", "high", "emergency"}:
                    base_urgency = UrgencyLevel(u_str)
                if llm_res.data.get("recommendations"):
                    recommendations = [str(r) for r in llm_res.data["recommendations"][:5]]
        except Exception as exc:
            logger.warning("Local LLM report summarization fell back to deterministic report summary: %s", exc)
            safety_flags.append("deterministic_extraction_only")

        guarded = self.safety_guard.guard_output(summary_text, urgency=base_urgency.value)
        safety_flags.extend(guarded.safety_flags)
        if warnings:
            recommendations = recommendations + [w for w in warnings if w not in recommendations]

        return ReportScanResponse(
            summary=guarded.safe_text,
            findings=base_findings,
            abnormalities=abnormalities,
            recommended_specialty=base_specialty,
            urgency_level=base_urgency,
            follow_up_recommendations=recommendations[:6],
            document_type=doc_class,
            ocr_engine=ocr_engine_used,
            ocr_confidence=ocr_confidence,
            safety_flags=list(dict.fromkeys(safety_flags)),
            disclaimer=MEDICAL_DISCLAIMER,
        )

    @staticmethod
    def _deterministic_summary(
        doc_class: str,
        findings: List[ReportFinding],
        abnormalities: List[str],
    ) -> str:
        label = doc_class.replace("_", " ").title()
        if not findings:
            return f"Processed {label} using local OCR/PDF extraction. Please review the extracted document with your doctor."
        if abnormalities:
            return (
                f"Extracted {len(findings)} measured value(s) from your {label}, with {len(abnormalities)} out-of-range flag(s): "
                + "; ".join(abnormalities[:4])
                + ". Discuss these measurements with your physician alongside full lab reference ranges."
            )
        return (
            f"Extracted {len(findings)} measured value(s) from your {label}; observed values appear within standard reference ranges. "
            "Share the full report with your clinician for complete medical interpretation."
        )


_report_scanner: Optional[ReportScanner] = None


def get_report_scanner() -> ReportScanner:
    global _report_scanner
    if _report_scanner is None:
        _report_scanner = ReportScanner()
    return _report_scanner
