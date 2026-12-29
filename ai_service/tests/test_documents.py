"""Tests for PDF parsing, table extraction, RapidOCR ONNX on scanned medical images, and clinical extractor."""

import io
import sys
from pathlib import Path
import fitz
from PIL import Image, ImageDraw
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from document_intelligence import (
    DocumentClassifier,
    ImageProcessor,
    OCREngine,
    PDFParser,
    ReportExtractor,
)


def _create_digital_lab_pdf() -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    lines = [
        "DIAGNOSTIC LABORATORY REPORT",
        "Patient Specimen: Outpatient Venous Blood",
        "Hemoglobin: 10.4 g/dL   Reference Range: 12.0 - 16.0",
        "WBC: 8.2 10^3/uL        Reference Range: 4.0 - 11.0",
        "HbA1c: 7.4 %            Reference Range: 4.0 - 5.6",
        "ALT (SGPT): 58 U/L      Reference Range: 7 - 45",
    ]
    y = 72
    for line in lines:
        page.insert_text((60, y), line, fontsize=12)
        y += 24
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


def _create_scanned_lab_image() -> bytes:
    img = Image.new("RGB", (900, 320), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.text((40, 30), "BLOOD GLUCOSE PANEL", fill=(0, 0, 0))
    draw.text((40, 90), "Fasting Glucose: 142 mg/dL", fill=(0, 0, 0))
    draw.text((40, 150), "Hemoglobin: 14.1 g/dL", fill=(0, 0, 0))
    draw.text((40, 210), "Blood Pressure: 148/92 mmHg", fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_digital_pdf_parser_and_extractor():
    pdf_bytes = _create_digital_lab_pdf()
    parser = PDFParser()
    parsed = parser.parse(pdf_bytes)
    assert parsed.native_pages == 1
    assert parsed.ocr_pages == 0
    assert "Hemoglobin" in parsed.text

    doc_type = DocumentClassifier().classify(parsed.text)
    assert doc_type == "lab_report"

    extracted = ReportExtractor().extract(parsed.text, tables=parsed.tables)
    params = {f["parameter"]: f for f in extracted["findings"]}
    assert "Hemoglobin" in params and params["Hemoglobin"]["status"] == "low"
    assert "HbA1c" in params and params["HbA1c"]["status"] == "high"
    assert "ALT (SGPT)" in params and params["ALT (SGPT)"]["status"] == "high"
    assert len(extracted["abnormalities"]) == 3


def test_scanned_image_rapidocr_extraction():
    img_bytes = _create_scanned_lab_image()
    proc = ImageProcessor().process(img_bytes)
    ocr_res = OCREngine().extract_text(proc.ocr_rgb_array)
    assert ocr_res.engine == "rapidocr-onnxruntime"
    assert ocr_res.confidence > 0.5
    assert "glucose" in ocr_res.text.lower() or "142" in ocr_res.text

    extracted = ReportExtractor().extract(ocr_res.text)
    assert len(extracted["findings"]) >= 1
