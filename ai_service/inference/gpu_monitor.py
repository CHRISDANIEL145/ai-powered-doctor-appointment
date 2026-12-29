"""Real-time GPU VRAM and host RAM telemetry via PyTorch CUDA & nvidia-smi."""

from __future__ import annotations

from dataclasses import dataclass, asdict
import subprocess
from typing import Any, Dict, Optional

import psutil

from config import get_settings


@dataclass
class GPUSnapshot:
    device_name: str
    cuda_available: bool
    vram_total_mb: int
    vram_used_mb: int
    vram_free_mb: int
    gpu_util_percent: int
    temperature_c: Optional[int]
    ram_total_mb: int
    ram_available_mb: int
    ram_used_percent: float
    hard_ceiling_mb: int
    reserve_mb: int
    within_budget: bool

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


class GPUMonitor:
    """Monitors RTX 5070 12 GB VRAM headroom and host 32 GB DDR5 RAM pressure."""

    def __init__(self, hard_ceiling_mb: int | None = None, reserve_mb: int | None = None) -> None:
        cfg = get_settings()
        self.hard_ceiling_mb = hard_ceiling_mb if hard_ceiling_mb is not None else cfg.ai_vram_hard_ceiling_mb
        self.reserve_mb = reserve_mb if reserve_mb is not None else cfg.ai_vram_reserve_mb

    def _query_nvidia_smi(self) -> Optional[Dict[str, Any]]:
        try:
            out = subprocess.check_output(
                [
                    "nvidia-smi",
                    "--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu",
                    "--format=csv,noheader,nounits",
                ],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2.5,
            ).strip()
            if not out:
                return None
            first_line = out.splitlines()[0]
            parts = [p.strip() for p in first_line.split(",")]
            if len(parts) < 6:
                return None
            return {
                "name": parts[0],
                "total_mb": int(float(parts[1])),
                "used_mb": int(float(parts[2])),
                "free_mb": int(float(parts[3])),
                "util": int(float(parts[4])) if parts[4].replace(".", "", 1).isdigit() else 0,
                "temp": int(float(parts[5])) if parts[5].replace(".", "", 1).isdigit() else None,
            }
        except Exception:
            return None

    def snapshot(self) -> GPUSnapshot:
        vm = psutil.virtual_memory()
        ram_total_mb = int(vm.total / (1024 * 1024))
        ram_avail_mb = int(vm.available / (1024 * 1024))

        smi = self._query_nvidia_smi()
        if smi:
            used_mb = smi["used_mb"]
            total_mb = smi["total_mb"]
            free_mb = smi["free_mb"]
            within_budget = used_mb <= self.hard_ceiling_mb and free_mb >= 256
            return GPUSnapshot(
                device_name=smi["name"],
                cuda_available=True,
                vram_total_mb=total_mb,
                vram_used_mb=used_mb,
                vram_free_mb=free_mb,
                gpu_util_percent=smi["util"],
                temperature_c=smi["temp"],
                ram_total_mb=ram_total_mb,
                ram_available_mb=ram_avail_mb,
                ram_used_percent=float(vm.percent),
                hard_ceiling_mb=self.hard_ceiling_mb,
                reserve_mb=self.reserve_mb,
                within_budget=within_budget,
            )

        # Fallback to torch.cuda if nvidia-smi is unavailable
        try:
            import torch

            if torch.cuda.is_available():
                free_b, total_b = torch.cuda.mem_get_info()
                total_mb = int(total_b / (1024 * 1024))
                free_mb = int(free_b / (1024 * 1024))
                used_mb = max(0, total_mb - free_mb)
                return GPUSnapshot(
                    device_name=torch.cuda.get_device_name(0),
                    cuda_available=True,
                    vram_total_mb=total_mb,
                    vram_used_mb=used_mb,
                    vram_free_mb=free_mb,
                    gpu_util_percent=0,
                    temperature_c=None,
                    ram_total_mb=ram_total_mb,
                    ram_available_mb=ram_avail_mb,
                    ram_used_percent=float(vm.percent),
                    hard_ceiling_mb=self.hard_ceiling_mb,
                    reserve_mb=self.reserve_mb,
                    within_budget=used_mb <= self.hard_ceiling_mb,
                )
        except Exception:
            pass

        return GPUSnapshot(
            device_name="CPU-only",
            cuda_available=False,
            vram_total_mb=0,
            vram_used_mb=0,
            vram_free_mb=0,
            gpu_util_percent=0,
            temperature_c=None,
            ram_total_mb=ram_total_mb,
            ram_available_mb=ram_avail_mb,
            ram_used_percent=float(vm.percent),
            hard_ceiling_mb=self.hard_ceiling_mb,
            reserve_mb=self.reserve_mb,
            within_budget=True,
        )

    def can_admit(self, required_extra_mb: int = 0) -> tuple[bool, str]:
        """Return whether admitting an inference task stays inside the VRAM ceiling."""
        snap = self.snapshot()
        if not snap.cuda_available:
            return True, "CPU mode active"
        if snap.vram_used_mb + required_extra_mb > self.hard_ceiling_mb:
            return (
                False,
                f"VRAM pressure high ({snap.vram_used_mb} MB used + {required_extra_mb} MB > ceiling {self.hard_ceiling_mb} MB)",
            )
        return True, f"VRAM headroom OK ({snap.vram_free_mb} MB free)"


_gpu_monitor: Optional[GPUMonitor] = None


def get_gpu_monitor() -> GPUMonitor:
    global _gpu_monitor
    if _gpu_monitor is None:
        _gpu_monitor = GPUMonitor()
    return _gpu_monitor
