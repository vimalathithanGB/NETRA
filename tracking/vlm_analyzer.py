"""NETRA — Florence-2 Vision-Language Model (VLM) Analyzer Component.

Module: tracking/vlm_analyzer.py
Project: SIH 2026 NETRA (Networked Engine for Traffic Recognition & Analytics)

Provides local vision-language inference using Microsoft's Florence-2 architecture:
- Generates granular, semantically rich descriptions for vehicle and evidence crops
- Operates strictly with local weights (local_files_only=True)
- Lazy model loading preserves GPU VRAM during normal video detection/tracking
- Robust device selection (CUDA accelerated with automatic CPU fallback)
- Resilient error handling (CUDA OOM, invalid/missing images, corrupt frames)
- Does not replace PaddleOCR or alter bounding-box tracking
"""

import os
import time
import logging
import warnings
from pathlib import Path
from typing import Dict, Any, Optional, Union, Tuple

import cv2
import numpy as np
from PIL import Image

logger = logging.getLogger("NETRA.VLMAnalyzer")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("[%(asctime)s] [%(levelname)s] [NETRA.VLM] %(message)s"))
    logger.addHandler(handler)
logger.setLevel(logging.INFO)

# Default Local Weights Path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_FLORENCE2_MODEL_PATH = PROJECT_ROOT / "models" / "vlm" / "florence-2-base"


