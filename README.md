# RoadGuard Predictive AI

**Detect Early. Predict Risk. Protect Roads.**

RoadGuard Predictive AI is a full-stack road damage detection, road risk assessment, GIS mapping, and predictive maintenance platform built with React, TypeScript, Tailwind CSS, Leaflet/OpenStreetMap, Express, SQLite/PostgreSQL, Gemini Vision, and a standalone deployable Python Flask AI service.

---

## Architecture Overview

```text
+-------------------------------------------------------------------------+
|                       Frontend SPA (React + TypeScript)                 |
|  Dashboard | Image/Video Inspect | Leaflet GIS | Predictive | WorkOrders|
|  History   | CSV & PDF Reports   | Alerts      | Settings & RBAC        |
+------------------------------------+------------------------------------+
                                     | HTTPS / REST (Bearer Session Token)
                                     v
+-------------------------------------------------------------------------+
|                Application API Server (server.ts / Express)             |
|  - Scrypt Password Auth & RBAC (Admin / Inspector / Viewer)             |
|  - Magic-Byte Upload Validation & Path-Confined Media Storage           |
|  - Configurable Severity Engine & Transparent Priority Scoring          |
|  - Open-Meteo Weather Context Proxy & Sanitized CSV Export              |
+-------------------+-------------------------+---------------------------+
                    |                         |
       +------------+------------+            +--------------------------+
       v                         v                                       v
+------------------+   +----------------------------+   +-------------------------------+
| SQLite (Dev) /   |   | Vision Detection Engine    |   | External Open-Meteo API       |
| PostgreSQL (Prod)|   | 1) External Python Flask   |   | Contextual weather telemetry  |
| Normalized 12-   |   |    YOLOv8/OpenCV Service   |   | (non-causal environmental     |
| table schema     |   |    (if FLASK_AI_SERVICE_URL|   |  context only)                |
+------------------+   |    is configured)          |   +-------------------------------+
                       | 2) Server-side Gemini 4    |
                       |    Flash Vision            |
                       | 3) Explicit Demo Mode      |
                       +----------------------------+
```

---

## Core Capabilities & Engineering Principles

1. **Real Authentication & RBAC**: Server-side salted `scrypt` password hashing, timing-safe comparison, revocable Bearer tokens stored strictly in browser memory (never `localStorage`), and role guards for `Admin`, `Inspector`, and `Viewer`. First registered account claims initial `Admin` privileges.
2. **Database-Driven Dashboard**: All KPIs, severity distributions, defect class counts, and trend charts are calculated live from SQLite/PostgreSQL records—never hardcoded. An optional clearly labelled `[Synthetic]` test dataset can be loaded/cleared from the UI.
3. **Computer Vision Image & Video Inspection**:
   - Validates uploaded JPG, PNG, WebP images and MP4, WebM, MOV videos via binary magic-byte inspection.
   - Draws normalized bounding boxes with RDD2022 defect classes (`pothole`, `alligator_crack`, `longitudinal_crack`, `transverse_crack`, `surface_deterioration`, `edge_break`).
   - Separates **Model Confidence** from **Physical Severity Score** and **Composite Priority Score**, displaying explicit human engineering verification notices.
   - Falls back to a prominently labelled **Demo Mode** only when neither `GEMINI_API_KEY` nor `FLASK_AI_SERVICE_URL` is configured.
4. **Honest Predictive Maintenance**: Issues 90-day baseline deterioration trends only when a road segment has sufficient longitudinal inspections (default `>= 3` inspections across `>= 7` days). Otherwise displays **`Insufficient data for prediction`** paired with an explainable **Provisional Risk Assessment**.
5. **Interactive Leaflet + OpenStreetMap GIS Map**: Plots only verified/manually-entered GPS coordinates (never fabricates coordinates) and supports map-click coordinate assignment for unmapped inspections.
6. **Smart Work-Order Prioritization**: Transparent factor breakdown (Severity, Confidence, Traffic AADT, Recurrence, Drainage/Weather) with full status lifecycle (`Open`, `Under Review`, `Assigned`, `In Progress`, `Resolved`) and audit history.
7. **Reports & Exports**: Filter by date, severity, and status; export formula-injection-safe CSV and multi-column PDF reports distinguishing **Measured** from **Estimated** values.

---

## Public Dataset & Model Training Guide (RDD2022)

RoadGuard aligns its defect taxonomy with the **Road Damage Dataset 2022 (RDD2022)** (Arya et al., *IEEE Big Data 2022 Crowdsensing-based Road Damage Detection Challenge*):

