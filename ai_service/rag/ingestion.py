"""Medical knowledge corpus loader, chunker, and persistent FAISS ingestion pipeline."""

from __future__ import annotations

import json
import logging
import os
from typing import Any, Dict, List

from .vector_store import FaissVectorStore

logger = logging.getLogger(__name__)


def chunk_text(text: str, max_chars: int = 750, overlap_chars: int = 100) -> List[str]:
    """Split long clinical passages cleanly on sentence/word boundaries with overlap."""
    cleaned = " ".join(text.split())
    if len(cleaned) <= max_chars:
        return [cleaned] if cleaned else []

    chunks: List[str] = []
    start = 0
    while start < len(cleaned):
        end = min(len(cleaned), start + max_chars)
        if end < len(cleaned):
            split_pos = max(cleaned.rfind(". ", start, end), cleaned.rfind(" ", start, end))
            if split_pos > start + max_chars // 2:
                end = split_pos + 1
        chunk = cleaned[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(cleaned):
            break
        start = max(end - overlap_chars, start + 1)
    return chunks


def load_corpus_files(kb_dir: str) -> List[Dict[str, Any]]:
    """Read curated JSON knowledge documents from disk without executing external code."""
    if not kb_dir or not os.path.isdir(kb_dir):
        return []

    raw_docs: List[Dict[str, Any]] = []
    for filename in sorted(os.listdir(kb_dir)):
        if not filename.endswith(".json"):
            continue
        full_path = os.path.join(kb_dir, filename)
        try:
            with open(full_path, "r", encoding="utf-8") as f:
                payload = json.load(f)
            if isinstance(payload, list):
                raw_docs.extend(item for item in payload if isinstance(item, dict))
            elif isinstance(payload, dict) and isinstance(payload.get("documents"), list):
                raw_docs.extend(item for item in payload["documents"] if isinstance(item, dict))
        except Exception as exc:
            logger.error("Failed loading medical KB file '%s': %s", full_path, exc)
    return raw_docs


def prepare_chunks_for_store(raw_docs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    prepared: List[Dict[str, Any]] = []
    for idx, doc in enumerate(raw_docs):
        base_id = str(doc.get("id") or f"kb_{idx + 1}")
        title = str(doc.get("title") or "Medical Reference").strip()
        body = str(doc.get("content") or doc.get("text") or doc.get("description") or "").strip()
        if not body:
            continue

        # Prepend title/keywords lightly so embeddings capture clinical entity strongly
        keywords = doc.get("keywords") or []
        kw_suffix = f" Related terms: {', '.join(keywords)}." if keywords else ""
        chunks = chunk_text(body)
        for c_idx, chunk in enumerate(chunks):
            chunk_id = base_id if len(chunks) == 1 else f"{base_id}_p{c_idx + 1}"
            text_for_index = f"{title}: {chunk}{kw_suffix if c_idx == 0 else ''}"
            prepared.append(
                {
                    "id": chunk_id,
                    "title": title,
                    "doc_type": doc.get("doc_type", "medical_info"),
                    "specialty": doc.get("specialty", "General physician"),
                    "source": doc.get("source", "MedlinePlus / WHO / NHS Public Guidance"),
                    "source_url": doc.get("source_url", ""),
                    "trust_tier": float(doc.get("trust_tier", 1.0)),
                    "text": text_for_index,
                    "metadata": {
                        "name": title,
                        "type": doc.get("doc_type", "medical_info"),
                        "specialty": doc.get("specialty", "General physician"),
                        "urgency": doc.get("urgency", "low"),
                        "reviewed_date": doc.get("reviewed_date", "2026-01"),
                    },
                }
            )
    return prepared


def ingest_directory_into_store(store: FaissVectorStore, kb_dir: str, force_rebuild: bool = False) -> int:
    """Ingest curated medical corpus into FAISS if empty or forced rebuild."""
    raw_docs = load_corpus_files(kb_dir)
    if not raw_docs:
        return 0
    prepared = prepare_chunks_for_store(raw_docs)
    if force_rebuild:
        store.clear()
    return store.add_documents(prepared, persist=True)
