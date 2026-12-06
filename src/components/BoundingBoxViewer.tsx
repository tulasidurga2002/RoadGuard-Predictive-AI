import { useState } from 'react';
import type { DetectedDefect } from '../shared/types';

interface BoundingBoxViewerProps {
  imageUrl: string | null;
  alt: string;
  defects: DetectedDefect[];
  selectedDefectIndex?: number | null;
  onSelectDefect?: (index: number | null) => void;
}

export function BoundingBoxViewer({
  imageUrl,
  alt,
  defects,
  selectedDefectIndex = null,
  onSelectDefect,
}: BoundingBoxViewerProps) {
  const [imgError, setImgError] = useState(false);

  const strokeColor = (sev: DetectedDefect['severityContribution']) => {
    if (sev === 'High') return '#DC2626';
    if (sev === 'Medium') return '#D97706';
    return '#16A34A';
  };

  if (!imageUrl || imgError) {
    return (
      <div className="w-full aspect-[4/3] bg-slate-900 text-slate-300 rounded-lg border border-slate-200 flex flex-col items-center justify-center p-6 text-center">
        <svg className="w-10 h-10 text-slate-500 mb-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M4 19L9 5M20 19L15 5M12 6v3M12 12v3M12 18v1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className="text-sm font-medium text-slate-200">No frame preview loaded</p>
        <p className="text-xs text-slate-400 mt-1 max-w-xs">
          Upload a JPG, PNG, or WebP road image or select a sample road inspection photo to inspect detections.
        </p>
      </div>
    );
  }

  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
      <img
        src={imageUrl}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className="w-full h-auto block max-h-[480px] object-contain mx-auto"
      />
      <svg
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full pointer-events-none"
        aria-label={`Detected road defect overlays (${defects.length} boxes)`}
      >
        {defects.map((defect, idx) => {
          const x = defect.bbox.xmin * 1000;
          const y = defect.bbox.ymin * 1000;
          const w = Math.max(12, (defect.bbox.xmax - defect.bbox.xmin) * 1000);
          const h = Math.max(12, (defect.bbox.ymax - defect.bbox.ymin) * 1000);
          const color = strokeColor(defect.severityContribution);
          const isSelected = selectedDefectIndex === idx;

          return (
            <g
              key={defect.id ?? `${defect.defectClass}-${idx}`}
              className="pointer-events-auto cursor-pointer"
              onClick={() => onSelectDefect?.(isSelected ? null : idx)}
            >
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={color}
                fillOpacity={isSelected ? 0.24 : 0.12}
                stroke={color}
                strokeWidth={isSelected ? 6 : 3.5}
              />
              <rect
                x={x}
                y={Math.max(0, y - 34)}
                width={Math.min(1000 - x, Math.max(195, defect.label.length * 10 + 95))}
                height={32}
                fill="#0F172A"
                fillOpacity={0.92}
              />
              <text
                x={x + 8}
                y={Math.max(22, y - 12)}
                fill="#FFFFFF"
                fontSize="21"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                #{idx + 1} {defect.label.split(' ')[0]} · {(defect.confidence * 100).toFixed(0)}%
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
