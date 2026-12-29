"""Abstract base contract and result schemas for local LLM / VLM providers."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class ProviderResult:
    """Standardized response returned by a local inference provider."""

    text: str
    model: str
    provider: str
    latency_ms: float = 0.0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    tokens_per_sec: float = 0.0
    finish_reason: str = "stop"
    raw_timings: Dict[str, Any] = field(default_factory=dict)


@dataclass
class StructuredProviderResult(ProviderResult):
    """Response carrying parsed JSON data in addition to raw text."""

    data: Optional[Dict[str, Any]] = None
    parse_error: Optional[str] = None


class BaseLLMProvider(ABC):
    """Unified interface for all local LLM and multimodal inference backends."""

    provider_name: str = "base"

    @abstractmethod
    async def chat(
        self,
        messages: List[Dict[str, Any]],
        max_tokens: int = 1024,
        temperature: float = 0.25,
        timeout_sec: float = 60.0,
    ) -> ProviderResult:
        """Execute a standard multi-turn chat completion locally."""

    @abstractmethod
    async def chat_structured(
        self,
        messages: List[Dict[str, Any]],
        schema: Optional[Dict[str, Any]] = None,
        max_tokens: int = 1024,
        temperature: float = 0.15,
        timeout_sec: float = 60.0,
    ) -> StructuredProviderResult:
        """Execute a structured JSON chat completion locally."""

    @abstractmethod
    async def analyze_image(
        self,
        image_base64: str,
        prompt: str,
        system_prompt: Optional[str] = None,
        mime_type: str = "image/jpeg",
        max_tokens: int = 1024,
        temperature: float = 0.2,
        timeout_sec: float = 60.0,
    ) -> ProviderResult:
        """Execute multimodal image+text inference locally."""

    @abstractmethod
    async def health(self) -> Dict[str, Any]:
        """Return provider readiness, endpoint status, and loaded model state."""

    @abstractmethod
    def model_info(self) -> Dict[str, Any]:
        """Return metadata describing configured model, quantization, and capabilities."""

    async def unload(self) -> None:
        """Release GPU/memory resources if managed in-process."""
        return None

    async def close(self) -> None:
        """Close underlying network clients or subprocess handles."""
        return None
