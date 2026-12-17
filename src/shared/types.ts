export type UserRole = 'Admin' | 'Inspector' | 'Viewer';

export type SeverityLevel = 'Low' | 'Medium' | 'High';

export type RepairStatus = 'Open' | 'Under Review' | 'Assigned' | 'In Progress' | 'Resolved';

export type DefectClass =
  | 'pothole'
  | 'alligator_crack'
  | 'longitudinal_crack'
  | 'transverse_crack'
  | 'surface_deterioration'
  | 'edge_break';

export type DetectionMode = 'gemini_vision' | 'flask_yolo' | 'demo_fallback';

export type CoordinateSource = 'exif_gps' | 'manual_entry' | 'map_picker' | 'synthetic' | 'missing';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  organization: string;
  notifyHighSeverity: boolean;
  notifyWorkOrders: boolean;
  notifyOverdue: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface RoadSegment {
  id: string;
  segmentCode: string;
  name: string;
  corridor: string;
  surfaceType: 'Asphalt' | 'Concrete' | 'Composite' | 'ChipSeal';
  laneCount: number;
  aadt: number;
  speedLimitKph: number;
  lastResurfacedYear: number | null;
  drainageQuality: 'Good' | 'Fair' | 'Poor';
  lengthKm: number;
  isSynthetic: boolean;
  createdAt: string;
}

export interface DetectedDefect {
  id?: string;
  defectClass: DefectClass;
  label: string;
  confidence: number; // 0..1 model confidence, separated from severity
  bbox: {
    ymin: number; // 0..1 normalized
    xmin: number;
    ymax: number;
    xmax: number;
  };
  areaRatio: number; // 0..1 estimated frame coverage
  severityContribution: SeverityLevel;
  frameTimestampSec?: number | null;
  evidenceNote: string;
}

export interface WeatherContext {
  source: string;
  observedAt: string;
  latitude: number;
  longitude: number;
  temperatureC: number | null;
  precipitationMm: number | null;
  windSpeedKph: number | null;
  weatherCode: number | null;
  conditionSummary: string;
  freezeThawRisk: boolean;
  unavailableReason?: string;
  disclaimer: string;
}

export interface FrameSampleResult {
  frameIndex: number;
  timestampSec: number;
  defectCount: number;
  maxSeverity: SeverityLevel;
  avgConfidence: number;
  defects: DetectedDefect[];
}

export interface InspectionRecord {
  id: string;
  userId: string;
  inspectorName?: string;
  roadSegmentId: string | null;
  roadSegmentName?: string | null;
  segmentCode?: string | null;
  location: {
    id: string | null;
    latitude: number | null;
    longitude: number | null;
    coordinateSource: CoordinateSource;
    addressLabel: string;
    municipality: string;
  };
  mediaType: 'image' | 'video';
  mediaUrl: string | null;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  imageWidth: number | null;
  imageHeight: number | null;
  videoDurationSec: number | null;
  sampledFramesCount: number;
  detectionMode: DetectionMode;
  modelVersion: string;
  defectCount: number;
  avgConfidence: number;
  severity: SeverityLevel;
  severityScore: number;
  riskScore: number;
  humanVerified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  reviewerNotes: string;
  weatherContext: WeatherContext | null;
  frameResults: FrameSampleResult[] | null;
  repairStatus: RepairStatus;
  isSynthetic: boolean;
  inspectedAt: string;
  createdAt: string;
  defects: DetectedDefect[];
}

export interface PriorityFactor {
  factor: string;
  rawValue: string;
  weight: number;
  points: number;
  explanation: string;
}

export interface WorkOrder {
  id: string;
  orderCode: string;
  inspectionId: string | null;
  roadSegmentId: string | null;
  roadSegmentName?: string | null;
  segmentCode?: string | null;
  title: string;
  description: string;
  priorityScore: number;
  priorityFactors: PriorityFactor[];
  severity: SeverityLevel;
  status: RepairStatus;
  assignedTo: string;
  createdBy: string;
  createdByName?: string;
  dueDate: string | null;
  estimatedCostUsd: number | null;
  isSynthetic: boolean;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  events?: MaintenanceEvent[];
}

export interface MaintenanceEvent {
  id: string;
  workOrderId: string;
  actorUserId: string;
  actorName?: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  notes: string;
  createdAt: string;
}

export interface PredictionAssessment {
  roadSegmentId: string;
  segmentCode: string;
  segmentName: string;
  corridor: string;
  surfaceType: string;
  aadt: number;
  status: 'model_forecast' | 'insufficient_data';
  historicalInspectionCount: number;
  observationSpanDays: number;
  currentRiskScore: number;
  projected90dRisk: number | null;
  deteriorationRatePer30d: number | null;
  recommendedActionWindow: string;
  provisionalRiskTier: SeverityLevel;
  factors: PriorityFactor[];
  modelVersion: string;
  disclaimer: string;
  computedAt: string;
  isSynthetic: boolean;
}

export interface NotificationItem {
  id: string;
  userId: string | null;
  category: 'high_severity' | 'overdue_inspection' | 'work_order_update' | 'system';
  title: string;
  message: string;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string | null;
  userName?: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface AppSettingsConfig {
  detection: {
    minConfidenceThreshold: number;
    highSeverityScoreCutoff: number;
    mediumSeverityScoreCutoff: number;
    maxImageSizeMb: number;
    maxVideoSizeMb: number;
    maxVideoDurationSec: number;
    videoSampleIntervalSec: number;
  };
  prioritization: {
    severityWeight: number;
    confidenceWeight: number;
    trafficWeight: number;
    recurrenceWeight: number;
    weatherDrainageWeight: number;
  };
  predictive: {
    minHistoricalInspections: number;
    minObservationSpanDays: number;
  };
  mapDefaults: {
    centerLat: number;
    centerLng: number;
    zoom: number;
  };
}

export interface DashboardMetrics {
  totalInspections: number;
  totalDefects: number;
  highRiskSegments: number;
  pendingMaintenance: number;
  resolvedWorkOrders: number;
  totalWorkOrders: number;
  repairCompletionRate: number;
  verifiedInspectionsCount: number;
  syntheticRecordsCount: number;
  severityDistribution: {
    Low: number;
    Medium: number;
    High: number;
  };
  defectClassDistribution: Array<{
    defectClass: string;
    label: string;
    count: number;
  }>;
  damageTrends: Array<{
    period: string;
    inspections: number;
    defects: number;
    avgRiskScore: number;
    highSeverity: number;
  }>;
  recentActivity: Array<{
    id: string;
    type: 'inspection' | 'work_order';
    title: string;
    subtitle: string;
    severity: SeverityLevel;
    status: string;
    timestamp: string;
    isSynthetic: boolean;
  }>;
}

export interface GeocodeResult {
  displayName: string;
  addressLabel: string;
  municipality: string;
  latitude: number;
  longitude: number;
}