class Florence2VLMAnalyzer:
    """Standalone Vision-Language Model analyzer leveraging Florence-2-base."""

    def __init__(
        self,
        model_path: Union[str, Path] = DEFAULT_FLORENCE2_MODEL_PATH,
        device: Optional[str] = None,
        lazy_load: bool = True,
        max_new_tokens: int = 128,
    ):
        """
        Initializes the Florence-2 analyzer.
        
        Args:
            model_path: Path to the local Florence-2 model weights directory.
            device: Target compute device ('cuda', 'cuda:0', 'cpu', or None for auto).
            lazy_load: If True, delays loading model weights into memory until first inference.
            max_new_tokens: Maximum token generation budget for captions.
        """
        self.model_path = Path(model_path).resolve()
        self.max_new_tokens = max_new_tokens
        self.requested_device = device

        # Resolved device
        self.device = self._resolve_device(device)

        # Model and processor handles (instantiated on demand)
        self.model: Any = None
        self.processor: Any = None
        self._is_loaded: bool = False

        if not lazy_load:
            self.load_model()

    def _resolve_device(self, requested: Optional[str]) -> str:
        """Determines the appropriate compute device with safe fallback."""
        import torch

        if requested is not None:
            clean = requested.strip().lower()
            if "cuda" in clean:
                if torch.cuda.is_available():
                    return clean
                logger.warning(f"CUDA was requested ('{clean}') but is not available on this system. Falling back to CPU.")
                return "cpu"
            return clean

        # Auto-detect: default to cuda:0 if available, else cpu
        if torch.cuda.is_available():
            return "cuda:0"
        return "cpu"

    @property
    def is_loaded(self) -> bool:
        """Returns True if Florence-2 weights are currently resident in memory."""
        return self._is_loaded and self.model is not None and self.processor is not None

    def load_model(self) -> bool:
        """
        Loads Florence-2 processor and model from the local directory.
        Re-entrant: returns immediately if already loaded.
        """
        if self.is_loaded:
            return True

        logger.info(f"Loading Florence-2 processor and model from: {self.model_path}")
        if not self.model_path.exists():
            msg = f"Florence-2 model directory does not exist: {self.model_path}"
            logger.error(msg)
            return False

        config_file = self.model_path / "config.json"
        if not config_file.exists():
            msg = f"Florence-2 config.json missing in {self.model_path}"
            logger.error(msg)
            return False

        try:
            import torch
            from transformers import AutoProcessor, AutoModelForCausalLM

            t_start = time.perf_counter()

            # Load processor with local_files_only
            auto_processor: Any = AutoProcessor
            self.processor = auto_processor.from_pretrained(
                str(self.model_path),
                trust_remote_code=True,
                local_files_only=True,
            )

            # Load model weights with local_files_only
            auto_model: Any = AutoModelForCausalLM
            self.model = auto_model.from_pretrained(
                str(self.model_path),
                trust_remote_code=True,
                local_files_only=True,
            )

            # Move to target device and set eval mode
            self.model = self.model.to(self.device).eval()

            # Silence generation config warnings by explicitly setting early_stopping
            if hasattr(self.model, "generation_config") and hasattr(self.model.generation_config, "early_stopping"):
                self.model.generation_config.early_stopping = False

            self._is_loaded = True
            load_sec = round(time.perf_counter() - t_start, 2)
            logger.info(f"Florence-2 model successfully loaded on {self.device} in {load_sec}s.")
            return True

        except Exception as e:
            logger.error(f"Failed to load Florence-2 model: {e}", exc_info=True)
            self.model = None
            self.processor = None
            self._is_loaded = False
            return False

    def unload_model(self):
        """Releases Florence-2 model and processor to free GPU/CPU memory."""
        if not self._is_loaded:
            return

        import torch
        self.model = None
        self.processor = None
        self._is_loaded = False

        if "cuda" in self.device and torch.cuda.is_available():
            try:
                torch.cuda.empty_cache()
            except Exception:
                pass
        logger.info("Florence-2 model unloaded from memory.")

    def _prepare_pil_image(
        self,
        image_input: Union[str, Path, Image.Image, np.ndarray],
    ) -> Tuple[Optional[Image.Image], Optional[str]]:
        """
        Converts supported image inputs into a valid RGB PIL Image.
        Returns (pil_image, error_message).
        """
        if image_input is None:
            return None, "Image input cannot be None"

        try:
            # Case 1: String or Path to image file
            if isinstance(image_input, (str, Path)):
                img_path = Path(image_input).resolve()
                if not img_path.exists():
                    return None, f"Image file not found: {img_path}"
                if img_path.stat().st_size == 0:
                    return None, f"Image file is empty (0 bytes): {img_path}"
                try:
                    pil_img = Image.open(img_path).convert("RGB")
                    return pil_img, None
                except Exception as img_err:
                    return None, f"Failed to decode image from {img_path}: {img_err}"

            # Case 2: PIL Image
            if isinstance(image_input, Image.Image):
                if image_input.width <= 0 or image_input.height <= 0:
                    return None, "PIL Image has zero or negative dimensions"
                return image_input.convert("RGB"), None

            # Case 3: NumPy ndarray (e.g. from OpenCV)
            if isinstance(image_input, np.ndarray):
                if image_input.size == 0 or len(image_input.shape) < 2:
                    return None, "NumPy image array is empty or has invalid shape"
                h, w = image_input.shape[:2]
                if h <= 0 or w <= 0:
                    return None, f"Invalid numpy image dimensions: {w}x{h}"

                if len(image_input.shape) == 2:
                    # Grayscale
                    pil_img = Image.fromarray(image_input).convert("RGB")
                elif image_input.shape[2] == 3:
                    # OpenCV BGR -> RGB
                    rgb_arr = cv2.cvtColor(image_input, cv2.COLOR_BGR2RGB)
                    pil_img = Image.fromarray(rgb_arr)
                elif image_input.shape[2] == 4:
                    # BGRA -> RGB
                    rgb_arr = cv2.cvtColor(image_input, cv2.COLOR_BGRA2RGB)
                    pil_img = Image.fromarray(rgb_arr)
                else:
                    return None, f"Unsupported channel depth: {image_input.shape[2]}"

                return pil_img, None

            return None, f"Unsupported image input type: {type(image_input)}"

        except Exception as e:
            return None, f"Image preparation exception: {e}"

    def analyze_image(
        self,
        image_input: Any,
        task: str = "<MORE_DETAILED_CAPTION>",
        max_new_tokens: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        Executes Florence-2 visual analysis on an input image.
        Guaranteed not to raise uncaught exceptions to protect pipeline stability.
        
        Args:
            image_input: Image path, PIL Image, or OpenCV NumPy array.
            task: Florence-2 task prompt (e.g. '<MORE_DETAILED_CAPTION>', '<CAPTION>').
            max_new_tokens: Generation token limit.

        Returns:
            Structured dictionary with description, latency, and success metadata.
        """
        t_start = time.perf_counter()
        tokens_budget = max_new_tokens if max_new_tokens is not None else self.max_new_tokens

        base_res: Dict[str, Any] = {
            "success": False,
            "model_name": "florence-2-base",
            "task": task,
            "description": None,
            "parsed_output": {},
            "inference_time_ms": 0.0,
            "inference_time_sec": 0.0,
            "device": self.device,
            "image_size": None,
            "error": None,
        }

        # 1. Validate and prepare input image
        pil_img, prep_err = self._prepare_pil_image(image_input)
        if prep_err is not None or pil_img is None:
            base_res["error"] = prep_err
            base_res["inference_time_ms"] = round((time.perf_counter() - t_start) * 1000, 2)
            base_res["inference_time_sec"] = round(time.perf_counter() - t_start, 4)
            return base_res

        base_res["image_size"] = [pil_img.width, pil_img.height]

        # 2. Ensure model is loaded
        if not self.is_loaded:
            loaded = self.load_model()
            if not loaded or not self.is_loaded:
                base_res["error"] = "Failed to load Florence-2 model weights"
                base_res["inference_time_ms"] = round((time.perf_counter() - t_start) * 1000, 2)
                base_res["inference_time_sec"] = round(time.perf_counter() - t_start, 4)
                return base_res

        if self.processor is None or self.model is None:
            base_res["error"] = "Florence-2 model or processor not loaded"
            base_res["inference_time_ms"] = round((time.perf_counter() - t_start) * 1000, 2)
            base_res["inference_time_sec"] = round(time.perf_counter() - t_start, 4)
            return base_res

        # 3. Execute inference safely
        import torch

        try:
            processor: Any = self.processor
            model: Any = self.model

            inputs = processor(
                text=task,
                images=pil_img,
                return_tensors="pt",
            )

            # Move tensor inputs to device
            inputs = {
                k: v.to(self.device) if isinstance(v, torch.Tensor) else v
                for k, v in inputs.items()
            }

            with torch.inference_mode():
                generated_ids = model.generate(
                    input_ids=inputs["input_ids"],
                    pixel_values=inputs["pixel_values"],
                    max_new_tokens=tokens_budget,
                    num_beams=1,
                    do_sample=False,
                    early_stopping=False,
                )

            # Decode output tokens
            generated_text = processor.batch_decode(
                generated_ids,
                skip_special_tokens=False,
            )[0]

            # Parse structured output according to task
            parsed = processor.post_process_generation(
                generated_text,
                task=task,
                image_size=(pil_img.width, pil_img.height),
            )

            # Extract raw text caption from parsed dictionary
            caption_str = None
            if isinstance(parsed, dict):
                # Florence-2 returns {task: "caption string"}
                caption_str = parsed.get(task) or next(iter(parsed.values()), None)
            elif isinstance(parsed, str):
                caption_str = parsed

            if caption_str is not None:
                caption_str = str(caption_str).strip()

            t_elapsed = time.perf_counter() - t_start

            base_res.update({
                "success": True,
                "description": caption_str,
                "parsed_output": parsed if isinstance(parsed, dict) else {"raw": str(parsed)},
                "inference_time_ms": round(t_elapsed * 1000, 2),
                "inference_time_sec": round(t_elapsed, 4),
                "error": None,
            })
            return base_res

        except torch.cuda.OutOfMemoryError as oom_err:
            logger.warning(f"CUDA Out of Memory during Florence-2 inference: {oom_err}")
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            base_res["error"] = f"CUDA Out of Memory: {oom_err}"
            base_res["inference_time_ms"] = round((time.perf_counter() - t_start) * 1000, 2)
            base_res["inference_time_sec"] = round(time.perf_counter() - t_start, 4)
            return base_res

        except Exception as inf_err:
            logger.warning(f"Inference error in Florence-2: {inf_err}")
            base_res["error"] = f"Florence-2 inference error: {inf_err}"
            base_res["inference_time_ms"] = round((time.perf_counter() - t_start) * 1000, 2)
            base_res["inference_time_sec"] = round(time.perf_counter() - t_start, 4)
            return base_res

    def analyze_vehicle_crop(
        self,
        image_input: Union[str, Path, Image.Image, np.ndarray],
        track_id: Optional[int] = None,
        vehicle_class: Optional[str] = None,
        task: str = "<MORE_DETAILED_CAPTION>",
    ) -> Dict[str, Any]:
        """
        Specialized analysis helper for vehicle evidence crops.
        Enriches output with tracking association metadata.
        """
        res = self.analyze_image(image_input, task=task)
        res["track_id"] = track_id if track_id is not None else None
        res["vehicle_class"] = vehicle_class.strip() if vehicle_class else None
        res["crop_type"] = "vehicle"
        return res

    def analyze_plate_crop(
        self,
        image_input: Union[str, Path, Image.Image, np.ndarray],
        associated_track_id: Optional[int] = None,
        plate_detector_confidence: Optional[float] = None,
        ocr_confidence: Optional[float] = None,
        task: str = "<MORE_DETAILED_CAPTION>",
    ) -> Dict[str, Any]:
        """
        Specialized analysis helper for license plate crops.
        Provides supplementary visual context (e.g. angle, glare, readability)
        without replacing or overriding PaddleOCR text recognition.
        """
        res = self.analyze_image(image_input, task=task)
        res["associated_track_id"] = associated_track_id if associated_track_id is not None else None
        res["track_id"] = res["associated_track_id"]
        res["crop_type"] = "number_plate"
        res["analysis_type"] = "supplementary_visual"
        res["is_transcription"] = False
        res["note"] = (
            "Florence-2 visual caption is supplementary context only. "
            "PaddleOCR remains the authoritative alphanumeric recognition engine."
        )

        # Retain independent confidences distinctly
        res["plate_detector_confidence"] = (
            round(float(plate_detector_confidence), 4)
            if plate_detector_confidence is not None
            else None
        )
        res["ocr_confidence"] = (
            round(float(ocr_confidence), 4)
            if ocr_confidence is not None
            else None
        )
        return res
