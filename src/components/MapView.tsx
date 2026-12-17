import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, LocateFixed, MapPin, RefreshCw, Search } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  AppSettingsConfig,
  GeocodeResult,
  InspectionRecord,
  RepairStatus,
  UserProfile,
} from '../shared/types';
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
  const searchMarkerRef = useRef<L.Marker | null>(null);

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

  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<GeocodeResult[]>([]);
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  const [editAddressLabel, setEditAddressLabel] = useState('');
  const [editMunicipality, setEditMunicipality] = useState('');
  const [savingLocationMeta, setSavingLocationMeta] = useState(false);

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

  useEffect(() => {
    if (selectedIncident) {
      setEditAddressLabel(selectedIncident.location.addressLabel || '');
      setEditMunicipality(selectedIncident.location.municipality || '');
    }
  }, [selectedIncident]);

  function focusMapPin(lat: number, lng: number, label: string, zoom = 14) {
    const map = mapRef.current;
    if (!map) return;
    if (searchMarkerRef.current) {
      searchMarkerRef.current.remove();
      searchMarkerRef.current = null;
    }
    const pinIcon = L.divIcon({
      className: 'roadguard-search-pin',
      html: `<div style="width:24px;height:24px;border-radius:9999px;background:#0F172A;border:2px solid #FFFFFF;color:#FFFFFF;font-weight:700;font-size:11px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(15,23,42,0.4);">★</div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });
    const popupEl = document.createElement('div');
    popupEl.style.fontSize = '12px';
    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.textContent = label;
    const coords = document.createElement('div');
    coords.style.fontFamily = 'monospace';
    coords.style.color = '#475569';
    coords.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    popupEl.appendChild(title);
    popupEl.appendChild(coords);

    const marker = L.marker([lat, lng], { icon: pinIcon }).addTo(map);
    marker.bindPopup(popupEl).openPopup();
    searchMarkerRef.current = marker;
    map.setView([lat, lng], zoom, { animate: true });
  }

  async function assignLocationToInspection(
    inspectionId: string,
    coords: {
      latitude: number;
      longitude: number;
      addressLabel?: string;
      municipality?: string;
      coordinateSource: 'map_picker' | 'manual_entry';
    }
  ) {
    const res = await apiRequest<{ inspection: InspectionRecord }>(`/api/inspections/${inspectionId}`, {
      method: 'PATCH',
      body: coords,
    });
    const nameDesc = coords.addressLabel
      ? `${coords.addressLabel}${coords.municipality ? `, ${coords.municipality}` : ''}`
      : `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`;
    setNotice(`Assigned location "${nameDesc}" (${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}) and fetched weather context.`);
    setPickingForId(null);
    setSelectedIncident(res.inspection);
    await loadMapData();
  }

  async function handleSearchPlace() {
    const q = placeQuery.trim();
    if (q.length < 2) {
      setError('Enter at least 2 characters to search a city, road, or landmark name.');
      return;
    }
    setSearchingPlace(true);
    setError(null);
    try {
      const res = await apiRequest<{ results: GeocodeResult[]; unavailableReason?: string }>(
        `/api/geocode/search?q=${encodeURIComponent(q)}`
      );
      setPlaceResults(res.results);
      if (res.results.length === 0) {
        setError(res.unavailableReason || `No location matches found for "${q}".`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Location search failed.');
    } finally {
      setSearchingPlace(false);
    }
  }

  async function handleSelectPlaceResult(item: GeocodeResult) {
    setPlaceResults([]);
    setPlaceQuery(item.displayName);
    setError(null);
    focusMapPin(item.latitude, item.longitude, item.addressLabel || item.displayName, 14);

    if (pickingForId && user.role !== 'Viewer') {
      try {
        await assignLocationToInspection(pickingForId, {
          latitude: item.latitude,
          longitude: item.longitude,
          addressLabel: item.addressLabel || item.displayName.split(',')[0] || '',
          municipality: item.municipality,
          coordinateSource: 'manual_entry',
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to assign searched location.');
      }
    } else {
      setNotice(
        `Centered map on ${item.addressLabel || item.displayName} (${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}).`
      );
    }
  }

  function handleLocateMyGps() {
    if (!('geolocation' in navigator)) {
      setError('Browser geolocation is not supported on this device.');
      return;
    }
    setLocatingGps(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        let resolvedLabel = 'Current GPS Location';
        let resolvedMunicipality = '';
        try {
          const rev = await apiRequest<{ location: GeocodeResult | null }>(
            `/api/geocode/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`
          );
          if (rev.location) {
            resolvedLabel = rev.location.addressLabel || rev.location.displayName;
            resolvedMunicipality = rev.location.municipality;
          }
        } catch {
          // keep fallback label
        } finally {
          setLocatingGps(false);
        }

        focusMapPin(lat, lng, resolvedLabel, 15);
        if (pickingForId && user.role !== 'Viewer') {
          try {
            await assignLocationToInspection(pickingForId, {
              latitude: lat,
              longitude: lng,
              addressLabel: resolvedLabel,
              municipality: resolvedMunicipality,
              coordinateSource: 'manual_entry',
            });
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to assign GPS location.');
          }
        } else {
          setNotice(
            `GPS located: ${resolvedLabel}${resolvedMunicipality ? `, ${resolvedMunicipality}` : ''} (${lat.toFixed(5)}, ${lng.toFixed(5)}).`
          );
        }
      },
      (geoErr) => {
        setLocatingGps(false);
        setError(geoErr.message || 'Unable to read current GPS location.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function handleSaveSelectedLocationNames() {
    if (!selectedIncident || user.role === 'Viewer') return;
    setSavingLocationMeta(true);
    setError(null);
    try {
      const res = await apiRequest<{ inspection: InspectionRecord }>(`/api/inspections/${selectedIncident.id}`, {
        method: 'PATCH',
        body: {
          addressLabel: editAddressLabel,
          municipality: editMunicipality,
        },
      });
      setSelectedIncident(res.inspection);
      setNotice('Updated location name and municipality.');
      await loadMapData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update location name.');
    } finally {
      setSavingLocationMeta(false);
    }
  }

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
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      try {
        let addressLabel = '';
        let municipality = '';
        try {
          const rev = await apiRequest<{ location: GeocodeResult | null }>(
            `/api/geocode/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`
          );
          if (rev.location) {
            addressLabel = rev.location.addressLabel;
            municipality = rev.location.municipality;
          }
        } catch {
          // proceed with coordinates even if reverse geocoding is offline
        }
        await assignLocationToInspection(pickingForId, {
          latitude: lat,
          longitude: lng,
          addressLabel: addressLabel || undefined,
          municipality: municipality || undefined,
          coordinateSource: 'map_picker',
        });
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

      if (item.location.addressLabel || item.location.municipality) {
        const addrEl = document.createElement('div');
        addrEl.style.color = '#64748B';
        addrEl.style.marginTop = '2px';
        addrEl.textContent = [item.location.addressLabel, item.location.municipality].filter(Boolean).join(', ');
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
          <button
            type="button"
            disabled={locatingGps}
            onClick={handleLocateMyGps}
            className="h-9 px-3 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            {locatingGps ? 'Locating...' : 'My GPS'}
          </button>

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

      {/* Place Name Search Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 relative">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <input
              type="text"
              aria-label="Search place, road, or city name"
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSearchPlace();
                }
              }}
              placeholder="Search location by name (e.g. Vijayawada, MG Road, Market St) to jump map or assign GPS..."
              className="w-full h-9 pl-3 pr-8 text-xs bg-white border border-slate-300 rounded-lg"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
          </div>
          <button
            type="button"
            disabled={searchingPlace}
            onClick={() => void handleSearchPlace()}
            className="h-9 px-3.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
          >
            {searchingPlace ? 'Searching...' : 'Search Place'}
          </button>
        </div>

        {placeResults.length > 0 && (
          <div className="mt-2 border border-slate-200 rounded-lg bg-white divide-y divide-slate-100 max-h-52 overflow-y-auto">
            {placeResults.map((item, idx) => (
              <button
                key={`${item.latitude}-${item.longitude}-${idx}`}
                type="button"
                onClick={() => void handleSelectPlaceResult(item)}
                className="w-full text-left px-3 py-2 hover:bg-orange-50 text-xs flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{item.displayName}</div>
                  <div className="text-[11px] text-slate-500">
                    {[item.addressLabel, item.municipality].filter(Boolean).join(' · ') || 'Location match'}
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-600 shrink-0">
                  {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
                </span>
              </button>
            ))}
          </div>
        )}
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
                    {[selectedIncident.location.addressLabel, selectedIncident.location.municipality]
                      .filter(Boolean)
                      .join(', ') || 'No street label'}{' '}
                    · {selectedIncident.isSynthetic ? 'Synthetic Test Record' : 'Live Inspection'}
                  </div>
                </div>

                {user.role !== 'Viewer' && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                    <div className="text-[11px] font-semibold text-slate-700">Location Name & Municipality</div>
                    <input
                      type="text"
                      value={editAddressLabel}
                      onChange={(e) => setEditAddressLabel(e.target.value)}
                      placeholder="Street / Landmark Name"
                      className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={editMunicipality}
                        onChange={(e) => setEditMunicipality(e.target.value)}
                        placeholder="City / Municipality"
                        className="flex-1 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded"
                      />
                      <button
                        type="button"
                        disabled={savingLocationMeta}
                        onClick={() => void handleSaveSelectedLocationNames()}
                        className="h-8 px-2.5 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded cursor-pointer whitespace-nowrap"
                      >
                        {savingLocationMeta ? 'Saving...' : 'Save Name'}
                      </button>
                    </div>
                  </div>
                )}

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
