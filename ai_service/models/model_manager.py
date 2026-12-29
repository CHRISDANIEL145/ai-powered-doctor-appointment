"""Single-model GPU residency & local model registry manager."""

from __future__ import annotations

import os
from typing import Any, Dict, Optional

from config import Settings, get_settings
from inference.gpu_monitor import GPUMonitor, get_gpu_monitor
from inference.runtime_client import RuntimeClient, get_runtime_client


class ModelManager:
    """Enforces single-model VRAM residency and reports local artifact status."""

    def __init__(
        self,
        settings: Settings | None = None,
        runtime_client: RuntimeClient | None = None,
        gpu_monitor: GPUMonitor | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.runtime = runtime_client or get_runtime_client()
        self.gpu_monitor = gpu_monitor or get_gpu_monitor()

    def verify_local_weights(self) -> Dict[str, Any]:
        model_path = self.settings.llamacpp_model_path
        mmproj_path = self.settings.llamacpp_mmproj_path
        server_exe = os.path.join(self.settings.llamacpp_bin_dir, "llama-server.exe")
        return {
            "ai_models_dir": self.settings.ai_models_dir,
            "server_exe_exists": os.path.exists(server_exe),
            "model_exists": os.path.exists(model_path),
            "model_size_mb": round(os.path.getsize(model_path) / (1024 * 1024), 1)
            if os.path.exists(model_path)
            else 0.0,
            "mmproj_exists": bool(mmproj_path and os.path.exists(mmproj_path)),
            "mmproj_size_mb": round(os.path.getsize(mmproj_path) / (1024 * 1024), 1)
            if mmproj_path and os.path.exists(mmproj_path)
            else 0.0,
        }

    def get_active_model_info(self) -> Dict[str, Any]:
        return {
            "single_model_residency": self.settings.ai_single_model_residency,
            "primary": self.runtime.provider.model_info(),
            "weights": self.verify_local_weights(),
            "gpu": self.gpu_monitor.snapshot().to_dict(),
        }

    async def unload_fallback(self) -> None:
        if self.runtime.fallback_provider is not None:
            await self.runtime.fallback_provider.unload()

    async def switch_residency_to_primary(self) -> Dict[str, Any]:
        """Unload any loaded Transformers fallback before starting `llama-server` to avoid VRAM contention."""
        await self.unload_fallback()
        return await self.runtime.startup()


_model_manager: Optional[ModelManager] = None


def get_model_manager() -> ModelManager:
    global _model_manager
    if _model_manager is None:
        _model_manager = ModelManager()
    return _model_manager
