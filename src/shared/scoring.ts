import type {
  AppSettingsConfig,
  DefectClass,
  DetectedDefect,
  PriorityFactor,
  SeverityLevel,
  WeatherContext,
} from './types.ts';

export const DEFAULT_APP_SETTINGS: AppSettingsConfig = {
  detection: {
    minConfidenceThreshold: 0.35,
    highSeverityScoreCutoff: 65,
    mediumSeverityScoreCutoff: 32,
    maxImageSizeMb: 10,
    maxVideoSizeMb: 50,
    maxVideoDurationSec: 120,
    videoSampleIntervalSec: 2,
  },
  prioritization: {
    severityWeight: 40,
    confidenceWeight: 15,
    trafficWeight: 20,
    recurrenceWeight: 15,
    weatherDrainageWeight: 10,
  },
  predictive: {
    minHistoricalInspections: 3,
    minObservationSpanDays: 7,
  },
  mapDefaults: {
    centerLat: 37.7749,
    centerLng: -122.4194,
    zoom: 12,
  },
};

export const DEFECT_CLASS_META: Record<
  DefectClass,
  { label: string; rddCode: string; baseWeight: number; description: string }
> = {
  pothole: {
    label: 'Pothole',
    rddCode: 'D40',
    baseWeight: 42,
    description: 'Bowl-shaped pavement cavity exposing base aggregate; acute tire and structural hazard.',
  },
  alligator_crack: {
    label: 'Alligator Fatigue Crack',
    rddCode: 'D20',
    baseWeight: 34,
    description: 'Interconnected polygonal cracking indicating sub-base fatigue under repeated wheel loads.',
  },
  edge_break: {
    label: 'Edge Break',
    rddCode: 'D44',
    baseWeight: 28,
    description: 'Lateral pavement edge disintegration along uncurbed shoulders.',
  },
  surface_deterioration: {
    label: 'Surface Deterioration / Raveling',
    rddCode: 'D43',
    baseWeight: 24,
    description: 'Progressive aggregate loss, spalling, or binder stripping increasing water ingress.',
  },
  transverse_crack: {
    label: 'Transverse Crack',
    rddCode: 'D10',
    baseWeight: 18,
    description: 'Perpendicular thermal or shrinkage fracture across the travel lane.',
  },
  longitudinal_crack: {
    label: 'Longitudinal Crack',
    rddCode: 'D00',
    baseWeight: 16,
    description: 'Parallel seam or wheel-path fracture requiring crack sealing to prevent moisture infiltration.',
  },
};

export const HUMAN_VERIFICATION_NOTICE =
  'Automated computer vision detections and severity estimates require qualified human engineering verification before field dispatch.';

export const WEATHER_CONTEXT_DISCLAIMER =
  'Weather observation is provided as environmental context only and does not establish causation of observed pavement damage.';

export const PREDICTION_SCIENTIFIC_DISCLAIMER =
  'Baseline deterioration estimates are heuristic/linear trend projections for maintenance triage and are not scientifically validated pavement life models without multi-year calibrated longitudinal inspection data.';

/**
 * Classifies an individual defect's severity contribution based purely on visual evidence
 * (defect class structural weight + estimated bounding box area ratio), strictly separated
 * from model confidence.
 */
export function classifyDefectSeverity(
  defectClass: DefectClass,
  areaRatio: number
): SeverityLevel {
  const clampedArea = Math.max(0, Math.min(1, Number.isFinite(areaRatio) ? areaRatio : 0));
  const meta = DEFECT_CLASS_META[defectClass] ?? DEFECT_CLASS_META.surface_deterioration;
  const individualScore = meta.baseWeight + clampedArea * 95;

  if (defectClass === 'pothole' && clampedArea >= 0.045) return 'High';
  if (individualScore >= 52) return 'High';
  if (individualScore >= 26) return 'Medium';
  return 'Low';
}

/**
 * Computes overall inspection severity classification (Low / Medium / High) and numeric
 * severity score (0..100) from detected defects using documented, configurable thresholds.
 * Model confidence is computed independently and NEVER conflated with severity.
 */
