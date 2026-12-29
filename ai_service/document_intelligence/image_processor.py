"""Image validation, EXIF normalization, resizing, and OCR contrast enhancement."""

from __future__ import annotations

import base64
from dataclasses import dataclass
import io
from typing import Tuple

import numpy as np
from PIL import Image, ImageOps


ALLOWED_IMAGE_FORMATS = {"JPEG", "JPG", "PNG", "WEBP", "BMP", "TIFF"}


@dataclass
class ProcessedImage:
    width: int
    height: int
    original_width: int
    original_height: int
    mime_type: str
    ocr_rgb_array: np.ndarray
    vlm_base64: str
    vlm_bytes: bytes


class ImageProcessor:
    """Validates and normalizes uploaded medical images for CPU OCR and local VLM inference."""

    def __init__(self, max_ocr_dim: int = 1600, max_vlm_dim: int = 1024, max_bytes: int = 10 * 1024 * 1024) -> None:
        self.max_ocr_dim = max_ocr_dim
        self.max_vlm_dim = max_vlm_dim
        self.max_bytes = max_bytes

    def process(self, raw_bytes: bytes, enhance_contrast: bool = True) -> ProcessedImage:
        if not raw_bytes:
            raise ValueError("Uploaded image file is empty")
        if len(raw_bytes) > self.max_bytes:
            raise ValueError(f"File size exceeds {self.max_bytes // (1024 * 1024)} MB safety limit")

        try:
            with Image.open(io.BytesIO(raw_bytes)) as verify_img:
                verify_img.verify()
            img = Image.open(io.BytesIO(raw_bytes))
            fmt = (img.format or "JPEG").upper()
            if fmt not in ALLOWED_IMAGE_FORMATS:
                raise ValueError(f"Unsupported image format '{fmt}'")
            img = ImageOps.exif_transpose(img).convert("RGB")
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError(f"Invalid or corrupted image file: {exc}") from exc

        orig_w, orig_h = img.size

        # Prepare high-resolution RGB array for CPU OCR
        ocr_img = self._resize_preserve_aspect(img, self.max_ocr_dim)
        ocr_arr = np.array(ocr_img)
        if enhance_contrast:
            ocr_arr = self._enhance_for_ocr(ocr_arr)

        # Prepare bounded RGB JPEG for local VLM vision tokens (keeps KV cache tiny)
        vlm_img = self._resize_preserve_aspect(img, self.max_vlm_dim)
        buf = io.BytesIO()
        vlm_img.save(buf, format="JPEG", quality=88, optimize=True)
        vlm_bytes = buf.getvalue()
        vlm_b64 = base64.b64encode(vlm_bytes).decode("ascii")

        return ProcessedImage(
            width=ocr_img.width,
            height=ocr_img.height,
            original_width=orig_w,
            original_height=orig_h,
            mime_type="image/jpeg",
            ocr_rgb_array=ocr_arr,
            vlm_base64=vlm_b64,
            vlm_bytes=vlm_bytes,
        )

    @staticmethod
    def _resize_preserve_aspect(img: Image.Image, max_dim: int) -> Image.Image:
        w, h = img.size
        if max(w, h) <= max_dim:
            return img.copy()
        scale = max_dim / float(max(w, h))
        new_size: Tuple[int, int] = (max(1, int(w * scale)), max(1, int(h * scale)))
        return img.resize(new_size, Image.Resampling.LANCZOS)

    @staticmethod
    def _enhance_for_ocr(rgb: np.ndarray) -> np.ndarray:
        """Apply gentle CLAHE luminance contrast normalization without destroying fine text."""
        try:
            import cv2

            lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
            l_chan, a_chan, b_chan = cv2.split(lab)
            clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
            cl = clahe.apply(l_chan)
            merged = cv2.merge((cl, a_chan, b_chan))
            return cv2.cvtColor(merged, cv2.COLOR_LAB2RGB)
        except Exception:
            return rgb
