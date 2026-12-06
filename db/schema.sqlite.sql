-- RoadGuard Predictive AI — SQLite Development Schema (Normalized, Foreign Keys Enforced)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Admin', 'Inspector', 'Viewer')),
  organization TEXT DEFAULT '',
  notify_high_severity INTEGER NOT NULL DEFAULT 1,
  notify_work_orders INTEGER NOT NULL DEFAULT 1,
  notify_overdue INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS road_segments (
  id TEXT PRIMARY KEY,
  segment_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  corridor TEXT NOT NULL,
  surface_type TEXT NOT NULL CHECK (surface_type IN ('Asphalt', 'Concrete', 'Composite', 'ChipSeal')),
  lane_count INTEGER NOT NULL DEFAULT 2,
  aadt INTEGER NOT NULL DEFAULT 8500,
  speed_limit_kph INTEGER NOT NULL DEFAULT 50,
  last_resurfaced_year INTEGER,
  drainage_quality TEXT NOT NULL DEFAULT 'Fair' CHECK (drainage_quality IN ('Good', 'Fair', 'Poor')),
  length_km REAL NOT NULL DEFAULT 1.0,
  is_synthetic INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  road_segment_id TEXT REFERENCES road_segments(id) ON DELETE SET NULL,
  latitude REAL,
  longitude REAL,
  coordinate_source TEXT NOT NULL DEFAULT 'missing' CHECK (coordinate_source IN ('exif_gps', 'manual_entry', 'map_picker', 'synthetic', 'missing')),
  address_label TEXT NOT NULL DEFAULT '',
  municipality TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  road_segment_id TEXT REFERENCES road_segments(id) ON DELETE SET NULL,
  location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  stored_filename TEXT,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  image_width INTEGER,
  image_height INTEGER,
  video_duration_sec REAL,
  sampled_frames_count INTEGER DEFAULT 1,
  detection_mode TEXT NOT NULL CHECK (detection_mode IN ('gemini_vision', 'flask_yolo', 'demo_fallback')),
  model_version TEXT NOT NULL,
  defect_count INTEGER NOT NULL DEFAULT 0,
  avg_confidence REAL NOT NULL DEFAULT 0,
  severity TEXT NOT NULL CHECK (severity IN ('Low', 'Medium', 'High')),
  severity_score REAL NOT NULL DEFAULT 0,
  risk_score REAL NOT NULL DEFAULT 0,
  human_verified INTEGER NOT NULL DEFAULT 0,
  verified_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  verified_at TEXT,
  reviewer_notes TEXT NOT NULL DEFAULT '',
  weather_context_json TEXT,
  frame_results_json TEXT,
  repair_status TEXT NOT NULL DEFAULT 'Open' CHECK (repair_status IN ('Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved')),
  is_synthetic INTEGER NOT NULL DEFAULT 0,
  inspected_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS defects (
  id TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  defect_class TEXT NOT NULL CHECK (defect_class IN ('pothole', 'alligator_crack', 'longitudinal_crack', 'transverse_crack', 'surface_deterioration', 'edge_break')),
  label TEXT NOT NULL,
  confidence REAL NOT NULL,
  bbox_ymin REAL NOT NULL,
  bbox_xmin REAL NOT NULL,
  bbox_ymax REAL NOT NULL,
  bbox_xmax REAL NOT NULL,
  area_ratio REAL NOT NULL DEFAULT 0,
  severity_contribution TEXT NOT NULL CHECK (severity_contribution IN ('Low', 'Medium', 'High')),
  frame_timestamp_sec REAL,
  evidence_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  road_segment_id TEXT NOT NULL REFERENCES road_segments(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('model_forecast', 'insufficient_data')),
  historical_inspection_count INTEGER NOT NULL DEFAULT 0,
  observation_span_days REAL NOT NULL DEFAULT 0,
  current_risk_score REAL NOT NULL,
  projected_90d_risk REAL,
  deterioration_rate_per_30d REAL,
  recommended_action_window TEXT NOT NULL,
  factors_json TEXT NOT NULL,
  model_version TEXT NOT NULL,
  disclaimer TEXT NOT NULL,
  computed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  inspection_id TEXT REFERENCES inspections(id) ON DELETE SET NULL,
  road_segment_id TEXT REFERENCES road_segments(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority_score REAL NOT NULL DEFAULT 0,
  priority_factors_json TEXT NOT NULL DEFAULT '[]',
  severity TEXT NOT NULL CHECK (severity IN ('Low', 'Medium', 'High')),
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved')),
  assigned_to TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  due_date TEXT,
  estimated_cost_usd REAL,
  is_synthetic INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS maintenance_events (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('high_severity', 'overdue_inspection', 'work_order_update', 'system')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  related_entity_type TEXT,
  related_entity_id TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inspections_segment ON inspections(road_segment_id, inspected_at DESC);
CREATE INDEX IF NOT EXISTS idx_inspections_severity ON inspections(severity, repair_status);
CREATE INDEX IF NOT EXISTS idx_inspections_date ON inspections(inspected_at DESC);
CREATE INDEX IF NOT EXISTS idx_defects_inspection ON defects(inspection_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders(status, priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