- **Taxonomy Mapping**: `D00` Longitudinal Crack, `D10` Transverse Crack, `D20` Alligator Crack, `D40` Pothole, `D43` Surface Deterioration / Crosswalk Blur, `D44` Edge Break.
- **Licensing & Usage**: RDD2022 is distributed for academic and research use under its published dataset repository terms (review the official license at the RDD2022 repository before commercial redistribution). RoadGuard does **not** automatically download restricted datasets or bundle large `.pt` model weights in Git.
- **Training Your Own Weights**:
  1. Download RDD2022 manually from the official source and convert annotations to YOLO format.
  2. Train with Ultralytics YOLOv8 (`yolo detect train data=rdd2022.yaml model=yolov8s.pt epochs=50 imgsz=640`).
  3. Place your trained `best.pt` inside `flask_backend/models/` (ignored by `.gitignore`) and set `YOLO_MODEL_PATH=./models/best.pt`.
  4. Evaluate precision, recall, mAP@50, and confusion matrices on your held-out validation split.
- **Baseline Deterioration ML Pipeline**: Run `python flask_backend/ml_pipeline/train_deterioration.py --synthetic-demo` to verify the reproducible scikit-learn `GradientBoostingRegressor` 5-fold CV workflow before supplying real municipal longitudinal inspection records.

---

## Local Setup Instructions

### Prerequisites
- Node.js 20+ and npm 10+
- Optional (for standalone Flask AI service): Python 3.11+

### Option A: Windows PowerShell
```powershell
# 1. Clone and enter project directory
git clone <your-repo-url>
cd roadguard-predictive-ai

# 2. Configure environment variables (never commit .env)
Copy-Item .env.example .env
# Edit .env and set GEMINI_API_KEY (or leave blank to test clearly labelled Demo Mode)

# 3. Install dependencies and start full-stack app on http://localhost:3000
npm install
npm run dev
```

To run the optional standalone Python Flask AI backend in a second PowerShell window:
```powershell
cd flask_backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:FLASK_PORT="5001"
python app.py
# Then set FLASK_AI_SERVICE_URL="http://127.0.0.1:5001" in root .env and restart npm run dev
```

### Option B: macOS / Linux
```bash
cp .env.example .env
npm install
npm run dev
```

Optional Flask AI backend:
```bash
cd flask_backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

---

## Database Setup (SQLite & PostgreSQL)

- **Development (SQLite)**: Automatically initialized on first server boot from `db/schema.sqlite.sql` at `./data/roadguard.sqlite` with `PRAGMA foreign_keys = ON`.
- **Production (PostgreSQL)**: Apply `db/schema.postgres.sql` to your PostgreSQL 15+ instance:
  ```bash
  psql "$DATABASE_URL" -f db/schema.postgres.sql
  ```

---

## Testing Instructions

Run the automated unit and API integration tests (scoring rules, validation, authentication, RBAC, upload magic-byte rejection, CSV formula-injection neutralization):
```bash
npm test
```

Type-check and verify production build:
```bash
npm run lint
npm run build
```

---

## External Services & Configuration Disclosure

| Feature | Default Behavior | External Setup Required |
|---|---|---|
| Computer Vision Detection | Uses server-side `GEMINI_API_KEY` (`gemini-4-hydrogen`) or `FLASK_AI_SERVICE_URL`; falls back to labelled **Demo Mode** if neither is set | Set `GEMINI_API_KEY` in Settings > Secrets / `.env` or deploy `flask_backend/` with YOLOv8 weights |
| Weather Context | Live server-side proxy to Open-Meteo (no API key required) | Outbound internet access to `api.open-meteo.com`; degrades gracefully if offline |
| GIS Map Tiles | OpenStreetMap public tiles via Leaflet | Outbound internet access to `tile.openstreetmap.org` (for high-volume production, configure a commercial tile provider) |
| Email Verification / Password Reset / SMS | Disabled; in-app notifications work out of the box | Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` in `.env` and integrate an email dispatcher |

---

## Deployment & Git Hygiene

- **Separate Frontend & Flask Deployment**: Build frontend with `npm run build` and deploy `server.ts` + `dist/` to Cloud Run / Render / Fly.io, and deploy `flask_backend/Dockerfile` to a GPU or CPU container; point `FLASK_AI_SERVICE_URL` at the Flask service URL.
- **Git / GitHub Safety**: `.gitignore` excludes `.env`, `data/`, `uploads/`, `*.sqlite`, and large model weights (`*.pt`, `*.onnx`, `*.joblib`). Before pushing, always run `git status` to verify no secrets or local databases are staged.
- **API Documentation**: OpenAPI 3.0 specification is served live at `GET /api/docs/openapi.json`.
