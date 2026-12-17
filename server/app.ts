import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type Database from 'better-sqlite3';
import {
  HUMAN_VERIFICATION_NOTICE,
  assessInspectionSeverity,
  computeMaintenancePriority,
  evaluateSegmentDeterioration,
} from '../src/shared/scoring.ts';
import type {
  AppSettingsConfig,
  DetectedDefect,
  FrameSampleResult,
  InspectionRecord,
  RepairStatus,
  SeverityLevel,
  UserProfile,
  UserRole,
  WeatherContext,
} from '../src/shared/types.ts';
import {
  createNotificationForRoles,
  getDb,
  getPlatformSettings,
  seedSyntheticDataset,
  writeAuditLog,
} from './db.ts';
import { OPENAPI_SPEC } from './openapi.ts';
import {
  createRateLimiter,
  escapeCsvCell,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  logEvent,
  resolveSafeUploadPath,
  sanitizeDisplayFilename,
  saveUploadedBuffer,
  validateImageBuffer,
  verifyPassword,
} from './security.ts';
import { detectRoadDamageInImage, getVisionStatus } from './vision.ts';
import { fetchWeatherContext } from './weather.ts';
import { reverseGeocodeCoordinates, searchLocationsByName } from './geocoding.ts';

interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  sessionTokenHash?: string;
}

const SAMPLE_IMAGE_ALLOWLIST: Record<string, string> = {
  pothole: 'sample_pothole_asphalt_1796548015624.jpg',
  alligator: 'sample_alligator_cracks_1796548014359.jpg',
  minor_crack: 'sample_minor_crack_1796548015276.jpg',
};

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
  email: z.string().trim().email('Valid email address is required').max(200),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include a letter')
    .regex(/[0-9]/, 'Password must include a number'),
  organization: z.string().trim().max(160).optional().default(''),
  role: z.enum(['Admin', 'Inspector', 'Viewer']).optional(),
  adminPasscode: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const segmentSchema = z.object({
  segmentCode: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(180),
  corridor: z.string().trim().min(2).max(140),
  surfaceType: z.enum(['Asphalt', 'Concrete', 'Composite', 'ChipSeal']).default('Asphalt'),
  laneCount: z.coerce.number().int().min(1).max(12).default(2),
  aadt: z.coerce.number().int().min(0).max(500000).default(8500),
  speedLimitKph: z.coerce.number().int().min(10).max(140).default(50),
  lastResurfacedYear: z.coerce.number().int().min(1950).max(2030).nullable().optional().default(null),
  drainageQuality: z.enum(['Good', 'Fair', 'Poor']).default('Fair'),
  lengthKm: z.coerce.number().min(0.1).max(200).default(1.0),
});

const workOrderCreateSchema = z.object({
  inspectionId: z.string().uuid().nullable().optional().default(null),
  roadSegmentId: z.string().uuid().nullable().optional().default(null),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).optional().default(''),
  severity: z.enum(['Low', 'Medium', 'High']),
  assignedTo: z.string().trim().max(150).optional().default(''),
  dueDate: z.string().trim().nullable().optional().default(null),
  estimatedCostUsd: z.coerce.number().min(0).max(10000000).nullable().optional().default(null),
});

const workOrderUpdateSchema = z.object({
  status: z.enum(['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved']).optional(),
  assignedTo: z.string().trim().max(150).optional(),
  dueDate: z.string().trim().nullable().optional(),
  estimatedCostUsd: z.coerce.number().min(0).max(10000000).nullable().optional(),
  notes: z.string().trim().max(1000).optional().default(''),
});

const inspectionPatchSchema = z.object({
  humanVerified: z.boolean().optional(),
  reviewerNotes: z.string().trim().max(2000).optional(),
  repairStatus: z.enum(['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved']).optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  coordinateSource: z.enum(['manual_entry', 'map_picker', 'exif_gps']).optional(),
  addressLabel: z.string().trim().max(220).optional(),
  municipality: z.string().trim().max(120).optional(),
  roadSegmentId: z.string().uuid().nullable().optional(),
});

const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  organization: z.string().trim().max(160).optional(),
  notifyHighSeverity: z.boolean().optional(),
  notifyWorkOrders: z.boolean().optional(),
  notifyOverdue: z.boolean().optional(),
});

function mapUserRow(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    fullName: String(row.full_name),
    email: String(row.email),
    role: row.role as UserRole,
    organization: String(row.organization ?? ''),
    notifyHighSeverity: Boolean(row.notify_high_severity),
    notifyWorkOrders: Boolean(row.notify_work_orders),
    notifyOverdue: Boolean(row.notify_overdue),
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

function hydrateInspection(db: Database.Database, row: Record<string, unknown>): InspectionRecord {
  const defectRows = db
    .prepare(
      `SELECT id, defect_class, label, confidence, bbox_ymin, bbox_xmin, bbox_ymax, bbox_xmax, area_ratio, severity_contribution, frame_timestamp_sec, evidence_note
       FROM defects WHERE inspection_id = ? ORDER BY confidence DESC`
    )
    .all(String(row.id)) as Array<Record<string, unknown>>;

  const defects: DetectedDefect[] = defectRows.map((d) => ({
    id: String(d.id),
    defectClass: d.defect_class as DetectedDefect['defectClass'],
    label: String(d.label),
    confidence: Number(d.confidence),
    bbox: {
      ymin: Number(d.bbox_ymin),
      xmin: Number(d.bbox_xmin),
      ymax: Number(d.bbox_ymax),
      xmax: Number(d.bbox_xmax),
    },
    areaRatio: Number(d.area_ratio),
    severityContribution: d.severity_contribution as SeverityLevel,
    frameTimestampSec: d.frame_timestamp_sec === null ? null : Number(d.frame_timestamp_sec),
    evidenceNote: String(d.evidence_note ?? ''),
  }));

  let weatherContext: WeatherContext | null = null;
  if (row.weather_context_json) {
    try {
      weatherContext = JSON.parse(String(row.weather_context_json)) as WeatherContext;
    } catch {
      weatherContext = null;
    }
  }

  let frameResults: FrameSampleResult[] | null = null;
  if (row.frame_results_json) {
    try {
      frameResults = JSON.parse(String(row.frame_results_json)) as FrameSampleResult[];
    } catch {
      frameResults = null;
    }
  }

  return {
    id: String(row.id),
    userId: String(row.user_id),
    inspectorName: row.inspector_name ? String(row.inspector_name) : undefined,
    roadSegmentId: row.road_segment_id ? String(row.road_segment_id) : null,
    roadSegmentName: row.segment_name ? String(row.segment_name) : null,
    segmentCode: row.segment_code ? String(row.segment_code) : null,
    location: {
      id: row.location_id ? String(row.location_id) : null,
      latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
      longitude: row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
      coordinateSource: (row.coordinate_source as InspectionRecord['location']['coordinateSource']) ?? 'missing',
      addressLabel: String(row.address_label ?? ''),
      municipality: String(row.municipality ?? ''),
    },
    mediaType: row.media_type as 'image' | 'video',
    mediaUrl: row.stored_filename ? `/api/media/${String(row.id)}` : null,
    originalFilename: String(row.original_filename),
    mimeType: String(row.mime_type),
    fileSizeBytes: Number(row.file_size_bytes),
    imageWidth: row.image_width === null ? null : Number(row.image_width),
    imageHeight: row.image_height === null ? null : Number(row.image_height),
    videoDurationSec: row.video_duration_sec === null ? null : Number(row.video_duration_sec),
    sampledFramesCount: Number(row.sampled_frames_count ?? 1),
    detectionMode: row.detection_mode as InspectionRecord['detectionMode'],
    modelVersion: String(row.model_version),
    defectCount: Number(row.defect_count),
    avgConfidence: Number(row.avg_confidence),
    severity: row.severity as SeverityLevel,
    severityScore: Number(row.severity_score),
    riskScore: Number(row.risk_score),
    humanVerified: Boolean(row.human_verified),
    verifiedBy: row.verified_by ? String(row.verified_by) : null,
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    reviewerNotes: String(row.reviewer_notes ?? ''),
    weatherContext,
    frameResults,
    repairStatus: row.repair_status as RepairStatus,
    isSynthetic: Boolean(row.is_synthetic),
    inspectedAt: String(row.inspected_at),
    createdAt: String(row.created_at),
    defects,
  };
}

function getAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>();
  const envOrigins = (process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const origin of envOrigins) allowed.add(origin);
  if (process.env.APP_URL) {
    try {
      allowed.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore invalid URL
    }
  }
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (typeof host === 'string' && host.length > 0) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  return allowed;
}

