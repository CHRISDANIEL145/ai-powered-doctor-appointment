"""Multimodal analyzer combining CPU image normalization + RapidOCR + local VLM analysis."""

from __future__ import annotations

from typing import Any, Dict, Optional

from config import get_settings
from document_intelligence.document_classifier import classify_document
from document_intelligence.image_processor import ImageProcessor
from document_intelligence.ocr_engine import OCREngine, get_ocr_engine
from document_intelligence.report_extractor import extract_structured_findings
from .vision_provider import VisionProvider, get_vision_provider


class ImageAnalyzer:
    """Handles uploaded clinical images (lab photos, prescriptions, or skin/symptom photos)."""

    def __init__(
        self,
        image_processor: Optional[ImageProcessor] = None,
        ocr_engine: Optional[OCREngine] = None,
        vision_provider: Optional[VisionProvider] = None,
    ) -> None:
        cfg = get_settings()
        self.processor = image_processor or ImageProcessor(max_bytes=cfg.max_document_bytes)
        self.ocr = ocr_engine or get_ocr_engine()
        self.vision = vision_provider or get_vision_provider()

    async def analyze(
        self,
        image_bytes: bytes,
        question: str = "",
        report_type: str = "general",
        run_vision_llm: bool = True,
    ) -> Dict[str, Any]:
        processed = self.processor.process(image_bytes, enhance_contrast=True)
        ocr_res = self.ocr.extract_text(processed.ocr_rgb_array)
        doc_class = classify_document(ocr_res.text, hint=report_type if report_type != "general" else None)
        extracted = extract_structured_findings(ocr_res.text)

        # Heuristic specialty if it is a visual skin photo without text
        q_low = (question or "").lower()
        recommended_spec = extracted.get("recommended_specialty") or "General physician"
        if any(w in q_low for w in ("rash", "skin", "mole", "eczema", "acne", "spot", "itching")):
            recommended_spec = "Dermatologist"

        vlm_result: Dict[str, Any] = {"success": False, "response": "", "vision_used": False}
        if run_vision_llm:
            vlm_result = await self.vision.inspect_image(
                image_base64=processed.vlm_base64,
                user_question=question or f"Analyze this uploaded {doc_class.replace('_', ' ')}",
                ocr_text=ocr_res.text,
                mime_type=processed.mime_type,
            )

        return {
            "document_type": doc_class,
            "image_dimensions": {
                "original": [processed.original_width, processed.original_height],
                "processed_ocr": [processed.width, processed.height],
            },
            "ocr": {
                "engine": ocr_res.engine,
                "confidence": ocr_res.confidence,
                "line_count": ocr_res.line_count,
                "low_confidence": ocr_res.low_confidence,
                "warnings": ocr_res.warnings,
                "text": ocr_res.text,
            },
            "structured_extraction": extracted,
            "vision_analysis": vlm_result,
            "recommended_specialty": recommended_spec,
        }


_image_analyzer: Optional[ImageAnalyzer] = None


def get_image_analyzer() -> ImageAnalyzer:
    global _image_analyzer
    if _image_analyzer is None:
        _image_analyzer = ImageAnalyzer()
    return _image_analyzer
