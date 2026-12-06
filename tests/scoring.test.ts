import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APP_SETTINGS,
  assessInspectionSeverity,
  classifyDefectSeverity,
  computeMaintenancePriority,
  evaluateSegmentDeterioration,
} from '../src/shared/scoring';
import { escapeCsvCell, validateImageBuffer, validateVideoBuffer } from '../server/security';
import type { DetectedDefect } from '../src/shared/types';

describe('RoadGuard Scoring & Validation Engine', () => {
  it('classifies individual pothole vs narrow longitudinal crack accurately', () => {
    expect(classifyDefectSeverity('pothole', 0.08)).toBe('High');
    expect(classifyDefectSeverity('longitudinal_crack', 0.02)).toBe('Low');
    expect(classifyDefectSeverity('alligator_crack', 0.14)).toBe('Medium');
  });

  it('separates model confidence from physical severity and filters low-confidence boxes', () => {
    const defects: DetectedDefect[] = [
      {
        defectClass: 'pothole',
        label: 'Pothole',
        confidence: 0.91,
        bbox: { ymin: 0.3, xmin: 0.25, ymax: 0.65, xmax: 0.65 },
        areaRatio: 0.14,
        severityContribution: 'High',
        evidenceNote: 'Deep pothole',
      },
      {
        defectClass: 'longitudinal_crack',
        label: 'Longitudinal Crack',
        confidence: 0.18, // below 0.35 threshold
        bbox: { ymin: 0.1, xmin: 0.1, ymax: 0.3, xmax: 0.15 },
        areaRatio: 0.01,
        severityContribution: 'Low',
        evidenceNote: 'Weak shadow candidate',
      },
    ];

    const result = assessInspectionSeverity(defects, DEFAULT_APP_SETTINGS.detection);
    expect(result.filteredDefects).toHaveLength(1);
    expect(result.avgConfidence).toBeCloseTo(0.91, 2);
    expect(result.severity).toBe('High');
    expect(result.severityScore).toBeGreaterThanOrEqual(DEFAULT_APP_SETTINGS.detection.highSeverityScoreCutoff);
  });

  it('computes transparent maintenance priority factors summing accurately', () => {
    const res = computeMaintenancePriority({
      severityScore: 80,
      avgConfidence: 0.9,
      aadt: 35000,
      repeatObservations: 3,
      drainageQuality: 'Poor',
    });

    expect(res.priorityScore).toBeGreaterThan(70);
    expect(res.priorityScore).toBeLessThanOrEqual(100);
    expect(res.factors).toHaveLength(5);
    const sum = Number(res.factors.reduce((acc, f) => acc + f.points, 0).toFixed(1));
    expect(Math.abs(sum - res.priorityScore)).toBeLessThanOrEqual(0.5);
  });

  it('returns insufficient_data with provisional risk when longitudinal history is sparse', () => {
    const assessment = evaluateSegmentDeterioration({
      segmentId: 'seg-1',
      segmentCode: 'TEST-1',
      segmentName: 'Test Corridor',
      corridor: 'Main',
      surfaceType: 'Asphalt',
      aadt: 12000,
      drainageQuality: 'Fair',
      lastResurfacedYear: 2018,
      isSynthetic: true,
      inspections: [
        {
          inspectedAt: '2026-01-10T10:00:00.000Z',
          severityScore: 45,
          avgConfidence: 0.82,
          defectCount: 1,
        },
      ],
    });

    expect(assessment.status).toBe('insufficient_data');
    expect(assessment.projected90dRisk).toBeNull();
    expect(assessment.disclaimer).toContain('Insufficient data for prediction');
    expect(assessment.currentRiskScore).toBeGreaterThan(0);
  });

  it('produces baseline linear forecast when >= 3 longitudinal observations span >= 7 days', () => {
    const assessment = evaluateSegmentDeterioration({
      segmentId: 'seg-2',
      segmentCode: 'TEST-2',
      segmentName: 'Arterial Test Corridor',
      corridor: 'Arterial',
      surfaceType: 'Asphalt',
      aadt: 28000,
      drainageQuality: 'Poor',
      lastResurfacedYear: 2015,
      isSynthetic: true,
      inspections: [
        { inspectedAt: '2026-01-01T00:00:00.000Z', severityScore: 30, avgConfidence: 0.8, defectCount: 1 },
        { inspectedAt: '2026-01-20T00:00:00.000Z', severityScore: 48, avgConfidence: 0.85, defectCount: 2 },
        { inspectedAt: '2026-02-10T00:00:00.000Z', severityScore: 66, avgConfidence: 0.9, defectCount: 3 },
      ],
    });

    expect(assessment.status).toBe('model_forecast');
    expect(assessment.projected90dRisk).not.toBeNull();
    expect(assessment.projected90dRisk!).toBeGreaterThan(assessment.currentRiskScore);
  });

  it('validates binary image and video magic bytes and rejects spoofed files', () => {
    const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const spoofedExe = Buffer.from('MZthisisnotanimage12345');

    expect(validateImageBuffer(validJpeg, 5_000_000).valid).toBe(true);
    expect(validateImageBuffer(validPng, 5_000_000).valid).toBe(true);
    expect(validateImageBuffer(spoofedExe, 5_000_000).valid).toBe(false);

    const validWebm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(validateVideoBuffer(validWebm, 50_000_000).valid).toBe(true);
    expect(validateVideoBuffer(spoofedExe, 50_000_000).valid).toBe(false);
  });

  it('neutralizes CSV spreadsheet formula injection prefixes', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('Normal Road')).toBe('Normal Road');
  });
});
