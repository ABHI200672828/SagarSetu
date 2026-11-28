let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

function apiFetch(path: string, options: RequestInit): Promise<Response> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  return fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });
}

async function readApiJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const message =
      typeof data.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
  }

  return data;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  return await readApiJson(await apiFetch(path, options)) as T;
}

export async function downloadBookingReceipt(bookingId: string, receiver: string): Promise<Blob> {
  const res = await apiFetch(`/api/bookings/${encodeURIComponent(bookingId)}/receipt`, {
    method: 'POST',
    body: JSON.stringify({ receiver }),
  });
  if (res.status === 404 && res.headers.get('Content-Type')?.includes('application/json')) {
    const body = await res.clone().json().catch(() => null);
    if (body?.error === 'API route not found.') {
      const { renderExistingBooking } = await import('./browserBookingReceipt');
      return renderExistingBooking(bookingId, receiver);
    }
  }
  if (!res.ok) await readApiJson(res);
  if (!res.headers.get('Content-Type')?.startsWith('application/pdf')) {
    throw new Error('The booking receipt could not be downloaded.');
  }
  return res.blob();
}
