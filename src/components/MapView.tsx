import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, MapPin, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AppSettingsConfig, InspectionRecord, RepairStatus, SeverityLevel, UserProfile } from '../shared/types';
import { SeverityText, StatusText, formatShortDate } from './SeverityLabel';

interface MapViewProps {
  user: UserProfile;
  settings: AppSettingsConfig;
  onSelectInspection?: (inspectionId: string) => void;
}

export function MapView({ user, settings }: MapViewProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [incidents, setIncidents] = useState<InspectionRecord[]>([]);
  const [unmappedInspections, setUnmappedInspections] = useState<InspectionRecord[]>([]);
  const [unmappedCount, setUnmappedCount] = useState(0);
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedIncident, setSelectedIncident] = useState<InspectionRecord | null>(null);
  const [pickingForId, setPickingForId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadMapData() {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (severityFilter !== 'all') qs.set('severity', severityFilter);
      if (statusFilter !== 'all') qs.set('status', statusFilter);

      const [mapRes, allRes] = await Promise.all([
        apiRequest<{ incidents: InspectionRecord[]; unmappedCount: number }>(`/api/map/incidents?${qs.toString()}`),
        apiRequest<{ inspections: InspectionRecord[] }>('/api/inspections?pageSize=50'),
      ]);
      setIncidents(mapRes.incidents);
      setUnmappedCount(mapRes.unmappedCount);
      setUnmappedInspections(
        allRes.inspections.filter((i) => i.location.latitude === null || i.location.longitude === null)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load GIS map records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMapData();
  }, [severityFilter, statusFilter]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [settings.mapDefaults.centerLat, settings.mapDefaults.centerLng],
      zoom: settings.mapDefaults.zoom,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    markersLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Handle manual map click geocoding when an unmapped inspection is selected for pin placement
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = async (e: L.LeafletMouseEvent) => {
      if (!pickingForId || user.role === 'Viewer') return;
      const { lat, lng } = e.latlng;
      try {
        await apiRequest(`/api/inspections/${pickingForId}`, {
          method: 'PATCH',
          body: {
            latitude: Number(lat.toFixed(6)),
            longitude: Number(lng.toFixed(6)),
          },
        });
        setNotice(`Assigned manual coordinates (${lat.toFixed(5)}, ${lng.toFixed(5)}) and fetched weather context.`);
        setPickingForId(null);
        await loadMapData();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save coordinates.');
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [pickingForId, user.role]);

  // Render markers when incidents change
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const bounds: L.LatLngExpression[] = [];

    for (const item of incidents) {
      if (item.location.latitude === null || item.location.longitude === null) continue;
      const lat = item.location.latitude;
      const lng = item.location.longitude;
      bounds.push([lat, lng]);

      const fillColor =
        item.severity === 'High' ? '#DC2626' : item.severity === 'Medium' ? '#D97706' : '#16A34A';
      const letter = item.severity === 'High' ? 'H' : item.severity === 'Medium' ? 'M' : 'L';

      const icon = L.divIcon({
        className: 'roadguard-marker',
        html: `<div style="width:28px;height:28px;border-radius:6px;background:${fillColor};border:2px solid #FFFFFF;color:#FFFFFF;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(15,23,42,0.35);">${letter}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const marker = L.marker([lat, lng], { icon }).addTo(layer);

      // Build popup safely using DOM nodes (zero raw HTML string injection of untrusted data!)
      const popupRoot = document.createElement('div');
      popupRoot.style.minWidth = '210px';
      popupRoot.style.fontSize = '12px';

      const titleEl = document.createElement('div');
      titleEl.style.fontWeight = '700';
      titleEl.style.color = '#0F172A';
      titleEl.textContent = item.roadSegmentName || item.originalFilename;
      popupRoot.appendChild(titleEl);

      const metaEl = document.createElement('div');
      metaEl.style.color = '#475569';
      metaEl.style.marginTop = '4px';
      metaEl.textContent = `${item.severity} Risk (${item.severityScore.toFixed(1)}) · ${item.defectCount} defect(s)`;
      popupRoot.appendChild(metaEl);

      const statusEl = document.createElement('div');
      statusEl.style.color = '#64748B';
      statusEl.style.marginTop = '2px';
      statusEl.textContent = `Status: ${item.repairStatus} · ${formatShortDate(item.inspectedAt)}`;
      popupRoot.appendChild(statusEl);

      if (item.location.addressLabel) {
        const addrEl = document.createElement('div');
        addrEl.style.color = '#64748B';
        addrEl.style.marginTop = '2px';
        addrEl.textContent = item.location.addressLabel;
        popupRoot.appendChild(addrEl);
      }

      if (item.isSynthetic) {
        const synEl = document.createElement('div');
        synEl.style.color = '#B45309';
        synEl.style.marginTop = '4px';
        synEl.style.fontWeight = '600';
        synEl.textContent = 'Synthetic Test Record';
        popupRoot.appendChild(synEl);
      }

      marker.bindPopup(popupRoot);
      marker.on('click', () => setSelectedIncident(item));
    }

    if (bounds.length > 0) {
      map.fitBounds(bounds as L.LatLngBoundsExpression, { padding: [40, 40], maxZoom: 14 });
    }
  }, [incidents]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">GIS Road Defect Map</h1>
          <p className="text-xs text-slate-500 mt-1">
            Interactive OpenStreetMap layer plotting only verified, EXIF-tagged, or manually entered inspection
            coordinates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Severities</option>
            <option value="High">High Risk</option>
            <option value="Medium">Medium Risk</option>
            <option value="Low">Low Risk</option>
          </select>

          <select
            aria-label="Filter by repair status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg"
          >
            <option value="all">All Repair Statuses</option>
            {(['Open', 'Under Review', 'Assigned', 'In Progress', 'Resolved'] as RepairStatus[]).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadMapData()}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">{notice}</div>
      )}

      {pickingForId && (
        <div className="p-3.5 rounded-lg bg-orange-50 border border-orange-300 text-xs text-orange-950 flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 font-medium">
            <Crosshair className="w-4 h-4 text-orange-600 shrink-0" />
            Click anywhere on the map to place verified manual coordinates for the selected unmapped inspection.
          </span>
          <button
            type="button"
            onClick={() => setPickingForId(null)}
            className="font-semibold text-orange-800 hover:underline cursor-pointer whitespace-nowrap"
          >
            Cancel Placement
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Map Viewport */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {loading ? 'Loading markers...' : `${incidents.length} geocoded inspection(s) plotted`}
            </span>
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-xs bg-red-600 text-white text-[10px] font-bold inline-flex items-center justify-center">H</span>
                High
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-xs bg-amber-600 text-white text-[10px] font-bold inline-flex items-center justify-center">M</span>
                Medium
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-xs bg-emerald-600 text-white text-[10px] font-bold inline-flex items-center justify-center">L</span>
                Low
              </span>
            </div>
          </div>

          <div
            ref={mapContainerRef}
            className={`w-full h-[520px] ${pickingForId ? 'cursor-crosshair' : ''}`}
            aria-label="Interactive OpenStreetMap showing road damage locations"
          />
        </div>

        {/* Right Panel: Selected Marker Details + Unmapped Queue */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="font-display text-sm font-bold text-slate-900">Selected Inspection Detail</h2>
            {!selectedIncident ? (
              <p className="text-xs text-slate-500 mt-3 leading-relaxed">
                Click any map marker to inspect defect counts, severity scores, coordinate provenance, repair status,
                and contextual weather.
              </p>
            ) : (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-900 text-sm">
                    {selectedIncident.roadSegmentName || selectedIncident.originalFilename}
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {selectedIncident.location.addressLabel || 'No street label'} ·{' '}
                    {selectedIncident.isSynthetic ? 'Synthetic Test Record' : 'Live Inspection'}
                  </div>
                </div>

                <div className="flex items-center justify-between py-2 border-y border-slate-100">
                  <SeverityText severity={selectedIncident.severity} score={selectedIncident.severityScore} />
                  <StatusText status={selectedIncident.repairStatus} />
                </div>

                <dl className="grid grid-cols-2 gap-y-2 text-xs">
                  <dt className="text-slate-500">Coordinates</dt>
                  <dd className="font-mono tabular-nums text-right text-slate-800">
                    {selectedIncident.location.latitude?.toFixed(5)}, {selectedIncident.location.longitude?.toFixed(5)}
                  </dd>
                  <dt className="text-slate-500">GPS Source</dt>
                  <dd className="text-right text-slate-800">{selectedIncident.location.coordinateSource}</dd>
                  <dt className="text-slate-500">Defect Count</dt>
                  <dd className="font-mono tabular-nums text-right text-slate-800">{selectedIncident.defectCount}</dd>
                  <dt className="text-slate-500">Avg Confidence</dt>
                  <dd className="font-mono tabular-nums text-right text-slate-800">
                    {(selectedIncident.avgConfidence * 100).toFixed(1)}%
                  </dd>
                  <dt className="text-slate-500">Inspected</dt>
                  <dd className="font-mono tabular-nums text-right text-slate-800">
                    {formatShortDate(selectedIncident.inspectedAt)}
                  </dd>
                </dl>

                {selectedIncident.weatherContext && (
                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                    <div className="font-semibold text-slate-800">Weather Context ({selectedIncident.weatherContext.source})</div>
                    <div className="font-mono mt-0.5">
                      {selectedIncident.weatherContext.temperatureC ?? 'N/A'}°C ·{' '}
                      {selectedIncident.weatherContext.conditionSummary}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-900">Unmapped Inspections</h2>
              <span className="font-mono tabular-nums text-xs text-slate-500">{unmappedCount}</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Inspections saved without GPS coordinates are never fabricated on the map.
            </p>

            {unmappedInspections.length === 0 ? (
              <p className="text-xs text-slate-400 mt-4">All recorded inspections currently have coordinates.</p>
            ) : (
              <div className="mt-3 space-y-2 max-h-60 overflow-y-auto">
                {unmappedInspections.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 border border-slate-200 rounded-md flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 truncate">{item.originalFilename}</div>
                      <div className="text-[11px] text-slate-500">
                        <SeverityText severity={item.severity} />
                      </div>
                    </div>
                    {user.role !== 'Viewer' && (
                      <button
                        type="button"
                        onClick={() => setPickingForId(item.id)}
                        className="px-2.5 py-1 text-[11px] font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 rounded cursor-pointer whitespace-nowrap flex items-center gap-1"
                      >
                        <MapPin className="w-3 h-3" />
                        Pin on Map
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