export function assessInspectionSeverity(
  defects: DetectedDefect[],
  config: AppSettingsConfig['detection'] = DEFAULT_APP_SETTINGS.detection
): {
  severity: SeverityLevel;
  severityScore: number;
  avgConfidence: number;
  filteredDefects: DetectedDefect[];
  rationale: string;
} {
  const threshold = Math.max(0, Math.min(0.95, config.minConfidenceThreshold));
  const filteredDefects = defects.filter((d) => d.confidence >= threshold);

  if (filteredDefects.length === 0) {
    return {
      severity: 'Low',
      severityScore: 0,
      avgConfidence: 0,
      filteredDefects: [],
      rationale: 'No defects exceeded the configured confidence threshold.',
    };
  }

  const avgConfidence = Number(
    (
      filteredDefects.reduce((sum, d) => sum + Math.max(0, Math.min(1, d.confidence)), 0) /
      filteredDefects.length
    ).toFixed(3)
  );

  // Compute structural severity strictly from defect type, extent (area), and count density
  let maxSingleImpact = 0;
  let totalArea = 0;
  let weightedSum = 0;

  for (const defect of filteredDefects) {
    const meta = DEFECT_CLASS_META[defect.defectClass] ?? DEFECT_CLASS_META.surface_deterioration;
    const area = Math.max(0, Math.min(1, defect.areaRatio));
    totalArea += area;
    const impact = meta.baseWeight + Math.min(48, area * 165);
    if (impact > maxSingleImpact) maxSingleImpact = impact;
    weightedSum += impact;
  }

  // Density bonus for multiple co-located defects (diminishing returns, capped at +25)
  const densityBonus = Math.min(25, Math.max(0, filteredDefects.length - 1) * 7.5);
  const extentBonus = Math.min(20, totalArea * 40);
  const rawScore = Math.min(100, maxSingleImpact * 0.72 + (weightedSum / filteredDefects.length) * 0.28 + densityBonus + extentBonus);
  const severityScore = Number(rawScore.toFixed(1));

  let severity: SeverityLevel = 'Low';
  if (severityScore >= config.highSeverityScoreCutoff) {
    severity = 'High';
  } else if (severityScore >= config.mediumSeverityScoreCutoff) {
    severity = 'Medium';
  }

  const rationale = `Severity score ${severityScore}/100 derived from ${filteredDefects.length} defect(s) covering ${(Math.min(1, totalArea) * 100).toFixed(1)}% estimated surface area (cutoffs: Medium >= ${config.mediumSeverityScoreCutoff}, High >= ${config.highSeverityScoreCutoff}). Model confidence (${(avgConfidence * 100).toFixed(1)}%) is reported separately.`;

  return {
    severity,
    severityScore,
    avgConfidence,
    filteredDefects,
    rationale,
  };
}

/**
 * Transparent, explainable priority scoring formula (0..100) for smart maintenance ranking.
 * Returns both the composite score and the exact point breakdown per contributing factor.
 */
