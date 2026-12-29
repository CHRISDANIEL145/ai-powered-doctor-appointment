"""CPU-only sentence embedding engine for persistent FAISS RAG."""

from __future__ import annotations

import logging
import os
import threading
from typing import List, Optional

import numpy as np

from config import get_settings

logger = logging.getLogger(__name__)


class EmbeddingEngine:
    """
    Loads compact English sentence embeddings strictly on CPU (0 MB GPU VRAM).
    Supports asymmetric BGE query prefixes for improved medical retrieval precision.
    """

    BGE_QUERY_PREFIX = "Represent this sentence for searching relevant passages: "

    def __init__(
        self,
        model_name: Optional[str] = None,
        fallback_model: Optional[str] = None,
        device: str = "cpu",
    ) -> None:
        cfg = get_settings()
        self.requested_model = model_name or cfg.embedding_model_name
        self.fallback_model = fallback_model or cfg.embedding_fallback_model
        self.device = "cpu" if device != "cpu" else device  # Strictly CPU for VRAM isolation
        self.active_model_name: str = self.requested_model
        self._model = None
        self._dimension: Optional[int] = None
        self._lock = threading.Lock()

    def _load_model(self) -> None:
        if self._model is not None:
            return
        from sentence_transformers import SentenceTransformer

        candidates = [self.requested_model]
        local_bge_dir = r"C:\AI_Models\bge-small-en-v1.5"
        if os.path.isdir(local_bge_dir) and local_bge_dir not in candidates:
            candidates.insert(0, local_bge_dir)
        if self.fallback_model and self.fallback_model not in candidates:
            candidates.append(self.fallback_model)

        last_exc: Optional[Exception] = None
        for candidate in candidates:
            try:
                is_local_dir = os.path.isdir(candidate)
                try:
                    self._model = SentenceTransformer(
                        candidate,
                        device="cpu",
                        local_files_only=True if is_local_dir else True,
                    )
                except Exception:
                    self._model = SentenceTransformer(candidate, device="cpu", local_files_only=False)
                self.active_model_name = candidate
                dim_fn = getattr(self._model, "get_embedding_dimension", None) or self._model.get_sentence_embedding_dimension
                self._dimension = int(dim_fn())
                logger.info("Loaded CPU embedding model '%s' (dim=%d)", candidate, self._dimension)
                return
            except Exception as exc:
                last_exc = exc
                logger.warning("Failed loading embedding model '%s': %s", candidate, exc)

        raise RuntimeError(f"Unable to load any CPU embedding model: {last_exc}")

    @property
    def dimension(self) -> int:
        if self._dimension is None:
            with self._lock:
                self._load_model()
        return int(self._dimension or 384)

    def _is_bge_model(self) -> bool:
        return "bge" in self.active_model_name.lower()

    def encode_documents(self, texts: List[str], batch_size: int = 32) -> np.ndarray:
        """Encode document chunks into L2-normalized float32 numpy vectors."""
        if not texts:
            return np.zeros((0, self.dimension), dtype="float32")
        with self._lock:
            self._load_model()
            assert self._model is not None
            vecs = self._model.encode(
                texts,
                batch_size=batch_size,
                convert_to_numpy=True,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
        return np.asarray(vecs, dtype="float32")

    def encode_query(self, query: str) -> np.ndarray:
        """Encode a search query into a L2-normalized float32 vector of shape (1, dim)."""
        with self._lock:
            self._load_model()
            assert self._model is not None
            text = f"{self.BGE_QUERY_PREFIX}{query}" if self._is_bge_model() else query
            vec = self._model.encode(
                [text],
                convert_to_numpy=True,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
        return np.asarray(vec, dtype="float32")

    def info(self) -> dict:
        return {
            "requested_model": self.requested_model,
            "active_model": self.active_model_name,
            "device": self.device,
            "loaded": self._model is not None,
            "dimension": self._dimension,
        }


_embedding_engine: Optional[EmbeddingEngine] = None


def get_embedding_engine() -> EmbeddingEngine:
    global _embedding_engine
    if _embedding_engine is None:
        _embedding_engine = EmbeddingEngine()
    return _embedding_engine
