import type { GeocodeResult } from '../src/shared/types.ts';

interface SearchCacheEntry {
  expiresAt: number;
  results: GeocodeResult[];
}

interface ReverseCacheEntry {
  expiresAt: number;
  result: GeocodeResult | null;
}

const searchCache = new Map<string, SearchCacheEntry>();
const reverseCache = new Map<string, ReverseCacheEntry>();

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  footway?: string;
  highway?: string;
  house_number?: string;
  neighbourhood?: string;
  suburb?: string;
  city_district?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  state_district?: string;
  county?: string;
  state?: string;
  country?: string;
}

interface NominatimItem {
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  address?: NominatimAddress;
}

function formatAddressParts(item: NominatimItem): { addressLabel: string; municipality: string } {
  const addr = item.address ?? {};
  const street = addr.road || addr.pedestrian || addr.footway || addr.highway || '';
  const streetWithNum = street && addr.house_number ? `${addr.house_number} ${street}` : street;
  const locality = addr.neighbourhood || addr.suburb || addr.city_district || '';
  const fallbackName = item.name || (item.display_name ? item.display_name.split(',')[0]?.trim() : '') || '';

  const addressLabel =
    [streetWithNum || fallbackName, locality && locality !== fallbackName ? locality : '']
      .filter(Boolean)
      .join(', ')
      .slice(0, 220) || fallbackName.slice(0, 220);

  const municipality = (
    addr.city ||
    addr.town ||
    addr.village ||
    addr.municipality ||
    addr.state_district ||
    addr.county ||
    addr.state ||
    ''
  ).slice(0, 120);

  return { addressLabel, municipality };
}

function toGeocodeResult(item: NominatimItem): GeocodeResult | null {
  const lat = Number(item.lat);
  const lon = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }
  const { addressLabel, municipality } = formatAddressParts(item);
  return {
    displayName: String(item.display_name || addressLabel || `${lat.toFixed(5)}, ${lon.toFixed(5)}`),
    addressLabel,
    municipality,
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lon.toFixed(6)),
  };
}

/**
 * Forward geocoding proxy using OpenStreetMap Nominatim.
 * Hardcodes the upstream host and gracefully degrades if offline.
 */
export async function searchLocationsByName(rawQuery: string): Promise<{
  results: GeocodeResult[];
  unavailableReason?: string;
}> {
  const query = rawQuery.trim().slice(0, 160);
  if (query.length < 2) {
    return { results: [] };
  }

  const cacheKey = query.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { results: cached.results };
  }

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '5');
  url.searchParams.set('q', query);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'RoadGuardPredictiveAI/1.0',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return {
        results: [],
        unavailableReason: `Geocoding service returned HTTP ${response.status}`,
      };
    }

    const raw = (await response.json()) as NominatimItem[];
    const results = (Array.isArray(raw) ? raw : [])
      .map(toGeocodeResult)
      .filter((r): r is GeocodeResult => r !== null);

    searchCache.set(cacheKey, {
      expiresAt: Date.now() + 15 * 60 * 1000,
      results,
    });

    return { results };
  } catch (err) {
    return {
      results: [],
      unavailableReason: err instanceof Error ? err.message : 'Unable to reach OpenStreetMap Nominatim',
    };
  }
}

/**
 * Reverse geocoding proxy turning validated GPS coordinates into street/municipality names.
 */
export async function reverseGeocodeCoordinates(latitude: number, longitude: number): Promise<GeocodeResult | null> {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw new Error('Invalid latitude or longitude range.');
  }

  const cacheKey = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = reverseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('lat', latitude.toFixed(6));
  url.searchParams.set('lon', longitude.toFixed(6));

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'RoadGuardPredictiveAI/1.0',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return null;
    }

    const raw = (await response.json()) as NominatimItem;
    const result = toGeocodeResult(raw);

    reverseCache.set(cacheKey, {
      expiresAt: Date.now() + 15 * 60 * 1000,
      result,
    });

    return result;
  } catch {
    return null;
  }
}
