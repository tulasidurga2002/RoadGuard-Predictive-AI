import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Plus, RefreshCw, TrendingUp } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { PredictionAssessment, UserProfile } from '../shared/types';
import { SeverityText } from './SeverityLabel';

interface PredictiveViewProps {
  user: UserProfile;
  onNavigate: (tab: string) => void;
}

export function PredictiveView({ user, onNavigate }: PredictiveViewProps) {
  const [predictions, setPredictions] = useState<PredictionAssessment[]>([]);
  const [thresholds, setThresholds] = useState<{
    minHistoricalInspections: number;
    minObservationSpanDays: number;
  }>({ minHistoricalInspections: 3, minObservationSpanDays: 7 });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showAddSeg, setShowAddSeg] = useState(false);
  const [segCode, setSegCode] = useState('');
  const [segName, setSegName] = useState('');
  const [segCorridor, setSegCorridor] = useState('');
  const [segSurface, setSegSurface] = useState<'Asphalt' | 'Concrete' | 'Composite' | 'ChipSeal'>('Asphalt');
  const [segAadt, setSegAadt] = useState('14000');
  const [segDrainage, setSegDrainage] = useState<'Good' | 'Fair' | 'Poor'>('Fair');
  const [segResurfaced, setSegResurfaced] = useState('2018');

  async function loadPredictions() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        predictions: PredictionAssessment[];
        thresholds: { minHistoricalInspections: number; minObservationSpanDays: number };
      }>('/api/predictions');
      setPredictions(res.predictions);
      setThresholds(res.thresholds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to compute predictive assessments.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPredictions();
  }, []);

  async function handleAddSegment(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/segments', {
        method: 'POST',
        body: {
          segmentCode: segCode,
          name: segName,
          corridor: segCorridor,
          surfaceType: segSurface,
          aadt: Number(segAadt) || 8500,
          drainageQuality: segDrainage,
          lastResurfacedYear: segResurfaced ? Number(segResurfaced) : null,
        },
      });
      setShowAddSeg(false);
      setSegCode('');
      setSegName('');
      setSegCorridor('');
      await loadPredictions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add road segment.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Predictive Maintenance & Risk Triage</h1>
          <p className="text-xs text-slate-500 mt-1">
            Evaluates longitudinal inspection trends when &ge; {thresholds.minHistoricalInspections} observations span
            &ge; {thresholds.minObservationSpanDays} days; otherwise displays an explainable provisional risk assessment.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadPredictions()}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Recalculate
          </button>
          {user.role !== 'Viewer' && (
            <button
              type="button"
              onClick={() => setShowAddSeg((v) => !v)}
              className="h-9 px-4 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Road Segment
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* Scientific Honesty Disclosure */}
      <div className="p-4 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-slate-900">Methodology & Validation Scope: </span>
          Baseline 90-day risk projections combine ordinary least squares severity progression with traffic (AADT) and
          drainage modifiers. They are decision-support triage estimates, not scientifically validated multi-year
          pavement performance models. See <code className="font-mono">flask_backend/ml_pipeline/</code> for the
          reproducible scikit-learn cross-validation training harness.
        </div>
      </div>

      {showAddSeg && (
        <form onSubmit={handleAddSegment} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="font-display text-sm font-bold text-slate-900">Register New Road Segment</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Segment Code</label>
              <input
                required
                value={segCode}
                onChange={(e) => setSegCode(e.target.value)}
                placeholder="COR-510"
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Segment Name</label>
              <input
                required
                value={segName}
                onChange={(e) => setSegName(e.target.value)}
                placeholder="Mission Blvd Southbound"
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Corridor</label>
              <input
                required
                value={segCorridor}
                onChange={(e) => setSegCorridor(e.target.value)}
                placeholder="Arterial Corridor 5"
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Surface Type</label>
              <select
                value={segSurface}
                onChange={(e) => setSegSurface(e.target.value as 'Asphalt' | 'Concrete' | 'Composite' | 'ChipSeal')}
                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Asphalt">Asphalt</option>
                <option value="Concrete">Concrete</option>
                <option value="Composite">Composite</option>
                <option value="ChipSeal">ChipSeal</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Traffic Exposure (AADT)</label>
              <input
                type="number"
                min={0}
                value={segAadt}
                onChange={(e) => setSegAadt(e.target.value)}
                className="w-full h-9 px-3 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Drainage & Resurface Year</label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={segDrainage}
                  onChange={(e) => setSegDrainage(e.target.value as 'Good' | 'Fair' | 'Poor')}
                  className="h-9 px-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Good">Good</option>
                  <option value="Fair">Fair</option>
                  <option value="Poor">Poor</option>
                </select>
                <input
                  type="number"
                  min={1960}
                  max={2030}
                  value={segResurfaced}
                  onChange={(e) => setSegResurfaced(e.target.value)}
                  placeholder="2018"
                  className="h-9 px-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddSeg(false)}
              className="h-9 px-3 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-9 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Save Road Segment
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-32 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : predictions.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
          <TrendingUp className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="font-display text-base font-bold text-slate-900">No road segments registered yet</h2>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Create a road segment above or load the clearly labelled synthetic test dataset from the Dashboard to
            evaluate longitudinal deterioration forecasting versus insufficient-data provisional triage.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="mt-4 h-9 px-4 text-xs font-semibold text-white bg-slate-900 rounded-lg cursor-pointer"
          >
            Go to Dashboard
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {predictions.map((pred) => {
            const isExpanded = expandedId === pred.roadSegmentId;
            return (
              <div key={pred.roadSegmentId} className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-500 font-mono">
                      {pred.segmentCode} · {pred.corridor} · {pred.surfaceType} · AADT {pred.aadt.toLocaleString()}
                      {pred.isSynthetic ? ' · Synthetic' : ''}
                    </div>
                    <h2 className="font-display text-base font-bold text-slate-900 mt-1">{pred.segmentName}</h2>
                    <div className="text-xs text-slate-600 mt-1">
                      Observations:{' '}
                      <strong className="font-mono tabular-nums">{pred.historicalInspectionCount}</strong> across{' '}
                      <strong className="font-mono tabular-nums">{pred.observationSpanDays}</strong> days ·{' '}
                      {pred.recommendedActionWindow}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-6">
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500">Current Risk</div>
                      <div className="font-mono tabular-nums text-lg font-bold text-slate-900">
                        {pred.currentRiskScore.toFixed(1)} / 100
                      </div>
                      <SeverityText severity={pred.provisionalRiskTier} />
                    </div>

                    <div className="text-right min-w-[165px]">
                      <div className="text-[11px] text-slate-500">90-Day Deterioration Forecast</div>
                      {pred.status === 'model_forecast' && pred.projected90dRisk !== null ? (
                        <>
                          <div className="font-mono tabular-nums text-lg font-bold text-orange-700">
                            {pred.projected90dRisk.toFixed(1)} / 100
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500">
                            {pred.deteriorationRatePer30d !== null && pred.deteriorationRatePer30d >= 0 ? '+' : ''}
                            {pred.deteriorationRatePer30d} pts / 30d
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-xs font-bold text-amber-800 mt-1">Insufficient data for prediction</div>
                          <div className="text-[11px] text-slate-500">Provisional risk triage active</div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 max-w-3xl">{pred.disclaimer}</span>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : pred.roadSegmentId)}
                    className="text-orange-700 font-semibold hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {isExpanded ? 'Hide Factor Breakdown' : 'Inspect Factor Breakdown'}
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-4 overflow-x-auto border-t border-slate-100 pt-3">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-4 font-semibold">Factor</th>
                          <th className="py-2 pr-4 font-semibold">Observed Value</th>
                          <th className="py-2 pr-4 font-semibold text-right">Weight</th>
                          <th className="py-2 pr-4 font-semibold text-right">Contribution</th>
                          <th className="py-2 font-semibold">Explanation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pred.factors.map((f) => (
                          <tr key={f.factor}>
                            <td className="py-2 pr-4 font-semibold text-slate-900">{f.factor}</td>
                            <td className="py-2 pr-4 font-mono tabular-nums text-slate-700">{f.rawValue}</td>
                            <td className="py-2 pr-4 font-mono tabular-nums text-right text-slate-500">
                              {f.weight > 0 ? `${f.weight}%` : 'Context'}
                            </td>
                            <td className="py-2 pr-4 font-mono tabular-nums text-right font-semibold text-slate-900">
                              {f.weight > 0 ? `${f.points.toFixed(1)} pts` : '—'}
                            </td>
                            <td className="py-2 text-slate-600">{f.explanation}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