export function createApp(customDb?: Database.Database) {
  const db = customDb ?? getDb();
  const app = express();

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Narrow CORS & baseline security headers (no wildcard '*' on authenticated endpoints)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const allowed = getAllowedOrigins(req);
      if (allowed.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Upload handlers (memoryStorage so magic bytes are inspected BEFORE writing to disk)
  const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024, files: 1 },
  });

  const videoFramesUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 6 * 1024 * 1024, files: 8 },
  });

  const authRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 25, label: 'auth' });
  const visionRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 20, label: 'vision' });

  // Auth middleware — strictly verifies Bearer session token against SQLite sessions table
  const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const tokenHash = hashSessionToken(token);
    const sessionRow = db
      .prepare(
        `SELECT s.token_hash, s.expires_at, u.*
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!sessionRow) {
      res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
      return;
    }

    if (new Date(String(sessionRow.expires_at)).getTime() <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    if (!sessionRow.is_active) {
      res.status(403).json({ error: 'Account is deactivated. Contact an administrator.' });
      return;
    }

    req.user = mapUserRow(sessionRow);
    req.sessionTokenHash = tokenHash;
    next();
  };

  const requireRole = (roles: UserRole[]) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: `Insufficient permissions. Required role: ${roles.join(' or ')}. Your role: ${req.user.role}.`,
      });
      return;
    }
    next();
  };

  // =========================================================================
  // HEALTH & OPENAPI DOCS
  // =========================================================================
  app.get('/api/health', (_req, res) => {
    const vision = getVisionStatus();
    const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
    res.json({
      status: 'ok',
      service: 'RoadGuard Predictive AI API',
      timestamp: new Date().toISOString(),
      database: 'sqlite',
      vision,
      usersRegistered: userCount,
      smtpConfigured: Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim()),
    });
  });

  app.get('/api/docs/openapi.json', (_req, res) => {
    res.json(OPENAPI_SPEC);
  });

  // =========================================================================
  // AUTHENTICATION & USER PROFILE
  // =========================================================================
  app.get('/api/auth/status', (_req, res) => {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    const vision = getVisionStatus();
    res.json({
      hasUsers: countRow.cnt > 0,
      needsFirstAdminSetup: countRow.cnt === 0,
      vision,
      smtpConfigured: Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim()),
    });
  });

  app.post('/api/auth/register', authRateLimit, (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
      return;
    }

    const { fullName, password, organization, adminPasscode } = parsed.data;
    const email = parsed.data.email.toLowerCase();

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const totalUsers = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
    let assignedRole: UserRole = 'Inspector';

    if (totalUsers === 0) {
      // First-run atomic bootstrap: first registered account claims Admin
      assignedRole = 'Admin';
    } else if (parsed.data.role === 'Admin') {
      const configuredBootstrap = process.env.ADMIN_BOOTSTRAP_SECRET?.trim();
      if (
        configuredBootstrap &&
        adminPasscode &&
        configuredBootstrap.length === adminPasscode.length &&
        crypto.timingSafeEqual(Buffer.from(configuredBootstrap), Buffer.from(adminPasscode))
      ) {
        assignedRole = 'Admin';
      } else {
        res.status(403).json({
          error:
            'Admin accounts can only be created during initial setup, with a valid server ADMIN_BOOTSTRAP_SECRET, or promoted by an existing Admin.',
        });
        return;
      }
    } else if (parsed.data.role === 'Viewer') {
      assignedRole = 'Viewer';
    } else {
      assignedRole = 'Inspector';
    }

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    db.prepare(
      `INSERT INTO users (id, full_name, email, password_hash, role, organization, notify_high_severity, notify_work_orders, notify_overdue, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, 1, ?, ?)`
    ).run(userId, fullName, email, passwordHash, assignedRole, organization, now, now);

    const { rawToken, tokenHash } = generateSessionToken();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      tokenHash,
      userId,
      expiresAt,
      now
    );

    writeAuditLog(db, {
      userId,
      action: 'user.registered',
      entityType: 'user',
      entityId: userId,
      metadata: { role: assignedRole, firstRunAdmin: totalUsers === 0 },
      ipAddress: req.ip ?? null,
    });

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.status(201).json({
      token: rawToken,
      expiresAt,
      user: mapUserRow(userRow),
    });
  });

  app.post('/api/auth/login', authRateLimit, (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
      | Record<string, unknown>
      | undefined;

    if (!userRow || !verifyPassword(parsed.data.password, String(userRow.password_hash))) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!userRow.is_active) {
      res.status(403).json({ error: 'Your account is deactivated. Contact an administrator.' });
      return;
    }

    const { rawToken, tokenHash } = generateSessionToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      tokenHash,
      String(userRow.id),
      expiresAt,
      now
    );

    writeAuditLog(db, {
      userId: String(userRow.id),
      action: 'user.login',
      entityType: 'user',
      entityId: String(userRow.id),
      ipAddress: req.ip ?? null,
    });

    res.json({
      token: rawToken,
      expiresAt,
      user: mapUserRow(userRow),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    writeAuditLog(db, {
      userId: req.user?.id ?? null,
      action: 'user.logout',
      entityType: 'user',
      entityId: req.user?.id ?? null,
      ipAddress: req.ip ?? null,
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
      return;
    }
    const current = req.user!;
    const data = parsed.data;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE users
       SET full_name = ?, organization = ?, notify_high_severity = ?, notify_work_orders = ?, notify_overdue = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      data.fullName ?? current.fullName,
      data.organization ?? current.organization,
      data.notifyHighSeverity === undefined ? (current.notifyHighSeverity ? 1 : 0) : data.notifyHighSeverity ? 1 : 0,
      data.notifyWorkOrders === undefined ? (current.notifyWorkOrders ? 1 : 0) : data.notifyWorkOrders ? 1 : 0,
      data.notifyOverdue === undefined ? (current.notifyOverdue ? 1 : 0) : data.notifyOverdue ? 1 : 0,
      now,
      current.id
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(current.id) as Record<string, unknown>;
    res.json({ user: mapUserRow(updated) });
  });

  // =========================================================================
  // DASHBOARD METRICS (100% DATABASE-DRIVEN)
  // =========================================================================
  app.get('/api/dashboard/metrics', requireAuth, (_req, res) => {
    const totalInspections = (db.prepare('SELECT COUNT(*) as cnt FROM inspections').get() as { cnt: number }).cnt;
    const totalDefects = (db.prepare('SELECT COUNT(*) as cnt FROM defects').get() as { cnt: number }).cnt;
    const verifiedInspectionsCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM inspections WHERE human_verified = 1').get() as { cnt: number }
    ).cnt;
    const syntheticRecordsCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM inspections WHERE is_synthetic = 1').get() as { cnt: number }
    ).cnt;

    const highRiskSegments = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT road_segment_id) as cnt
           FROM inspections
           WHERE road_segment_id IS NOT NULL AND (severity = 'High' OR risk_score >= 65) AND repair_status != 'Resolved'`
        )
        .get() as { cnt: number }
    ).cnt;

    const totalWorkOrders = (db.prepare('SELECT COUNT(*) as cnt FROM work_orders').get() as { cnt: number }).cnt;
    const resolvedWorkOrders = (
      db.prepare("SELECT COUNT(*) as cnt FROM work_orders WHERE status = 'Resolved'").get() as { cnt: number }
    ).cnt;
    const pendingMaintenance = totalWorkOrders - resolvedWorkOrders;
    const repairCompletionRate =
      totalWorkOrders > 0 ? Number(((resolvedWorkOrders / totalWorkOrders) * 100).toFixed(1)) : 0;

    const sevRows = db
      .prepare('SELECT severity, COUNT(*) as cnt FROM inspections GROUP BY severity')
      .all() as Array<{ severity: SeverityLevel; cnt: number }>;
    const severityDistribution = { Low: 0, Medium: 0, High: 0 };
    for (const r of sevRows) {
      if (r.severity in severityDistribution) {
        severityDistribution[r.severity] = r.cnt;
      }
    }

    const classRows = db
      .prepare('SELECT defect_class, label, COUNT(*) as cnt FROM defects GROUP BY defect_class, label ORDER BY cnt DESC')
      .all() as Array<{ defect_class: string; label: string; cnt: number }>;

    const trendRows = db
      .prepare(
        `SELECT substr(inspected_at, 1, 10) as period,
                COUNT(*) as inspections,
                SUM(defect_count) as defects,
                ROUND(AVG(risk_score), 1) as avgRiskScore,
                SUM(CASE WHEN severity = 'High' THEN 1 ELSE 0 END) as highSeverity
         FROM inspections
         GROUP BY substr(inspected_at, 1, 10)
         ORDER BY period ASC
         LIMIT 20`
      )
      .all() as Array<{
      period: string;
      inspections: number;
      defects: number;
      avgRiskScore: number;
      highSeverity: number;
    }>;

    const recentInspections = db
      .prepare(
        `SELECT i.id, i.original_filename, i.severity, i.repair_status, i.inspected_at, i.defect_count, i.is_synthetic,
                rs.name as segment_name
         FROM inspections i
         LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
         ORDER BY i.inspected_at DESC
         LIMIT 6`
      )
      .all() as Array<Record<string, unknown>>;

    const recentWorkOrders = db
      .prepare(
        `SELECT w.id, w.order_code, w.title, w.severity, w.status, w.updated_at, w.is_synthetic
         FROM work_orders w
         ORDER BY w.updated_at DESC
         LIMIT 6`
      )
      .all() as Array<Record<string, unknown>>;

    const recentActivity = [
      ...recentInspections.map((r) => ({
        id: String(r.id),
        type: 'inspection' as const,
        title: r.segment_name ? String(r.segment_name) : String(r.original_filename),
        subtitle: `${Number(r.defect_count)} defect(s) detected`,
        severity: r.severity as SeverityLevel,
        status: String(r.repair_status),
        timestamp: String(r.inspected_at),
        isSynthetic: Boolean(r.is_synthetic),
      })),
      ...recentWorkOrders.map((w) => ({
        id: String(w.id),
        type: 'work_order' as const,
        title: `${String(w.order_code)} — ${String(w.title)}`,
        subtitle: `Maintenance work order`,
        severity: w.severity as SeverityLevel,
        status: String(w.status),
        timestamp: String(w.updated_at),
        isSynthetic: Boolean(w.is_synthetic),
      })),
    ]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 8);

    res.json({
      totalInspections,
      totalDefects,
      highRiskSegments,
      pendingMaintenance,
      resolvedWorkOrders,
      totalWorkOrders,
      repairCompletionRate,
      verifiedInspectionsCount,
      syntheticRecordsCount,
      severityDistribution,
      defectClassDistribution: classRows.map((c) => ({
        defectClass: c.defect_class,
        label: c.label,
        count: c.cnt,
      })),
      damageTrends: trendRows,
      recentActivity,
    });
  });

  // =========================================================================
  // ROAD SEGMENTS
  // =========================================================================
  app.get('/api/segments', requireAuth, (_req, res) => {
    const rows = db.prepare('SELECT * FROM road_segments ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    res.json({
      segments: rows.map((r) => ({
        id: String(r.id),
        segmentCode: String(r.segment_code),
        name: String(r.name),
        corridor: String(r.corridor),
        surfaceType: r.surface_type,
        laneCount: Number(r.lane_count),
        aadt: Number(r.aadt),
        speedLimitKph: Number(r.speed_limit_kph),
        lastResurfacedYear: r.last_resurfaced_year === null ? null : Number(r.last_resurfaced_year),
        drainageQuality: r.drainage_quality,
        lengthKm: Number(r.length_km),
        isSynthetic: Boolean(r.is_synthetic),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/segments', requireAuth, requireRole(['Admin', 'Inspector']), (req: AuthenticatedRequest, res) => {
    const parsed = segmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid road segment details.' });
      return;
    }
    const data = parsed.data;
    const existing = db.prepare('SELECT id FROM road_segments WHERE segment_code = ?').get(data.segmentCode);
    if (existing) {
      res.status(409).json({ error: `Road segment code "${data.segmentCode}" already exists.` });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO road_segments (id, segment_code, name, corridor, surface_type, lane_count, aadt, speed_limit_kph, last_resurfaced_year, drainage_quality, length_km, is_synthetic, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      data.segmentCode,
      data.name,
      data.corridor,
      data.surfaceType,
      data.laneCount,
      data.aadt,
      data.speedLimitKph,
      data.lastResurfacedYear,
      data.drainageQuality,
      data.lengthKm,
      now,
      now
    );

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'segment.created',
      entityType: 'road_segment',
      entityId: id,
      metadata: { segmentCode: data.segmentCode, name: data.name },
      ipAddress: req.ip ?? null,
    });

    res.status(201).json({
      segment: {
        id,
        ...data,
        isSynthetic: false,
        createdAt: now,
      },
    });
  });

  // =========================================================================
  // IMAGE INSPECTION & COMPUTER VISION DETECTION
  // =========================================================================
  app.post(
    '/api/inspections/analyze-image',
    requireAuth,
    requireRole(['Admin', 'Inspector']),
    visionRateLimit,
    imageUpload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const settings = getPlatformSettings(db);
        const maxBytes = settings.detection.maxImageSizeMb * 1024 * 1024;

        let buffer: Buffer;
        let originalFilename: string;

        const sampleKey = typeof req.body?.sampleAsset === 'string' ? req.body.sampleAsset.trim() : '';
        if (req.file) {
          buffer = req.file.buffer;
          originalFilename = sanitizeDisplayFilename(req.file.originalname);
        } else if (sampleKey && sampleKey in SAMPLE_IMAGE_ALLOWLIST) {
          const safeAssetName = SAMPLE_IMAGE_ALLOWLIST[sampleKey];
          const assetsDir = path.resolve(process.cwd(), 'src/assets/images');
          const resolvedAsset = path.resolve(assetsDir, safeAssetName);
          if (!resolvedAsset.startsWith(assetsDir + path.sep) || !fs.existsSync(resolvedAsset)) {
            res.status(404).json({ error: 'Sample inspection image asset not found.' });
            return;
          }
          buffer = fs.readFileSync(resolvedAsset);
          originalFilename = safeAssetName;
        } else {
          res.status(400).json({ error: 'Please upload a valid JPG, PNG, or WebP road image.' });
          return;
        }

        const validation = validateImageBuffer(buffer, maxBytes);
        if (!validation.valid || !validation.detectedMime || !validation.extension) {
          res.status(400).json({ error: validation.error || 'Invalid image file.' });
          return;
        }

        const forceDemo = req.body?.forceDemo === 'true' || req.body?.forceDemo === true;
        const visionResult = await detectRoadDamageInImage({
          imageBuffer: buffer,
          mimeType: validation.detectedMime,
          originalFilename,
          forceDemo,
        });

        const assessment = assessInspectionSeverity(visionResult.defects, settings.detection);

        // Optional validated GPS coordinates (never invent coordinates!)
        const latRaw = req.body?.latitude;
        const lngRaw = req.body?.longitude;
        const hasLat = latRaw !== undefined && latRaw !== '' && latRaw !== null && Number.isFinite(Number(latRaw));
        const hasLng = lngRaw !== undefined && lngRaw !== '' && lngRaw !== null && Number.isFinite(Number(lngRaw));
        let latitude: number | null = null;
        let longitude: number | null = null;
        if (hasLat && hasLng) {
          const latNum = Number(latRaw);
          const lngNum = Number(lngRaw);
          if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
            res.status(400).json({ error: 'Coordinates out of range (latitude -90..90, longitude -180..180).' });
            return;
          }
          latitude = Number(latNum.toFixed(6));
          longitude = Number(lngNum.toFixed(6));
        }

        const roadSegmentId =
          typeof req.body?.roadSegmentId === 'string' && req.body.roadSegmentId.trim()
            ? req.body.roadSegmentId.trim()
            : null;
        let segmentRow: Record<string, unknown> | undefined;
        let repeatObservations = 0;
        if (roadSegmentId) {
          segmentRow = db.prepare('SELECT * FROM road_segments WHERE id = ?').get(roadSegmentId) as
            | Record<string, unknown>
            | undefined;
          if (!segmentRow) {
            res.status(400).json({ error: 'Selected road segment does not exist.' });
            return;
          }
          const prior = db
            .prepare('SELECT COUNT(*) as cnt FROM inspections WHERE road_segment_id = ? AND defect_count > 0')
            .get(roadSegmentId) as { cnt: number };
          repeatObservations = prior.cnt;
        }

        let weatherContext: WeatherContext | null = null;
        if (latitude !== null && longitude !== null) {
          weatherContext = await fetchWeatherContext(latitude, longitude);
        }

        const priority = computeMaintenancePriority({
          severityScore: assessment.severityScore,
          avgConfidence: assessment.avgConfidence,
          aadt: segmentRow ? Number(segmentRow.aadt) : 8500,
          repeatObservations,
          drainageQuality: (segmentRow?.drainage_quality as 'Good' | 'Fair' | 'Poor') ?? 'Fair',
          weatherContext,
          weights: settings.prioritization,
        });

        const shouldSave = req.body?.saveInspection === 'true' || req.body?.saveInspection === true;
        let savedInspection: InspectionRecord | null = null;

        if (shouldSave) {
          const storedFilename = saveUploadedBuffer(buffer, validation.extension);
          const now = new Date().toISOString();
          const inspectionId = crypto.randomUUID();
          const locationId = crypto.randomUUID();
          const coordSource =
            latitude !== null && longitude !== null
              ? (['exif_gps', 'manual_entry', 'map_picker'].includes(String(req.body?.coordinateSource))
                  ? String(req.body.coordinateSource)
                  : 'manual_entry')
              : 'missing';

          const addressLabel = String(req.body?.addressLabel || '').trim().slice(0, 220);
          const municipality = String(req.body?.municipality || '').trim().slice(0, 120);
          const reviewerNotes = String(req.body?.reviewerNotes || '').trim().slice(0, 2000);
          const imageWidth = Number.isFinite(Number(req.body?.imageWidth)) ? Number(req.body.imageWidth) : null;
          const imageHeight = Number.isFinite(Number(req.body?.imageHeight)) ? Number(req.body.imageHeight) : null;

          const tx = db.transaction(() => {
            db.prepare(
              `INSERT INTO locations (id, road_segment_id, latitude, longitude, coordinate_source, address_label, municipality, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(locationId, roadSegmentId, latitude, longitude, coordSource, addressLabel, municipality, now);

            db.prepare(
              `INSERT INTO inspections (
                id, user_id, road_segment_id, location_id, media_type, stored_filename, original_filename,
                mime_type, file_size_bytes, image_width, image_height, video_duration_sec, sampled_frames_count,
                detection_mode, model_version, defect_count, avg_confidence, severity, severity_score, risk_score,
                human_verified, verified_by, verified_at, reviewer_notes, weather_context_json, frame_results_json,
                repair_status, is_synthetic, inspected_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, NULL, 'Open', 0, ?, ?, ?)`
            ).run(
              inspectionId,
              req.user!.id,
              roadSegmentId,
              locationId,
              storedFilename,
              originalFilename,
              validation.detectedMime,
              buffer.length,
              imageWidth,
              imageHeight,
              visionResult.detectionMode,
              visionResult.modelVersion,
              assessment.filteredDefects.length,
              assessment.avgConfidence,
              assessment.severity,
              assessment.severityScore,
              priority.priorityScore,
              reviewerNotes,
              weatherContext ? JSON.stringify(weatherContext) : null,
              now,
              now,
              now
            );

            const insertDefect = db.prepare(
              `INSERT INTO defects (id, inspection_id, defect_class, label, confidence, bbox_ymin, bbox_xmin, bbox_ymax, bbox_xmax, area_ratio, severity_contribution, frame_timestamp_sec, evidence_note, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
            );
            for (const d of assessment.filteredDefects) {
              insertDefect.run(
                crypto.randomUUID(),
                inspectionId,
                d.defectClass,
                d.label,
                d.confidence,
                d.bbox.ymin,
                d.bbox.xmin,
                d.bbox.ymax,
                d.bbox.xmax,
                d.areaRatio,
                d.severityContribution,
                d.evidenceNote,
                now
              );
            }
          });
          tx();

          if (assessment.severity === 'High') {
            createNotificationForRoles(db, {
              roles: ['Admin', 'Inspector'],
              category: 'high_severity',
              title: `High-severity road damage detected`,
              message: `${assessment.filteredDefects.length} defect(s) (severity score ${assessment.severityScore}/100) recorded in ${originalFilename}. Human engineering verification required.`,
              relatedEntityType: 'inspection',
              relatedEntityId: inspectionId,
            });
          }

          writeAuditLog(db, {
            userId: req.user!.id,
            action: 'inspection.image_saved',
            entityType: 'inspection',
            entityId: inspectionId,
            metadata: {
              detectionMode: visionResult.detectionMode,
              defectCount: assessment.filteredDefects.length,
              severity: assessment.severity,
            },
            ipAddress: req.ip ?? null,
          });

          const row = db
            .prepare(
              `SELECT i.*, u.full_name as inspector_name, rs.name as segment_name, rs.segment_code,
                      l.latitude, l.longitude, l.coordinate_source, l.address_label, l.municipality
               FROM inspections i
               LEFT JOIN users u ON u.id = i.user_id
               LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
               LEFT JOIN locations l ON l.id = i.location_id
               WHERE i.id = ?`
            )
            .get(inspectionId) as Record<string, unknown>;
          savedInspection = hydrateInspection(db, row);
        }

        res.json({
          detectionMode: visionResult.detectionMode,
          modelVersion: visionResult.modelVersion,
          roadSurfaceSummary: visionResult.roadSurfaceSummary,
          demoNotice: visionResult.demoNotice ?? null,
          humanVerificationNotice: HUMAN_VERIFICATION_NOTICE,
          defects: assessment.filteredDefects,
          rawDefectCount: visionResult.defects.length,
          filteredOutCount: visionResult.defects.length - assessment.filteredDefects.length,
          avgConfidence: assessment.avgConfidence,
          severity: assessment.severity,
          severityScore: assessment.severityScore,
          severityRationale: assessment.rationale,
          riskScore: priority.priorityScore,
          priorityFactors: priority.factors,
          weatherContext,
          savedInspection,
        });
      } catch (err) {
        logEvent('error', 'analyze_image_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
        res.status(502).json({
          error:
            err instanceof Error
              ? `Image detection failed: ${err.message}`
              : 'Image detection failed due to an upstream error.',
        });
      }
    }
  );

  // =========================================================================
  // VIDEO INSPECTION (FRAME-SAMPLED SERVER-SIDE DETECTION)
  // =========================================================================
  app.post(
    '/api/inspections/analyze-video',
    requireAuth,
    requireRole(['Admin', 'Inspector']),
    visionRateLimit,
    videoFramesUpload.array('frames', 8),
    async (req: AuthenticatedRequest, res) => {
      try {
        const settings = getPlatformSettings(db);
        const files = (req.files as Express.Multer.File[]) ?? [];
        if (files.length === 0) {
          res.status(400).json({ error: 'No sampled video frames were provided for analysis.' });
          return;
        }

        const originalFilename = sanitizeDisplayFilename(String(req.body?.originalFilename || 'road_video.mp4'));
        const videoSizeBytes = Number(req.body?.videoSizeBytes || 0);
        const videoDurationSec = Number(req.body?.videoDurationSec || 0);
        const videoMimeType = String(req.body?.videoMimeType || 'video/mp4');

        if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(videoMimeType)) {
          res.status(400).json({ error: 'Only MP4, WebM, and MOV video formats are supported.' });
          return;
        }
        if (videoSizeBytes > settings.detection.maxVideoSizeMb * 1024 * 1024) {
          res.status(400).json({
            error: `Video exceeds maximum allowed size of ${settings.detection.maxVideoSizeMb} MB.`,
          });
          return;
        }
        if (videoDurationSec > settings.detection.maxVideoDurationSec) {
          res.status(400).json({
            error: `Video duration (${videoDurationSec.toFixed(1)}s) exceeds the ${settings.detection.maxVideoDurationSec}s processing limit.`,
          });
          return;
        }

        let timestamps: number[] = [];
        try {
          const parsedTs = JSON.parse(String(req.body?.timestampsJson || '[]'));
          if (Array.isArray(parsedTs)) {
            timestamps = parsedTs.map((t) => (Number.isFinite(Number(t)) ? Number(t) : 0));
          }
        } catch {
          timestamps = [];
        }

        const forceDemo = req.body?.forceDemo === 'true' || req.body?.forceDemo === true;
        const frameResults: FrameSampleResult[] = [];
        const allDefects: DetectedDefect[] = [];
        let detectionMode: InspectionRecord['detectionMode'] = 'gemini_vision';
        let modelVersion = 'gemini-4-hydrogen';
        let demoNotice: string | null = null;
        let firstValidFrame: { buffer: Buffer; extension: string } | null = null;

        for (let i = 0; i < files.length; i++) {
          const frameFile = files[i];
          const val = validateImageBuffer(frameFile.buffer, 6 * 1024 * 1024);
          if (!val.valid || !val.detectedMime || !val.extension) {
            res.status(400).json({ error: `Sampled frame #${i + 1} failed image validation.` });
            return;
          }
          if (!firstValidFrame) {
            firstValidFrame = { buffer: frameFile.buffer, extension: val.extension };
          }

          const tsSec = Number((timestamps[i] ?? i * settings.detection.videoSampleIntervalSec).toFixed(2));
          const result = await detectRoadDamageInImage({
            imageBuffer: frameFile.buffer,
            mimeType: val.detectedMime,
            originalFilename: `${originalFilename}_frame_${i + 1}`,
            forceDemo,
          });
          detectionMode = result.detectionMode;
          modelVersion = result.modelVersion;
          if (result.demoNotice) demoNotice = result.demoNotice;

          const frameAssess = assessInspectionSeverity(result.defects, settings.detection);
          const taggedDefects = frameAssess.filteredDefects.map((d) => ({
            ...d,
            frameTimestampSec: tsSec,
          }));

          allDefects.push(...taggedDefects);
          frameResults.push({
            frameIndex: i,
            timestampSec: tsSec,
            defectCount: taggedDefects.length,
            maxSeverity: frameAssess.severity,
            avgConfidence: frameAssess.avgConfidence,
            defects: taggedDefects,
          });
        }

        const aggregate = assessInspectionSeverity(allDefects, settings.detection);

        const latRaw = req.body?.latitude;
        const lngRaw = req.body?.longitude;
        let latitude: number | null = null;
        let longitude: number | null = null;
        if (latRaw !== undefined && latRaw !== '' && lngRaw !== undefined && lngRaw !== '') {
          const latNum = Number(latRaw);
          const lngNum = Number(lngRaw);
          if (Number.isFinite(latNum) && Number.isFinite(lngNum) && latNum >= -90 && latNum <= 90 && lngNum >= -180 && lngNum <= 180) {
            latitude = Number(latNum.toFixed(6));
            longitude = Number(lngNum.toFixed(6));
          }
        }

        const roadSegmentId =
          typeof req.body?.roadSegmentId === 'string' && req.body.roadSegmentId.trim()
            ? req.body.roadSegmentId.trim()
            : null;
        const segmentRow = roadSegmentId
          ? (db.prepare('SELECT * FROM road_segments WHERE id = ?').get(roadSegmentId) as Record<string, unknown> | undefined)
          : undefined;

        const weatherContext =
          latitude !== null && longitude !== null ? await fetchWeatherContext(latitude, longitude) : null;

        const priority = computeMaintenancePriority({
          severityScore: aggregate.severityScore,
          avgConfidence: aggregate.avgConfidence,
          aadt: segmentRow ? Number(segmentRow.aadt) : 8500,
          repeatObservations: 0,
          drainageQuality: (segmentRow?.drainage_quality as 'Good' | 'Fair' | 'Poor') ?? 'Fair',
          weatherContext,
          weights: settings.prioritization,
        });

        const storedFilename = firstValidFrame
          ? saveUploadedBuffer(firstValidFrame.buffer, firstValidFrame.extension)
          : null;
        const now = new Date().toISOString();
        const inspectionId = crypto.randomUUID();
        const locationId = crypto.randomUUID();

        const tx = db.transaction(() => {
          db.prepare(
            `INSERT INTO locations (id, road_segment_id, latitude, longitude, coordinate_source, address_label, municipality, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            locationId,
            roadSegmentId,
            latitude,
            longitude,
            latitude !== null ? 'manual_entry' : 'missing',
            String(req.body?.addressLabel || '').trim().slice(0, 220),
            String(req.body?.municipality || '').trim().slice(0, 120),
            now
          );

          db.prepare(
            `INSERT INTO inspections (
              id, user_id, road_segment_id, location_id, media_type, stored_filename, original_filename,
              mime_type, file_size_bytes, image_width, image_height, video_duration_sec, sampled_frames_count,
              detection_mode, model_version, defect_count, avg_confidence, severity, severity_score, risk_score,
              human_verified, verified_by, verified_at, reviewer_notes, weather_context_json, frame_results_json,
              repair_status, is_synthetic, inspected_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'video', ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, ?, 'Open', 0, ?, ?, ?)`
          ).run(
            inspectionId,
            req.user!.id,
            roadSegmentId,
            locationId,
            storedFilename,
            originalFilename,
            videoMimeType,
            videoSizeBytes,
            videoDurationSec,
            files.length,
            detectionMode,
            modelVersion,
            aggregate.filteredDefects.length,
            aggregate.avgConfidence,
            aggregate.severity,
            aggregate.severityScore,
            priority.priorityScore,
            String(req.body?.reviewerNotes || '').trim().slice(0, 2000),
            weatherContext ? JSON.stringify(weatherContext) : null,
            JSON.stringify(frameResults),
            now,
            now,
            now
          );

          const insertDefect = db.prepare(
            `INSERT INTO defects (id, inspection_id, defect_class, label, confidence, bbox_ymin, bbox_xmin, bbox_ymax, bbox_xmax, area_ratio, severity_contribution, frame_timestamp_sec, evidence_note, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const d of aggregate.filteredDefects) {
            insertDefect.run(
              crypto.randomUUID(),
              inspectionId,
              d.defectClass,
              d.label,
              d.confidence,
              d.bbox.ymin,
              d.bbox.xmin,
              d.bbox.ymax,
              d.bbox.xmax,
              d.areaRatio,
              d.severityContribution,
              d.frameTimestampSec ?? 0,
              d.evidenceNote,
              now
            );
          }
        });
        tx();

        if (aggregate.severity === 'High') {
          createNotificationForRoles(db, {
            roles: ['Admin', 'Inspector'],
            category: 'high_severity',
            title: `High-severity road damage in video survey`,
            message: `${aggregate.filteredDefects.length} defect(s) detected across ${files.length} sampled frames of ${originalFilename}.`,
            relatedEntityType: 'inspection',
            relatedEntityId: inspectionId,
          });
        }

        const row = db
          .prepare(
            `SELECT i.*, u.full_name as inspector_name, rs.name as segment_name, rs.segment_code,
                    l.latitude, l.longitude, l.coordinate_source, l.address_label, l.municipality
             FROM inspections i
             LEFT JOIN users u ON u.id = i.user_id
             LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
             LEFT JOIN locations l ON l.id = i.location_id
             WHERE i.id = ?`
          )
          .get(inspectionId) as Record<string, unknown>;

        res.status(201).json({
          inspection: hydrateInspection(db, row),
          frameResults,
          demoNotice,
          humanVerificationNotice: HUMAN_VERIFICATION_NOTICE,
          priorityFactors: priority.factors,
          severityRationale: aggregate.rationale,
        });
      } catch (err) {
        logEvent('error', 'analyze_video_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
        res.status(502).json({
          error: err instanceof Error ? `Video analysis failed: ${err.message}` : 'Video analysis failed.',
        });
      }
    }
  );

  // =========================================================================
  // INSPECTIONS CRUD & SECURE MEDIA ACCESS
  // =========================================================================
  app.get('/api/inspections', requireAuth, (req, res) => {
    const severity = typeof req.query.severity === 'string' ? req.query.severity : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const segmentId = typeof req.query.segmentId === 'string' ? req.query.segmentId : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25)));

    const where: string[] = [];
    const params: unknown[] = [];

    if (['Low', 'Medium', 'High'].includes(severity)) {
      where.push('i.severity = ?');
      params.push(severity);
    }
    if (['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'].includes(status)) {
      where.push('i.repair_status = ?');
      params.push(status);
    }
    if (segmentId) {
      where.push('i.road_segment_id = ?');
      params.push(segmentId);
    }
    if (from) {
      where.push('i.inspected_at >= ?');
      params.push(from);
    }
    if (to) {
      where.push('i.inspected_at <= ?');
      params.push(`${to}T23:59:59.999Z`);
    }
    if (search) {
      where.push(
        '(LOWER(i.original_filename) LIKE ? OR LOWER(COALESCE(rs.name, \'\')) LIKE ? OR LOWER(COALESCE(l.address_label, \'\')) LIKE ? OR LOWER(i.reviewer_notes) LIKE ?)'
      );
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM inspections i
         LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
         LEFT JOIN locations l ON l.id = i.location_id
         ${whereSql}`
      )
      .get(...params) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT i.*, u.full_name as inspector_name, rs.name as segment_name, rs.segment_code,
                l.latitude, l.longitude, l.coordinate_source, l.address_label, l.municipality
         FROM inspections i
         LEFT JOIN users u ON u.id = i.user_id
         LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
         LEFT JOIN locations l ON l.id = i.location_id
         ${whereSql}
         ORDER BY i.inspected_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    res.json({
      inspections: rows.map((r) => hydrateInspection(db, r)),
      pagination: {
        page,
        pageSize,
        total: totalRow.cnt,
        totalPages: Math.max(1, Math.ceil(totalRow.cnt / pageSize)),
      },
    });
  });

  app.get('/api/inspections/:id', requireAuth, (req, res) => {
    const row = db
      .prepare(
        `SELECT i.*, u.full_name as inspector_name, rs.name as segment_name, rs.segment_code,
                l.latitude, l.longitude, l.coordinate_source, l.address_label, l.municipality
         FROM inspections i
         LEFT JOIN users u ON u.id = i.user_id
         LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
         LEFT JOIN locations l ON l.id = i.location_id
         WHERE i.id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Inspection record not found.' });
      return;
    }
    res.json({ inspection: hydrateInspection(db, row) });
  });

  app.patch('/api/inspections/:id', requireAuth, requireRole(['Admin', 'Inspector']), async (req: AuthenticatedRequest, res) => {
    const parsed = inspectionPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inspection update.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM inspections WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Inspection record not found.' });
      return;
    }

    const data = parsed.data;
    const now = new Date().toISOString();

    let weatherJson = existing.weather_context_json ? String(existing.weather_context_json) : null;
    if (
      data.latitude !== undefined &&
      data.longitude !== undefined &&
      data.latitude !== null &&
      data.longitude !== null
    ) {
      const weather = await fetchWeatherContext(data.latitude, data.longitude);
      weatherJson = JSON.stringify(weather);
      const coordSource = data.coordinateSource ?? 'manual_entry';

      if (existing.location_id) {
        db.prepare(
          `UPDATE locations
           SET latitude = ?, longitude = ?, coordinate_source = ?, address_label = COALESCE(?, address_label), municipality = COALESCE(?, municipality)
           WHERE id = ?`
        ).run(
          data.latitude,
          data.longitude,
          coordSource,
          data.addressLabel ?? null,
          data.municipality ?? null,
          String(existing.location_id)
        );
      } else {
        const newLocId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO locations (id, road_segment_id, latitude, longitude, coordinate_source, address_label, municipality, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          newLocId,
          data.roadSegmentId ?? existing.road_segment_id ?? null,
          data.latitude,
          data.longitude,
          coordSource,
          data.addressLabel ?? '',
          data.municipality ?? '',
          now
        );
        db.prepare('UPDATE inspections SET location_id = ? WHERE id = ?').run(newLocId, req.params.id);
      }
    } else if (data.addressLabel !== undefined || data.municipality !== undefined) {
      if (existing.location_id) {
        db.prepare(
          `UPDATE locations
           SET address_label = COALESCE(?, address_label), municipality = COALESCE(?, municipality)
           WHERE id = ?`
        ).run(data.addressLabel ?? null, data.municipality ?? null, String(existing.location_id));
      } else {
        const newLocId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO locations (id, road_segment_id, latitude, longitude, coordinate_source, address_label, municipality, created_at)
           VALUES (?, ?, NULL, NULL, 'missing', ?, ?, ?)`
        ).run(
          newLocId,
          data.roadSegmentId ?? existing.road_segment_id ?? null,
          data.addressLabel ?? '',
          data.municipality ?? '',
          now
        );
        db.prepare('UPDATE inspections SET location_id = ? WHERE id = ?').run(newLocId, req.params.id);
      }
    }

    db.prepare(
      `UPDATE inspections
       SET human_verified = ?,
           verified_by = ?,
           verified_at = ?,
           reviewer_notes = ?,
           repair_status = ?,
           road_segment_id = ?,
           weather_context_json = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      data.humanVerified === undefined ? existing.human_verified : data.humanVerified ? 1 : 0,
      data.humanVerified ? req.user!.id : existing.verified_by,
      data.humanVerified ? now : existing.verified_at,
      data.reviewerNotes === undefined ? existing.reviewer_notes : data.reviewerNotes,
      data.repairStatus === undefined ? existing.repair_status : data.repairStatus,
      data.roadSegmentId === undefined ? existing.road_segment_id : data.roadSegmentId,
      weatherJson,
      now,
      req.params.id
    );

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'inspection.updated',
      entityType: 'inspection',
      entityId: String(req.params.id),
      metadata: data as Record<string, unknown>,
      ipAddress: req.ip ?? null,
    });

    const updatedRow = db
      .prepare(
        `SELECT i.*, u.full_name as inspector_name, rs.name as segment_name, rs.segment_code,
                l.latitude, l.longitude, l.coordinate_source, l.address_label, l.municipality
         FROM inspections i
         LEFT JOIN users u ON u.id = i.user_id
         LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
         LEFT JOIN locations l ON l.id = i.location_id
         WHERE i.id = ?`
      )
      .get(req.params.id) as Record<string, unknown>;

    res.json({ inspection: hydrateInspection(db, updatedRow) });
  });

  app.delete('/api/inspections/:id', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res) => {
    const existing = db.prepare('SELECT id, stored_filename FROM inspections WHERE id = ?').get(req.params.id) as
      | { id: string; stored_filename: string | null }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Inspection not found.' });
      return;
    }

    db.prepare('DELETE FROM inspections WHERE id = ?').run(req.params.id);
    if (existing.stored_filename) {
      const safePath = resolveSafeUploadPath(existing.stored_filename);
      if (safePath) {
        try {
          fs.unlinkSync(safePath);
        } catch {
          // ignore filesystem unlink race
        }
      }
    }

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'inspection.deleted',
      entityType: 'inspection',
      entityId: String(req.params.id),
      ipAddress: req.ip ?? null,
    });

    res.json({ ok: true });
  });

  app.get('/api/media/:inspectionId', requireAuth, (req, res) => {
    const row = db
      .prepare('SELECT stored_filename, mime_type FROM inspections WHERE id = ?')
      .get(req.params.inspectionId) as { stored_filename: string | null; mime_type: string } | undefined;
    if (!row || !row.stored_filename) {
      res.status(404).json({ error: 'Media file not available for this inspection.' });
      return;
    }

    const safePath = resolveSafeUploadPath(row.stored_filename);
    if (!safePath) {
      res.status(404).json({ error: 'Stored media file not found.' });
      return;
    }

    res.setHeader('Content-Type', row.mime_type.startsWith('image/') ? row.mime_type : 'image/jpeg');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(safePath);
  });

  // =========================================================================
  // GIS MAP DATA (NEVER INVENTS COORDINATES)
  // =========================================================================
  app.get('/api/map/incidents', requireAuth, (req, res) => {
    const severity = typeof req.query.severity === 'string' ? req.query.severity : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';

    const where: string[] = ['l.latitude IS NOT NULL', 'l.longitude IS NOT NULL'];
    const params: unknown[] = [];

    if (['Low', 'Medium', 'High'].includes(severity)) {
      where.push('i.severity = ?');
      params.push(severity);
    }
    if (['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'].includes(status)) {
      where.push('i.repair_status = ?');
      params.push(status);
    }

    const rows = db
      .prepare(
        `SELECT i.*, u.full_name as inspector_name, rs.name as segment_name, rs.segment_code,
                l.latitude, l.longitude, l.coordinate_source, l.address_label, l.municipality
         FROM inspections i
         LEFT JOIN users u ON u.id = i.user_id
         LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
         JOIN locations l ON l.id = i.location_id
         WHERE ${where.join(' AND ')}
         ORDER BY i.inspected_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const unmappedCount = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM inspections i
           LEFT JOIN locations l ON l.id = i.location_id
           WHERE l.latitude IS NULL OR l.longitude IS NULL`
        )
        .get() as { cnt: number }
    ).cnt;

    res.json({
      incidents: rows.map((r) => hydrateInspection(db, r)),
      unmappedCount,
    });
  });

  // =========================================================================
  // PREDICTIVE MAINTENANCE ENGINE
  // =========================================================================
  app.get('/api/predictions', requireAuth, (_req, res) => {
    const settings = getPlatformSettings(db);
    const segments = db.prepare('SELECT * FROM road_segments ORDER BY name ASC').all() as Array<
      Record<string, unknown>
    >;

    const assessments = segments.map((seg) => {
      const inspections = db
        .prepare(
          `SELECT inspected_at, severity_score, avg_confidence, defect_count, weather_context_json
           FROM inspections
           WHERE road_segment_id = ?
           ORDER BY inspected_at ASC`
        )
        .all(String(seg.id)) as Array<Record<string, unknown>>;

      const mappedInspections = inspections.map((i) => ({
        inspectedAt: String(i.inspected_at),
        severityScore: Number(i.severity_score),
        avgConfidence: Number(i.avg_confidence),
        defectCount: Number(i.defect_count),
        weatherContext: i.weather_context_json
          ? (JSON.parse(String(i.weather_context_json)) as WeatherContext)
          : null,
      }));

      const assessment = evaluateSegmentDeterioration({
        segmentId: String(seg.id),
        segmentCode: String(seg.segment_code),
        segmentName: String(seg.name),
        corridor: String(seg.corridor),
        surfaceType: String(seg.surface_type),
        aadt: Number(seg.aadt),
        drainageQuality: seg.drainage_quality as 'Good' | 'Fair' | 'Poor',
        lastResurfacedYear: seg.last_resurfaced_year === null ? null : Number(seg.last_resurfaced_year),
        isSynthetic: Boolean(seg.is_synthetic),
        inspections: mappedInspections,
        settings,
      });

      // Persist latest prediction snapshot
      db.prepare('DELETE FROM predictions WHERE road_segment_id = ?').run(String(seg.id));
      db.prepare(
        `INSERT INTO predictions (id, road_segment_id, status, historical_inspection_count, observation_span_days, current_risk_score, projected_90d_risk, deterioration_rate_per_30d, recommended_action_window, factors_json, model_version, disclaimer, computed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        assessment.roadSegmentId,
        assessment.status,
        assessment.historicalInspectionCount,
        assessment.observationSpanDays,
        assessment.currentRiskScore,
        assessment.projected90dRisk,
        assessment.deteriorationRatePer30d,
        assessment.recommendedActionWindow,
        JSON.stringify(assessment.factors),
        assessment.modelVersion,
        assessment.disclaimer,
        assessment.computedAt
      );

      return assessment;
    });

    assessments.sort((a, b) => (b.projected90dRisk ?? b.currentRiskScore) - (a.projected90dRisk ?? a.currentRiskScore));

    res.json({
      predictions: assessments,
      thresholds: settings.predictive,
    });
  });

  // =========================================================================
  // WORK ORDERS & MAINTENANCE PRIORITIZATION
  // =========================================================================
  app.get('/api/work-orders', requireAuth, (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const severity = typeof req.query.severity === 'string' ? req.query.severity : '';

    const where: string[] = [];
    const params: unknown[] = [];
    if (['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'].includes(status)) {
      where.push('w.status = ?');
      params.push(status);
    }
    if (['Low', 'Medium', 'High'].includes(severity)) {
      where.push('w.severity = ?');
      params.push(severity);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const rows = db
      .prepare(
        `SELECT w.*, u.full_name as created_by_name, rs.name as segment_name, rs.segment_code
         FROM work_orders w
         LEFT JOIN users u ON u.id = w.created_by
         LEFT JOIN road_segments rs ON rs.id = w.road_segment_id
         ${whereSql}
         ORDER BY CASE WHEN w.status = 'Resolved' THEN 1 ELSE 0 END ASC, w.priority_score DESC, w.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const eventsStmt = db.prepare(
      `SELECT e.*, u.full_name as actor_name
       FROM maintenance_events e
       LEFT JOIN users u ON u.id = e.actor_user_id
       WHERE e.work_order_id = ?
       ORDER BY e.created_at DESC`
    );

    res.json({
      workOrders: rows.map((w) => {
        let factors = [];
        try {
          factors = JSON.parse(String(w.priority_factors_json || '[]'));
        } catch {
          factors = [];
        }
        const events = (eventsStmt.all(String(w.id)) as Array<Record<string, unknown>>).map((e) => ({
          id: String(e.id),
          workOrderId: String(e.work_order_id),
          actorUserId: String(e.actor_user_id),
          actorName: e.actor_name ? String(e.actor_name) : undefined,
          eventType: String(e.event_type),
          fromStatus: e.from_status ? String(e.from_status) : null,
          toStatus: e.to_status ? String(e.to_status) : null,
          notes: String(e.notes ?? ''),
          createdAt: String(e.created_at),
        }));
        return {
          id: String(w.id),
          orderCode: String(w.order_code),
          inspectionId: w.inspection_id ? String(w.inspection_id) : null,
          roadSegmentId: w.road_segment_id ? String(w.road_segment_id) : null,
          roadSegmentName: w.segment_name ? String(w.segment_name) : null,
          segmentCode: w.segment_code ? String(w.segment_code) : null,
          title: String(w.title),
          description: String(w.description ?? ''),
          priorityScore: Number(w.priority_score),
          priorityFactors: factors,
          severity: w.severity as SeverityLevel,
          status: w.status as RepairStatus,
          assignedTo: String(w.assigned_to ?? ''),
          createdBy: String(w.created_by),
          createdByName: w.created_by_name ? String(w.created_by_name) : undefined,
          dueDate: w.due_date ? String(w.due_date) : null,
          estimatedCostUsd: w.estimated_cost_usd === null ? null : Number(w.estimated_cost_usd),
          isSynthetic: Boolean(w.is_synthetic),
          createdAt: String(w.created_at),
          updatedAt: String(w.updated_at),
          resolvedAt: w.resolved_at ? String(w.resolved_at) : null,
          events,
        };
      }),
    });
  });

  app.post('/api/work-orders', requireAuth, requireRole(['Admin', 'Inspector']), (req: AuthenticatedRequest, res) => {
    const parsed = workOrderCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid work order payload.' });
      return;
    }

    const data = parsed.data;
    const settings = getPlatformSettings(db);

    let severityScore = data.severity === 'High' ? 78 : data.severity === 'Medium' ? 48 : 22;
    let avgConfidence = 0.75;
    let weatherContext: WeatherContext | null = null;
    let effectiveSegmentId = data.roadSegmentId;

    if (data.inspectionId) {
      const insp = db.prepare('SELECT * FROM inspections WHERE id = ?').get(data.inspectionId) as
        | Record<string, unknown>
        | undefined;
      if (insp) {
        severityScore = Number(insp.severity_score);
        avgConfidence = Number(insp.avg_confidence);
        if (!effectiveSegmentId && insp.road_segment_id) {
          effectiveSegmentId = String(insp.road_segment_id);
        }
        if (insp.weather_context_json) {
          try {
            weatherContext = JSON.parse(String(insp.weather_context_json)) as WeatherContext;
          } catch {
            weatherContext = null;
          }
        }
      }
    }

    let aadt = 8500;
    let drainageQuality: 'Good' | 'Fair' | 'Poor' = 'Fair';
    let repeatObservations = 0;

    if (effectiveSegmentId) {
      const seg = db.prepare('SELECT * FROM road_segments WHERE id = ?').get(effectiveSegmentId) as
        | Record<string, unknown>
        | undefined;
      if (seg) {
        aadt = Number(seg.aadt);
        drainageQuality = seg.drainage_quality as 'Good' | 'Fair' | 'Poor';
        const prior = db
          .prepare('SELECT COUNT(*) as cnt FROM inspections WHERE road_segment_id = ? AND defect_count > 0')
          .get(effectiveSegmentId) as { cnt: number };
        repeatObservations = Math.max(0, prior.cnt - 1);
      }
    }

    const prio = computeMaintenancePriority({
      severityScore,
      avgConfidence,
      aadt,
      repeatObservations,
      drainageQuality,
      weatherContext,
      weights: settings.prioritization,
    });

    const id = crypto.randomUUID();
    const orderCode = `WO-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const now = new Date().toISOString();
    const initialStatus: RepairStatus = data.assignedTo ? 'Assigned' : 'Open';

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO work_orders (id, order_code, inspection_id, road_segment_id, title, description, priority_score, priority_factors_json, severity, status, assigned_to, created_by, due_date, estimated_cost_usd, is_synthetic, created_at, updated_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`
      ).run(
        id,
        orderCode,
        data.inspectionId,
        effectiveSegmentId,
        data.title,
        data.description,
        prio.priorityScore,
        JSON.stringify(prio.factors),
        data.severity,
        initialStatus,
        data.assignedTo,
        req.user!.id,
        data.dueDate,
        data.estimatedCostUsd,
        now,
        now
      );

      db.prepare(
        `INSERT INTO maintenance_events (id, work_order_id, actor_user_id, event_type, from_status, to_status, notes, created_at)
         VALUES (?, ?, ?, 'created', NULL, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, req.user!.id, initialStatus, 'Work order created with transparent priority scoring.', now);

      if (data.inspectionId) {
        db.prepare('UPDATE inspections SET repair_status = ?, updated_at = ? WHERE id = ?').run(
          initialStatus,
          now,
          data.inspectionId
        );
      }
    });
    tx();

    createNotificationForRoles(db, {
      roles: ['Admin', 'Inspector'],
      category: 'work_order_update',
      title: `Work order ${orderCode} created`,
      message: `${data.title} (Priority ${prio.priorityScore}/100, Severity: ${data.severity}).`,
      relatedEntityType: 'work_order',
      relatedEntityId: id,
    });

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'work_order.created',
      entityType: 'work_order',
      entityId: id,
      metadata: { orderCode, priorityScore: prio.priorityScore },
      ipAddress: req.ip ?? null,
    });

    res.status(201).json({
      workOrder: {
        id,
        orderCode,
        inspectionId: data.inspectionId,
        roadSegmentId: effectiveSegmentId,
        title: data.title,
        description: data.description,
        priorityScore: prio.priorityScore,
        priorityFactors: prio.factors,
        severity: data.severity,
        status: initialStatus,
        assignedTo: data.assignedTo,
        createdBy: req.user!.id,
        dueDate: data.dueDate,
        estimatedCostUsd: data.estimatedCostUsd,
        isSynthetic: false,
        createdAt: now,
        updatedAt: now,
        resolvedAt: null,
      },
    });
  });

  app.patch('/api/work-orders/:id', requireAuth, requireRole(['Admin', 'Inspector']), (req: AuthenticatedRequest, res) => {
    const parsed = workOrderUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid work order update.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Work order not found.' });
      return;
    }

    const data = parsed.data;
    const now = new Date().toISOString();
    const nextStatus = (data.status ?? existing.status) as RepairStatus;
    const resolvedAt =
      nextStatus === 'Resolved'
        ? existing.resolved_at
          ? String(existing.resolved_at)
          : now
        : null;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE work_orders
         SET status = ?, assigned_to = ?, due_date = ?, estimated_cost_usd = ?, updated_at = ?, resolved_at = ?
         WHERE id = ?`
      ).run(
        nextStatus,
        data.assignedTo === undefined ? existing.assigned_to : data.assignedTo,
        data.dueDate === undefined ? existing.due_date : data.dueDate,
        data.estimatedCostUsd === undefined ? existing.estimated_cost_usd : data.estimatedCostUsd,
        now,
        resolvedAt,
        req.params.id
      );

      db.prepare(
        `INSERT INTO maintenance_events (id, work_order_id, actor_user_id, event_type, from_status, to_status, notes, created_at)
         VALUES (?, ?, ?, 'status_change', ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        req.params.id,
        req.user!.id,
        String(existing.status),
        nextStatus,
        data.notes || `Updated status to ${nextStatus}`,
        now
      );

      if (existing.inspection_id) {
        db.prepare('UPDATE inspections SET repair_status = ?, updated_at = ? WHERE id = ?').run(
          nextStatus,
          now,
          String(existing.inspection_id)
        );
      }
    });
    tx();

    createNotificationForRoles(db, {
      roles: ['Admin', 'Inspector', 'Viewer'],
      category: 'work_order_update',
      title: `Work order ${String(existing.order_code)} updated to ${nextStatus}`,
      message: `${String(existing.title)} moved from ${String(existing.status)} to ${nextStatus}.`,
      relatedEntityType: 'work_order',
      relatedEntityId: String(req.params.id),
    });

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'work_order.updated',
      entityType: 'work_order',
      entityId: String(req.params.id),
      metadata: { from: existing.status, to: nextStatus, assignedTo: data.assignedTo },
      ipAddress: req.ip ?? null,
    });

    res.json({ ok: true, status: nextStatus, updatedAt: now, resolvedAt });
  });

  // =========================================================================
  // WEATHER CONTEXT (OPEN-METEO PROXY)
  // =========================================================================
  app.get('/api/weather', requireAuth, async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Valid numeric lat (-90..90) and lon (-180..180) query parameters are required.' });
      return;
    }
    const weather = await fetchWeatherContext(lat, lon);
    res.json({ weather });
  });

  // =========================================================================
  // LOCATION GEOCODING (OPENSTREETMAP NOMINATIM PROXY)
  // =========================================================================
  app.get('/api/geocode/search', requireAuth, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 characters to search a location name.' });
      return;
    }
    const data = await searchLocationsByName(q);
    res.json(data);
  });

  app.get('/api/geocode/reverse', requireAuth, async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Valid numeric lat (-90..90) and lon (-180..180) query parameters are required.' });
      return;
    }
    const location = await reverseGeocodeCoordinates(lat, lon);
    res.json({ location });
  });

  // =========================================================================
  // REPORTS & CSV EXPORT (FORMULA-INJECTION SAFE)
  // =========================================================================
  app.get('/api/reports/export.csv', requireAuth, (req: AuthenticatedRequest, res) => {
    const severity = typeof req.query.severity === 'string' ? req.query.severity : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';

    const where: string[] = [];
    const params: unknown[] = [];
    if (['Low', 'Medium', 'High'].includes(severity)) {
      where.push('i.severity = ?');
      params.push(severity);
    }
    if (['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'].includes(status)) {
      where.push('i.repair_status = ?');
      params.push(status);
    }
    if (from) {
      where.push('i.inspected_at >= ?');
      params.push(from);
    }
    if (to) {
      where.push('i.inspected_at <= ?');
      params.push(`${to}T23:59:59.999Z`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT i.id, i.inspected_at, i.media_type, i.original_filename, i.detection_mode, i.model_version,
                i.defect_count, i.avg_confidence, i.severity, i.severity_score, i.risk_score,
                i.human_verified, i.repair_status, i.is_synthetic, i.reviewer_notes,
                rs.segment_code, rs.name as segment_name,
                l.latitude, l.longitude, l.coordinate_source, l.address_label,
                u.full_name as inspector_name
         FROM inspections i
         LEFT JOIN road_segments rs ON rs.id = i.road_segment_id
         LEFT JOIN locations l ON l.id = i.location_id
         LEFT JOIN users u ON u.id = i.user_id
         ${whereSql}
         ORDER BY i.inspected_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const headers = [
      'Inspection ID (Measured)',
      'Timestamp UTC (Measured)',
      'Record Type (Measured)',
      'Road Segment Code (Measured)',
      'Road Segment Name (Measured)',
      'Address Label (Measured)',
      'Latitude (Measured)',
      'Longitude (Measured)',
      'Coordinate Source (Measured)',
      'Media Type (Measured)',
      'Filename (Measured)',
      'Inspector (Measured)',
      'Detection Mode (System)',
      'Model Version (System)',
      'Defect Count (Estimated)',
      'Avg Model Confidence (Estimated)',
      'Severity Tier (Estimated)',
      'Severity Score 0-100 (Estimated)',
      'Composite Risk Score 0-100 (Estimated)',
      'Human Verified (Measured)',
      'Repair Status (Measured)',
      'Reviewer Notes',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.id,
          r.inspected_at,
          r.is_synthetic ? 'Synthetic Test Record' : 'Live Inspection',
          r.segment_code ?? '',
          r.segment_name ?? '',
          r.address_label ?? '',
          r.latitude ?? '',
          r.longitude ?? '',
          r.coordinate_source ?? 'missing',
          r.media_type,
          r.original_filename,
          r.inspector_name ?? '',
          r.detection_mode,
          r.model_version,
          r.defect_count,
          r.avg_confidence,
          r.severity,
          r.severity_score,
          r.risk_score,
          r.human_verified ? 'Yes' : 'No',
          r.repair_status,
          r.reviewer_notes ?? '',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'report.csv_exported',
      entityType: 'report',
      metadata: { rowCount: rows.length, severity, status, from, to },
      ipAddress: req.ip ?? null,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="roadguard-report-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(lines.join('\r\n'));
  });

  // =========================================================================
  // NOTIFICATIONS
  // =========================================================================
  app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ? OR user_id IS NULL
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(req.user!.id) as Array<Record<string, unknown>>;

    // Compute dynamic overdue inspection/work-order count for visibility
    const overdueWorkOrders = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM work_orders
           WHERE status != 'Resolved' AND due_date IS NOT NULL AND due_date < ?`
        )
        .get(new Date().toISOString()) as { cnt: number }
    ).cnt;

    const notifications = rows.map((n) => ({
      id: String(n.id),
      userId: n.user_id ? String(n.user_id) : null,
      category: n.category,
      title: String(n.title),
      message: String(n.message),
      relatedEntityType: n.related_entity_type ? String(n.related_entity_type) : null,
      relatedEntityId: n.related_entity_id ? String(n.related_entity_id) : null,
      isRead: Boolean(n.is_read),
      createdAt: String(n.created_at),
    }));

    res.json({
      notifications,
      unreadCount: notifications.filter((n) => !n.isRead).length,
      overdueWorkOrders,
      emailSmsDeliveryStatus:
        process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim()
          ? 'SMTP configured (in-app delivery active)'
          : 'In-app notifications only — no external SMTP/SMS provider configured',
    });
  });

  app.patch('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id = ? OR user_id IS NULL)').run(
      req.params.id,
      req.user!.id
    );
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? OR user_id IS NULL').run(req.user!.id);
    res.json({ ok: true });
  });

  // =========================================================================
  // SETTINGS, ADMIN RBAC, AUDIT LOGS, AND SYNTHETIC SEEDING
  // =========================================================================
  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json({
      settings: getPlatformSettings(db),
      vision: getVisionStatus(),
      smtpConfigured: Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim()),
    });
  });

  app.patch('/api/settings', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res) => {
    const current = getPlatformSettings(db);
    const body = req.body as Partial<AppSettingsConfig>;

    const next: AppSettingsConfig = {
      detection: {
        minConfidenceThreshold: Math.max(0.05, Math.min(0.95, Number(body.detection?.minConfidenceThreshold ?? current.detection.minConfidenceThreshold))),
        highSeverityScoreCutoff: Math.max(40, Math.min(95, Number(body.detection?.highSeverityScoreCutoff ?? current.detection.highSeverityScoreCutoff))),
        mediumSeverityScoreCutoff: Math.max(10, Math.min(60, Number(body.detection?.mediumSeverityScoreCutoff ?? current.detection.mediumSeverityScoreCutoff))),
        maxImageSizeMb: Math.max(1, Math.min(25, Number(body.detection?.maxImageSizeMb ?? current.detection.maxImageSizeMb))),
        maxVideoSizeMb: Math.max(5, Math.min(200, Number(body.detection?.maxVideoSizeMb ?? current.detection.maxVideoSizeMb))),
        maxVideoDurationSec: Math.max(10, Math.min(600, Number(body.detection?.maxVideoDurationSec ?? current.detection.maxVideoDurationSec))),
        videoSampleIntervalSec: Math.max(1, Math.min(15, Number(body.detection?.videoSampleIntervalSec ?? current.detection.videoSampleIntervalSec))),
      },
      prioritization: {
        severityWeight: Math.max(0, Math.min(100, Number(body.prioritization?.severityWeight ?? current.prioritization.severityWeight))),
        confidenceWeight: Math.max(0, Math.min(100, Number(body.prioritization?.confidenceWeight ?? current.prioritization.confidenceWeight))),
        trafficWeight: Math.max(0, Math.min(100, Number(body.prioritization?.trafficWeight ?? current.prioritization.trafficWeight))),
        recurrenceWeight: Math.max(0, Math.min(100, Number(body.prioritization?.recurrenceWeight ?? current.prioritization.recurrenceWeight))),
        weatherDrainageWeight: Math.max(0, Math.min(100, Number(body.prioritization?.weatherDrainageWeight ?? current.prioritization.weatherDrainageWeight))),
      },
      predictive: {
        minHistoricalInspections: Math.max(2, Math.min(20, Number(body.predictive?.minHistoricalInspections ?? current.predictive.minHistoricalInspections))),
        minObservationSpanDays: Math.max(1, Math.min(365, Number(body.predictive?.minObservationSpanDays ?? current.predictive.minObservationSpanDays))),
      },
      mapDefaults: {
        centerLat: Math.max(-90, Math.min(90, Number(body.mapDefaults?.centerLat ?? current.mapDefaults.centerLat))),
        centerLng: Math.max(-180, Math.min(180, Number(body.mapDefaults?.centerLng ?? current.mapDefaults.centerLng))),
        zoom: Math.max(2, Math.min(18, Number(body.mapDefaults?.zoom ?? current.mapDefaults.zoom))),
      },
    };

    const now = new Date().toISOString();
    db.prepare('UPDATE app_settings SET value_json = ?, updated_by = ?, updated_at = ? WHERE key = ?').run(
      JSON.stringify(next),
      req.user!.id,
      now,
      'platform_config'
    );

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'settings.updated',
      entityType: 'app_settings',
      entityId: 'platform_config',
      ipAddress: req.ip ?? null,
    });

    res.json({ settings: next });
  });

  app.get('/api/admin/users', requireAuth, requireRole(['Admin']), (_req, res) => {
    const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
    res.json({ users: rows.map(mapUserRow) });
  });

  app.patch('/api/admin/users/:id/role', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res) => {
    const role = req.body?.role;
    const isActive = req.body?.isActive;
    if (role !== undefined && !['Admin', 'Inspector', 'Viewer'].includes(role)) {
      res.status(400).json({ error: 'Invalid role. Must be Admin, Inspector, or Viewer.' });
      return;
    }
    if (req.params.id === req.user!.id && (role !== undefined && role !== 'Admin' || isActive === false)) {
      res.status(400).json({ error: 'Administrators cannot demote or deactivate their own active account.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET role = ?, is_active = ?, updated_at = ? WHERE id = ?').run(
      role ?? existing.role,
      isActive === undefined ? existing.is_active : isActive ? 1 : 0,
      now,
      req.params.id
    );

    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'admin.user_updated',
      entityType: 'user',
      entityId: String(req.params.id),
      metadata: { role, isActive },
      ipAddress: req.ip ?? null,
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    res.json({ user: mapUserRow(updated) });
  });

  app.get('/api/admin/audit-logs', requireAuth, requireRole(['Admin']), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT a.*, u.full_name as user_name
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         ORDER BY a.created_at DESC
         LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      logs: rows.map((r) => ({
        id: String(r.id),
        userId: r.user_id ? String(r.user_id) : null,
        userName: r.user_name ? String(r.user_name) : 'System',
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: r.entity_id ? String(r.entity_id) : null,
        metadata: JSON.parse(String(r.metadata_json || '{}')),
        ipAddress: r.ip_address ? String(r.ip_address) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/admin/seed-synthetic', requireAuth, requireRole(['Admin', 'Inspector']), (req: AuthenticatedRequest, res) => {
    const result = seedSyntheticDataset(db, req.user!.id);
    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'synthetic_data.seeded',
      entityType: 'system',
      metadata: result,
      ipAddress: req.ip ?? null,
    });
    res.json(result);
  });

  app.delete('/api/admin/seed-synthetic', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res) => {
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM work_orders WHERE is_synthetic = 1').run();
      db.prepare('DELETE FROM inspections WHERE is_synthetic = 1').run();
      db.prepare("DELETE FROM locations WHERE coordinate_source = 'synthetic'").run();
      db.prepare('DELETE FROM road_segments WHERE is_synthetic = 1').run();
    });
    tx();
    writeAuditLog(db, {
      userId: req.user!.id,
      action: 'synthetic_data.cleared',
      entityType: 'system',
      ipAddress: req.ip ?? null,
    });
    res.json({ ok: true });
  });

  // Express error handler (e.g., Multer file-size exceeded)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    logEvent('error', 'unhandled_api_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