export function computeMaintenancePriority(params: {
  severityScore: number; // 0..100
  avgConfidence: number; // 0..1
  aadt: number; // Annual Average Daily Traffic
  repeatObservations: number; // count of prior inspections with defects on same segment
  drainageQuality: 'Good' | 'Fair' | 'Poor';
  weatherContext?: WeatherContext | null;
  weights?: AppSettingsConfig['prioritization'];
}): {
  priorityScore: number;
  factors: PriorityFactor[];
} {
  const weights = params.weights ?? DEFAULT_APP_SETTINGS.prioritization;
  const totalWeight =
    weights.severityWeight +
    weights.confidenceWeight +
    weights.trafficWeight +
    weights.recurrenceWeight +
    weights.weatherDrainageWeight || 100;

  const norm = (w: number) => (w / totalWeight) * 100;

  // 1. Visual Severity Factor (0..1)
  const sevNorm = Math.max(0, Math.min(1, params.severityScore / 100));
  const sevPoints = Number((sevNorm * norm(weights.severityWeight)).toFixed(1));

  // 2. Model Confidence Factor (0..1)
  const confNorm = Math.max(0, Math.min(1, params.avgConfidence));
  const confPoints = Number((confNorm * norm(weights.confidenceWeight)).toFixed(1));

  // 3. Traffic Exposure Factor (logarithmic AADT scaling: 500 -> ~0.15, 10k -> ~0.62, 50k+ -> 1.0)
  const clampedAadt = Math.max(0, params.aadt || 0);
  const trafficNorm = clampedAadt === 0 ? 0.25 : Math.min(1, Math.log10(clampedAadt + 100) / Math.log10(50000));
  const trafficPoints = Number((trafficNorm * norm(weights.trafficWeight)).toFixed(1));

  // 4. Recurrence / Repeat Observations Factor
  const repeats = Math.max(0, params.repeatObservations);
  const recurrenceNorm = Math.min(1, repeats / 5);
  const recurrencePoints = Number((recurrenceNorm * norm(weights.recurrenceWeight)).toFixed(1));

  // 5. Drainage & Contextual Weather Exposure Factor
  const drainageScore =
    params.drainageQuality === 'Poor' ? 0.8 : params.drainageQuality === 'Fair' ? 0.45 : 0.15;
  const freezeThawBonus = params.weatherContext?.freezeThawRisk ? 0.2 : 0;
  const precipBonus =
    params.weatherContext?.precipitationMm && params.weatherContext.precipitationMm > 2 ? 0.15 : 0;
  const envNorm = Math.min(1, drainageScore + freezeThawBonus + precipBonus);
  const envPoints = Number((envNorm * norm(weights.weatherDrainageWeight)).toFixed(1));

  const priorityScore = Number(
    Math.min(100, sevPoints + confPoints + trafficPoints + recurrencePoints + envPoints).toFixed(1)
  );

  const factors: PriorityFactor[] = [
    {
      factor: 'Observed Visual Severity',
      rawValue: `${params.severityScore.toFixed(1)} / 100`,
      weight: weights.severityWeight,
      points: sevPoints,
      explanation: 'Structural severity estimated from defect classes, count, and relative surface coverage.',
    },
    {
      factor: 'Detection Confidence',
      rawValue: `${(confNorm * 100).toFixed(1)}%`,
      weight: weights.confidenceWeight,
      points: confPoints,
      explanation: 'Mean computer vision confidence across detected defects (separate from physical severity).',
    },
    {
      factor: 'Traffic Exposure (AADT)',
      rawValue: `${clampedAadt.toLocaleString()} vehicles/day`,
      weight: weights.trafficWeight,
      points: trafficPoints,
      explanation: 'Log-scaled daily traffic load increasing public safety impact and fatigue acceleration.',
    },
    {
      factor: 'Repeat Observations',
      rawValue: `${repeats} prior defect inspection(s)`,
      weight: weights.recurrenceWeight,
      points: recurrencePoints,
      explanation: 'Persistence or recurrence of distress across multiple inspections on this road segment.',
    },
    {
      factor: 'Drainage & Weather Context',
      rawValue: `${params.drainageQuality} drainage${params.weatherContext?.freezeThawRisk ? ' · Freeze-thaw context' : ''}`,
      weight: weights.weatherDrainageWeight,
      points: envPoints,
      explanation: 'Contextual environmental susceptibility; does not imply weather caused existing damage.',
    },
  ];

  return { priorityScore, factors };
}

/**
 * Predictive deterioration assessment using longitudinal inspection history.
 * Strictly requires >= minHistoricalInspections spanning >= minObservationSpanDays
 * before issuing a trend forecast. Otherwise returns 'insufficient_data' with an
 * explainable provisional risk assessment.
 */
