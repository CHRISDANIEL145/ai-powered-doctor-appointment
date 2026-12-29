"""Hybrid PDF parser extracting native digital text, tables, and OCR over scanned pages."""

from __future__ import annotations

from dataclasses import dataclass, field
import logging
from typing import Any, Dict, List, Optional

import fitz  # PyMuPDF

from .ocr_engine import OCREngine, get_ocr_engine

logger = logging.getLogger(__name__)


@dataclass
class PDFParseResult:
    text: str
    page_count: int
    native_pages: int
    ocr_pages: int
    mean_confidence: float
    tables: List[List[List[str]]] = field(default_factory=list)
    page_images_base64: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


class PDFParser:
    """Extracts selectable text + tables via PyMuPDF and runs CPU OCR only on sparse/scanned pages."""

    def __init__(self, ocr_engine: Optional[OCREngine] = None, max_pages: int = 25) -> None:
        self.ocr_engine = ocr_engine or get_ocr_engine()
        self.max_pages = max_pages

    def parse(self, pdf_bytes: bytes) -> PDFParseResult:
        if not pdf_bytes:
            raise ValueError("PDF payload is empty")

        try:
            doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        except Exception as exc:
            raise ValueError(f"Invalid or corrupted PDF file: {exc}") from exc

        total_pages = len(doc)
        if total_pages == 0:
            doc.close()
            raise ValueError("PDF contains zero pages")

        process_pages = min(total_pages, self.max_pages)
        warnings: List[str] = []
        if total_pages > self.max_pages:
            warnings.append(f"Processed first {self.max_pages} of {total_pages} pages for resource safety.")

        chunks: List[str] = []
        tables: List[List[List[str]]] = []
        native_cnt = 0
        ocr_cnt = 0
        confs: List[float] = []

        for page_idx in range(process_pages):
            page = doc[page_idx]
            native_text = (page.get_text("text") or "").strip()

            # Extract structured tables if PyMuPDF supports find_tables()
            if hasattr(page, "find_tables"):
                try:
                    found_tables = page.find_tables()
                    for tbl in getattr(found_tables, "tables", []):
                        rows = [[str(c or "").strip() for c in row] for row in tbl.extract()]
                        if rows:
                            tables.append(rows)
                except Exception:
                    pass

            if len("".join(native_text.split())) >= 40:
                native_cnt += 1
                confs.append(0.98)
                chunks.append(f"--- Page {page_idx + 1} ---\n{native_text}")
            else:
                # Scanned page -> render at ~200 DPI and run RapidOCR on CPU
                pix = page.get_pixmap(dpi=200)
                png_bytes = pix.tobytes("png")
                ocr_res = self.ocr_engine.extract_text(png_bytes)
                ocr_cnt += 1
                confs.append(ocr_res.confidence)
                warnings.extend(ocr_res.warnings)
                if ocr_res.text:
                    chunks.append(f"--- Page {page_idx + 1} (OCR) ---\n{ocr_res.text}")

        doc.close()
        combined_text = "\n\n".join(chunks).strip()
        mean_conf = round(sum(confs) / len(confs), 3) if confs else 0.0

        return PDFParseResult(
            text=combined_text,
            page_count=total_pages,
            native_pages=native_cnt,
            ocr_pages=ocr_cnt,
            mean_confidence=mean_conf,
            tables=tables,
            warnings=list(dict.fromkeys(warnings)),
        )


_pdf_parser: Optional[PDFParser] = None


def get_pdf_parser() -> PDFParser:
    global _pdf_parser
    if _pdf_parser is None:
        _pdf_parser = PDFParser()
    return _pdf_parser
