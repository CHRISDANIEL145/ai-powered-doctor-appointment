"""Vision-Language provider wrapper routing image+text prompts to local `llama-server` mmproj."""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from inference.inference_queue import Priority
from inference.runtime_client import RuntimeClient, get_runtime_client

logger = logging.getLogger(__name__)

_MULTIMODAL_SYSTEM_PROMPT = (
    "You are a cautious medical administrative and educational assistant reviewing an uploaded image "
    "with extracted text context. Describe visible document items or general visual appearance conservatively. "
    "NEVER diagnose skin lesions, fractures, or illnesses from an image, NEVER claim certainty, NEVER prescribe medications, "
    "and ALWAYS advise consultation with a licensed healthcare professional for in-person clinical assessment."
)


class VisionProvider:
    """Executes genuine local image+text inference through the active RuntimeClient."""

    def __init__(self, runtime_client: Optional[RuntimeClient] = None) -> None:
        self.runtime = runtime_client or get_runtime_client()

    async def inspect_image(
        self,
        image_base64: str,
        user_question: str,
        ocr_text: str = "",
        mime_type: str = "image/jpeg",
    ) -> Dict[str, Any]:
        prompt_parts = [
            f"Patient question: {user_question.strip() or 'Please summarize visible information in this uploaded medical image.'}"
        ]
        if ocr_text.strip():
            prompt_parts.append(
                f"Extracted OCR text from this image (reference only):\n{ocr_text[:2500]}"
            )
        prompt_parts.append(
            "Provide a clear, non-diagnostic summary of what is visible or written, highlight any questions to ask a doctor, and recommend the appropriate clinic specialty."
        )
        full_prompt = "\n\n".join(prompt_parts)

        try:
            res = await self.runtime.analyze_image(
                image_base64=image_base64,
                prompt=full_prompt,
                system_prompt=_MULTIMODAL_SYSTEM_PROMPT,
                mime_type=mime_type,
                max_tokens=700,
                temperature=0.2,
                priority=Priority.DOCUMENT,
            )
            return {
                "success": True,
                "response": res.text,
                "model": res.model,
                "provider": res.provider,
                "latency_ms": res.latency_ms,
                "vision_used": True,
            }
        except Exception as exc:
            logger.warning("Local multimodal vision inference unavailable (%s)", exc)
            return {
                "success": False,
                "response": "",
                "error": str(exc),
                "vision_used": False,
            }


_vision_provider: Optional[VisionProvider] = None


def get_vision_provider() -> VisionProvider:
    global _vision_provider
    if _vision_provider is None:
        _vision_provider = VisionProvider()
    return _vision_provider
