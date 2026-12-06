import { WEATHER_CONTEXT_DISCLAIMER } from '../src/shared/scoring.ts';
import type { WeatherContext } from '../src/shared/types.ts';

interface CacheEntry {
  expiresAt: number;
  data: WeatherContext;
}

const weatherCache = new Map<string, CacheEntry>();

const WMO_WEATHER_LABELS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  71: 'Slight snowfall',
  73: 'Moderate snowfall',
  75: 'Heavy snowfall',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
};

/**
 * Fetches contextual weather observations from Open-Meteo using validated coordinates.
 * Never allows arbitrary URLs (strict hardcoded Open-Meteo endpoint).
 */
export async function fetchWeatherContext(latitude: number, longitude: number): Promise<WeatherContext> {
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

  const cacheKey = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', latitude.toFixed(4));
  url.searchParams.set('longitude', longitude.toFixed(4));
  url.searchParams.set('current', 'temperature_2m,precipitation,weather_code,wind_speed_10m');
  url.searchParams.set('daily', 'temperature_2m_min,temperature_2m_max,precipitation_sum');
  url.searchParams.set('forecast_days', '1');
  url.searchParams.set('timezone', 'UTC');

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'RoadGuardPredictiveAI/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`Open-Meteo returned HTTP ${response.status}`);
    }

    const json = (await response.json()) as {
      current?: {
        time?: string;
        temperature_2m?: number;
        precipitation?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: {
        temperature_2m_min?: number[];
        temperature_2m_max?: number[];
      };
    };

    const tempC = typeof json.current?.temperature_2m === 'number' ? json.current.temperature_2m : null;
    const precipMm = typeof json.current?.precipitation === 'number' ? json.current.precipitation : null;
    const windKph = typeof json.current?.wind_speed_10m === 'number' ? json.current.wind_speed_10m : null;
    const wmoCode = typeof json.current?.weather_code === 'number' ? json.current.weather_code : null;
    const minDaily = json.daily?.temperature_2m_min?.[0];
    const maxDaily = json.daily?.temperature_2m_max?.[0];

    const freezeThawRisk =
      typeof minDaily === 'number' && typeof maxDaily === 'number'
        ? minDaily <= 0 && maxDaily >= 1
        : tempC !== null && tempC <= 1 && tempC >= -4;

    const result: WeatherContext = {
      source: 'Open-Meteo (open-meteo.com)',
      observedAt: json.current?.time ? `${json.current.time}Z` : new Date().toISOString(),
      latitude: Number(latitude.toFixed(5)),
      longitude: Number(longitude.toFixed(5)),
      temperatureC: tempC,
      precipitationMm: precipMm,
      windSpeedKph: windKph,
      weatherCode: wmoCode,
      conditionSummary: wmoCode !== null ? (WMO_WEATHER_LABELS[wmoCode] ?? `WMO Code ${wmoCode}`) : 'Unavailable',
      freezeThawRisk,
      disclaimer: WEATHER_CONTEXT_DISCLAIMER,
    };

    weatherCache.set(cacheKey, {
      expiresAt: Date.now() + 10 * 60 * 1000,
      data: result,
    });

    return result;
  } catch (err) {
    return {
      source: 'Open-Meteo (Unavailable)',
      observedAt: new Date().toISOString(),
      latitude: Number(latitude.toFixed(5)),
      longitude: Number(longitude.toFixed(5)),
      temperatureC: null,
      precipitationMm: null,
      windSpeedKph: null,
      weatherCode: null,
      conditionSummary: 'Weather telemetry temporarily unavailable',
      freezeThawRisk: false,
      unavailableReason: err instanceof Error ? err.message : 'Network error reaching Open-Meteo',
      disclaimer: WEATHER_CONTEXT_DISCLAIMER,
    };
  }
}
