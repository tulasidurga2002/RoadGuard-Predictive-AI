import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CloudRain,
  Film,
  LocateFixed,
  MapPin,
  Plus,
  Search,
  Upload,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  AppSettingsConfig,
  DetectedDefect,
  FrameSampleResult,
  GeocodeResult,
  InspectionRecord,
  PriorityFactor,
  RoadSegment,
  SeverityLevel,
  UserProfile,
  WeatherContext,
} from '../shared/types';
import { BoundingBoxViewer } from './BoundingBoxViewer';
import { SeverityText } from './SeverityLabel';

interface InspectViewProps {
  user: UserProfile;
  settings: AppSettingsConfig;
  onInspectionSaved: () => void;
  onNavigate: (tab: string) => void;
}

const SAMPLE_PHOTOS = [
  {
    key: 'pothole',
    label: 'Urban Asphalt Pothole',
    description: 'Deep jagged cavity exposing aggregate base',
    url: '/src/assets/images/sample_pothole_asphalt_1796548015624.jpg',
  },
  {
    key: 'alligator',
    label: 'Alligator Fatigue Cracking',
    description: 'Interconnected arterial wheel-path cracking',
    url: '/src/assets/images/sample_alligator_cracks_1796548014359.jpg',
  },
  {
    key: 'minor_crack',
    label: 'Minor Longitudinal Seam Crack',
    description: 'Narrow hairline crack along suburban lane',
    url: '/src/assets/images/sample_minor_crack_1796548015276.jpg',
  },
] as const;

interface ImageAnalysisResponse {
  detectionMode: string;
  modelVersion: string;
  roadSurfaceSummary: string;
  demoNotice: string | null;
  humanVerificationNotice: string;
  defects: DetectedDefect[];
  rawDefectCount: number;
  filteredOutCount: number;
  avgConfidence: number;
  severity: SeverityLevel;
  severityScore: number;
  severityRationale: string;
  riskScore: number;
  priorityFactors: PriorityFactor[];
  weatherContext: WeatherContext | null;
  savedInspection: InspectionRecord | null;
}

