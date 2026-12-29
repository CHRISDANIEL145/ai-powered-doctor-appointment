"""Deterministic structured clinical lab & biomarker extractor (zero hallucinated numbers)."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple


# Common lab markers: (canonical_name, aliases_regex, unit_default, (low_ref, high_ref), specialty)
_LAB_CATALOG: List[Tuple[str, str, str, Tuple[float, float], str]] = [
    ("Hemoglobin", r"(?:hemoglobin|hgb|hb)\b", "g/dL", (12.0, 17.5), "General physician"),
    ("White Blood Cells (WBC)", r"(?:white\s+blood\s+cells?|wbc|leukocytes?|tlc)\b", "10^3/uL", (4.0, 11.0), "General physician"),
    ("Platelets", r"(?:platelets?|plt)\b", "10^3/uL", (150.0, 450.0), "General physician"),
    ("Fasting Glucose", r"(?:fasting\s+(?:blood\s+)?glucose|fbs|blood\s+sugar\s*\(?fasting\)?|glucose)\b", "mg/dL", (70.0, 99.0), "General physician"),
    ("HbA1c", r"(?:hba1c|a1c|glycated\s+hemoglobin)\b", "%", (4.0, 5.6), "General physician"),
    ("Total Cholesterol", r"(?:total\s+cholesterol|cholesterol\s+total)\b", "mg/dL", (0.0, 199.0), "General physician"),
    ("LDL Cholesterol", r"(?:ldl(?:\s+cholesterol)?)\b", "mg/dL", (0.0, 100.0), "General physician"),
    ("HDL Cholesterol", r"(?:hdl(?:\s+cholesterol)?)\b", "mg/dL", (40.0, 100.0), "General physician"),
    ("Triglycerides", r"(?:triglycerides?|tg)\b", "mg/dL", (0.0, 149.0), "General physician"),
    ("Creatinine", r"(?:serum\s+)?creatinine\b", "mg/dL", (0.6, 1.3), "General physician"),
    ("ALT (SGPT)", r"(?:\balt\b|\bsgpt\b|alanine\s+aminotransferase)", "U/L", (7.0, 45.0), "Gastroenterologist"),
    ("AST (SGOT)", r"(?:\bast\b|\bsgot\b|aspartate\s+aminotransferase)", "U/L", (8.0, 40.0), "Gastroenterologist"),
    ("Total Bilirubin", r"(?:total\s+bilirubin|bilirubin\s+total)\b", "mg/dL", (0.1, 1.2), "Gastroenterologist"),
    ("TSH", r"(?:\btsh\b|thyroid\s+stimulating\s+hormone)", "mIU/L", (0.4, 4.2), "General physician"),
]


class ReportExtractor:
    """
    Parses lab lines and PyMuPDF table rows into structured findings.
    Only emits findings actually observed verbatim in the document text/tables.
    """

    @staticmethod
    def _evaluate_status(val: float, low: float, high: float) -> str:
        if val < low:
            return "low"
        if val > high:
            return "high"
        return "normal"

    @staticmethod
    def _build_interpretation(name: str, val: float, unit: str, status: str, ref_str: str) -> str:
        if status == "normal":
            return f"Within typical reference range ({ref_str})."
        direction = "below" if status == "low" else "above"
        return (
            f"Measured {val:g} {unit} is {direction} typical reference range ({ref_str}); "
            "review with your clinician in context of lab-specific ranges."
        )

    def extract(
        self,
        text: str,
        tables: Optional[List[List[List[str]]]] = None,
    ) -> Dict[str, Any]:
        findings: List[Dict[str, Any]] = []
        abnormalities: List[str] = []
        seen_names: set[str] = set()
        specialties_hint: List[str] = []

        # Combine table rows into pseudo-lines so tabular PDFs parse reliably too
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        if tables:
            for tbl in tables:
                for row in tbl:
                    joined = "  ".join(cell for cell in row if cell)
                    if joined:
                        lines.append(joined)

        for line in lines:
            for canon_name, pattern, default_unit, (ref_lo, ref_hi), spec in _LAB_CATALOG:
                if canon_name in seen_names:
                    continue
                m = re.search(pattern, line, flags=re.IGNORECASE)
                if not m:
                    continue

                # Search numeric value appearing after the parameter name on the same line
                tail = line[m.end():]
                num_match = re.search(
                    r"[:=\-\s]*(?P<val>\d+(?:\.\d+)?)\s*(?P<unit>mg/dL|g/dL|mIU/L|U/L|%|10\^3/uL|K/uL)?",
                    tail,
                    flags=re.IGNORECASE,
                )
                if not num_match:
                    continue

                try:
                    num_val = float(num_match.group("val"))
                except ValueError:
                    continue

                unit = num_match.group("unit") or default_unit

                # Check if explicit reference range appears on line (e.g. "70 - 99" or "4.0-5.6")
                ref_match = re.search(r"(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)", tail[num_match.end():])
                if ref_match:
                    lo = float(ref_match.group(1))
                    hi = float(ref_match.group(2))
                    if lo <= hi:
                        ref_lo, ref_hi = lo, hi

                ref_str = f"{ref_lo:g}-{ref_hi:g} {unit}"
                status = self._evaluate_status(num_val, ref_lo, ref_hi)
                seen_names.add(canon_name)

                findings.append(
                    {
                        "parameter": canon_name,
                        "value": f"{num_val:g}",
                        "unit": unit,
                        "reference_range": ref_str,
                        "status": status,
                        "interpretation": self._build_interpretation(canon_name, num_val, unit, status, ref_str),
                    }
                )
                if status != "normal":
                    abnormalities.append(f"{canon_name}: {num_val:g} {unit} ({status}, ref {ref_str})")
                    specialties_hint.append(spec)

        # Blood pressure line detection (e.g., BP: 145/92 mmHg)
        bp_match = re.search(r"(?:bp|blood\s+pressure)[:\s\-]*(\d{2,3})\s*/\s*(\d{2,3})", text, flags=re.IGNORECASE)
        if bp_match and "Blood Pressure" not in seen_names:
            sys_bp = int(bp_match.group(1))
            dia_bp = int(bp_match.group(2))
            status = "high" if (sys_bp >= 130 or dia_bp >= 80) else ("low" if sys_bp < 90 else "normal")
            findings.append(
                {
                    "parameter": "Blood Pressure",
                    "value": f"{sys_bp}/{dia_bp}",
                    "unit": "mmHg",
                    "reference_range": "90/60-120/80 mmHg",
                    "status": status,
                    "interpretation": (
                        "Elevated reading; review resting measurements with a physician."
                        if status == "high"
                        else "Observed reading within typical resting band."
                    ),
                }
            )
            if status != "normal":
                abnormalities.append(f"Blood Pressure: {sys_bp}/{dia_bp} mmHg ({status})")
                specialties_hint.append("General physician")

        return {
            "findings": findings,
            "abnormalities": abnormalities,
            "recommended_specialty": specialties_hint[0] if specialties_hint else "General physician",
        }


_report_extractor = ReportExtractor()


def extract_structured_findings(text: str, tables: Optional[List[List[List[str]]]] = None) -> Dict[str, Any]:
    return _report_extractor.extract(text, tables=tables)
