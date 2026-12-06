import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  DEFECT_CLASS_META,
  classifyDefectSeverity,
} from '../src/shared/scoring.ts';
import type { DefectClass, DetectedDefect, DetectionMode } from '../src/shared/types.ts';
import { logEvent } from './security.ts';

const VALID_DEFECT_CLASSES = new Set<DefectClass>([
  'pothole',
  'alligator_crack',
  'longitudinal_crack',
  'transverse_crack',
  'surface_deterioration',
  'edge_break',
]);

export interface VisionDetectionResult {
  detectionMode: DetectionMode;
  modelVersion: string;
  defects: DetectedDefect[];
  roadSurfaceSummary: string;
  demoNotice?: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizeBox(rawBox: number[]): { ymin: number; xmin: number; ymax: number; xmax: number; areaRatio: number } {
  if (!Array.isArray(rawBox) || rawBox.length !== 4) {
    return { ymin: 0.25, xmin: 0.25, ymax: 0.65, xmax: 0.65, areaRatio: 0.16 };
  }
  // Gemini bounding boxes are typically 0..1000 integers, or 0..1 floats
  const maxVal = Math.max(...rawBox.map((n) => (Number.isFinite(n) ? n : 0)));
  const scale = maxVal > 1.5 ? 1000 : 1;

  const y1 = clamp01(rawBox[0] / scale);
  const x1 = clamp01(rawBox[1] / scale);
  const y2 = clamp01(rawBox[2] / scale);
  const x2 = clamp01(rawBox[3] / scale);

  const ymin = Math.min(y1, y2);
  const ymax = Math.max(y1, y2);
  const xmin = Math.min(x1, x2);
  const xmax = Math.max(x1, x2);

  const areaRatio = Number(Math.max(0.001, (ymax - ymin) * (xmax - xmin)).toFixed(4));
  return {
    ymin: Number(ymin.toFixed(4)),
    xmin: Number(xmin.toFixed(4)),
    ymax: Number(ymax.toFixed(4)),
    xmax: Number(xmax.toFixed(4)),
    areaRatio,
  };
}

/**
 * Clearly labelled Demo Mode fallback used ONLY when neither GEMINI_API_KEY nor
 * FLASK_AI_SERVICE_URL is configured (or when explicitly requested in demo mode).
 * Never pretends a real model ran.
 */
export function runDemoFallbackDetection(originalFilename: string): VisionDetectionResult {
  const lower = (originalFilename || '').toLowerCase();
  const defects: DetectedDefect[] = [];

  if (lower.includes('pothole')) {
    const areaRatio = 0.115;
    defects.push({
      defectClass: 'pothole',
      label: DEFECT_CLASS_META.pothole.label,
      confidence: 0.87,
      bbox: { ymin: 0.34, xmin: 0.23, ymax: 0.72, xmax: 0.72 },
      areaRatio,
      severityContribution: classifyDefectSeverity('pothole', areaRatio),
      evidenceNote: 'Demo Mode simulation: bounding box generated without live CV model.',
    });
  } else if (lower.includes('alligator')) {
    const areaRatio = 0.19;
    defects.push({
      defectClass: 'alligator_crack',
      label: DEFECT_CLASS_META.alligator_crack.label,
      confidence: 0.83,
      bbox: { ymin: 0.28, xmin: 0.22, ymax: 0.88, xmax: 0.78 },
      areaRatio,
      severityContribution: classifyDefectSeverity('alligator_crack', areaRatio),
      evidenceNote: 'Demo Mode simulation: bounding box generated without live CV model.',
    });
  } else if (lower.includes('minor') || lower.includes('crack')) {
    const areaRatio = 0.045;
    defects.push({
      defectClass: 'longitudinal_crack',
      label: DEFECT_CLASS_META.longitudinal_crack.label,
      confidence: 0.76,
      bbox: { ymin: 0.16, xmin: 0.44, ymax: 0.92, xmax: 0.56 },
      areaRatio,
      severityContribution: classifyDefectSeverity('longitudinal_crack', areaRatio),
      evidenceNote: 'Demo Mode simulation: bounding box generated without live CV model.',
    });
  } else {
    const areaRatio = 0.085;
    defects.push({
      defectClass: 'surface_deterioration',
      label: DEFECT_CLASS_META.surface_deterioration.label,
      confidence: 0.72,
      bbox: { ymin: 0.38, xmin: 0.28, ymax: 0.68, xmax: 0.68 },
      areaRatio,
      severityContribution: classifyDefectSeverity('surface_deterioration', areaRatio),
      evidenceNote: 'Demo Mode simulation: configure GEMINI_API_KEY or FLASK_AI_SERVICE_URL for live detection.',
    });
  }

  return {
    detectionMode: 'demo_fallback',
    modelVersion: 'demo-simulator-unconfigured',
    defects,
    roadSurfaceSummary: 'Demo Mode active: no live computer vision model is configured.',
    demoNotice:
      'DEMO MODE ONLY: No live computer vision backend (GEMINI_API_KEY or FLASK_AI_SERVICE_URL) is configured. Detections shown are deterministic demonstration placeholders, not real model inference.',
  };
}

/**
 * Optional bridge to the external Python Flask YOLO/PyTorch inference service
 * when FLASK_AI_SERVICE_URL is configured via server environment variables.
 */
async function tryExternalFlaskService(
  imageBuffer: Buffer,
  mimeType: string,
  originalFilename: string
): Promise<VisionDetectionResult | null> {
  const baseUrl = process.env.FLASK_AI_SERVICE_URL?.trim();
  if (!baseUrl) return null;

  let endpoint: URL;
  try {
    endpoint = new URL('/api/v1/detect/image', baseUrl);
    if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') {
      return null;
    }
  } catch {
    return null;
  }

