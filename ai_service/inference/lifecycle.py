"""Lifecycle manager for the local `llama-server` subprocess."""

from __future__ import annotations

import asyncio
import os
import subprocess
import time
from typing import Any, Dict, Optional

import httpx

from config import Settings, get_settings


class LlamaServerLifecycle:
    """Starts, health-monitors, restarts on crash/OOM, and cleanly stops `llama-server.exe`."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self._proc: Optional[subprocess.Popen[bytes]] = None
        self._started_at: Optional[float] = None
        self._restart_count: int = 0
        self._last_error: Optional[str] = None
        self._lock = asyncio.Lock()

    @property
    def server_exe(self) -> str:
        return os.path.join(self.settings.llamacpp_bin_dir, "llama-server.exe")

    @property
    def health_url(self) -> str:
        return f"http://{self.settings.llamacpp_host}:{self.settings.llamacpp_port}/health"

    def artifacts_ready(self) -> tuple[bool, str]:
        if not os.path.exists(self.server_exe):
            return False, f"llama-server.exe not found at {self.server_exe}"
        if not os.path.exists(self.settings.llamacpp_model_path):
            return False, f"GGUF model not found at {self.settings.llamacpp_model_path}"
        return True, "ok"

    async def is_healthy(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                r = await client.get(self.health_url)
                if r.status_code == 200:
                    data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
                    return data.get("status", "ok") in ("ok", "ready")
        except Exception:
            return False
        return False

    def build_command(self) -> list[str]:
        cmd = [
            self.server_exe,
            "-m",
            self.settings.llamacpp_model_path,
            "--host",
            self.settings.llamacpp_host,
            "--port",
            str(self.settings.llamacpp_port),
            "-c",
            str(self.settings.llamacpp_ctx_size),
            "-ngl",
            str(self.settings.llamacpp_gpu_layers),
            "-t",
            str(self.settings.llamacpp_threads),
            "-b",
            str(self.settings.llamacpp_batch_size),
            "-np",
            "1",
            "--jinja",
        ]
        if self.settings.llamacpp_mmproj_path and os.path.exists(self.settings.llamacpp_mmproj_path):
            cmd.extend(["--mmproj", self.settings.llamacpp_mmproj_path])
        return cmd

    async def ensure_running(self, wait_ready_sec: float = 45.0) -> Dict[str, Any]:
        """Start `llama-server` if auto_start is enabled and no healthy instance exists."""
        async with self._lock:
            if await self.is_healthy():
                return {"status": "ok", "owned": self._proc is not None, "pid": self._proc.pid if self._proc else None}

            if not self.settings.llamacpp_auto_start:
                return {"status": "disabled", "error": "LLAMACPP_AUTO_START is false and server is not running"}

            ok, reason = self.artifacts_ready()
            if not ok:
                self._last_error = reason
                return {"status": "missing_artifacts", "error": reason}

            # Clean dead child if any
            if self._proc is not None and self._proc.poll() is not None:
                self._proc = None

            if self._proc is None:
                cmd = self.build_command()
                creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                self._proc = subprocess.Popen(
                    cmd,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                    creationflags=creation_flags,
                )
                self._started_at = time.time()

            deadline = time.time() + wait_ready_sec
            while time.time() < deadline:
                if self._proc is not None and self._proc.poll() is not None:
                    err_bytes = self._proc.stderr.read() if self._proc.stderr else b""
                    self._last_error = err_bytes.decode("utf-8", errors="ignore")[-500:]
                    self._proc = None
                    return {"status": "crashed", "error": self._last_error}
                if await self.is_healthy():
                    return {"status": "ok", "owned": True, "pid": self._proc.pid if self._proc else None}
                await asyncio.sleep(0.5)

            return {"status": "timeout", "error": "llama-server did not become healthy before timeout"}

    async def restart(self) -> Dict[str, Any]:
        """Restart owned llama-server process (OOM/crash recovery)."""
        await self.stop()
        self._restart_count += 1
        return await self.ensure_running()

    async def stop(self) -> None:
        async with self._lock:
            if self._proc is not None:
                try:
                    self._proc.terminate()
                    await asyncio.to_thread(self._proc.wait, 5)
                except Exception:
                    try:
                        self._proc.kill()
                    except Exception:
                        pass
                finally:
                    self._proc = None

    def telemetry(self) -> Dict[str, Any]:
        return {
            "owned_pid": self._proc.pid if self._proc and self._proc.poll() is None else None,
            "restart_count": self._restart_count,
            "uptime_sec": round(time.time() - self._started_at, 1) if self._started_at and self._proc else 0.0,
            "last_error": self._last_error,
            "server_exe_present": os.path.exists(self.server_exe),
            "model_present": os.path.exists(self.settings.llamacpp_model_path),
            "mmproj_present": bool(
                self.settings.llamacpp_mmproj_path and os.path.exists(self.settings.llamacpp_mmproj_path)
            ),
        }


_lifecycle: Optional[LlamaServerLifecycle] = None


def get_server_lifecycle() -> LlamaServerLifecycle:
    global _lifecycle
    if _lifecycle is None:
        _lifecycle = LlamaServerLifecycle()
    return _lifecycle
