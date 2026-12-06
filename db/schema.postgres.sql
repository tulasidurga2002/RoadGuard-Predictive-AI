-- RoadGuard Predictive AI — PostgreSQL Production Schema
-- Compatible with PostgreSQL 15+ and SQLAlchemy / Alembic migrations in flask_backend/

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('Admin', 'Inspector', 'Viewer')),
  organization VARCHAR(180) DEFAULT '',
  notify_high_severity BOOLEAN NOT NULL DEFAULT TRUE,
  notify_work_orders BOOLEAN NOT NULL DEFAULT TRUE,
  notify_overdue BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS road_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  segment_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  corridor VARCHAR(160) NOT NULL,
  surface_type VARCHAR(30) NOT NULL CHECK (surface_type IN ('Asphalt', 'Concrete', 'Composite', 'ChipSeal')),
  lane_count SMALLINT NOT NULL DEFAULT 2,
  aadt INTEGER NOT NULL DEFAULT 8500 CHECK (aadt >= 0),
  speed_limit_kph SMALLINT NOT NULL DEFAULT 50,
  last_resurfaced_year SMALLINT,
  drainage_quality VARCHAR(20) NOT NULL DEFAULT 'Fair' CHECK (drainage_quality IN ('Good', 'Fair', 'Poor')),
  length_km DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  road_segment_id UUID REFERENCES road_segments(id) ON DELETE SET NULL,
  latitude DOUBLE PRECISION CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION CHECK (longitude BETWEEN -180 AND 180),
  coordinate_source VARCHAR(24) NOT NULL DEFAULT 'missing' CHECK (coordinate_source IN ('exif_gps', 'manual_entry', 'map_picker', 'synthetic', 'missing')),
  address_label VARCHAR(255) NOT NULL DEFAULT '',
  municipality VARCHAR(120) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inspections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  road_segment_id UUID REFERENCES road_segments(id) ON DELETE SET NULL,
  location_id UUID REFERENCES locations(id) ON DELETE SET NULL,
  media_type VARCHAR(12) NOT NULL CHECK (media_type IN ('image', 'video')),
  stored_filename VARCHAR(255),
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  file_size_bytes BIGINT NOT NULL,
  image_width INTEGER,
  image_height INTEGER,
  video_duration_sec DOUBLE PRECISION,
  sampled_frames_count INTEGER DEFAULT 1,
  detection_mode VARCHAR(30) NOT NULL CHECK (detection_mode IN ('gemini_vision', 'flask_yolo', 'demo_fallback')),
  model_version VARCHAR(80) NOT NULL,
  defect_count INTEGER NOT NULL DEFAULT 0,
  avg_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
  severity VARCHAR(12) NOT NULL CHECK (severity IN ('Low', 'Medium', 'High')),
  severity_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  risk_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  human_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  reviewer_notes TEXT NOT NULL DEFAULT '',
  weather_context_json JSONB,
  frame_results_json JSONB,
  repair_status VARCHAR(24) NOT NULL DEFAULT 'Open' CHECK (repair_status IN ('Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved')),
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS defects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inspection_id UUID NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  defect_class VARCHAR(40) NOT NULL CHECK (defect_class IN ('pothole', 'alligator_crack', 'longitudinal_crack', 'transverse_crack', 'surface_deterioration', 'edge_break')),
  label VARCHAR(120) NOT NULL,
  confidence DOUBLE PRECISION NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  bbox_ymin DOUBLE PRECISION NOT NULL,
  bbox_xmin DOUBLE PRECISION NOT NULL,
  bbox_ymax DOUBLE PRECISION NOT NULL,
  bbox_xmax DOUBLE PRECISION NOT NULL,
  area_ratio DOUBLE PRECISION NOT NULL DEFAULT 0,
  severity_contribution VARCHAR(12) NOT NULL CHECK (severity_contribution IN ('Low', 'Medium', 'High')),
  frame_timestamp_sec DOUBLE PRECISION,
  evidence_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  road_segment_id UUID NOT NULL REFERENCES road_segments(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL CHECK (status IN ('model_forecast', 'insufficient_data')),
  historical_inspection_count INTEGER NOT NULL DEFAULT 0,
  observation_span_days DOUBLE PRECISION NOT NULL DEFAULT 0,
  current_risk_score DOUBLE PRECISION NOT NULL,
  projected_90d_risk DOUBLE PRECISION,
  deterioration_rate_per_30d DOUBLE PRECISION,
  recommended_action_window VARCHAR(80) NOT NULL,
  factors_json JSONB NOT NULL,
  model_version VARCHAR(80) NOT NULL,
  disclaimer TEXT NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS work_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code VARCHAR(32) NOT NULL UNIQUE,
  inspection_id UUID REFERENCES inspections(id) ON DELETE SET NULL,
  road_segment_id UUID REFERENCES road_segments(id) ON DELETE SET NULL,
  title VARCHAR(220) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  priority_factors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  severity VARCHAR(12) NOT NULL CHECK (severity IN ('Low', 'Medium', 'High')),
  status VARCHAR(24) NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved')),
  assigned_to VARCHAR(160) NOT NULL DEFAULT '',
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  due_date TIMESTAMPTZ,
  estimated_cost_usd NUMERIC(12, 2),
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS maintenance_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id UUID NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type VARCHAR(40) NOT NULL,
  from_status VARCHAR(24),
  to_status VARCHAR(24),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  category VARCHAR(30) NOT NULL CHECK (category IN ('high_severity', 'overdue_inspection', 'work_order_update', 'system')),
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  related_entity_type VARCHAR(40),
  related_entity_id UUID,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(80),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_settings (
  key VARCHAR(80) PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_inspections_segment ON inspections(road_segment_id, inspected_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_inspections_severity ON inspections(severity, repair_status);
CREATE INDEX IF NOT EXISTS idx_pg_inspections_date ON inspections(inspected_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_defects_inspection ON defects(inspection_id);
CREATE INDEX IF NOT EXISTS idx_pg_work_orders_status ON work_orders(status, priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_pg_notifications_user ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_audit_logs_created ON audit_logs(created_at DESC);