  const form = new FormData();
  const blob = new Blob([new Uint8Array(imageBuffer)], { type: mimeType });
  form.append('file', blob, originalFilename || 'road.jpg');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  const resp = await fetch(endpoint.toString(), {
    method: 'POST',
    body: form,
    signal: controller.signal,
  });
  clearTimeout(timeout);

  if (!resp.ok) {
    throw new Error(`Flask AI service returned HTTP ${resp.status}`);
  }

  const data = (await resp.json()) as {
    model_version?: string;
    summary?: string;
    defects?: Array<{
      defect_class: string;
      confidence: number;
      bbox: number[];
      evidence_note?: string;
    }>;
  };

  const defects: DetectedDefect[] = (data.defects ?? []).map((item) => {
    const cls: DefectClass = VALID_DEFECT_CLASSES.has(item.defect_class as DefectClass)
      ? (item.defect_class as DefectClass)
      : 'surface_deterioration';
    const box = normalizeBox(item.bbox);
    return {
      defectClass: cls,
      label: DEFECT_CLASS_META[cls].label,
      confidence: Number(clamp01(item.confidence).toFixed(3)),
      bbox: { ymin: box.ymin, xmin: box.xmin, ymax: box.ymax, xmax: box.xmax },
      areaRatio: box.areaRatio,
      severityContribution: classifyDefectSeverity(cls, box.areaRatio),
      evidenceNote: item.evidence_note || 'Detected by external Flask computer vision service.',
    };
  });

  return {
    detectionMode: 'flask_yolo',
    modelVersion: data.model_version || 'flask-cv-service',
    defects,
    roadSurfaceSummary: data.summary || `External Flask CV service detected ${defects.length} defect(s).`,
  };
}

/**
 * Primary real road damage detection pipeline:
 * 1. If FLASK_AI_SERVICE_URL is configured, routes to the external Python Flask CV service.
 * 2. Otherwise, if GEMINI_API_KEY is configured, calls Gemini 4 Flash (`gemini-4-hydrogen`)
 *    server-side with structured bounding-box JSON output.
 * 3. Only if neither model backend is configured (or forceDemo is explicitly true), runs
 *    the clearly-labelled demo fallback. Never masks real upstream API errors!
 */
