"""
Backward-compatible VectorRAG facade powered by persistent CPU FAISS + curated KB + HybridReranker.
Replaces the Phase 1 brute-force JSON linear scan while keeping existing service call sites intact.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional

from config import get_settings
from .embeddings import get_embedding_engine
from .ingestion import ingest_directory_into_store
from .reranker import HybridReranker
from .retrieval import MedicalRetriever
from .vector_store import FaissVectorStore

logger = logging.getLogger(__name__)


class VectorRAG:
    """FAISS-backed medical knowledge retriever replacing legacy JSON linear scan."""

    def __init__(self, persist_dir: Optional[str] = None, kb_dir: Optional[str] = None) -> None:
        cfg = get_settings()
        self.persist_dir = persist_dir or cfg.vector_index_dir
        self.kb_dir = kb_dir or cfg.medical_kb_path
        self.embedder = get_embedding_engine()
        self.store = FaissVectorStore(persist_dir=self.persist_dir, embedding_engine=self.embedder)
        self.reranker = HybridReranker()
        self.retriever = MedicalRetriever(vector_store=self.store, reranker=self.reranker)
        self.store.set_rebuild_callback(self.rebuild_index)
        self._initialized = False

    def initialize(self) -> None:
        if self._initialized and self.store.stats()["total_vectors"] > 0:
            return
        if os.path.isdir(self.kb_dir):
            added = ingest_directory_into_store(self.store, self.kb_dir, force_rebuild=False)
            if added > 0:
                logger.info("Ingested %d curated medical chunks into FAISS index", added)
        self._initialized = True

    def rebuild_index(self) -> None:
        if os.path.isdir(self.kb_dir):
            added = ingest_directory_into_store(self.store, self.kb_dir, force_rebuild=True)
            logger.info("Rebuilt FAISS index from medical corpus (%d chunks)", added)

    def add_symptoms(self, symptoms_data: List[Dict[str, Any]]) -> int:
        docs = []
        for s in symptoms_data:
            name = s.get("name", "Symptom")
            docs.append(
                {
                    "id": s.get("id") or f"sym_{name.lower().replace(' ', '_')}",
                    "title": name,
                    "doc_type": "symptom",
                    "specialty": s.get("specialty", "General physician"),
                    "source": s.get("source", "Prescripto Clinical Triage KB"),
                    "text": f"Symptom: {name}. {s.get('description', '')} Recommended specialty: {s.get('specialty', 'General physician')}. Urgency: {s.get('urgency', 'low')}.",
                    "metadata": {
                        "name": name,
                        "specialty": s.get("specialty", "General physician"),
                        "urgency": s.get("urgency", "low"),
                        "type": "symptom",
                    },
                }
            )
        return self.store.add_documents(docs, persist=True)

    def add_diseases(self, diseases_data: List[Dict[str, Any]]) -> int:
        docs = []
        for d in diseases_data:
            name = d.get("name", "Condition")
            syms = ", ".join(d.get("symptoms", []))
            docs.append(
                {
                    "id": d.get("id") or f"dis_{name.lower().replace(' ', '_')}",
                    "title": name,
                    "doc_type": "disease",
                    "specialty": d.get("specialty", "General physician"),
                    "source": d.get("source", "Prescripto Clinical Triage KB"),
                    "text": f"Condition: {name}. {d.get('description', '')} Common symptoms: {syms}. Specialty: {d.get('specialty', 'General physician')}. Urgency: {d.get('urgency', 'low')}.",
                    "metadata": {
                        "name": name,
                        "specialty": d.get("specialty", "General physician"),
                        "urgency": d.get("urgency", "low"),
                        "type": "disease",
                    },
                }
            )
        return self.store.add_documents(docs, persist=True)

    def add_medical_info(self, info_data: List[Dict[str, Any]]) -> int:
        docs = []
        for idx, item in enumerate(info_data):
            title = item.get("title", "Medical Guidance")
            docs.append(
                {
                    "id": item.get("id") or f"info_{title.lower().replace(' ', '_')}_{idx}",
                    "title": title,
                    "doc_type": item.get("doc_type", "medical_info"),
                    "specialty": item.get("specialty", "General physician"),
                    "source": item.get("source", "Prescripto Clinical Triage KB"),
                    "source_url": item.get("source_url", ""),
                    "text": f"{title}: {item.get('content', '')}",
                    "metadata": {
                        "title": title,
                        "category": item.get("category", "general"),
                        "type": "medical_info",
                    },
                }
            )
        return self.store.add_documents(docs, persist=True)

    def search_symptoms(self, query: str, n_results: int = 5) -> List[Dict[str, Any]]:
        self.initialize()
        return self.retriever.retrieve(query=query, top_k=n_results, doc_type="symptom", min_score=0.12)

    def search_diseases(self, query: str, n_results: int = 5) -> List[Dict[str, Any]]:
        self.initialize()
        return self.retriever.retrieve(query=query, top_k=n_results, doc_type="disease", min_score=0.12)

    def search_all(self, query: str, n_results: int = 5) -> List[Dict[str, Any]]:
        self.initialize()
        return self.retriever.retrieve(query=query, top_k=n_results, min_score=0.12)

    def build_grounded_context(self, query: str, n_results: int = 4) -> tuple[str, List[Dict[str, Any]]]:
        self.initialize()
        return self.retriever.build_grounded_context(query=query, top_k=n_results)

    def get_collection_stats(self) -> Dict[str, Any]:
        self.initialize()
        stats = self.store.stats()
        counts = stats.get("counts_by_type", {})
        return {
            **stats,
            "symptoms": counts.get("symptom", 0),
            "diseases": counts.get("disease", 0),
            "medical_info": counts.get("medical_info", 0) + counts.get("clinical_guideline", 0) + counts.get("lab_reference", 0),
            "total": stats.get("total_vectors", 0),
        }


_vector_rag: Optional[VectorRAG] = None


def get_vector_rag() -> VectorRAG:
    global _vector_rag
    if _vector_rag is None:
        _vector_rag = VectorRAG()
    return _vector_rag