export function InspectView({ user, settings, onInspectionSaved, onNavigate }: InspectViewProps) {
  const [mode, setMode] = useState<'image' | 'video'>('image');
  const [segments, setSegments] = useState<RoadSegment[]>([]);
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [addressLabel, setAddressLabel] = useState('');
  const [municipality, setMunicipality] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');

  // Image inspection state
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [selectedSampleKey, setSelectedSampleKey] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imageResult, setImageResult] = useState<ImageAnalysisResponse | null>(null);
  const [selectedDefectIdx, setSelectedDefectIdx] = useState<number | null>(null);

  // Video inspection state
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);
  const [videoProgressPct, setVideoProgressPct] = useState(0);
  const [videoResult, setVideoResult] = useState<{
    inspection: InspectionRecord;
    frameResults: FrameSampleResult[];
    demoNotice: string | null;
    humanVerificationNotice: string;
    priorityFactors: PriorityFactor[];
    severityRationale: string;
  } | null>(null);

  // Weather preview & location search state
  const [weatherPreview, setWeatherPreview] = useState<WeatherContext | null>(null);
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [locationQuery, setLocationQuery] = useState('');
  const [locationResults, setLocationResults] = useState<GeocodeResult[]>([]);
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);

  // Quick road segment modal
  const [showNewSegment, setShowNewSegment] = useState(false);
  const [newSegCode, setNewSegCode] = useState('');
  const [newSegName, setNewSegName] = useState('');
  const [newSegCorridor, setNewSegCorridor] = useState('');
  const [newSegAadt, setNewSegAadt] = useState('12000');
  const [newSegDrainage, setNewSegDrainage] = useState<'Good' | 'Fair' | 'Poor'>('Fair');

  // Work order creation confirmation
  const [creatingWo, setCreatingWo] = useState(false);
  const [woMessage, setWoMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiRequest<{ segments: RoadSegment[] }>('/api/segments')
      .then((res) => setSegments(res.segments))
      .catch(() => {});
  }, []);

  // Revoke object URLs when changing uploaded preview
  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  if (user.role === 'Viewer') {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-2xl">
        <h1 className="font-display text-xl font-bold text-slate-900">Read-Only Access</h1>
        <p className="text-sm text-slate-600 mt-2">
          Your account has the <strong>Viewer</strong> role. Uploading road media and running new computer vision
          inspections requires <strong>Inspector</strong> or <strong>Admin</strong> permissions.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('history')}
          className="mt-5 h-10 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
        >
          Browse Saved Inspections
        </button>
      </div>
    );
  }

  function handleImageSelect(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setImageResult(null);
    setWoMessage(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setError('Unsupported file format. Please upload a JPG, JPEG, PNG, or WebP road image.');
      return;
    }
    const maxBytes = settings.detection.maxImageSizeMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(`Image is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Max allowed is ${settings.detection.maxImageSizeMb} MB.`);
      return;
    }

    const url = URL.createObjectURL(file);
    setSelectedSampleKey(null);
    setImageFile(file);
    setPreviewUrl(url);

    const img = new Image();
    img.onload = () => setImageDims({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = url;
  }

  function handleSelectSample(sample: (typeof SAMPLE_PHOTOS)[number]) {
    setError(null);
    setImageResult(null);
    setWoMessage(null);
    setImageFile(null);
    setSelectedSampleKey(sample.key);
    setPreviewUrl(sample.url);
    setImageDims({ w: 1280, h: 960 });
  }

  async function handleFetchWeather() {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!latitude || !longitude || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      setError('Enter valid numeric latitude and longitude to fetch contextual weather from Open-Meteo.');
      return;
    }
    setLoadingWeather(true);
    setError(null);
    try {
      const res = await apiRequest<{ weather: WeatherContext }>(
        `/api/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`
      );
      setWeatherPreview(res.weather);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch Open-Meteo weather context.');
    } finally {
      setLoadingWeather(false);
    }
  }

  async function handleSearchLocationName() {
    const q = locationQuery.trim();
    if (q.length < 2) {
      setError('Enter at least 2 characters to search a road, street, or city name.');
      return;
    }
    setSearchingLocation(true);
    setError(null);
    try {
      const res = await apiRequest<{ results: GeocodeResult[]; unavailableReason?: string }>(
        `/api/geocode/search?q=${encodeURIComponent(q)}`
      );
      setLocationResults(res.results);
      if (res.results.length === 0) {
        setError(res.unavailableReason || `No GPS matches found for "${q}". Try adding a city or state.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Location lookup failed.');
    } finally {
      setSearchingLocation(false);
    }
  }

  async function handleSelectGeocodeResult(item: GeocodeResult) {
    setLatitude(String(item.latitude));
    setLongitude(String(item.longitude));
    setAddressLabel(item.addressLabel || item.displayName.split(',')[0] || '');
    setMunicipality(item.municipality);
    setLocationResults([]);
    setLocationQuery(item.displayName);
    setError(null);
    try {
      const res = await apiRequest<{ weather: WeatherContext }>(
        `/api/weather?lat=${encodeURIComponent(item.latitude)}&lon=${encodeURIComponent(item.longitude)}`
      );
      setWeatherPreview(res.weather);
    } catch {
      // weather is contextual; ignore background fetch failure
    }
  }

  function handleUseMyGps() {
    if (!('geolocation' in navigator)) {
      setError('Browser geolocation is not supported on this device.');
      return;
    }
    setDetectingGps(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setLatitude(String(lat));
        setLongitude(String(lng));
        try {
          const [revRes, wxRes] = await Promise.allSettled([
            apiRequest<{ location: GeocodeResult | null }>(
              `/api/geocode/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`
            ),
            apiRequest<{ weather: WeatherContext }>(
              `/api/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`
            ),
          ]);
          if (revRes.status === 'fulfilled' && revRes.value.location) {
            if (revRes.value.location.addressLabel) setAddressLabel(revRes.value.location.addressLabel);
            if (revRes.value.location.municipality) setMunicipality(revRes.value.location.municipality);
          }
          if (wxRes.status === 'fulfilled') {
            setWeatherPreview(wxRes.value.weather);
          }
        } finally {
          setDetectingGps(false);
        }
      },
      (geoErr) => {
        setDetectingGps(false);
        setError(geoErr.message || 'Unable to read current GPS location from browser.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function runImageInspection(saveInspection: boolean) {
    if (!imageFile && !selectedSampleKey) {
      setError('Please upload a road image or pick one of the local sample inspection photos first.');
      return;
    }

    if ((latitude && !longitude) || (!latitude && longitude)) {
      setError('Provide both latitude and longitude, or leave both blank if GPS metadata is unavailable.');
      return;
    }

    setAnalyzing(true);
    setError(null);
    setWoMessage(null);
    setProgressMsg(saveInspection ? 'Validating image, running CV detection, and saving to database...' : 'Validating image and running road-damage computer vision detection...');

    try {
      const formData = new FormData();
      if (imageFile) {
        formData.append('file', imageFile);
      } else if (selectedSampleKey) {
        formData.append('sampleAsset', selectedSampleKey);
      }
      if (selectedSegmentId) formData.append('roadSegmentId', selectedSegmentId);
      if (latitude && longitude) {
        formData.append('latitude', latitude);
        formData.append('longitude', longitude);
        formData.append('coordinateSource', 'manual_entry');
      }
      if (addressLabel) formData.append('addressLabel', addressLabel);
      if (municipality) formData.append('municipality', municipality);
      if (reviewerNotes) formData.append('reviewerNotes', reviewerNotes);
      if (imageDims) {
        formData.append('imageWidth', String(imageDims.w));
        formData.append('imageHeight', String(imageDims.h));
      }
      formData.append('saveInspection', saveInspection ? 'true' : 'false');

      const data = await apiRequest<ImageAnalysisResponse>('/api/inspections/analyze-image', {
        method: 'POST',
        formData,
      });

      setImageResult(data);
      if (data.weatherContext) setWeatherPreview(data.weatherContext);
      if (saveInspection && data.savedInspection) {
        onInspectionSaved();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image inspection failed.');
    } finally {
      setAnalyzing(false);
      setProgressMsg(null);
    }
  }

  function handleVideoSelect(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setVideoResult(null);
    setVideoDurationSec(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const allowed = ['video/mp4', 'video/webm', 'video/quicktime'];
    if (!allowed.includes(file.type)) {
      setError('Unsupported video format. Please select an MP4, WebM, or MOV video file.');
      return;
    }
    const maxBytes = settings.detection.maxVideoSizeMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(`Video exceeds the ${settings.detection.maxVideoSizeMb} MB limit.`);
      return;
    }

    setVideoFile(file);
    // Stream metadata only (preload="metadata") without loading entire video into memory
    const tempUrl = URL.createObjectURL(file);
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    vid.onloadedmetadata = () => {
      const dur = vid.duration;
      URL.revokeObjectURL(tempUrl);
      if (!Number.isFinite(dur) || dur <= 0) {
        setError('Could not read video duration metadata.');
        setVideoFile(null);
        return;
      }
      if (dur > settings.detection.maxVideoDurationSec) {
        setError(
          `Video duration (${dur.toFixed(1)}s) exceeds the configured ${settings.detection.maxVideoDurationSec}s limit.`
        );
        setVideoFile(null);
        return;
      }
      setVideoDurationSec(dur);
    };
    vid.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      setError('Browser could not decode this video container for frame sampling. Try MP4 (H.264) or WebM.');
      setVideoFile(null);
    };
    vid.src = tempUrl;
  }

  /**
   * Streams sampled keyframes via HTML5 <video> seek + canvas downscale so large videos
   * are never decoded completely into RAM at once, then submits sampled frames to the server CV endpoint.
   */
  async function runVideoInspection() {
    if (!videoFile || !videoDurationSec) {
      setError('Please choose a valid MP4, WebM, or MOV video first.');
      return;
    }

    setAnalyzing(true);
    setError(null);
    setVideoResult(null);
    setVideoProgressPct(5);
    setProgressMsg('Sampling keyframes sequentially from video stream...');

    const objectUrl = URL.createObjectURL(videoFile);
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = objectUrl;

      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve();
        video.onerror = () => reject(new Error('Failed to load video stream for keyframe sampling.'));
      });

      const interval = Math.max(1, settings.detection.videoSampleIntervalSec);
      const timestamps: number[] = [];
      const maxFrames = 6;
      for (let t = 0.5; t < videoDurationSec && timestamps.length < maxFrames; t += interval) {
        timestamps.push(Number(Math.min(videoDurationSec - 0.1, t).toFixed(2)));
      }
      if (timestamps.length === 0) timestamps.push(0);

      const canvas = document.createElement('canvas');
      const targetW = Math.min(960, video.videoWidth || 960);
      const scale = targetW / (video.videoWidth || 960);
      canvas.width = targetW;
      canvas.height = Math.max(240, Math.round((video.videoHeight || 540) * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to initialize canvas frame sampler.');

      const formData = new FormData();
      for (let i = 0; i < timestamps.length; i++) {
        const ts = timestamps[i];
        await new Promise<void>((resolve, reject) => {
          const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked);
            resolve();
          };
          video.addEventListener('seeked', onSeeked, { once: true });
          video.onerror = () => reject(new Error(`Seek failed at ${ts}s`));
          video.currentTime = ts;
        });

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Failed to encode sampled video keyframe.'))),
            'image/jpeg',
            0.84
          );
        });
        formData.append('frames', blob, `frame_${i + 1}.jpg`);
        setVideoProgressPct(Math.round(15 + ((i + 1) / timestamps.length) * 40));
      }

      formData.append('originalFilename', videoFile.name);
      formData.append('videoSizeBytes', String(videoFile.size));
      formData.append('videoDurationSec', String(videoDurationSec));
      formData.append('videoMimeType', videoFile.type);
      formData.append('timestampsJson', JSON.stringify(timestamps));
      if (selectedSegmentId) formData.append('roadSegmentId', selectedSegmentId);
      if (latitude && longitude) {
        formData.append('latitude', latitude);
        formData.append('longitude', longitude);
      }
      if (addressLabel) formData.append('addressLabel', addressLabel);
      if (municipality) formData.append('municipality', municipality);
      if (reviewerNotes) formData.append('reviewerNotes', reviewerNotes);

      setProgressMsg(`Running server-side CV detection across ${timestamps.length} sampled frames...`);
      setVideoProgressPct(70);

      const result = await apiRequest<{
        inspection: InspectionRecord;
        frameResults: FrameSampleResult[];
        demoNotice: string | null;
        humanVerificationNotice: string;
        priorityFactors: PriorityFactor[];
        severityRationale: string;
      }>('/api/inspections/analyze-video', {
        method: 'POST',
        formData,
      });

      setVideoProgressPct(100);
      setVideoResult(result);
      onInspectionSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video inspection failed.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      setAnalyzing(false);
      setProgressMsg(null);
    }
  }

  async function handleCreateQuickSegment(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ segment: RoadSegment }>('/api/segments', {
        method: 'POST',
        body: {
          segmentCode: newSegCode,
          name: newSegName,
          corridor: newSegCorridor,
          aadt: Number(newSegAadt) || 8500,
          drainageQuality: newSegDrainage,
        },
      });
      setSegments((prev) => [res.segment, ...prev]);
      setSelectedSegmentId(res.segment.id);
      setShowNewSegment(false);
      setNewSegCode('');
      setNewSegName('');
      setNewSegCorridor('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create road segment.');
    }
  }

  async function handleCreateWorkOrderFromInspection(inspection: InspectionRecord) {
    setCreatingWo(true);
    setError(null);
    setWoMessage(null);
    try {
      const res = await apiRequest<{ workOrder: { orderCode: string } }>('/api/work-orders', {
        method: 'POST',
        body: {
          inspectionId: inspection.id,
          roadSegmentId: inspection.roadSegmentId,
          title: `Road Repair — ${inspection.roadSegmentName || inspection.originalFilename}`,
          description: `Generated from inspection ${inspection.id.slice(0, 8)} (${inspection.defectCount} detected defects, severity score ${inspection.severityScore}/100). Verify on site before dispatch.`,
          severity: inspection.severity,
        },
      });
      setWoMessage(`Created maintenance work order ${res.workOrder.orderCode}.`);
      onInspectionSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create work order.');
    } finally {
      setCreatingWo(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Road Damage Inspection Studio</h1>
          <p className="text-xs text-slate-500 mt-1">
            Upload road imagery or dashcam footage for server-side computer vision localization, severity scoring, and
            contextual weather tagging.
          </p>
        </div>

        {/* Mode Switch */}
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'image'}
            onClick={() => {
              setMode('image');
              setError(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              mode === 'image' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            Image Inspection
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'video'}
            onClick={() => {
              setMode('video');
              setError(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              mode === 'video' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            Video Survey
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {(imageResult?.demoNotice || videoResult?.demoNotice) && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950">
          <div className="font-semibold mb-1">Demo Mode Active — Real Model Not Configured</div>
          <p>{imageResult?.demoNotice || videoResult?.demoNotice}</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Upload & Metadata Form */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            {mode === 'image' ? (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900">1. Road Surface Image</h2>
                  <span className="text-[11px] font-mono text-slate-500">
                    JPG · PNG · WebP (max {settings.detection.maxImageSizeMb}MB)
                  </span>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleImageSelect}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-6 px-4 border-2 border-dashed border-slate-300 hover:border-orange-500 rounded-lg bg-slate-50 hover:bg-orange-50/30 transition-colors flex flex-col items-center justify-center text-center cursor-pointer"
                >
                  <Upload className="w-6 h-6 text-slate-500 mb-2" />
                  <span className="text-sm font-semibold text-slate-800">
                    {imageFile ? imageFile.name : 'Choose road surface photograph'}
                  </span>
                  <span className="text-xs text-slate-500 mt-1">
                    {imageFile
                      ? `${(imageFile.size / 1024).toFixed(0)} KB · Click to replace`
                      : 'Validated by binary magic-byte inspection on the server'}
                  </span>
                </button>

                <div>
                  <div className="text-xs font-semibold text-slate-600 mb-2">
                    Or evaluate with local civil engineering sample imagery:
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {SAMPLE_PHOTOS.map((sample) => (
                      <button
                        key={sample.key}
                        type="button"
                        onClick={() => handleSelectSample(sample)}
                        className={`text-left rounded-md overflow-hidden border transition-colors cursor-pointer ${
                          selectedSampleKey === sample.key
                            ? 'border-orange-600 ring-2 ring-orange-500/25'
                            : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <img
                          src={sample.url}
                          alt={sample.label}
                          referrerPolicy="no-referrer"
                          className="w-full h-16 object-cover"
                        />
                        <div className="p-1.5 bg-white">
                          <div className="text-[11px] font-semibold text-slate-800 truncate">{sample.label}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900">1. Road Survey Video</h2>
                  <span className="text-[11px] font-mono text-slate-500">
                    MP4 · WebM · MOV (max {settings.detection.maxVideoSizeMb}MB / {settings.detection.maxVideoDurationSec}s)
                  </span>
                </div>

                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  onChange={handleVideoSelect}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full py-6 px-4 border-2 border-dashed border-slate-300 hover:border-orange-500 rounded-lg bg-slate-50 hover:bg-orange-50/30 transition-colors flex flex-col items-center justify-center text-center cursor-pointer"
                >
                  <Film className="w-6 h-6 text-slate-500 mb-2" />
                  <span className="text-sm font-semibold text-slate-800">
                    {videoFile ? videoFile.name : 'Select road survey video (MP4, WebM, MOV)'}
                  </span>
                  <span className="text-xs text-slate-500 mt-1">
                    {videoFile && videoDurationSec
                      ? `${(videoFile.size / (1024 * 1024)).toFixed(2)} MB · ${videoDurationSec.toFixed(1)}s duration · Sampling every ${settings.detection.videoSampleIntervalSec}s`
                      : 'Uses sequential keyframe sampling without loading entire video frames into browser RAM'}
                  </span>
                </button>
              </>
            )}
          </div>

          {/* Location, Road Segment & Weather Metadata */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-900">2. Corridor & Location Metadata</h2>
              <button
                type="button"
                onClick={() => setShowNewSegment((v) => !v)}
                className="text-xs font-semibold text-orange-700 hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Segment
              </button>
            </div>

            {showNewSegment && (
              <form onSubmit={handleCreateQuickSegment} className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                <div className="text-xs font-semibold text-slate-800">Register Road Segment</div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    placeholder="Code (e.g. ART-402)"
                    value={newSegCode}
                    onChange={(e) => setNewSegCode(e.target.value)}
                    className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                  <input
                    required
                    placeholder="Corridor (e.g. Hwy 101)"
                    value={newSegCorridor}
                    onChange={(e) => setNewSegCorridor(e.target.value)}
                    className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <input
                  required
                  placeholder="Segment Name (e.g. Oak St Northbound)"
                  value={newSegName}
                  onChange={(e) => setNewSegName(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={0}
                    placeholder="Daily Traffic (AADT)"
                    value={newSegAadt}
                    onChange={(e) => setNewSegAadt(e.target.value)}
                    className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                  <select
                    value={newSegDrainage}
                    onChange={(e) => setNewSegDrainage(e.target.value as 'Good' | 'Fair' | 'Poor')}
                    className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="Good">Drainage: Good</option>
                    <option value="Fair">Drainage: Fair</option>
                    <option value="Poor">Drainage: Poor</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewSegment(false)}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md cursor-pointer"
                  >
                    Save Segment
                  </button>
                </div>
              </form>
            )}

            <div>
              <label htmlFor="inspect-segment" className="block text-xs font-semibold text-slate-700 mb-1">
                Road Segment
              </label>
              <select
                id="inspect-segment"
                value={selectedSegmentId}
                onChange={(e) => setSelectedSegmentId(e.target.value)}
                className="w-full h-10 px-3 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Unassigned corridor (uses baseline traffic exposure)</option>
                {segments.map((seg) => (
                  <option key={seg.id} value={seg.id}>
                    {seg.segmentCode} — {seg.name} (AADT {seg.aadt.toLocaleString()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="inspect-location-search" className="block text-xs font-semibold text-slate-700 mb-1">
                Search Place / Street Name <span className="font-normal text-slate-400">(Auto-fills GPS & municipality)</span>
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    id="inspect-location-search"
                    type="text"
                    value={locationQuery}
                    onChange={(e) => setLocationQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchLocationName();
                      }
                    }}
                    placeholder="e.g. MG Road Vijayawada, Market St San Francisco..."
                    className="w-full h-9 pl-3 pr-8 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
                </div>
                <button
                  type="button"
                  disabled={searchingLocation}
                  onClick={() => void handleSearchLocationName()}
                  className="h-9 px-3 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  {searchingLocation ? 'Finding...' : 'Find GPS'}
                </button>
                <button
                  type="button"
                  disabled={detectingGps}
                  onClick={handleUseMyGps}
                  title="Use device GPS and resolve street name"
                  className="h-9 px-3 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg cursor-pointer whitespace-nowrap flex items-center gap-1"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  {detectingGps ? 'Locating...' : 'My GPS'}
                </button>
              </div>

              {locationResults.length > 0 && (
                <div className="mt-1.5 border border-slate-200 rounded-lg bg-white shadow-sm divide-y divide-slate-100 max-h-44 overflow-y-auto">
                  {locationResults.map((item, idx) => (
                    <button
                      key={`${item.latitude}-${item.longitude}-${idx}`}
                      type="button"
                      onClick={() => void handleSelectGeocodeResult(item)}
                      className="w-full text-left px-3 py-2 hover:bg-orange-50 text-xs transition-colors cursor-pointer"
                    >
                      <div className="font-medium text-slate-900 truncate">{item.displayName}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
                        {item.municipality ? ` · ${item.municipality}` : ''}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  GPS Coordinates <span className="font-normal text-slate-400">(Auto-filled or manual entry)</span>
                </label>
                <button
                  type="button"
                  disabled={loadingWeather || !latitude || !longitude}
                  onClick={() => void handleFetchWeather()}
                  className="text-[11px] font-semibold text-slate-700 hover:text-orange-700 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <CloudRain className="w-3.5 h-3.5" />
                  {loadingWeather ? 'Fetching...' : 'Fetch Open-Meteo Weather'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="number"
                  step="any"
                  min={-90}
                  max={90}
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  placeholder="Latitude (e.g. 37.7749)"
                  className="h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
                <input
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  placeholder="Longitude (e.g. -122.4194)"
                  className="h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Leave blank if unverified; RoadGuard never fabricates coordinates.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="inspect-addr" className="block text-xs font-semibold text-slate-700 mb-1">
                  Location / Intersection
                </label>
                <input
                  id="inspect-addr"
                  type="text"
                  value={addressLabel}
                  onChange={(e) => setAddressLabel(e.target.value)}
                  placeholder="Main St & 4th Ave"
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="inspect-muni" className="block text-xs font-semibold text-slate-700 mb-1">
                  Municipality
                </label>
                <input
                  id="inspect-muni"
                  type="text"
                  value={municipality}
                  onChange={(e) => setMunicipality(e.target.value)}
                  placeholder="District / City"
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label htmlFor="inspect-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                Inspector Field Notes
              </label>
              <textarea
                id="inspect-notes"
                rows={2}
                value={reviewerNotes}
                onChange={(e) => setReviewerNotes(e.target.value)}
                placeholder="Lane position, traffic safety observations, moisture notes..."
                className="w-full p-2.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>

            {weatherPreview && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                <div className="font-semibold text-slate-800 flex items-center justify-between">
                  <span>Contextual Weather ({weatherPreview.source})</span>
                  <span className="font-mono text-[11px] text-slate-500">{weatherPreview.observedAt.slice(0, 16)} UTC</span>
                </div>
                <div className="text-slate-700 font-mono tabular-nums">
                  {weatherPreview.temperatureC !== null ? `${weatherPreview.temperatureC}°C` : 'N/A'} ·{' '}
                  {weatherPreview.precipitationMm !== null ? `${weatherPreview.precipitationMm} mm precip` : 'N/A'} ·{' '}
                  {weatherPreview.conditionSummary}
                  {weatherPreview.freezeThawRisk ? ' · Freeze-thaw range detected' : ''}
                </div>
                <p className="text-[11px] text-slate-500">{weatherPreview.disclaimer}</p>
              </div>
            )}

            {/* Action Buttons */}
            {mode === 'image' ? (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={analyzing || (!imageFile && !selectedSampleKey)}
                  onClick={() => void runImageInspection(false)}
                  className="h-10 px-4 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  {analyzing ? 'Analyzing...' : 'Preview Detection'}
                </button>
                <button
                  type="button"
                  disabled={analyzing || (!imageFile && !selectedSampleKey)}
                  onClick={() => void runImageInspection(true)}
                  className="h-10 px-4 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  {analyzing ? 'Saving...' : 'Detect & Save Inspection'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={analyzing || !videoFile || !videoDurationSec}
                onClick={() => void runVideoInspection()}
                className="w-full h-10 px-4 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {analyzing ? 'Processing Video Keyframes...' : 'Sample Keyframes & Run Video Inspection'}
              </button>
            )}

            {progressMsg && (
              <div className="space-y-1.5">
                <div className="text-xs text-slate-600">{progressMsg}</div>
                {mode === 'video' && (
                  <div className="h-2 bg-slate-200 rounded-xs overflow-hidden">
                    <div
                      className="h-full bg-orange-600 transition-all duration-200"
                      style={{ width: `${videoProgressPct}%` }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Visual Overlay & Structured Results */}
        <div className="lg:col-span-7 space-y-5">
          {mode === 'image' ? (
            <>
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900">
                      Detection Canvas & Bounding Boxes
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {imageResult
                        ? `${imageResult.modelVersion} · ${imageResult.defects.length} defect(s) above ${(settings.detection.minConfidenceThreshold * 100).toFixed(0)}% threshold`
                        : 'Select an image on the left and run detection to localize defects.'}
                    </p>
                  </div>
                  {imageResult && <SeverityText severity={imageResult.severity} score={imageResult.severityScore} />}
                </div>

                <BoundingBoxViewer
                  imageUrl={previewUrl}
                  alt="Road surface inspection preview"
                  defects={imageResult?.defects ?? []}
                  selectedDefectIndex={selectedDefectIdx}
                  onSelectDefect={setSelectedDefectIdx}
                />

                {imageResult && (
                  <div className="space-y-4 pt-2">
                    {/* Separated Scores Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                      <div>
                        <div className="text-[11px] text-slate-500">Detected Count</div>
                        <div className="font-mono tabular-nums text-lg font-bold text-slate-900">
                          {imageResult.defects.length}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Mean Model Confidence</div>
                        <div className="font-mono tabular-nums text-lg font-bold text-slate-900">
                          {(imageResult.avgConfidence * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Physical Severity Score</div>
                        <div className="font-mono tabular-nums text-lg font-bold text-slate-900">
                          {imageResult.severityScore.toFixed(1)} / 100
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Composite Priority Risk</div>
                        <div className="font-mono tabular-nums text-lg font-bold text-orange-700">
                          {imageResult.riskScore.toFixed(1)} / 100
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-700 leading-relaxed">
                      <span className="font-semibold text-slate-900">Surface Summary: </span>
                      {imageResult.roadSurfaceSummary}
                    </div>
                    <div className="text-xs text-slate-600 leading-relaxed">{imageResult.severityRationale}</div>

                    {/* Defect List Table */}
                    {imageResult.defects.length > 0 ? (
                      <div className="overflow-x-auto border-t border-slate-100 pt-3">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500">
                              <th className="py-2 pr-3 font-semibold">#</th>
                              <th className="py-2 pr-3 font-semibold">Defect Class</th>
                              <th className="py-2 pr-3 font-semibold text-right">Confidence</th>
                              <th className="py-2 pr-3 font-semibold text-right">Area Est.</th>
                              <th className="py-2 pr-3 font-semibold">Severity</th>
                              <th className="py-2 font-semibold">Visual Evidence</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {imageResult.defects.map((d, idx) => (
                              <tr
                                key={`${d.defectClass}-${idx}`}
                                onClick={() => setSelectedDefectIdx(selectedDefectIdx === idx ? null : idx)}
                                className={`cursor-pointer ${
                                  selectedDefectIdx === idx ? 'bg-orange-50' : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-2.5 pr-3 font-mono text-slate-500">{idx + 1}</td>
                                <td className="py-2.5 pr-3 font-semibold text-slate-900">{d.label}</td>
                                <td className="py-2.5 pr-3 font-mono tabular-nums text-right">
                                  {(d.confidence * 100).toFixed(1)}%
                                </td>
                                <td className="py-2.5 pr-3 font-mono tabular-nums text-right">
                                  {(d.areaRatio * 100).toFixed(1)}%
                                </td>
                                <td className="py-2.5 pr-3">
                                  <SeverityText severity={d.severityContribution} />
                                </td>
                                <td className="py-2.5 text-slate-600">{d.evidenceNote}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
                        No pavement defects met or exceeded the configured confidence threshold (
                        {(settings.detection.minConfidenceThreshold * 100).toFixed(0)}%).
                      </div>
                    )}

                    {/* Saved confirmation + direct work order action */}
                    {imageResult.savedInspection && (
                      <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-emerald-950 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span>
                            Inspection saved (ID <code className="font-mono">{imageResult.savedInspection.id.slice(0, 8)}</code>).
                            {imageResult.savedInspection.location.latitude !== null
                              ? ' Geocoded on GIS Map.'
                              : ' No GPS attached — can be geocoded later in History or GIS Map.'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={creatingWo}
                            onClick={() => void handleCreateWorkOrderFromInspection(imageResult.savedInspection!)}
                            className="h-8 px-3 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Wrench className="w-3.5 h-3.5" />
                            {creatingWo ? 'Creating...' : 'Create Work Order'}
                          </button>
                          {imageResult.savedInspection.location.latitude !== null && (
                            <button
                              type="button"
                              onClick={() => onNavigate('map')}
                              className="h-8 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              View on Map
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {woMessage && (
                      <div className="p-3 bg-slate-900 text-white rounded-lg text-xs flex items-center justify-between">
                        <span>{woMessage}</span>
                        <button
                          type="button"
                          onClick={() => onNavigate('work-orders')}
                          className="text-orange-400 font-semibold hover:underline cursor-pointer"
                        >
                          Open Work Orders
                        </button>
                      </div>
                    )}

                    <p className="text-[11px] text-slate-500 border-t border-slate-100 pt-3">
                      {imageResult.humanVerificationNotice}
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h2 className="font-display text-sm font-bold text-slate-900">Video Keyframe Survey Results</h2>
              {!videoResult ? (
                <div className="py-16 text-center text-xs text-slate-500 space-y-2">
                  <Film className="w-8 h-8 text-slate-400 mx-auto" />
                  <p>
                    Select an MP4, WebM, or MOV survey video on the left to extract sampled frames and aggregate road
                    defect counts by timestamp.
                  </p>
                  <p className="text-[11px] text-slate-400 max-w-md mx-auto">
                    For high-throughput server-side OpenCV batch decoding on long corridor videos, configure the
                    companion Python Flask service documented in <code className="font-mono">flask_backend/</code>.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="text-xs text-slate-600">
                      <strong className="text-slate-900">{videoResult.inspection.originalFilename}</strong> ·{' '}
                      {videoResult.frameResults.length} sampled frames · {videoResult.inspection.defectCount} total
                      defects
                    </div>
                    <SeverityText
                      severity={videoResult.inspection.severity}
                      score={videoResult.inspection.severityScore}
                    />
                  </div>

                  <p className="text-xs text-slate-600">{videoResult.severityRationale}</p>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3 font-semibold">Frame</th>
                          <th className="py-2 pr-3 font-semibold">Timestamp</th>
                          <th className="py-2 pr-3 font-semibold text-right">Defects</th>
                          <th className="py-2 pr-3 font-semibold text-right">Mean Confidence</th>
                          <th className="py-2 font-semibold">Peak Severity</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {videoResult.frameResults.map((fr) => (
                          <tr key={fr.frameIndex}>
                            <td className="py-2.5 pr-3 font-mono text-slate-600">#{fr.frameIndex + 1}</td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-900">
                              {fr.timestampSec.toFixed(1)}s
                            </td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-right">{fr.defectCount}</td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-right">
                              {(fr.avgConfidence * 100).toFixed(1)}%
                            </td>
                            <td className="py-2.5">
                              <SeverityText severity={fr.maxSeverity} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                    <span className="text-xs text-emerald-800 font-medium">
                      Saved to Inspection History (ID {videoResult.inspection.id.slice(0, 8)}).
                    </span>
                    <button
                      type="button"
                      disabled={creatingWo}
                      onClick={() => void handleCreateWorkOrderFromInspection(videoResult.inspection)}
                      className="h-8 px-3 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
                    >
                      {creatingWo ? 'Creating...' : 'Create Work Order'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">{videoResult.humanVerificationNotice}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
