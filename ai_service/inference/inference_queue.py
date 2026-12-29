"""Priority-aware single-GPU inference queue with timeouts, cancellation, and OOM recovery."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from enum import IntEnum
import itertools
import time
from typing import Any, Awaitable, Callable, Dict, Optional
import uuid


class Priority(IntEnum):
    """Scheduling priorities for local GPU/AI tasks (lower executes sooner)."""

    APPOINTMENT = 1
    CHAT = 2
    DOCUMENT = 3
    INDEXING = 4


class QueueCapacityError(RuntimeError):
    """Raised when the inference queue reaches maximum depth."""


class QueueTimeoutError(TimeoutError):
    """Raised when an inference task exceeds its configured execution/wait budget."""


@dataclass(order=True)
class _QueueItem:
    priority: int
    seq: int
    request_id: str = field(compare=False)
    task_name: str = field(compare=False)
    submitted_at: float = field(compare=False)
    timeout_sec: float = field(compare=False)
    coro_factory: Callable[[], Awaitable[Any]] = field(compare=False)
    future: asyncio.Future = field(compare=False)
    cancelled: bool = field(default=False, compare=False)


class InferenceQueue:
    """
    Controls concurrency on the 12 GB RTX 5070 GPU.
    Ensures deterministic single-model residency and bounded queue depth.
    """

    def __init__(
        self,
        max_depth: int = 24,
        max_concurrent_gpu: int = 1,
        default_timeout_sec: float = 60.0,
    ) -> None:
        self.max_depth = max_depth
        self.max_concurrent_gpu = max(1, max_concurrent_gpu)
        self.default_timeout_sec = default_timeout_sec
        self._queue: asyncio.PriorityQueue[_QueueItem] = asyncio.PriorityQueue(maxsize=max_depth)
        self._gpu_semaphore = asyncio.Semaphore(self.max_concurrent_gpu)
        self._active_streams: int = 0
        self._seq_counter = itertools.count()
        self._workers: list[asyncio.Task[None]] = []
        self._active_items: Dict[str, _QueueItem] = {}
        self._active_tasks: Dict[str, asyncio.Task[Any]] = {}
        self._running = False
        self._stats = {
            "submitted": 0,
            "completed": 0,
            "failed": 0,
            "cancelled": 0,
            "timed_out": 0,
            "oom_recoveries": 0,
            "peak_depth": 0,
        }
        self._oom_recovery_callback: Optional[Callable[[], Awaitable[None]]] = None

    def set_oom_recovery_callback(self, callback: Callable[[], Awaitable[None]]) -> None:
        self._oom_recovery_callback = callback

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._workers = [
            asyncio.create_task(self._worker_loop(idx), name=f"inference-worker-{idx}")
            for idx in range(self.max_concurrent_gpu)
        ]

    async def stop(self) -> None:
        self._running = False
        for task in self._workers:
            task.cancel()
        if self._workers:
            await asyncio.gather(*self._workers, return_exceptions=True)
        self._workers.clear()

    @staticmethod
    def _is_oom_error(exc: BaseException) -> bool:
        msg = str(exc).lower()
        return (
            "out of memory" in msg
            or "cuda error" in msg
            or "cudamalloc" in msg
            or exc.__class__.__name__ == "OutOfMemoryError"
        )

    async def _worker_loop(self, worker_idx: int) -> None:
        while self._running:
            item = await self._queue.get()
            try:
                if item.cancelled or item.future.done():
                    self._stats["cancelled"] += 1
                    continue

                async def _execute() -> Any:
                    return await item.coro_factory()

                run_task = asyncio.create_task(_execute())
                self._active_tasks[item.request_id] = run_task
                try:
                    async with self._gpu_semaphore:
                        result = await asyncio.wait_for(run_task, timeout=item.timeout_sec)
                    if not item.future.done():
                        item.future.set_result(result)
                    self._stats["completed"] += 1
                except asyncio.TimeoutError:
                    self._stats["timed_out"] += 1
                    if not item.future.done():
                        item.future.set_exception(
                            QueueTimeoutError(
                                f"Inference task '{item.task_name}' exceeded {item.timeout_sec:.1f}s timeout"
                            )
                        )
                except asyncio.CancelledError:
                    self._stats["cancelled"] += 1
                    if not item.future.done():
                        item.future.cancel()
                except Exception as exc:
                    if self._is_oom_error(exc) and self._oom_recovery_callback is not None:
                        self._stats["oom_recoveries"] += 1
                        try:
                            await self._oom_recovery_callback()
                        except Exception:
                            pass
                    self._stats["failed"] += 1
                    if not item.future.done():
                        item.future.set_exception(exc)
                finally:
                    self._active_tasks.pop(item.request_id, None)
            finally:
                self._active_items.pop(item.request_id, None)
                self._queue.task_done()

    async def enqueue(
        self,
        coro_factory: Callable[[], Awaitable[Any]],
        priority: Priority = Priority.CHAT,
        task_name: str = "inference",
        timeout_sec: float | None = None,
        request_id: str | None = None,
    ) -> Any:
        if not self._running:
            await self.start()

        if self._queue.full():
            raise QueueCapacityError(
                f"Inference queue is full ({self.max_depth} pending tasks). Please retry shortly."
            )

        loop = asyncio.get_running_loop()
        req_id = request_id or str(uuid.uuid4())
        future = loop.create_future()
        item = _QueueItem(
            priority=int(priority),
            seq=next(self._seq_counter),
            request_id=req_id,
            task_name=task_name,
            submitted_at=time.perf_counter(),
            timeout_sec=timeout_sec if timeout_sec is not None else self.default_timeout_sec,
            coro_factory=coro_factory,
            future=future,
        )
        self._active_items[req_id] = item
        self._queue.put_nowait(item)
        self._stats["submitted"] += 1
        self._stats["peak_depth"] = max(self._stats["peak_depth"], self._queue.qsize())
        return await future

    def cancel(self, request_id: str) -> bool:
        """Cancel a queued or running task by request_id."""
        item = self._active_items.get(request_id)
        if item is None:
            return False
        item.cancelled = True
        if not item.future.done():
            item.future.cancel()
        running_task = self._active_tasks.get(request_id)
        if running_task is not None and not running_task.done():
            running_task.cancel()
        return True

    @asynccontextmanager
    async def acquire_stream_slot(self, timeout_sec: float = 15.0):
        """Acquire mutual-exclusion GPU slot for SSE streaming so streams never collide with queued GPU jobs."""
        if not self._running:
            await self.start()
        if self._active_streams + self._queue.qsize() >= self.max_depth:
            raise QueueCapacityError(f"Inference queue is full ({self.max_depth} active/queued requests).")
        self._stats["submitted"] += 1
        try:
            await asyncio.wait_for(self._gpu_semaphore.acquire(), timeout=timeout_sec)
        except asyncio.TimeoutError as exc:
            self._stats["timed_out"] += 1
            raise QueueTimeoutError(f"Timed out waiting {timeout_sec:.1f}s for GPU stream slot") from exc

        self._active_streams += 1
        completed_ok = False
        try:
            yield
            completed_ok = True
        finally:
            self._active_streams = max(0, self._active_streams - 1)
            self._gpu_semaphore.release()
            if completed_ok:
                self._stats["completed"] += 1
            else:
                self._stats["failed"] += 1

    def stats(self) -> Dict[str, Any]:
        return {
            **self._stats,
            "queued": self._queue.qsize(),
            "in_flight": len(self._active_tasks) + self._active_streams,
            "active_streams": self._active_streams,
            "max_depth": self.max_depth,
            "max_concurrent_gpu": self.max_concurrent_gpu,
        }


_inference_queue: Optional[InferenceQueue] = None


def get_inference_queue() -> InferenceQueue:
    global _inference_queue
    if _inference_queue is None:
        from config import get_settings

        cfg = get_settings()
        _inference_queue = InferenceQueue(
            max_depth=cfg.ai_max_queue_depth,
            max_concurrent_gpu=1 if cfg.ai_single_model_residency else 2,
            default_timeout_sec=float(cfg.ai_request_timeout_sec),
        )
    return _inference_queue
