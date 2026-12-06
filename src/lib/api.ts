/**
 * Typed API client for RoadGuard Predictive AI.
 * Security: Session Bearer token is kept strictly in JS memory (never written to localStorage or sessionStorage).
 */

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    formData?: FormData;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'RoadGuardClient',
  };

  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }

  let fetchBody: BodyInit | undefined;
  if (options.formData) {
    fetchBody = options.formData;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(options.body);
  }

  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: fetchBody,
    signal: options.signal,
  });

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    let errMessage = `Request failed (${response.status})`;
    if (contentType.includes('application/json')) {
      try {
        const errJson = (await response.json()) as { error?: string };
        if (errJson.error) errMessage = errJson.error;
      } catch {
        // fallback message
      }
    }
    throw new ApiError(errMessage, response.status);
  }

  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return (await response.text()) as unknown as T;
}

export async function fetchAuthenticatedBlobUrl(path: string): Promise<string> {
  const headers: Record<string, string> = {};
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  const response = await fetch(path, { headers });
  if (!response.ok) {
    throw new ApiError('Unable to load protected inspection media.', response.status);
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  const response = await fetch(path, { headers });
  if (!response.ok) {
    throw new ApiError('Failed to download report.', response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
