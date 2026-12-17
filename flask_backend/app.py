"""
RoadGuard Predictive AI — Standalone Deployable Python Flask AI Service.

Can be deployed independently on Render, Railway, Cloud Run, or a local GPU/CPU workstation
and connected to the Node/React application via FLASK_AI_SERVICE_URL.
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from flask import Flask, jsonify, request
from flask_cors import CORS
from dotenv import load_dotenv

from services.detector import RoadDamageDetector
from services.video_processor import sample_and_detect_video

load_dotenv()

MAX_IMAGE_BYTES = int(os.environ.get("MAX_IMAGE_MB", "10")) * 1024 * 1024
MAX_VIDEO_BYTES = int(os.environ.get("MAX_VIDEO_MB", "50")) * 1024 * 1024


def validate_image_magic(buf: bytes) -> bool:
    if len(buf) < 12:
        return False
    if buf[:3] == b"\xff\xd8\xff":  # JPEG
        return True
    if buf[:8] == b"\x89PNG\r\n\x1a\n":  # PNG
        return True
    if buf[:4] == b"RIFF" and buf[8:12] == b"WEBP":  # WebP
        return True
    return False


def validate_video_magic(buf: bytes) -> str | None:
    if len(buf) < 12:
        return None
    if buf[:4] == b"\x1a\x45\xdf\xa3":
        return ".webm"
    if buf[4:8] == b"ftyp":
        return ".mov" if buf[8:12] == b"qt  " else ".mp4"
    if buf[4:8] in (b"moov", b"wide"):
        return ".mov"
    return None


def create_flask_app() -> Flask:
    app = Flask(__name__)
    allowed_origins = [
        o.strip()
        for o in os.environ.get("CORS_ALLOWED_ORIGINS", "http://localhost:3000").split(",")
        if o.strip()
    ]
    CORS(app, origins=allowed_origins)

    detector = RoadDamageDetector()

    @app.get("/")
    def index():
        return jsonify(
            {
                "status": "ok",
                "service": "RoadGuard Flask AI Service",
                "health": "/api/v1/health",
                "endpoints": ["/api/v1/health", "/api/v1/detect/image", "/api/v1/detect/video"],
            }
        )

    @app.get("/api/v1/health")
    def health():
        return jsonify(
            {
                "status": "ok",
                "service": "RoadGuard Flask AI Service",
                "mode": detector.mode,
                "model_version": detector.model_version,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )

    @app.post("/api/v1/detect/image")
    def detect_image():
        if "file" not in request.files:
            return jsonify({"error": "Missing multipart 'file' field."}), 400
        uploaded = request.files["file"]
        raw = uploaded.read(MAX_IMAGE_BYTES + 1)
        if len(raw) > MAX_IMAGE_BYTES:
            return jsonify({"error": "Image exceeds maximum allowed size."}), 413
        if not validate_image_magic(raw):
            return jsonify({"error": "Invalid image magic bytes. Only JPG, PNG, and WebP are accepted."}), 400

        result = detector.detect_image_bytes(raw, uploaded.filename or "road.jpg")
        return jsonify(result), 200

    @app.post("/api/v1/detect/video")
    def detect_video():
        if "file" not in request.files:
            return jsonify({"error": "Missing multipart 'file' field."}), 400
        uploaded = request.files["file"]
        raw = uploaded.read(MAX_VIDEO_BYTES + 1)
        if len(raw) > MAX_VIDEO_BYTES:
            return jsonify({"error": "Video exceeds maximum allowed size."}), 413
        ext = validate_video_magic(raw)
        if not ext:
            return jsonify({"error": "Invalid video magic bytes. Only MP4, WebM, and MOV are accepted."}), 400

        try:
            interval = float(request.form.get("sample_interval_sec", "2.0"))
            result = sample_and_detect_video(raw, ext, detector, sample_interval_sec=max(1.0, interval))
            return jsonify(result), 200
        except ValueError as err:
            return jsonify({"error": str(err)}), 400

    return app


app = create_flask_app()

if __name__ == "__main__":
    port = int(os.environ.get("FLASK_PORT", "5001"))
    app.run(host="0.0.0.0", port=port, debug=False)
