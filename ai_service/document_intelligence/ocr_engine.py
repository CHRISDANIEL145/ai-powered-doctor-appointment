"""Local CPU OCR engine using RapidOCR ONNX (0 MB GPU VRAM) with optional Tesseract fallback."""

from __future__ import annotations

from dataclasses import dataclass, field
import logging
import os
import threading
from typing import Any, List, Optional, Union

import numpy as np
from PIL import Image

from config import get_settings

logger = logging.getLogger(__name__)


@dataclass
class OCRResult:
    text: str
    confidence: float
    engine: str
    line_count: int = 0
    low_confidence: bool = False
    warnings: List[str] = field(default_factory=list)


class OCREngine:
    """Thread-safe lazy RapidOCR ONNX wrapper for scanned medical reports and photos."""

    def __init__(self) -> None:
        self._rapidocr = None
        self._lock = threading.Lock()
        self.settings = get_settings()

    def _get_rapidocr(self) -> Any:
        if self._rapidocr is not None:
            return self._rapidocr
        with self._lock:
            if self._rapidocr is None:
                from rapidocr_onnxruntime import RapidOCR

                self._rapidocr = RapidOCR()
        return self._rapidocr

    def extract_text(self, image_input: Union[bytes, np.ndarray, Image.Image]) -> OCRResult:
        """Run CPU OCR on image bytes, ndarray, or PIL Image."""
        try:
            engine = self._get_rapidocr()
            if isinstance(image_input, Image.Image):
                arr = np.array(image_input.convert("RGB"))
            else:
                arr = image_input

            raw_res, _elapse = engine(arr)
            if not raw_res:
                return OCRResult(
                    text="",
                    confidence=0.0,
                    engine="rapidocr-onnxruntime",
                    line_count=0,
                    low_confidence=True,
                    warnings=["No legible text detected in image."],
                )

            lines: List[str] = []
            confs: List[float] = []
            for item in raw_res:
                # RapidOCR returns [box, text, confidence]
                if not isinstance(item, (list, tuple)) or len(item) < 3:
                    continue
                txt = str(item[1]).strip()
                try:
                    conf = float(item[2])
                except (TypeError, ValueError):
                    conf = 0.0
                if txt:
                    lines.append(txt)
                    confs.append(conf)

            joined = "\n".join(lines).strip()
            mean_conf = float(sum(confs) / len(confs)) if confs else 0.0
            low_conf = mean_conf < 0.65 or len(joined) < 15
            warnings: List[str] = []
            if low_conf:
                warnings.append(
                    "Low OCR legibility detected; please upload a clearer, flatter photo or digital PDF for clinician verification."
                )

            return OCRResult(
                text=joined,
                confidence=round(mean_conf, 3),
                engine="rapidocr-onnxruntime",
                line_count=len(lines),
                low_confidence=low_conf,
                warnings=warnings,
            )
        except Exception as exc:
            logger.warning("RapidOCR failed (%s); attempting optional Tesseract fallback", exc)
            return self._tesseract_fallback(image_input, primary_error=str(exc))

    def _tesseract_fallback(
        self,
        image_input: Union[bytes, np.ndarray, Image.Image],
        primary_error: str,
    ) -> OCRResult:
        try:
            import io
            import pytesseract

            tess_exe = self.settings.tesseract_path
            if tess_exe and os.path.exists(tess_exe):
                pytesseract.pytesseract.tesseract_cmd = tess_exe

            if isinstance(image_input, bytes):
                pil_img = Image.open(io.BytesIO(image_input))
            elif isinstance(image_input, np.ndarray):
                pil_img = Image.fromarray(image_input)
            else:
                pil_img = image_input

            text = pytesseract.image_to_string(pil_img).strip()
            return OCRResult(
                text=text,
                confidence=0.72 if text else 0.0,
                engine="pytesseract-fallback",
                line_count=len([l for l in text.splitlines() if l.strip()]),
                low_confidence=len(text) < 15,
                warnings=[f"RapidOCR fallback used ({primary_error})"],
            )
        except Exception as exc2:
            return OCRResult(
                text="",
                confidence=0.0,
                engine="none",
                line_count=0,
                low_confidence=True,
                warnings=[f"OCR unavailable: {primary_error}; fallback error: {exc2}"],
            )


_ocr_engine: Optional[OCREngine] = None


def get_ocr_engine() -> OCREngine:
    global _ocr_engine
    if _ocr_engine is None:
        _ocr_engine = OCREngine()
    return _ocr_engine
