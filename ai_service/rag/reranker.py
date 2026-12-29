"""Hybrid dense + lexical + clinical trust-tier reranker for medical RAG."""

from __future__ import annotations

import re
from typing import Any, Dict, List

_TOKEN_RE = re.compile(r"[a-z0-9]+")
_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "for", "from",
    "have", "how", "i", "in", "is", "it", "may", "my", "of", "on", "or", "should",
    "that", "the", "this", "to", "what", "when", "which", "with", "you", "your",
}


def _keywords(text: str) -> set[str]:
    return {t for t in _TOKEN_RE.findall(text.lower()) if len(t) > 2 and t not in _STOPWORDS}


class HybridReranker:
    """
    Re-scores candidate FAISS chunks by combining normalized dense cosine similarity,
    lexical medical-term overlap (title weighted higher than body), and source trust tier.
    """

    def __init__(self, dense_weight: float = 0.65, lexical_weight: float = 0.25, trust_weight: float = 0.10) -> None:
        self.dense_weight = dense_weight
        self.lexical_weight = lexical_weight
        self.trust_weight = trust_weight

    def rerank(self, query: str, candidates: List[Dict[str, Any]], top_k: int = 5) -> List[Dict[str, Any]]:
        if not candidates:
            return []

        q_tokens = _keywords(query)
        rescored: List[Dict[str, Any]] = []
        for cand in candidates:
            dense = max(0.0, min(1.0, float(cand.get("dense_score", cand.get("similarity", 0.0)))))
            if q_tokens:
                title_tokens = _keywords(cand.get("title", ""))
                body_tokens = _keywords(cand.get("text", ""))
                title_overlap = len(q_tokens & title_tokens) / len(q_tokens)
                body_overlap = len(q_tokens & body_tokens) / len(q_tokens)
                lexical = min(1.0, (0.6 * title_overlap) + (0.4 * body_overlap))
            else:
                lexical = 0.0

            trust = max(0.5, min(1.0, float(cand.get("trust_tier", 0.9))))
            combined = (self.dense_weight * dense) + (self.lexical_weight * lexical) + (self.trust_weight * trust)

            updated = dict(cand)
            updated["lexical_score"] = round(lexical, 4)
            updated["score"] = round(combined, 4)
            rescored.append(updated)

        rescored.sort(key=lambda item: (item["score"], item.get("dense_score", 0.0)), reverse=True)
        return rescored[:top_k]
