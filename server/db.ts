import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { DEFAULT_APP_SETTINGS, computeMaintenancePriority } from '../src/shared/scoring.ts';
import type { AppSettingsConfig, SeverityLevel } from '../src/shared/types.ts';

let dbInstance: Database.Database | null = null;

export function getDb(customPath?: string): Database.Database {
  if (dbInstance && !customPath) {
    return dbInstance;
  }

  const dbPath = customPath ?? process.env.SQLITE_DB_PATH ?? path.resolve(process.cwd(), 'data/roadguard.sqlite');
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
    }
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const schemaPath = path.resolve(process.cwd(), 'db/schema.sqlite.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schemaSql);

  // Ensure default app settings row exists
  const existingSetting = db
    .prepare('SELECT key FROM app_settings WHERE key = ?')
    .get('platform_config');
  if (!existingSetting) {
    db.prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      'platform_config',
      JSON.stringify(DEFAULT_APP_SETTINGS),
      new Date().toISOString()
    );
  }

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function resetDbInstanceForTests(db: Database.Database | null) {
  dbInstance = db;
}

export function getPlatformSettings(db: Database.Database): AppSettingsConfig {
  const row = db
    .prepare('SELECT value_json FROM app_settings WHERE key = ?')
    .get('platform_config') as { value_json: string } | undefined;

  if (!row) return structuredClone(DEFAULT_APP_SETTINGS);
  try {
    const parsed = JSON.parse(row.value_json) as Partial<AppSettingsConfig>;
    return {
      detection: { ...DEFAULT_APP_SETTINGS.detection, ...(parsed.detection ?? {}) },
      prioritization: { ...DEFAULT_APP_SETTINGS.prioritization, ...(parsed.prioritization ?? {}) },
      predictive: { ...DEFAULT_APP_SETTINGS.predictive, ...(parsed.predictive ?? {}) },
      mapDefaults: { ...DEFAULT_APP_SETTINGS.mapDefaults, ...(parsed.mapDefaults ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULT_APP_SETTINGS);
  }
}

export function writeAuditLog(
  db: Database.Database,
  params: {
    userId: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
  }
) {
  db.prepare(
    `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, metadata_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.userId,
    params.action,
    params.entityType,
    params.entityId ?? null,
    JSON.stringify(params.metadata ?? {}),
    params.ipAddress ?? null,
    new Date().toISOString()
  );
}

export function createNotificationForRoles(
  db: Database.Database,
  params: {
    roles: Array<'Admin' | 'Inspector' | 'Viewer'>;
    category: 'high_severity' | 'overdue_inspection' | 'work_order_update' | 'system';
    title: string;
    message: string;
    relatedEntityType?: string | null;
    relatedEntityId?: string | null;
  }
) {
  const placeholders = params.roles.map(() => '?').join(', ');
  const users = db
    .prepare(`SELECT id, notify_high_severity, notify_work_orders, notify_overdue FROM users WHERE is_active = 1 AND role IN (${placeholders})`)
    .all(...params.roles) as Array<{
    id: string;
    notify_high_severity: number;
    notify_work_orders: number;
    notify_overdue: number;
  }>;

  const stmt = db.prepare(
    `INSERT INTO notifications (id, user_id, category, title, message, related_entity_type, related_entity_id, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  );
  const now = new Date().toISOString();

  for (const user of users) {
    if (params.category === 'high_severity' && !user.notify_high_severity) continue;
    if (params.category === 'work_order_update' && !user.notify_work_orders) continue;
    if (params.category === 'overdue_inspection' && !user.notify_overdue) continue;
    stmt.run(
      crypto.randomUUID(),
      user.id,
      params.category,
      params.title,
      params.message,
      params.relatedEntityType ?? null,
      params.relatedEntityId ?? null,
      now
    );
  }
}

/**
 * Seeds clearly labelled [Synthetic] demonstration records across multiple road segments
 * so evaluators and portfolio reviewers can test longitudinal predictions, GIS mapping,
 * prioritization, and report exports without fabricating live incidents.
 */
export function seedSyntheticDataset(db: Database.Database, actorUserId: string) {
  const existing = db
    .prepare('SELECT COUNT(*) as cnt FROM road_segments WHERE is_synthetic = 1')
    .get() as { cnt: number };

  if (existing.cnt > 0) {
    return { alreadySeeded: true, segmentsCreated: 0, inspectionsCreated: 0, workOrdersCreated: 0 };
  }

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const isoDaysAgo = (days: number) => new Date(now - days * dayMs).toISOString();
  const settings = getPlatformSettings(db);

  const segments = [
    {
      id: crypto.randomUUID(),
      code: 'SYN-ART-101',
      name: '[Synthetic] Market Corridor Westbound',
      corridor: 'Arterial Route 101',
      surface: 'Asphalt',
      lanes: 4,
      aadt: 34500,
      speed: 55,
      resurfaced: 2016,
      drainage: 'Poor' as const,
      lengthKm: 2.4,
      lat: 37.7765,
      lng: -122.4172,
      address: 'Market St & 8th St (Synthetic Corridor)',
    },
    {
      id: crypto.randomUUID(),
      code: 'SYN-IND-204',
      name: '[Synthetic] Harbor Freight Access Rd',
      corridor: 'Industrial Freight Loop',
      surface: 'Composite',
      lanes: 2,
      aadt: 18200,
      speed: 50,
      resurfaced: 2018,
      drainage: 'Fair' as const,
      lengthKm: 1.8,
      lat: 37.7568,
      lng: -122.3885,
      address: '3rd St & Cesar Chavez St (Synthetic Corridor)',
    },
    {
      id: crypto.randomUUID(),
      code: 'SYN-RES-088',
      name: '[Synthetic] Sunset Collector Ave',
      corridor: 'Residential Collector 88',
      surface: 'Asphalt',
      lanes: 2,
      aadt: 4800,
      speed: 40,
      resurfaced: 2022,
      drainage: 'Good' as const,
      lengthKm: 1.2,
      lat: 37.7602,
      lng: -122.4824,
      address: '19th Ave & Judah St (Synthetic Corridor)',
    },
    {
      id: crypto.randomUUID(),
      code: 'SYN-BRG-310',
      name: '[Synthetic] Bayview Overpass Approach',
      corridor: 'Connector 310',
      surface: 'Concrete',
      lanes: 4,
      aadt: 26800,
      speed: 65,
      resurfaced: 2019,
      drainage: 'Fair' as const,
      lengthKm: 1.5,
      lat: 37.7341,
      lng: -122.3917,
      address: 'Bayshore Blvd Overpass (Synthetic Corridor)',
    },
  ];

  const insertSegment = db.prepare(
    `INSERT INTO road_segments (id, segment_code, name, corridor, surface_type, lane_count, aadt, speed_limit_kph, last_resurfaced_year, drainage_quality, length_km, is_synthetic, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );

  const insertLocation = db.prepare(
    `INSERT INTO locations (id, road_segment_id, latitude, longitude, coordinate_source, address_label, municipality, created_at)
     VALUES (?, ?, ?, ?, 'synthetic', ?, 'San Francisco (Synthetic)', ?)`
  );

  const insertInspection = db.prepare(
    `INSERT INTO inspections (
      id, user_id, road_segment_id, location_id, media_type, stored_filename, original_filename,
      mime_type, file_size_bytes, image_width, image_height, video_duration_sec, sampled_frames_count,
      detection_mode, model_version, defect_count, avg_confidence, severity, severity_score, risk_score,
      human_verified, verified_by, verified_at, reviewer_notes, weather_context_json, frame_results_json,
      repair_status, is_synthetic, inspected_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'image', NULL, ?, 'image/jpeg', 485200, 1280, 960, NULL, 1, 'demo_fallback', 'synthetic-test-fixture-v1', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 1, ?, ?, ?)`
  );

  const insertDefect = db.prepare(
    `INSERT INTO defects (id, inspection_id, defect_class, label, confidence, bbox_ymin, bbox_xmin, bbox_ymax, bbox_xmax, area_ratio, severity_contribution, frame_timestamp_sec, evidence_note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
  );

  const insertWorkOrder = db.prepare(
    `INSERT INTO work_orders (id, order_code, inspection_id, road_segment_id, title, description, priority_score, priority_factors_json, severity, status, assigned_to, created_by, due_date, estimated_cost_usd, is_synthetic, created_at, updated_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  );

  const insertMaintEvent = db.prepare(
    `INSERT INTO maintenance_events (id, work_order_id, actor_user_id, event_type, from_status, to_status, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let inspectionsCreated = 0;
  let workOrdersCreated = 0;

  const tx = db.transaction(() => {
    for (const seg of segments) {
      insertSegment.run(
        seg.id,
        seg.code,
        seg.name,
        seg.corridor,
        seg.surface,
        seg.lanes,
        seg.aadt,
        seg.speed,
        seg.resurfaced,
        seg.drainage,
        seg.lengthKm,
        isoDaysAgo(70),
        isoDaysAgo(1)
      );
    }

    // Create longitudinal synthetic inspections for Segment 0 (4 observations over 55 days -> qualifies for forecast)
    const seg0Series: Array<{
      daysAgo: number;
      sevScore: number;
      sev: SeverityLevel;
      conf: number;
      status: string;
      verified: number;
      defects: Array<{ cls: string; label: string; conf: number; area: number; sev: SeverityLevel; box: [number, number, number, number]; note: string }>;
    }> = [
      {
        daysAgo: 55,
        sevScore: 39.5,
        sev: 'Medium',
        conf: 0.79,
        status: 'Resolved',
        verified: 1,
        defects: [
          { cls: 'alligator_crack', label: 'Alligator Fatigue Crack', conf: 0.79, area: 0.08, sev: 'Medium', box: [0.42, 0.25, 0.72, 0.58], note: '[Synthetic] Early wheel-path fatigue cracking.' },
        ],
      },
      {
        daysAgo: 35,
        sevScore: 54.0,
        sev: 'Medium',
        conf: 0.84,
        status: 'Under Review',
        verified: 1,
        defects: [
          { cls: 'alligator_crack', label: 'Alligator Fatigue Crack', conf: 0.86, area: 0.14, sev: 'Medium', box: [0.38, 0.22, 0.76, 0.64], note: '[Synthetic] Expanding fatigue mesh across outer lane.' },
          { cls: 'surface_deterioration', label: 'Surface Deterioration / Raveling', conf: 0.82, area: 0.06, sev: 'Low', box: [0.55, 0.65, 0.78, 0.85], note: '[Synthetic] Progressive aggregate loss.' },
        ],
      },
      {
        daysAgo: 15,
        sevScore: 71.5,
        sev: 'High',
        conf: 0.88,
        status: 'Assigned',
        verified: 1,
        defects: [
          { cls: 'pothole', label: 'Pothole', conf: 0.91, area: 0.075, sev: 'High', box: [0.36, 0.28, 0.68, 0.65], note: '[Synthetic] Full-depth pothole forming within fatigue zone.' },
          { cls: 'alligator_crack', label: 'Alligator Fatigue Crack', conf: 0.85, area: 0.15, sev: 'Medium', box: [0.32, 0.18, 0.78, 0.72], note: '[Synthetic] Interconnected sub-base distress.' },
        ],
      },
      {
        daysAgo: 2,
        sevScore: 82.4,
        sev: 'High',
        conf: 0.91,
        status: 'In Progress',
        verified: 1,
        defects: [
          { cls: 'pothole', label: 'Pothole', conf: 0.93, area: 0.11, sev: 'High', box: [0.34, 0.24, 0.71, 0.69], note: '[Synthetic] Deep pothole exposing sub-base aggregate.' },
          { cls: 'alligator_crack', label: 'Alligator Fatigue Crack', conf: 0.89, area: 0.19, sev: 'High', box: [0.25, 0.14, 0.84, 0.81], note: '[Synthetic] Severe alligator cracking around cavity perimeter.' },
        ],
      },
    ];

    let lastSeg0InspectionId: string | null = null;
    for (let idx = 0; idx < seg0Series.length; idx++) {
      const item = seg0Series[idx];
      const locId = crypto.randomUUID();
      const inspId = crypto.randomUUID();
      lastSeg0InspectionId = inspId;
      const ts = isoDaysAgo(item.daysAgo);
      insertLocation.run(locId, segments[0].id, segments[0].lat + idx * 0.0005, segments[0].lng - idx * 0.0004, segments[0].address, ts);

      const prio = computeMaintenancePriority({
        severityScore: item.sevScore,
        avgConfidence: item.conf,
        aadt: segments[0].aadt,
        repeatObservations: idx,
        drainageQuality: segments[0].drainage,
        weights: settings.prioritization,
      });

      insertInspection.run(
        inspId,
        actorUserId,
        segments[0].id,
        locId,
        `synthetic_market_corridor_${idx + 1}.jpg`,
        item.defects.length,
        item.conf,
        item.sev,
        item.sevScore,
        prio.priorityScore,
        item.verified,
        item.verified ? actorUserId : null,
        item.verified ? ts : null,
        '[Synthetic] Sample longitudinal record generated for evaluation of trend analysis.',
        item.status,
        ts,
        ts,
        ts
      );
      inspectionsCreated++;

      for (const d of item.defects) {
        insertDefect.run(
          crypto.randomUUID(),
          inspId,
          d.cls,
          d.label,
          d.conf,
          d.box[0],
          d.box[1],
          d.box[2],
          d.box[3],
          d.area,
          d.sev,
          d.note,
          ts
        );
      }
    }

    // Segment 1: 3 observations over 40 days -> qualifies for forecast (Medium escalating)
    const seg1Series = [
      { daysAgo: 42, sevScore: 34.0, sev: 'Medium' as SeverityLevel, conf: 0.77, status: 'Resolved' },
      { daysAgo: 20, sevScore: 46.5, sev: 'Medium' as SeverityLevel, conf: 0.81, status: 'Open' },
      { daysAgo: 4, sevScore: 56.8, sev: 'Medium' as SeverityLevel, conf: 0.84, status: 'Assigned' },
    ];
    let lastSeg1InspectionId: string | null = null;
    for (let idx = 0; idx < seg1Series.length; idx++) {
      const item = seg1Series[idx];
      const locId = crypto.randomUUID();
      const inspId = crypto.randomUUID();
      lastSeg1InspectionId = inspId;
      const ts = isoDaysAgo(item.daysAgo);
      insertLocation.run(locId, segments[1].id, segments[1].lat + idx * 0.0004, segments[1].lng + idx * 0.0003, segments[1].address, ts);
      const prio = computeMaintenancePriority({
        severityScore: item.sevScore,
        avgConfidence: item.conf,
        aadt: segments[1].aadt,
        repeatObservations: idx,
        drainageQuality: segments[1].drainage,
        weights: settings.prioritization,
      });
      insertInspection.run(
        inspId,
        actorUserId,
        segments[1].id,
        locId,
        `synthetic_harbor_freight_${idx + 1}.jpg`,
        2,
        item.conf,
        item.sev,
        item.sevScore,
        prio.priorityScore,
        1,
        actorUserId,
        ts,
        '[Synthetic] Heavy freight axle fatigue test observation.',
        item.status,
        ts,
        ts,
        ts
      );
      inspectionsCreated++;
      insertDefect.run(
        crypto.randomUUID(),
        inspId,
        'alligator_crack',
        'Alligator Fatigue Crack',
        item.conf,
        0.32,
        0.24,
        0.74,
        0.71,
        0.13,
        'Medium',
        '[Synthetic] Interconnected wheel-track cracking.',
        ts
      );
      insertDefect.run(
        crypto.randomUUID(),
        inspId,
        'edge_break',
        'Edge Break',
        0.78,
        0.55,
        0.72,
        0.84,
        0.92,
        0.05,
        'Medium',
        '[Synthetic] Shoulder spalling along curb line.',
        ts
      );
    }

    // Segment 2: 1 observation -> intentionally demonstrates "Insufficient data for prediction"
    {
      const locId = crypto.randomUUID();
      const inspId = crypto.randomUUID();
      const ts = isoDaysAgo(6);
      insertLocation.run(locId, segments[2].id, segments[2].lat, segments[2].lng, segments[2].address, ts);
      const prio = computeMaintenancePriority({
        severityScore: 22.4,
        avgConfidence: 0.82,
        aadt: segments[2].aadt,
        repeatObservations: 0,
        drainageQuality: segments[2].drainage,
        weights: settings.prioritization,
      });
      insertInspection.run(
        inspId,
        actorUserId,
        segments[2].id,
        locId,
        'synthetic_sunset_collector_1.jpg',
        1,
        0.82,
        'Low',
        22.4,
        prio.priorityScore,
        1,
        actorUserId,
        ts,
        '[Synthetic] Single baseline inspection demonstrating provisional risk fallback when historical series is insufficient.',
        'Open',
        ts,
        ts,
        ts
      );
      inspectionsCreated++;
      insertDefect.run(
        crypto.randomUUID(),
        inspId,
        'longitudinal_crack',
        'Longitudinal Crack',
        0.82,
        0.18,
        0.46,
        0.88,
        0.54,
        0.04,
        'Low',
        '[Synthetic] Narrow centerline longitudinal seam crack.',
        ts
      );
    }

    // Segment 3: 2 observations -> also demonstrates "Insufficient data for prediction" (< 3 observations)
    {
      for (let idx = 0; idx < 2; idx++) {
        const locId = crypto.randomUUID();
        const inspId = crypto.randomUUID();
        const ts = isoDaysAgo(idx === 0 ? 12 : 3);
        insertLocation.run(locId, segments[3].id, segments[3].lat + idx * 0.0003, segments[3].lng, segments[3].address, ts);
        const sevScore = idx === 0 ? 63.0 : 69.5;
        const prio = computeMaintenancePriority({
          severityScore: sevScore,
          avgConfidence: 0.85,
          aadt: segments[3].aadt,
          repeatObservations: idx,
          drainageQuality: segments[3].drainage,
          weights: settings.prioritization,
        });
        insertInspection.run(
          inspId,
          actorUserId,
          segments[3].id,
          locId,
          `synthetic_bayview_overpass_${idx + 1}.jpg`,
          1,
          0.85,
          idx === 0 ? 'Medium' : 'High',
          sevScore,
          prio.priorityScore,
          0,
          null,
          null,
          '[Synthetic] Overpass deck spalling test record (unverified).',
          'Open',
          ts,
          ts,
          ts
        );
        inspectionsCreated++;
        insertDefect.run(
          crypto.randomUUID(),
          inspId,
          'pothole',
          'Pothole',
          0.85,
          0.4,
          0.35,
          0.66,
          0.62,
          0.07,
          'High',
          '[Synthetic] Approach deck pothole near expansion joint.',
          ts
        );
      }
    }

    // Seed 3 Synthetic Work Orders across statuses
    const wo1Prio = computeMaintenancePriority({
      severityScore: 82.4,
      avgConfidence: 0.91,
      aadt: segments[0].aadt,
      repeatObservations: 3,
      drainageQuality: segments[0].drainage,
      weights: settings.prioritization,
    });
    const wo1Id = crypto.randomUUID();
    insertWorkOrder.run(
      wo1Id,
      'WO-SYN-1001',
      lastSeg0InspectionId,
      segments[0].id,
      '[Synthetic] Full-Depth Mill & Patch — Market Corridor Westbound',
      'Synthetic priority work order triggered by high-severity pothole and surrounding fatigue cracking.',
      wo1Prio.priorityScore,
      JSON.stringify(wo1Prio.factors),
      'High',
      'In Progress',
      'District 2 Paving Crew A',
      actorUserId,
      new Date(now + 5 * dayMs).toISOString(),
      14800,
      isoDaysAgo(2),
      isoDaysAgo(1),
      null
    );
    insertMaintEvent.run(crypto.randomUUID(), wo1Id, actorUserId, 'status_change', 'Open', 'In Progress', '[Synthetic] Dispatched emergency patching crew.', isoDaysAgo(1));
    workOrdersCreated++;

    const wo2Prio = computeMaintenancePriority({
      severityScore: 56.8,
      avgConfidence: 0.84,
      aadt: segments[1].aadt,
      repeatObservations: 2,
      drainageQuality: segments[1].drainage,
      weights: settings.prioritization,
    });
    const wo2Id = crypto.randomUUID();
    insertWorkOrder.run(
      wo2Id,
      'WO-SYN-1002',
      lastSeg1InspectionId,
      segments[1].id,
      '[Synthetic] Crack Seal & Shoulder Stabilization — Harbor Freight Access Rd',
      'Synthetic preventive maintenance work order for alligator fatigue cracking and edge break.',
      wo2Prio.priorityScore,
      JSON.stringify(wo2Prio.factors),
      'Medium',
      'Assigned',
      'Freight Corridor Maintenance Unit',
      actorUserId,
      new Date(now + 14 * dayMs).toISOString(),
      7250,
      isoDaysAgo(4),
      isoDaysAgo(3),
      null
    );
    insertMaintEvent.run(crypto.randomUUID(), wo2Id, actorUserId, 'status_change', 'Open', 'Assigned', '[Synthetic] Assigned to Freight Corridor Maintenance Unit.', isoDaysAgo(3));
    workOrdersCreated++;

    const wo3Id = crypto.randomUUID();
    insertWorkOrder.run(
      wo3Id,
      'WO-SYN-1003',
      null,
      segments[0].id,
      '[Synthetic] Early Fatigue Sealing — Market Corridor Phase 1',
      'Synthetic completed historical repair record for repair completion rate tracking.',
      51.2,
      JSON.stringify([]),
      'Medium',
      'Resolved',
      'District 2 Paving Crew B',
      actorUserId,
      isoDaysAgo(45),
      4100,
      isoDaysAgo(54),
      isoDaysAgo(46),
      isoDaysAgo(46)
    );
    insertMaintEvent.run(crypto.randomUUID(), wo3Id, actorUserId, 'status_change', 'In Progress', 'Resolved', '[Synthetic] Completed infrared asphalt patching and surface seal.', isoDaysAgo(46));
    workOrdersCreated++;
  });

  tx();

  return {
    alreadySeeded: false,
    segmentsCreated: segments.length,
    inspectionsCreated,
    workOrdersCreated,
  };
}
