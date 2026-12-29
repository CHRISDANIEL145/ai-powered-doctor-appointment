"""Persistent disk-backed FAISS vector store with checksum validation and safe atomic writes."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
from typing import Any, Callable, Dict, List, Optional

import faiss
import numpy as np

from .embeddings import EmbeddingEngine, get_embedding_engine

logger = logging.getLogger(__name__)


class FaissVectorStore:
    """
    Persistent FAISS (`IndexFlatIP`) store over L2-normalized CPU embeddings.
    Provides deduplication, metadata filtering, checksum verification, and corruption recovery.
    """

    def __init__(
        self,
        persist_dir: str,
        embedding_engine: Optional[EmbeddingEngine] = None,
    ) -> None:
        self.persist_dir = persist_dir
        self.embedder = embedding_engine or get_embedding_engine()
        self.index_path = os.path.join(self.persist_dir, "medical_rag.faiss")
        self.records_path = os.path.join(self.persist_dir, "medical_records.json")
        self.manifest_path = os.path.join(self.persist_dir, "manifest.json")
        self._lock = threading.RLock()

        self._index: Optional[faiss.IndexFlatIP] = None
        self._records: List[Dict[str, Any]] = []
        self._content_hashes: set[str] = set()
        self._corrupted_detected: bool = False
        self._rebuild_callback: Optional[Callable[[], None]] = None

        os.makedirs(self.persist_dir, exist_ok=True)
        self._load()

    def set_rebuild_callback(self, callback: Callable[[], None]) -> None:
        self._rebuild_callback = callback

    @staticmethod
    def _sha256_file(path: str) -> str:
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                h.update(chunk)
        return h.hexdigest()

    @staticmethod
    def _doc_hash(text: str, doc_type: str, title: str) -> str:
        norm = f"{doc_type.lower()}::{title.lower().strip()}::{' '.join(text.lower().split())}"
        return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:24]

    def _init_empty(self, dim: Optional[int] = None) -> None:
        d = dim or 384
        self._index = faiss.IndexFlatIP(d)
        self._records = []
        self._content_hashes = set()

    def _load(self) -> None:
        with self._lock:
            if not (os.path.exists(self.index_path) and os.path.exists(self.records_path)):
                self._init_empty()
                return

            try:
                if os.path.exists(self.manifest_path):
                    with open(self.manifest_path, "r", encoding="utf-8") as mf:
                        manifest = json.load(mf)
                    expected_faiss_sha = manifest.get("faiss_sha256")
                    expected_rec_sha = manifest.get("records_sha256")
                    if expected_faiss_sha and expected_faiss_sha != self._sha256_file(self.index_path):
                        raise ValueError("FAISS index checksum mismatch")
                    if expected_rec_sha and expected_rec_sha != self._sha256_file(self.records_path):
                        raise ValueError("Metadata store checksum mismatch")

                idx = faiss.read_index(self.index_path)
                with open(self.records_path, "r", encoding="utf-8") as rf:
                    records = json.load(rf)

                if not isinstance(records, list) or idx.ntotal != len(records):
                    raise ValueError(
                        f"FAISS vector count ({idx.ntotal}) != metadata count ({len(records) if isinstance(records, list) else -1})"
                    )

                self._index = idx
                self._records = records
                self._content_hashes = {r["content_hash"] for r in records if "content_hash" in r}
                self._corrupted_detected = False
            except Exception as exc:
                logger.error("Corrupted FAISS store detected (%s). Reinitializing clean index.", exc)
                self._corrupted_detected = True
                self._init_empty()

    def save(self) -> None:
        """Persist FAISS index, JSON records, and SHA256 manifest atomically."""
        with self._lock:
            if self._index is None:
                self._init_empty()
            os.makedirs(self.persist_dir, exist_ok=True)

            tmp_idx = self.index_path + ".tmp"
            tmp_rec = self.records_path + ".tmp"
            tmp_man = self.manifest_path + ".tmp"

            faiss.write_index(self._index, tmp_idx)
            with open(tmp_rec, "w", encoding="utf-8") as rf:
                json.dump(self._records, rf, ensure_ascii=False, indent=2)

            os.replace(tmp_idx, self.index_path)
            os.replace(tmp_rec, self.records_path)

            manifest = {
                "version": 1,
                "embedding_model": self.embedder.active_model_name,
                "dimension": int(self._index.d),
                "total_vectors": int(self._index.ntotal),
                "faiss_sha256": self._sha256_file(self.index_path),
                "records_sha256": self._sha256_file(self.records_path),
            }
            with open(tmp_man, "w", encoding="utf-8") as mf:
                json.dump(manifest, mf, indent=2)
            os.replace(tmp_man, self.manifest_path)

    def clear(self) -> None:
        with self._lock:
            self._init_empty(dim=self.embedder.dimension)
            self.save()

    def add_documents(self, docs: List[Dict[str, Any]], persist: bool = True) -> int:
        """
        Add deduplicated documents to FAISS.
        Each item expects `text` (or `content`) and optional `id`, `title`, `doc_type`, `specialty`, `source`, `source_url`, `metadata`.
        """
        if not docs:
            return 0

        with self._lock:
            dim = self.embedder.dimension
            if self._index is None or self._index.d != dim:
                if self._records:
                    # Re-embed existing records if dimension changed across model switches
                    existing_texts = [r["text"] for r in self._records]
                    existing_vecs = self.embedder.encode_documents(existing_texts)
                    self._index = faiss.IndexFlatIP(dim)
                    if len(existing_vecs) > 0:
                        self._index.add(existing_vecs)
                else:
                    self._init_empty(dim=dim)

            new_records: List[Dict[str, Any]] = []
            new_texts: List[str] = []

            for item in docs:
                text = str(item.get("text") or item.get("content") or "").strip()
                if not text:
                    continue
                doc_type = str(item.get("doc_type") or item.get("metadata", {}).get("type") or "medical_info")
                title = str(item.get("title") or item.get("metadata", {}).get("name") or doc_type)
                dhash = self._doc_hash(text, doc_type, title)
                if dhash in self._content_hashes:
                    continue

                meta = dict(item.get("metadata") or {})
                record = {
                    "id": str(item.get("id") or f"{doc_type}_{len(self._records) + len(new_records) + 1}"),
                    "title": title,
                    "doc_type": doc_type,
                    "specialty": item.get("specialty") or meta.get("specialty") or "General physician",
                    "source": item.get("source") or meta.get("source") or "Clinical Reference Corpus",
                    "source_url": item.get("source_url") or meta.get("source_url") or "",
                    "trust_tier": float(item.get("trust_tier") or 1.0),
                    "text": text,
                    "metadata": meta,
                    "content_hash": dhash,
                }
                self._content_hashes.add(dhash)
                new_records.append(record)
                new_texts.append(text)

            if not new_records:
                return 0

            vectors = self.embedder.encode_documents(new_texts)
            if self._index is None:
                self._init_empty(dim=vectors.shape[1])
            self._index.add(vectors)
            self._records.extend(new_records)

            if persist:
                self.save()
            return len(new_records)

    def search(
        self,
        query: str,
        top_k: int = 5,
        doc_type: Optional[str] = None,
        specialty: Optional[str] = None,
        min_score: float = 0.15,
    ) -> List[Dict[str, Any]]:
        """Run FAISS dense inner-product search with post-filtering over normalized vectors."""
        if not query or not query.strip():
            return []

        with self._lock:
            if self._corrupted_detected and self._rebuild_callback is not None:
                self._corrupted_detected = False
                self._rebuild_callback()

            if self._index is None or self._index.ntotal == 0 or not self._records:
                return []

            query_vec = self.embedder.encode_query(query)
            if query_vec.shape[1] != self._index.d:
                logger.warning(
                    "Embedding dim mismatch (%d vs %d); triggering rebuild if callback present",
                    query_vec.shape[1],
                    self._index.d,
                )
                if self._rebuild_callback is not None:
                    self._rebuild_callback()
                if self._index is None or self._index.ntotal == 0 or query_vec.shape[1] != self._index.d:
                    return []

            # Fetch wider pool when metadata filter is active
            fetch_k = min(self._index.ntotal, top_k * 4 if (doc_type or specialty) else top_k * 2)
            scores, indices = self._index.search(query_vec, max(1, fetch_k))

            results: List[Dict[str, Any]] = []
            for score, idx in zip(scores[0], indices[0]):
                if idx < 0 or idx >= len(self._records):
                    continue
                rec = self._records[idx]
                if doc_type and rec.get("doc_type") != doc_type:
                    continue
                if specialty and rec.get("specialty", "").lower() != specialty.lower():
                    continue
                sim = float(score)
                if sim < min_score:
                    continue
                results.append(
                    {
                        "id": rec["id"],
                        "title": rec["title"],
                        "doc_type": rec["doc_type"],
                        "specialty": rec["specialty"],
                        "source": rec["source"],
                        "source_url": rec.get("source_url", ""),
                        "trust_tier": rec.get("trust_tier", 1.0),
                        "text": rec["text"],
                        "metadata": rec.get("metadata", {}),
                        "dense_score": round(sim, 4),
                        "similarity": round(sim, 4),
                    }
                )
                if len(results) >= top_k:
                    break

            return results

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            counts: Dict[str, int] = {}
            for rec in self._records:
                dt = rec.get("doc_type", "unknown")
                counts[dt] = counts.get(dt, 0) + 1
            return {
                "backend": "faiss-cpu",
                "index_type": "IndexFlatIP",
                "total_vectors": int(self._index.ntotal) if self._index else 0,
                "dimension": int(self._index.d) if self._index else self.embedder.dimension,
                "embedding_model": self.embedder.active_model_name,
                "counts_by_type": counts,
                "persist_dir": self.persist_dir,
                "corrupted_recovered": self._corrupted_detected,
            }
