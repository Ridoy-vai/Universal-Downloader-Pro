const RAW_API_BASE = (
  (import.meta.env?.NEXT_PUBLIC_API_URL as string | undefined) ||
  (import.meta.env?.VITE_API_URL as string | undefined) ||
  ''
)
  .trim()
  .replace(/\/$/, '');

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return RAW_API_BASE ? `${RAW_API_BASE}${normalized}` : normalized;
}

export async function restoreAuthentication(): Promise<void> {
  await apiRequest('/api/auth/refresh', { method: 'POST' });
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function rawFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'UniversalDownloaderPro');
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(apiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  let res = await rawFetch(path, init);

  if (res.status === 401 && !path.includes('/api/auth/refresh') && !path.includes('/api/auth/login')) {
    const refreshRes = await rawFetch('/api/auth/refresh', { method: 'POST' });
    if (refreshRes.ok) {
      res = await rawFetch(path, init);
    }
  }

  return res;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init);
  const contentType = res.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? ((await res.json()) as Record<string, unknown>)
    : {};

  if (!res.ok) {
    throw new ApiError(
      typeof payload.error === 'string' ? payload.error : `Request failed (${res.status})`,
      res.status,
      typeof payload.code === 'string' ? payload.code : undefined,
      payload
    );
  }

  return payload as T;
}
