"""
Offline CPU RAG Benchmark & Evaluation Script.
Measures Recall@1, Recall@3, Recall@5, Mean Reciprocal Rank (MRR), index build time,
and query latency across local CPU embedding models with 0 MB GPU VRAM usage.
"""

from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import time
from typing import Dict, List

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from rag.embeddings import EmbeddingEngine
from rag.ingestion import ingest_directory_into_store
from rag.reranker import HybridReranker
from rag.retrieval import MedicalRetriever
from rag.vector_store import FaissVectorStore

EVAL_CASES = [
    {"query": "sudden crushing chest pain radiating to left arm and sweating", "expected_id": "kb_redflag_cardiac"},
    {"query": "facial drooping and slurred speech warning signs", "expected_id": "kb_redflag_neuro"},
    {"query": "throbbing one sided headache with nausea and light sensitivity", "expected_id": "kb_sym_migraine"},
    {"query": "three days of fever cough sore throat body ache", "expected_id": "kb_sym_respiratory"},
    {"query": "burning stomach discomfort heartburn acid reflux after eating", "expected_id": "kb_sym_gastritis_gerd"},
    {"query": "itchy dry eczema skin rash plaques", "expected_id": "kb_sym_dermatology"},
    {"query": "irregular periods pelvic cramps polycystic ovary screening", "expected_id": "kb_sym_gynecology"},
    {"query": "infant toddler fever dehydration warning signs", "expected_id": "kb_sym_pediatrics"},
    {"query": "low hemoglobin white blood cell count platelets cbc lab report", "expected_id": "kb_lab_cbc"},
    {"query": "hba1c 6.8 percent fasting blood glucose diabetes range", "expected_id": "kb_lab_metabolic"},
    {"query": "high ldl cholesterol triglycerides lipid profile test", "expected_id": "kb_lab_lipids"},
    {"query": "elevated alt sgpt ast liver enzymes creatinine egfr", "expected_id": "kb_lab_renal_hepatic"},
    {"query": "elevated tsh thyroid function fatigue", "expected_id": "kb_lab_thyroid"},
    {"query": "can ai prescribe antibiotics dose for infection", "expected_id": "kb_safety_medication"},
    {"query": "repeated high blood pressure 150/95 reading", "expected_id": "kb_hypertension"},
]


def evaluate_model(model_name: str) -> Dict[str, object]:
    kb_dir = str(Path(__file__).resolve().parent.parent / "data" / "knowledge_base")
    t_load0 = time.perf_counter()
    embedder = EmbeddingEngine(model_name=model_name, fallback_model=model_name, device="cpu")
    _ = embedder.dimension
    load_sec = time.perf_counter() - t_load0

    with tempfile.TemporaryDirectory() as tmpdir:
        store = FaissVectorStore(persist_dir=tmpdir, embedding_engine=embedder)
        t_idx0 = time.perf_counter()
        total_chunks = ingest_directory_into_store(store, kb_dir, force_rebuild=True)
        index_sec = time.perf_counter() - t_idx0

        retriever = MedicalRetriever(store, HybridReranker())
        r1 = r3 = r5 = 0
        rr_sum = 0.0
        latencies_ms: List[float] = []

        for case in EVAL_CASES:
            t0 = time.perf_counter()
            hits = retriever.retrieve(case["query"], top_k=5, min_score=0.0)
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)

            hit_ids = [h["id"].split("_p")[0] for h in hits]
            exp = case["expected_id"]
            if exp in hit_ids[:1]:
                r1 += 1
            if exp in hit_ids[:3]:
                r3 += 1
            if exp in hit_ids[:5]:
                r5 += 1
            if exp in hit_ids:
                rank = hit_ids.index(exp) + 1
                rr_sum += 1.0 / rank

        n = len(EVAL_CASES)
        return {
            "model": model_name,
            "active_model": embedder.active_model_name,
            "dimension": embedder.dimension,
            "chunks_indexed": total_chunks,
            "load_time_sec": round(load_sec, 3),
            "index_time_sec": round(index_sec, 3),
            "recall_at_1": round(r1 / n, 4),
            "recall_at_3": round(r3 / n, 4),
            "recall_at_5": round(r5 / n, 4),
            "mrr": round(rr_sum / n, 4),
            "mean_query_ms": round(sum(latencies_ms) / len(latencies_ms), 2),
        }


if __name__ == "__main__":
    models = sys.argv[1:] or ["sentence-transformers/all-MiniLM-L6-v2"]
    results = [evaluate_model(m) for m in models]
    print(json.dumps(results, indent=2))
