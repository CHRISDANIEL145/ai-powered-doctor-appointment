"""Provider factory instantiating strictly local AI runtimes."""

from __future__ import annotations

from typing import Set

from config import Settings, get_settings
from .base_provider import BaseLLMProvider
from .llamacpp_provider import LlamaCppProvider
from .transformers_provider import TransformersProvider

SUPPORTED_PROVIDERS: Set[str] = {"llamacpp", "transformers"}


def create_provider(provider_name: str | None = None, settings: Settings | None = None) -> BaseLLMProvider:
    """Create a configured local inference provider. Rejects prohibited cloud/Ollama runtimes."""
    cfg = settings or get_settings()
    chosen = (provider_name or cfg.ai_provider or "llamacpp").strip().lower()

    if chosen not in SUPPORTED_PROVIDERS:
        raise ValueError(
            f"Unsupported or prohibited AI provider '{chosen}'. Allowed local providers: {sorted(SUPPORTED_PROVIDERS)}"
        )

    if chosen == "llamacpp":
        return LlamaCppProvider(
            host=cfg.llamacpp_host,
            port=cfg.llamacpp_port,
            model_path=cfg.llamacpp_model_path,
            mmproj_path=cfg.llamacpp_mmproj_path,
            ctx_size=cfg.llamacpp_ctx_size,
            gpu_layers=cfg.llamacpp_gpu_layers,
        )

    return TransformersProvider(
        model_id=cfg.transformers_model_id,
        device=cfg.transformers_device,
    )