export async function detectRoadDamageInImage(params: {
  imageBuffer: Buffer;
  mimeType: string;
  originalFilename: string;
  forceDemo?: boolean;
}): Promise<VisionDetectionResult> {
  if (params.forceDemo) {
    return runDemoFallbackDetection(params.originalFilename);
  }

  // Option 1: External Python Flask AI backend if configured
  if (process.env.FLASK_AI_SERVICE_URL?.trim()) {
    const flaskResult = await tryExternalFlaskService(
      params.imageBuffer,
      params.mimeType,
      params.originalFilename
    );
    if (flaskResult) return flaskResult;
  }

  // Option 2: Server-side Gemini Vision detection (`gemini-4-hydrogen`)
  const ai = getGeminiClient();
  if (!ai) {
    logEvent('warn', 'vision_unconfigured_demo_fallback', {
      reason: 'GEMINI_API_KEY not configured',
    });
    return runDemoFallbackDetection(params.originalFilename);
  }

  const base64Data = params.imageBuffer.toString('base64');

  const prompt = `You are a pavement civil engineering computer vision inspector analyzing a road surface photograph for structural defects using the Road Damage Dataset (RDD2022) taxonomy.
Detect all visible pavement defects and localize each one with a tight bounding box [ymin, xmin, ymax, xmax] scaled from 0 to 1000 relative to the image height and width.
Allowed defect_class values:
- "pothole" (RDD D40: bowl-shaped cavity or missing asphalt exposing aggregate/base)
- "alligator_crack" (RDD D20: interconnected polygonal fatigue cracking)
- "longitudinal_crack" (RDD D00: crack running roughly parallel to the road centerline)
- "transverse_crack" (RDD D10: crack running roughly perpendicular to the road centerline)
- "surface_deterioration" (RDD D43: raveling, spalling, binder loss, rough eroded surface)
- "edge_break" (RDD D44: crumbling or broken pavement edge along the shoulder)

Rules:
- If the road surface is intact with no visible pavement defects (or the image is not a road), return an empty defects array and explain in road_surface_summary.
- Report honest visual detection confidence (0.0 to 1.0) separately from physical severity.
- Do not hallucinate defects that are not visually present.
- Keep evidence_note concise (under 20 words) describing observable pavement evidence.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: base64Data,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          road_surface_summary: {
            type: Type.STRING,
            description: 'One-sentence objective civil engineering summary of visible pavement condition.',
          },
          defects: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                defect_class: {
                  type: Type.STRING,
                  description:
                    'One of: pothole, alligator_crack, longitudinal_crack, transverse_crack, surface_deterioration, edge_break',
                },
                confidence: {
                  type: Type.NUMBER,
                  description: 'Detection confidence between 0.0 and 1.0',
                },
                box_2d: {
                  type: Type.ARRAY,
                  items: { type: Type.NUMBER },
                  description: 'Tight bounding box [ymin, xmin, ymax, xmax] on 0..1000 scale',
                },
                evidence_note: {
                  type: Type.STRING,
                  description: 'Short factual visual description of the defect',
                },
              },
              required: ['defect_class', 'confidence', 'box_2d', 'evidence_note'],
            },
          },
        },
        required: ['road_surface_summary', 'defects'],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Computer vision model returned an empty response.');
  }

  let parsed: {
    road_surface_summary?: string;
    defects?: Array<{
      defect_class?: string;
      confidence?: number;
      box_2d?: number[];
      evidence_note?: string;
    }>;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Failed to parse structured JSON output from computer vision model.');
  }

  const defects: DetectedDefect[] = (parsed.defects ?? []).map((item) => {
    const rawClass = String(item.defect_class || '').toLowerCase().trim() as DefectClass;
    const defectClass: DefectClass = VALID_DEFECT_CLASSES.has(rawClass)
      ? rawClass
      : 'surface_deterioration';
    const box = normalizeBox(item.box_2d ?? []);
    const confidence = Number(clamp01(Number(item.confidence ?? 0.5)).toFixed(3));
    return {
      defectClass,
      label: DEFECT_CLASS_META[defectClass].label,
      confidence,
      bbox: { ymin: box.ymin, xmin: box.xmin, ymax: box.ymax, xmax: box.xmax },
      areaRatio: box.areaRatio,
      severityContribution: classifyDefectSeverity(defectClass, box.areaRatio),
      evidenceNote: String(item.evidence_note || 'Visual pavement distress localized by vision model.').slice(0, 220),
    };
  });

  return {
    detectionMode: 'gemini_vision',
    modelVersion: 'gemini-4-hydrogen (RDD2022-guided vision)',
    defects,
    roadSurfaceSummary:
      parsed.road_surface_summary ||
      (defects.length > 0
        ? `Localized ${defects.length} pavement distress feature(s).`
        : 'No significant pavement defects detected in the submitted frame.'),
  };
}

export function getVisionStatus() {
  if (process.env.FLASK_AI_SERVICE_URL?.trim()) {
    return {
      configured: true,
      mode: 'flask_yolo' as DetectionMode,
      provider: 'External Python Flask Computer Vision Service',
    };
  }
  const key = process.env.GEMINI_API_KEY?.trim();
  if (key && key !== 'MY_GEMINI_API_KEY') {
    return {
      configured: true,
      mode: 'gemini_vision' as DetectionMode,
      provider: 'Server-side Gemini Vision (gemini-4-hydrogen)',
    };
  }
  return {
    configured: false,
    mode: 'demo_fallback' as DetectionMode,
    provider: 'Demo Mode (Unconfigured — set GEMINI_API_KEY or FLASK_AI_SERVICE_URL)',
  };
}
