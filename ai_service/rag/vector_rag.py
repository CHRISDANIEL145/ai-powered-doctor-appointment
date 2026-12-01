"""
FAISS Vector RAG implementation for medical knowledge retrieval.
"""
from sentence_transformers import SentenceTransformer
from typing import List, Dict, Any, Optional
import numpy as np
import json
import os
from config import get_settings

settings = get_settings()


class VectorRAG:
    """Vector-based RAG using FAISS for medical knowledge retrieval."""
    
    def __init__(self, persist_dir: str = None):
        self.persist_dir = persist_dir or settings.chroma_persist_dir
        
        # Ensure directory exists
        os.makedirs(self.persist_dir, exist_ok=True)
        
        # Initialize embedding model (runs locally)
        self.embedding_model = SentenceTransformer('all-MiniLM-L6-v2')
        
        # In-memory storage (for simplicity - production should use FAISS index)
        self.symptoms_data = []
        self.diseases_data = []
        self.medical_info_data = []
        
        # Load existing data if available
        self._load_data()
    
    def _get_embeddings(self, texts: List[str]) -> np.ndarray:
        """Generate embeddings for texts."""
        return self.embedding_model.encode(texts)
    
    def _cosine_similarity(self, a: np.ndarray, b: np.ndarray) -> float:
        """Calculate cosine similarity between two vectors."""
        return np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b))
    
    def _save_data(self):
        """Save data to disk."""
        data = {
            "symptoms": self.symptoms_data,
            "diseases": self.diseases_data,
            "medical_info": self.medical_info_data
        }
        with open(os.path.join(self.persist_dir, "knowledge_base.json"), "w") as f:
            json.dump(data, f)
    
    def _load_data(self):
        """Load data from disk."""
        path = os.path.join(self.persist_dir, "knowledge_base.json")
        if os.path.exists(path):
            with open(path, "r") as f:
                data = json.load(f)
                self.symptoms_data = data.get("symptoms", [])
                self.diseases_data = data.get("diseases", [])
                self.medical_info_data = data.get("medical_info", [])
    
    async def add_symptoms(self, symptoms_data: List[Dict[str, Any]]) -> None:
        """Add symptom data to the symptoms collection."""
        for item in symptoms_data:
            doc = item.get("description", "")
            embedding = self._get_embeddings([doc])[0].tolist()
            self.symptoms_data.append({
                "id": item.get("id", f"symptom_{len(self.symptoms_data)}"),
                "content": doc,
                "embedding": embedding,
                "metadata": {
                    "symptom_name": item.get("name", ""),
                    "related_conditions": item.get("conditions", []),
                    "specialty": item.get("specialty", ""),
                }
            })
        self._save_data()
    
    async def add_diseases(self, diseases_data: List[Dict[str, Any]]) -> None:
        """Add disease data to the diseases collection."""
        for item in diseases_data:
            doc = item.get("description", "")
            embedding = self._get_embeddings([doc])[0].tolist()
            self.diseases_data.append({
                "id": item.get("id", f"disease_{len(self.diseases_data)}"),
                "content": doc,
                "embedding": embedding,
                "metadata": {
                    "disease_name": item.get("name", ""),
                    "symptoms": item.get("symptoms", []),
                    "specialty": item.get("specialty", ""),
                    "urgency": item.get("urgency", "medium")
                }
            })
        self._save_data()
    
    async def add_medical_info(self, info_data: List[Dict[str, Any]]) -> None:
        """Add general medical information."""
        for item in info_data:
            doc = item.get("content", "")
            embedding = self._get_embeddings([doc])[0].tolist()
            self.medical_info_data.append({
                "id": item.get("id", f"info_{len(self.medical_info_data)}"),
                "content": doc,
                "embedding": embedding,
                "metadata": {
                    "topic": item.get("topic", ""),
                    "category": item.get("category", ""),
                    "source": item.get("source", "")
                }
            })
        self._save_data()
    
    def _search_collection(
        self,
        collection: List[Dict],
        query_embedding: np.ndarray,
        n_results: int
    ) -> List[Dict[str, Any]]:
        """Search a collection using cosine similarity."""
        if not collection:
            return []
        
        results = []
        for item in collection:
            item_embedding = np.array(item["embedding"])
            similarity = self._cosine_similarity(query_embedding, item_embedding)
            results.append({
                "content": item["content"],
                "metadata": item["metadata"],
                "similarity": float(similarity)
            })
        
        # Sort by similarity and return top n
        results.sort(key=lambda x: x["similarity"], reverse=True)
        return results[:n_results]
    
    async def search_symptoms(
        self,
        query: str,
        n_results: int = 5
    ) -> List[Dict[str, Any]]:
        """Search for symptoms matching the query."""
        query_embedding = self._get_embeddings([query])[0]
        return self._search_collection(self.symptoms_data, query_embedding, n_results)
    
    async def search_diseases(
        self,
        query: str,
        n_results: int = 5
    ) -> List[Dict[str, Any]]:
        """Search for diseases matching the query."""
        query_embedding = self._get_embeddings([query])[0]
        return self._search_collection(self.diseases_data, query_embedding, n_results)
    
    async def search_medical_info(
        self,
        query: str,
        n_results: int = 5
    ) -> List[Dict[str, Any]]:
        """Search for general medical information."""
        query_embedding = self._get_embeddings([query])[0]
        return self._search_collection(self.medical_info_data, query_embedding, n_results)
    
    async def search_all(
        self,
        query: str,
        n_results: int = 3
    ) -> Dict[str, List[Dict[str, Any]]]:
        """Search across all collections."""
        return {
            "symptoms": await self.search_symptoms(query, n_results),
            "diseases": await self.search_diseases(query, n_results),
            "medical_info": await self.search_medical_info(query, n_results)
        }
    
    def get_collection_stats(self) -> Dict[str, int]:
        """Get document counts for all collections."""
        return {
            "symptoms": len(self.symptoms_data),
            "diseases": len(self.diseases_data),
            "medical_info": len(self.medical_info_data)
        }


# Singleton instance
_vector_rag: Optional[VectorRAG] = None


def get_vector_rag() -> VectorRAG:
    """Get or create the VectorRAG singleton."""
    global _vector_rag
    if _vector_rag is None:
        _vector_rag = VectorRAG()
    return _vector_rag
