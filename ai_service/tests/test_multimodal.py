"""Tests for multimodal medical image processing, VisionProvider integration, and endpoint safety."""

import io
import sys
from pathlib import Path
from PIL import Image, ImageDraw
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from document_intelligence.image_processor import ImageProcessor
from multimodal.image_analyzer import ImageAnalyzer
from multimodal.vision_provider import VisionProvider


class MockVisionProvider(VisionProvider):
    def __init__(self):
        pass

    async def inspect_image(self, image_base64: str, user_question: str, ocr_text: str = "", mime_type: str = "image/jpeg"):
        assert len(image_base64) > 50
        return {
            "success": True,
            "response": "Visible erythematous skin patch. Please book an in-person Dermatologist evaluation; visual photo review is not a diagnosis.",
            "model": "mock-vlm",
            "provider": "llamacpp",
            "latency_ms": 12.0,
            "vision_used": True,
        }


def test_corrupted_or_oversized_image_rejected():
    proc = ImageProcessor(max_bytes=1024)
    with pytest.raises(ValueError, match="safety limit"):
        proc.process(b"x" * 2048)

    with pytest.raises(ValueError, match="Invalid or corrupted"):
        proc.process(b"NOT_AN_IMAGE_PAYLOAD")


@pytest.mark.asyncio
async def test_image_analyzer_combines_ocr_and_vlm():
    img = Image.new("RGB", (600, 400), color=(245, 220, 210))
    draw = ImageDraw.Draw(img)
    draw.ellipse((180, 120, 320, 240), fill=(195, 70, 70))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")

    analyzer = ImageAnalyzer(vision_provider=MockVisionProvider())
    result = await analyzer.analyze(
        buf.getvalue(),
        question="I have a persistent red itchy skin rash on my forearm",
        run_vision_llm=True,
    )
    assert result["recommended_specialty"] == "Dermatologist"
    assert result["vision_analysis"]["vision_used"] is True
    assert "Dermatologist" in result["vision_analysis"]["response"]
