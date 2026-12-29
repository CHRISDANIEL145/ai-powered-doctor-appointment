"""
Clinical Knowledge Graph (optional Neo4j + guaranteed in-memory NetworkX fallback).
Strictly aligns specialty recommendations with the 6 Prescripto PostgreSQL specialties:
General physician, Gynecologist, Dermatologist, Pediatricians, Neurologist, Gastroenterologist.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

import networkx as nx

from config import get_settings

logger = logging.getLogger(__name__)

# Authoritative 6 specialties stored in backend Doctor schema / frontend filter
CANONICAL_DB_SPECIALTIES = (
    "General physician",
    "Gynecologist",
    "Dermatologist",
    "Pediatricians",
    "Neurologist",
    "Gastroenterologist",
)

# Normalized clinical ontology: (symptom_keywords, disease_name, db_specialty, subspecialty_note, urgency, description)
_CURATED_CLINICAL_ONTOLOGY = [
    (
        ["fever", "chills", "body ache", "cough", "sore throat", "runny nose", "fatigue"],
        "Viral Upper Respiratory Infection / Influenza",
        "General physician",
        "Primary Care",
        "low",
        "Common viral respiratory presentation managed with hydration, rest, and primary care review if fever persists >3 days.",
    ),
    (
        ["chest pain", "chest tightness", "shortness of breath", "palpitations", "sweating", "radiating arm pain"],
        "Acute Cardiac / Cardiopulmonary Warning Presentation",
        "General physician",
        "Urgent Cardiology Evaluation",
        "emergency",
        "Chest pain or acute dyspnea requires immediate emergency evaluation (call emergency services) before outpatient booking.",
    ),
    (
        ["high blood pressure", "hypertension", "elevated blood pressure", "fast heartbeat", "swelling ankles"],
        "Hypertension / Cardiovascular Risk",
        "General physician",
        "Cardiology Referral via General Physician",
        "medium",
        "Elevated blood pressure or mild peripheral edema evaluated by General physician for baseline ECG and therapy.",
    ),
    (
        ["migraine", "severe headache", "throbbing headache", "aura", "light sensitivity", "dizziness", "numbness", "tingling", "seizure", "memory loss", "tremor"],
        "Migraine / Neurological Syndrome",
        "Neurologist",
        "Neurology",
        "medium",
        "Recurrent headaches, aura, focal numbness, or dizziness benefit from Neurologist assessment; sudden thunderclap headache is an emergency.",
    ),
    (
        ["rash", "itching", "eczema", "acne", "hives", "psoriasis", "dry skin", "skin lesion", "hair loss", "dermatitis"],
        "Dermatitis / Cutaneous Condition",
        "Dermatologist",
        "Dermatology",
        "low",
        "Inflammatory rashes, chronic itching, acne, or changing skin lesions are evaluated by a Dermatologist.",
    ),
    (
        ["stomach pain", "abdominal pain", "acidity", "heartburn", "acid reflux", "bloating", "nausea", "vomiting", "diarrhea", "constipation", "jaundice", "liver"],
        "Gastritis / GERD / Gastrointestinal Disorder",
        "Gastroenterologist",
        "Gastroenterology",
        "medium",
        "Persistent dyspepsia, reflux, altered bowel habits, or abdominal pain warrant Gastroenterologist consultation.",
    ),
    (
        ["menstrual", "irregular period", "pelvic pain", "pcos", "pregnancy", "vaginal bleeding", "ovarian", "cramping", "pcod"],
        "Gynecological / Reproductive Health Concern",
        "Gynecologist",
        "Gynecology & Obstetrics",
        "medium",
        "Menstrual irregularity, pelvic discomfort, PCOS, or prenatal questions are evaluated by a Gynecologist.",
    ),
    (
        ["child", "infant", "baby", "toddler", "pediatric", "vaccination", "ear pulling child", "child fever", "growth"],
        "Pediatric Illness / Child Preventive Care",
        "Pediatricians",
        "Pediatrics",
        "medium",
        "Infants, toddlers, and children with fever, rashes, or developmental/vaccination needs should see Pediatricians.",
    ),
    (
        ["toothache", "tooth pain", "gum bleeding", "swollen gum", "jaw pain", "cavity"],
        "Dental / Oral Cavity Issue",
        "General physician",
        "Dental Care / Primary Assessment",
        "medium",
        "Prescripto lists General physicians for initial pain/infection triage and referral to local dental specialists.",
    ),
    (
        ["joint pain", "back pain", "knee pain", "sprain", "muscle strain", "stiffness"],
        "Musculoskeletal Strain / Joint Discomfort",
        "General physician",
        "Orthopedic Referral via General Physician",
        "low",
        "Non-traumatic joint or lumbar pain can be evaluated initially by a General physician for conservative care or orthopedic referral.",
    ),
    (
        ["anxiety", "insomnia", "persistent sadness", "panic", "stress", "sleep disturbance"],
        "Stress / Anxiety / Sleep Disturbance",
        "General physician",
        "Primary Behavioral Health Triage",
        "medium",
        "General physicians provide initial screening, rule out thyroid/metabolic causes, and coordinate specialist mental health support.",
    ),
    (
        ["increased thirst", "frequent urination", "high blood sugar", "hba1c", "glucose", "fatigue"],
        "Hyperglycemia / Diabetes Risk",
        "General physician",
        "Primary Care / Endocrinology Triage",
        "medium",
        "Elevated fasting glucose or HbA1c requires primary physician metabolic evaluation and lifestyle/medication planning.",
    ),
]


class GraphRAG:
    """
    Hybrid Graph RAG combining:
    1. Always-available deterministic NetworkX clinical symptom->disease->specialty graph.
    2. Optional Neo4j Aura/Bolt persistence when `NEO4J_ENABLED=true` and server is reachable.
    """

    def __init__(self) -> None:
        self.settings = get_settings()
        self.driver = None
        self._neo4j_connected = False
        self.graph = nx.DiGraph()
        self._build_curated_graph()

    def _build_curated_graph(self) -> None:
        self.graph.clear()
        for spec in CANONICAL_DB_SPECIALTIES:
            self.graph.add_node(f"spec:{spec}", kind="specialty", name=spec)

        for sym_list, disease, spec, sub_note, urgency, desc in _CURATED_CLINICAL_ONTOLOGY:
            d_node = f"dis:{disease}"
            s_node = f"spec:{spec}"
            self.graph.add_node(
                d_node,
                kind="disease",
                name=disease,
                description=desc,
                urgency=urgency,
                specialty=spec,
                subspecialty_note=sub_note,
            )
            self.graph.add_edge(d_node, s_node, relation="TREATED_BY")
            for sym in sym_list:
                sym_clean = sym.strip().lower()
                sym_node = f"sym:{sym_clean}"
                if sym_node not in self.graph:
                    self.graph.add_node(sym_node, kind="symptom", name=sym_clean)
                self.graph.add_edge(sym_node, d_node, relation="INDICATES", weight=1.0)

    async def connect(self) -> bool:
        """Connect to Neo4j ONLY if `neo4j_enabled=True`; otherwise run cleanly in NetworkX mode."""
        if not getattr(self.settings, "neo4j_enabled", False):
            self._neo4j_connected = False
            return True  # In-memory clinical ontology is always ready

        try:
            from neo4j import AsyncGraphDatabase

            self.driver = AsyncGraphDatabase.driver(
                self.settings.neo4j_uri,
                auth=(self.settings.neo4j_user, self.settings.neo4j_password),
            )
            await self.driver.verify_connectivity()
            self._neo4j_connected = True
            logger.info("Connected to optional Neo4j Graph DB")
            return True
        except Exception as exc:
            logger.info("Neo4j disabled/unavailable (%s); using in-memory clinical ontology graph", exc)
            self._neo4j_connected = False
            return True

    async def close(self) -> None:
        if self.driver is not None:
            try:
                await self.driver.close()
            except Exception:
                pass
            self.driver = None
            self._neo4j_connected = False

    async def initialize_schema(self) -> None:
        if not self._neo4j_connected or not self.driver:
            return
        async with self.driver.session() as session:
            for query in [
                "CREATE CONSTRAINT symptom_name IF NOT EXISTS FOR (s:Symptom) REQUIRE s.name IS UNIQUE",
                "CREATE CONSTRAINT disease_name IF NOT EXISTS FOR (d:Disease) REQUIRE d.name IS UNIQUE",
                "CREATE CONSTRAINT specialty_name IF NOT EXISTS FOR (sp:Specialty) REQUIRE sp.name IS UNIQUE",
            ]:
                try:
                    await session.run(query)
                except Exception:
                    pass

    async def add_disease(
        self,
        name: str,
        description: str,
        urgency: str,
        specialty: str,
        symptoms: List[str],
    ) -> None:
        spec_clean = specialty if specialty in CANONICAL_DB_SPECIALTIES else "General physician"
        d_node = f"dis:{name}"
        s_node = f"spec:{spec_clean}"
        if s_node not in self.graph:
            self.graph.add_node(s_node, kind="specialty", name=spec_clean)
        self.graph.add_node(
            d_node,
            kind="disease",
            name=name,
            description=description,
            urgency=urgency,
            specialty=spec_clean,
            subspecialty_note=specialty,
        )
        self.graph.add_edge(d_node, s_node, relation="TREATED_BY")
        for sym in symptoms:
            sc = sym.strip().lower()
            sn = f"sym:{sc}"
            if sn not in self.graph:
                self.graph.add_node(sn, kind="symptom", name=sc)
            self.graph.add_edge(sn, d_node, relation="INDICATES", weight=1.0)

        if self._neo4j_connected and self.driver:
            async with self.driver.session() as session:
                await session.run(
                    """
                    MERGE (d:Disease {name: $name})
                    SET d.description = $description, d.urgency = $urgency
                    MERGE (sp:Specialty {name: $specialty})
                    MERGE (d)-[:TREATED_BY]->(sp)
                    WITH d
                    UNWIND $symptoms AS symptom_name
                    MERGE (s:Symptom {name: toLower(symptom_name)})
                    MERGE (s)-[:INDICATES]->(d)
                    """,
                    name=name,
                    description=description,
                    urgency=urgency,
                    specialty=spec_clean,
                    symptoms=symptoms,
                )

    async def find_diseases_by_symptoms(
        self, symptoms: List[str], limit: int = 5
    ) -> List[Dict[str, Any]]:
        if not symptoms:
            return []

        norm_inputs = [s.strip().lower() for s in symptoms if s and s.strip()]
        disease_scores: Dict[str, Dict[str, Any]] = {}

        for node_id, data in self.graph.nodes(data=True):
            if data.get("kind") != "symptom":
                continue
            sym_name = data["name"]
            matched_by_input = any(
                sym_name in inp or inp in sym_name for inp in norm_inputs
            )
            if not matched_by_input:
                continue

            for _, target_id in self.graph.out_edges(node_id):
                d_data = self.graph.nodes[target_id]
                if d_data.get("kind") != "disease":
                    continue
                d_name = d_data["name"]
                if d_name not in disease_scores:
                    disease_scores[d_name] = {
                        "disease": d_name,
                        "description": d_data.get("description", ""),
                        "urgency": d_data.get("urgency", "low"),
                        "specialty": d_data.get("specialty", "General physician"),
                        "subspecialty_note": d_data.get("subspecialty_note", ""),
                        "matched_symptoms": [],
                        "match_count": 0,
                    }
                if sym_name not in disease_scores[d_name]["matched_symptoms"]:
                    disease_scores[d_name]["matched_symptoms"].append(sym_name)
                    disease_scores[d_name]["match_count"] += 1

        ranked = sorted(
            disease_scores.values(),
            key=lambda x: (x["match_count"], x["urgency"] == "emergency"),
            reverse=True,
        )
        return ranked[:limit]

    async def find_specialty_for_symptoms(self, symptoms: List[str]) -> Optional[str]:
        matches = await self.find_diseases_by_symptoms(symptoms, limit=1)
        if matches:
            return matches[0]["specialty"]
        return None

    async def get_graph_stats(self) -> Dict[str, Any]:
        symptoms_cnt = sum(1 for _, d in self.graph.nodes(data=True) if d.get("kind") == "symptom")
        diseases_cnt = sum(1 for _, d in self.graph.nodes(data=True) if d.get("kind") == "disease")
        spec_cnt = sum(1 for _, d in self.graph.nodes(data=True) if d.get("kind") == "specialty")
        return {
            "backend": "neo4j+networkx" if self._neo4j_connected else "networkx-in-memory",
            "neo4j_connected": self._neo4j_connected,
            "symptoms": symptoms_cnt,
            "diseases": diseases_cnt,
            "specialties": spec_cnt,
            "edges": self.graph.number_of_edges(),
        }


_graph_rag: Optional[GraphRAG] = None


def get_graph_rag() -> GraphRAG:
    global _graph_rag
    if _graph_rag is None:
        _graph_rag = GraphRAG()
    return _graph_rag
