"""
Medical report scanner service using OCR and AI analysis.
"""
import pytesseract
from PIL import Image
import fitz  # PyMuPDF
from typing import Optional, List, Dict, Any
from pathlib import Path
import io
import re
from models.schemas import (
    ReportScanResponse, ReportFinding, UrgencyLevel
)
from models.llama_client import get_llama_client
from config import get_settings, REPORT_ANALYSIS_PROMPT

settings = get_settings()


class ReportScanner:
    """Service for scanning and analyzing medical reports."""
    
    def __init__(self):
        self.llama_client = get_llama_client()
        # Set Tesseract path for Windows
        pytesseract.pytesseract.tesseract_cmd = settings.tesseract_path
    
    async def scan_report(
        self,
        file_content: bytes,
        file_type: str,
        report_type: Optional[str] = None,
        additional_context: Optional[str] = None
    ) -> ReportScanResponse:
        """
        Scan and analyze a medical report.
        
        Args:
            file_content: Raw file bytes
            file_type: MIME type (image/jpeg, image/png, application/pdf)
            report_type: Type of report (blood test, X-ray, etc.)
            additional_context: Additional user-provided context
        
        Returns:
            ReportScanResponse with analysis results
        """
        # Extract text from the report
        extracted_text = await self._extract_text(file_content, file_type)
        
        if not extracted_text or len(extracted_text.strip()) < 20:
            return ReportScanResponse(
                summary="Could not extract sufficient text from the report. Please ensure the image is clear and contains readable text.",
                findings=[],
                abnormalities=[],
                recommended_specialty="General Physician",
                urgency_level=UrgencyLevel.LOW,
                follow_up_recommendations=["Please upload a clearer image of the report"]
            )
        
        # Analyze with LLM
        return await self._analyze_report(
            extracted_text,
            report_type,
            additional_context
        )
    
    async def _extract_text(self, file_content: bytes, file_type: str) -> str:
        """Extract text from file using OCR or PDF parsing."""
        
        if file_type == "application/pdf":
            return self._extract_from_pdf(file_content)
        elif file_type in ["image/jpeg", "image/png", "image/jpg", "image/webp"]:
            return self._extract_from_image(file_content)
        else:
            raise ValueError(f"Unsupported file type: {file_type}")
    
    def _extract_from_pdf(self, file_content: bytes) -> str:
        """Extract text from PDF file."""
        text_parts = []
        
        try:
            # Open PDF from bytes
            pdf_document = fitz.open(stream=file_content, filetype="pdf")
            
            for page_num in range(len(pdf_document)):
                page = pdf_document[page_num]
                
                # Try direct text extraction first
                text = page.get_text()
                
                if text.strip():
                    text_parts.append(text)
                else:
                    # If no text, try OCR on the page image
                    pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))  # 2x zoom for better OCR
                    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                    ocr_text = pytesseract.image_to_string(img)
                    if ocr_text.strip():
                        text_parts.append(ocr_text)
            
            pdf_document.close()
            
        except Exception as e:
            print(f"PDF extraction error: {e}")
        
        return "\n".join(text_parts)
    
    def _extract_from_image(self, file_content: bytes) -> str:
        """Extract text from image using OCR."""
        try:
            # Open image from bytes
            image = Image.open(io.BytesIO(file_content))
            
            # Convert to RGB if necessary
            if image.mode != 'RGB':
                image = image.convert('RGB')
            
            # Perform OCR
            text = pytesseract.image_to_string(image)
            
            return text
            
        except Exception as e:
            print(f"Image OCR error: {e}")
            return ""
    
    async def _analyze_report(
        self,
        extracted_text: str,
        report_type: Optional[str],
        additional_context: Optional[str]
    ) -> ReportScanResponse:
        """Analyze extracted report text using LLM."""
        
        context = f"Report type: {report_type or 'Unknown'}"
        if additional_context:
            context += f"\nAdditional context: {additional_context}"
        
        prompt = REPORT_ANALYSIS_PROMPT.format(
            report_content=extracted_text[:4000],  # Limit text length
            context=context
        )
        
        system_prompt = """You are a medical report analyzer. Analyze the report and provide structured output.

Format your response as JSON with these keys:
{
    "summary": "Brief summary of the report",
    "findings": [
        {"parameter": "name", "value": "value", "normal_range": "range", "status": "normal/abnormal/critical", "notes": "optional notes"}
    ],
    "abnormalities": ["list of concerning findings"],
    "specialty": "recommended medical specialty",
    "urgency": "low/medium/high/emergency",
    "recommendations": ["follow-up recommendations"]
}

Be thorough but concise. Identify ALL abnormal values and their clinical significance."""

        response = await self.llama_client.generate(
            prompt,
            system_prompt=system_prompt,
            temperature=0.2
        )
        
        return self._parse_analysis_response(response)
    
    def _parse_analysis_response(self, response: str) -> ReportScanResponse:
        """Parse LLM analysis response into structured format."""
        import json
        
        try:
            # Find JSON in response
            start = response.find('{')
            end = response.rfind('}') + 1
            if start >= 0 and end > start:
                json_str = response[start:end]
                data = json.loads(json_str)
                
                findings = []
                for f in data.get("findings", []):
                    findings.append(ReportFinding(
                        parameter=f.get("parameter", ""),
                        value=str(f.get("value", "")),
                        normal_range=f.get("normal_range"),
                        status=f.get("status", "normal"),
                        notes=f.get("notes")
                    ))
                
                urgency_str = data.get("urgency", "medium").lower()
                urgency = UrgencyLevel(urgency_str) if urgency_str in ["low", "medium", "high", "emergency"] else UrgencyLevel.MEDIUM
                
                return ReportScanResponse(
                    summary=data.get("summary", "Report analysis completed."),
                    findings=findings,
                    abnormalities=data.get("abnormalities", []),
                    recommended_specialty=data.get("specialty", "General Physician"),
                    urgency_level=urgency,
                    follow_up_recommendations=data.get("recommendations", [])
                )
                
        except (json.JSONDecodeError, ValueError) as e:
            print(f"Response parsing error: {e}")
        
        # Fallback response
        return ReportScanResponse(
            summary="Report analysis completed. Please consult a healthcare professional for detailed interpretation.",
            findings=[],
            abnormalities=[],
            recommended_specialty="General Physician",
            urgency_level=UrgencyLevel.MEDIUM,
            follow_up_recommendations=[
                "Schedule an appointment with your doctor for report interpretation",
                "Bring the original report to your appointment"
            ]
        )


# Singleton instance
_report_scanner: Optional[ReportScanner] = None


def get_report_scanner() -> ReportScanner:
    """Get or create the ReportScanner singleton."""
    global _report_scanner
    if _report_scanner is None:
        _report_scanner = ReportScanner()
    return _report_scanner
