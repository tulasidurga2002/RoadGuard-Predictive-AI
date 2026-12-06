"""
Replaceable Road Damage Computer Vision Detector for RoadGuard Predictive AI.

Supports:
  1. Fine-tuned YOLOv8 weights trained on RDD2022 (set YOLO_MODEL_PATH in .env)
  2. Clearly labelled demo fallback when model weights are not installed

Note: Never fabricates real model execution when weights are absent.
"""

from __future__ import annotations

import io
import os
from dataclasses import dataclass, asdict
from typing import List, Optional
from PIL import Image

RDD_CLASS_MAP = {
    "D00": "longitudinal_crack",
    "D10": "transverse_crack",
    "D20": "alligator_crack",
    "D40": "pothole",
    "D43": "surface_deterioration",
    "D44": "edge_break",
    "pothole": "pothole",
    "alligator_crack": "alligator_crack",
    "longitudinal_crack": "longitudinal_crack",
    "transverse_crack": "transverse_crack",
    "surface_deterioration": "surface_deterioration",
    "edge_break": "edge_break",
}


@dataclass
class DetectionBox:
    defect_class: str
    confidence: float
    bbox: List[float]  # [ymin, xmin, ymax, xmax] normalized 0..1
    evidence_note: str


class RoadDamageDetector:
    """Replaceable model-loading interface for pavement distress detection."""

    def __init__(self, model_path: Optional[str] = None, conf_threshold: float = 0.30):
        self.model_path = model_path or os.environ.get("YOLO_MODEL_PATH", "").strip()
        self.conf_threshold = conf_threshold
        self._model = None
        self.mode = "demo_fallback"
        self.model_version = "flask-demo-unconfigured"
        self._load_if_available()

    def _load_if_available(self) -> None:
        if not self.model_path or not os.path.isfile(self.model_path):
            return
        try:
            from ultralytics import YOLO  # type: ignore

            self._model = YOLO(self.model_path)
            self.mode = "flask_yolo"
            self.model_version = f"yolov8-rdd2022 ({os.path.basename(self.model_path)})"
        except Exception as exc:
            self._model = None
            self.mode = "demo_fallback"
            self.model_version = f"fallback-load-error ({type(exc).__name__})"

    def detect_image_bytes(self, raw_bytes: bytes, filename: str = "image.jpg") -> dict:
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        width, height = img.size

        if self._model is not None:
            results = self._model.predict(img, conf=self.conf_threshold, verbose=False)
            defects: List[DetectionBox] = []
            for res in results:
                names = res.names or {}
                for box in res.boxes:
                    cls_idx = int(box.cls[0].item())
                    raw_label = str(names.get(cls_idx, "surface_deterioration"))
                    mapped = RDD_CLASS_MAP.get(raw_label, "surface_deterioration")
                    conf = float(box.conf[0].item())
                    x1, y1, x2, y2 = box.xyxy[0].tolist()
                    defects.append(
                        DetectionBox(
                            defect_class=mapped,
                            confidence=round(conf, 3),
                            bbox=[
                                round(max(0.0, min(1.0, y1 / height)), 4),
                                round(max(0.0, min(1.0, x1 / width)), 4),
                                round(max(0.0, min(1.0, y2 / height)), 4),
                                round(max(0.0, min(1.0, x2 / width)), 4),
                            ],
                            evidence_note=f"Localized by {self.model_version} (class {raw_label}).",
                        )
                    )
            return {
                "mode": self.mode,
                "model_version": self.model_version,
                "image_size": {"width": width, "height": height},
                "summary": f"Detected {len(defects)} pavement defect(s) using {self.model_version}.",
                "defects": [asdict(d) for d in defects],
            }

        # Explicit demo fallback when YOLO weights are not present
        return {
            "mode": "demo_fallback",
            "model_version": self.model_version,
            "image_size": {"width": width, "height": height},
            "summary": (
                "DEMO MODE: YOLO_MODEL_PATH weights are not configured. "
                "Install RDD2022 weights to enable real local PyTorch inference."
            ),
            "defects": [
                asdict(
                    DetectionBox(
                        defect_class="surface_deterioration",
                        confidence=0.68,
                        bbox=[0.35, 0.25, 0.70, 0.72],
                        evidence_note="Demo Mode placeholder box — configure YOLO_MODEL_PATH for real detection.",
                    )
                )
            ],
        }
