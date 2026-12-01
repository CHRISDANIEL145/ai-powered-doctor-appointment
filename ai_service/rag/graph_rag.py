"""
Neo4j Graph RAG implementation for medical knowledge graph.
"""
from neo4j import AsyncGraphDatabase
from typing import List, Dict, Any, Optional
from config import get_settings

settings = get_settings()


class GraphRAG:
    """Graph-based RAG using Neo4j for medical knowledge relationships."""
    
    def __init__(self, uri: str = None, user: str = None, password: str = None):
        self.uri = uri or settings.neo4j_uri
        self.user = user or settings.neo4j_user
        self.password = password or settings.neo4j_password
        self.driver = None
        self._initialized = False
    
    async def connect(self):
        """Connect to Neo4j database."""
        if not self.driver:
            self.driver = AsyncGraphDatabase.driver(
                self.uri,
                auth=(self.user, self.password)
            )
        return self
    
    async def close(self):
        """Close the database connection."""
        if self.driver:
            await self.driver.close()
            self.driver = None
    
    async def initialize_schema(self):
        """Create indexes and constraints for the medical knowledge graph."""
        if self._initialized:
            return
        
        async with self.driver.session() as session:
            # Create constraints and indexes
            queries = [
                "CREATE CONSTRAINT IF NOT EXISTS FOR (s:Symptom) REQUIRE s.name IS UNIQUE",
                "CREATE CONSTRAINT IF NOT EXISTS FOR (d:Disease) REQUIRE d.name IS UNIQUE",
                "CREATE CONSTRAINT IF NOT EXISTS FOR (sp:Specialty) REQUIRE sp.name IS UNIQUE",
                "CREATE INDEX IF NOT EXISTS FOR (s:Symptom) ON (s.name)",
                "CREATE INDEX IF NOT EXISTS FOR (d:Disease) ON (d.name)"
            ]
            
            for query in queries:
                try:
                    await session.run(query)
                except Exception:
                    pass  # Constraint may already exist
        
        self._initialized = True
    
    async def add_symptom(self, name: str, description: str = "", severity_range: str = "1-10"):
        """Add a symptom node to the graph."""
        async with self.driver.session() as session:
            query = """
            MERGE (s:Symptom {name: $name})
            SET s.description = $description, s.severity_range = $severity_range
            RETURN s
            """
            await session.run(query, name=name, description=description, severity_range=severity_range)
    
    async def add_disease(self, name: str, description: str = "", urgency: str = "medium"):
        """Add a disease node to the graph."""
        async with self.driver.session() as session:
            query = """
            MERGE (d:Disease {name: $name})
            SET d.description = $description, d.urgency = $urgency
            RETURN d
            """
            await session.run(query, name=name, description=description, urgency=urgency)
    
    async def add_specialty(self, name: str, description: str = ""):
        """Add a medical specialty node."""
        async with self.driver.session() as session:
            query = """
            MERGE (sp:Specialty {name: $name})
            SET sp.description = $description
            RETURN sp
            """
            await session.run(query, name=name, description=description)
    
    async def link_symptom_to_disease(self, symptom: str, disease: str, weight: float = 1.0):
        """Create relationship between symptom and disease."""
        async with self.driver.session() as session:
            query = """
            MATCH (s:Symptom {name: $symptom})
            MATCH (d:Disease {name: $disease})
            MERGE (s)-[r:INDICATES]->(d)
            SET r.weight = $weight
            RETURN r
            """
            await session.run(query, symptom=symptom, disease=disease, weight=weight)
    
    async def link_disease_to_specialty(self, disease: str, specialty: str):
        """Create relationship between disease and specialty."""
        async with self.driver.session() as session:
            query = """
            MATCH (d:Disease {name: $disease})
            MATCH (sp:Specialty {name: $specialty})
            MERGE (d)-[r:TREATED_BY]->(sp)
            RETURN r
            """
            await session.run(query, disease=disease, specialty=specialty)
    
    async def find_diseases_by_symptoms(
        self,
        symptoms: List[str],
        limit: int = 5
    ) -> List[Dict[str, Any]]:
        """Find diseases that match multiple symptoms."""
        async with self.driver.session() as session:
            query = """
            MATCH (s:Symptom)-[r:INDICATES]->(d:Disease)
            WHERE s.name IN $symptoms
            WITH d, COUNT(DISTINCT s) as matchCount, SUM(r.weight) as totalWeight
            OPTIONAL MATCH (d)-[:TREATED_BY]->(sp:Specialty)
            RETURN d.name as disease, d.description as description, 
                   d.urgency as urgency, matchCount, totalWeight,
                   COLLECT(DISTINCT sp.name) as specialties
            ORDER BY matchCount DESC, totalWeight DESC
            LIMIT $limit
            """
            result = await session.run(query, symptoms=symptoms, limit=limit)
            records = await result.data()
            return records
    
    async def find_specialty_for_symptoms(
        self,
        symptoms: List[str]
    ) -> List[Dict[str, Any]]:
        """Find most relevant specialties for given symptoms."""
        async with self.driver.session() as session:
            query = """
            MATCH (s:Symptom)-[:INDICATES]->(d:Disease)-[:TREATED_BY]->(sp:Specialty)
            WHERE s.name IN $symptoms
            WITH sp, COUNT(DISTINCT d) as diseaseCount
            RETURN sp.name as specialty, sp.description as description, diseaseCount
            ORDER BY diseaseCount DESC
            LIMIT 3
            """
            result = await session.run(query, symptoms=symptoms)
            records = await result.data()
            return records
    
    async def get_disease_info(self, disease_name: str) -> Optional[Dict[str, Any]]:
        """Get detailed information about a disease."""
        async with self.driver.session() as session:
            query = """
            MATCH (d:Disease {name: $disease_name})
            OPTIONAL MATCH (s:Symptom)-[:INDICATES]->(d)
            OPTIONAL MATCH (d)-[:TREATED_BY]->(sp:Specialty)
            RETURN d.name as name, d.description as description, d.urgency as urgency,
                   COLLECT(DISTINCT s.name) as symptoms,
                   COLLECT(DISTINCT sp.name) as specialties
            """
            result = await session.run(query, disease_name=disease_name)
            record = await result.single()
            return dict(record) if record else None
    
    async def get_related_symptoms(self, symptom_name: str) -> List[str]:
        """Get symptoms commonly appearing with the given symptom."""
        async with self.driver.session() as session:
            query = """
            MATCH (s1:Symptom {name: $symptom_name})-[:INDICATES]->(d:Disease)<-[:INDICATES]-(s2:Symptom)
            WHERE s1 <> s2
            RETURN s2.name as related_symptom, COUNT(d) as commonDiseases
            ORDER BY commonDiseases DESC
            LIMIT 5
            """
            result = await session.run(query, symptom_name=symptom_name)
            records = await result.data()
            return [r["related_symptom"] for r in records]
    
    async def get_graph_stats(self) -> Dict[str, int]:
        """Get statistics about the knowledge graph."""
        async with self.driver.session() as session:
            query = """
            MATCH (s:Symptom) WITH COUNT(s) as symptomCount
            MATCH (d:Disease) WITH symptomCount, COUNT(d) as diseaseCount
            MATCH (sp:Specialty) WITH symptomCount, diseaseCount, COUNT(sp) as specialtyCount
            MATCH ()-[r:INDICATES]->() WITH symptomCount, diseaseCount, specialtyCount, COUNT(r) as indicatesCount
            MATCH ()-[t:TREATED_BY]->() 
            RETURN symptomCount, diseaseCount, specialtyCount, indicatesCount, COUNT(t) as treatedByCount
            """
            result = await session.run(query)
            record = await result.single()
            if record:
                return dict(record)
            return {}


# Singleton instance
_graph_rag: Optional[GraphRAG] = None


async def get_graph_rag() -> GraphRAG:
    """Get or create the GraphRAG singleton."""
    global _graph_rag
    if _graph_rag is None:
        _graph_rag = GraphRAG()
        await _graph_rag.connect()
        await _graph_rag.initialize_schema()
    return _graph_rag
