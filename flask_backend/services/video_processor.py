"""
Server-side streaming video frame sampler for RoadGuard Predictive AI.
Samples keyframes incrementally via OpenCV VideoCapture without loading full videos into RAM.
"""

from __future__ import annotations

import os
import tempfile
from typing import Dict, List

from .detector import RoadDamageDetector


def sample_and_detect_video(
    video_bytes: bytes,
    extension: str,
    detector: RoadDamageDetector,
    sample_interval_sec: float = 2.0,
    max_duration_sec: float = 120.0,
    max_frames: int = 12,
) -> Dict:
    try:
        import cv2  # type: ignore
    except ImportError as exc:
        raise ValueError(
            "OpenCV (opencv-python-headless) is not installed in this environment for video frame sampling."
        ) from exc
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=extension, delete=False) as tmp:
            tmp.write(video_bytes)
            tmp_path = tmp.name

        cap = cv2.VideoCapture(tmp_path)
        if not cap.isOpened():
            raise ValueError("Unable to open video container with OpenCV.")

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0
        duration_sec = frame_count / fps if fps > 0 else 0.0

        if duration_sec > max_duration_sec:
            cap.release()
            raise ValueError(
                f"Video duration ({duration_sec:.1f}s) exceeds maximum allowed {max_duration_sec:.0f}s."
            )

        step_frames = max(1, int(round(fps * sample_interval_sec)))
        sampled_results: List[Dict] = []
        current_frame = 0

        while len(sampled_results) < max_frames:
            cap.set(cv2.CAP_PROP_POS_FRAMES, current_frame)
            ok, frame = cap.read()
            if not ok or frame is None:
                break

            ok_enc, jpeg_buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
            if ok_enc:
                detection = detector.detect_image_bytes(jpeg_buf.tobytes(), f"frame_{current_frame}.jpg")
                sampled_results.append(
                    {
                        "frame_index": len(sampled_results),
                        "timestamp_sec": round(current_frame / fps, 2),
                        "defect_count": len(detection["defects"]),
                        "defects": detection["defects"],
                    }
                )
            current_frame += step_frames

        cap.release()
        return {
            "duration_sec": round(duration_sec, 2),
            "fps": round(fps, 2),
            "sampled_frames": len(sampled_results),
            "mode": detector.mode,
            "model_version": detector.model_version,
            "frames": sampled_results,
        }
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)