export function evaluateSegmentDeterioration(params: {
  segmentId: string;
  segmentCode: string;
  segmentName: string;
  corridor: string;
  surfaceType: string;
  aadt: number;
  drainageQuality: 'Good' | 'Fair' | 'Poor';
  lastResurfacedYear: number | null;
  isSynthetic: boolean;
  inspections: Array<{
    inspectedAt: string;
    severityScore: number;
    avgConfidence: number;
    defectCount: number;
    weatherContext?: WeatherContext | null;
  }>;
  settings?: AppSettingsConfig;
}) {
  const settings = params.settings ?? DEFAULT_APP_SETTINGS;
  const sorted = [...params.inspections].sort(
    (a, b) => new Date(a.inspectedAt).getTime() - new Date(b.inspectedAt).getTime()
  );

  const count = sorted.length;
  const latest = sorted[count - 1];
  const latestSeverityScore = latest ? latest.severityScore : 0;
  const latestConfidence = latest ? latest.avgConfidence : 0;
  const latestWeather = latest?.weatherContext ?? null;

  const spanDays =
    count >= 2
      ? Number(
          (
            (new Date(sorted[count - 1].inspectedAt).getTime() -
              new Date(sorted[0].inspectedAt).getTime()) /
            (1000 * 60 * 60 * 24)
          ).toFixed(1)
        )
      : 0;

  const { priorityScore: currentRiskScore, factors } = computeMaintenancePriority({
    severityScore: latestSeverityScore,
    avgConfidence: latestConfidence,
    aadt: params.aadt,
    repeatObservations: Math.max(0, count - 1),
    drainageQuality: params.drainageQuality,
    weatherContext: latestWeather,
    weights: settings.prioritization,
  });

  // Add pavement age contextual factor explanation if resurfaced year exists
  const currentYear = new Date().getFullYear();
  if (params.lastResurfacedYear) {
    const ageYears = Math.max(0, currentYear - params.lastResurfacedYear);
    factors.push({
      factor: 'Pavement Age Context',
      rawValue: `${ageYears} years (resurfaced ${params.lastResurfacedYear})`,
      weight: 0,
      points: 0,
      explanation: 'Contextual lifecycle metadata recorded on the road segment.',
    });
  }

  const provisionalRiskTier: SeverityLevel =
    currentRiskScore >= 65 ? 'High' : currentRiskScore >= 35 ? 'Medium' : 'Low';

  const hasEnoughHistory =
    count >= settings.predictive.minHistoricalInspections &&
    spanDays >= settings.predictive.minObservationSpanDays;

  if (!hasEnoughHistory) {
    return {
      roadSegmentId: params.segmentId,
      segmentCode: params.segmentCode,
      segmentName: params.segmentName,
      corridor: params.corridor,
      surfaceType: params.surfaceType,
      aadt: params.aadt,
      status: 'insufficient_data' as const,
      historicalInspectionCount: count,
      observationSpanDays: spanDays,
      currentRiskScore,
      projected90dRisk: null,
      deteriorationRatePer30d: null,
      recommendedActionWindow:
        provisionalRiskTier === 'High'
          ? 'Provisional: Inspect & triage within 7–14 days'
          : provisionalRiskTier === 'Medium'
            ? 'Provisional: Re-inspect within 30–45 days to establish trend'
            : 'Provisional: Standard routine monitoring (90+ days)',
      provisionalRiskTier,
      factors,
      modelVersion: 'provisional-risk-rubric-v1.0',
      disclaimer: `Insufficient data for prediction (requires at least ${settings.predictive.minHistoricalInspections} inspections spanning >= ${settings.predictive.minObservationSpanDays} days; currently ${count} inspection(s) across ${spanDays} days). Showing an explainable provisional risk assessment instead.`,
      computedAt: new Date().toISOString(),
      isSynthetic: params.isSynthetic,
    };
  }

  // Ordinary Least Squares linear regression of severityScore over elapsed days
  const t0 = new Date(sorted[0].inspectedAt).getTime();
  const xs = sorted.map((item) => (new Date(item.inspectedAt).getTime() - t0) / (1000 * 60 * 60 * 24));
  const ys = sorted.map((item) => item.severityScore);

  const meanX = xs.reduce((a, b) => a + b, 0) / count;
  const meanY = ys.reduce((a, b) => a + b, 0) / count;
  let num = 0;
  let den = 0;
  for (let i = 0; i < count; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) * (xs[i] - meanX);
  }

  const slopePerDay = den > 0 ? num / den : 0;
  // Blend empirical slope with conservative traffic/drainage acceleration modifier (documented baseline)
  const envMultiplier =
    params.drainageQuality === 'Poor' ? 1.15 : params.drainageQuality === 'Fair' ? 1.05 : 1.0;
  const ratePer30d = Number((Math.max(-15, Math.min(25, slopePerDay * 30 * envMultiplier))).toFixed(2));
  const projected90dRisk = Number(
    Math.max(0, Math.min(100, currentRiskScore + Math.max(0, ratePer30d) * 3)).toFixed(1)
  );

  const recommendedActionWindow =
    projected90dRisk >= 75 || currentRiskScore >= 70
      ? 'Immediate intervention (0–14 days)'
      : projected90dRisk >= 50
        ? 'Preventive maintenance window (30–60 days)'
        : 'Routine monitoring (60–90 days)';

  return {
    roadSegmentId: params.segmentId,
    segmentCode: params.segmentCode,
    segmentName: params.segmentName,
    corridor: params.corridor,
    surfaceType: params.surfaceType,
    aadt: params.aadt,
    status: 'model_forecast' as const,
    historicalInspectionCount: count,
    observationSpanDays: spanDays,
    currentRiskScore,
    projected90dRisk,
    deteriorationRatePer30d: ratePer30d,
    recommendedActionWindow,
    provisionalRiskTier,
    factors,
    modelVersion: 'ols-baseline-deterioration-v1.0',
    disclaimer: PREDICTION_SCIENTIFIC_DISCLAIMER,
    computedAt: new Date().toISOString(),
    isSynthetic: params.isSynthetic,
  };
}
