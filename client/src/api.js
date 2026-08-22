// Thin API client. Keeps the session token in localStorage and turns every
// non-2xx response into a thrown ApiError carrying field-level detail, so
// forms can render inline errors instead of a generic failure toast.

const TOKEN_KEY = 'matchpoint.token';
const ROLE_KEY = 'matchpoint.role';

export class ApiError extends Error {
  constructor(message, { status, fields, details, body } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fields = fields || null;
    this.details = details || null;
    this.body = body || null;
  }
}

export const auth = {
  get token() {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  get role() {
    try { return localStorage.getItem(ROLE_KEY); } catch { return null; }
  },
  set({ token, role }) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      if (role) localStorage.setItem(ROLE_KEY, role);
    } catch { /* private mode */ }
  },
  clear() {
    try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(ROLE_KEY); } catch { /* ignore */ }
  },
};

async function request(pathname, { method = 'GET', body, formData } = {}) {
  const headers = {};
  const token = auth.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(pathname, {
      method,
      headers,
      body: formData ? formData : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Could not reach the server. Is it running?', { status: 0 });
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }

  if (!res.ok) {
    if (res.status === 401) auth.clear();
    throw new ApiError(data?.error || `Request failed (${res.status})`, {
      status: res.status,
      fields: data?.fields,
      details: data?.details || data?.parseErrors,
      body: data,
    });
  }
  return data;
}

export const api = {
  me: () => request('/api/auth/me'),
  logout: () => request('/api/auth/logout', { method: 'POST' }),

  adopterSignup: (payload) => request('/api/auth/adopter/signup', { method: 'POST', body: payload }),
  adopterLogin: (payload) => request('/api/auth/adopter/login', { method: 'POST', body: payload }),
  shelterLogin: (payload) => request('/api/auth/shelter/login', { method: 'POST', body: payload }),

  profile: () => request('/api/adopter/profile'),
  updateProfile: (payload) => request('/api/adopter/profile', { method: 'PUT', body: payload }),

  deck: () => request('/api/deck'),
  swipe: (dogId, direction) => request('/api/swipe', { method: 'POST', body: { dog_id: dogId, direction } }),
  dog: (id) => request(`/api/dogs/${id}`),

  openChat: (dogId) => request(`/api/chat/${dogId}/open`, { method: 'POST' }),
  getChat: (dogId) => request(`/api/chat/${dogId}`),
  sendMessage: (dogId, text) => request(`/api/chat/${dogId}/message`, { method: 'POST', body: { text } }),

  createRequest: (dogId, note) => request('/api/requests', { method: 'POST', body: { dog_id: dogId, note } }),
  myRequests: () => request('/api/requests'),

  dashboard: () => request('/api/shelter/dashboard'),
  uploadRoster: (file) => {
    const fd = new FormData();
    fd.append('roster', file);
    return request('/api/shelter/upload', { method: 'POST', formData: fd });
  },
  rosterSyncStatus: () => request('/api/shelter/roster-sync'),
  rosterSyncNow: () => request('/api/shelter/roster-sync', { method: 'POST', body: {} }),
  shelterDog: (id) => request(`/api/shelter/dogs/${id}`),
  updateDog: (id, payload) => request(`/api/shelter/dogs/${id}`, { method: 'PUT', body: payload }),
  publishDog: (id, live) => request(`/api/shelter/dogs/${id}/publish`, { method: 'POST', body: { live } }),
  markAdopted: (id, note) => request(`/api/shelter/dogs/${id}/adopt`, { method: 'POST', body: note ? { note } : {} }),

  shelterRequests: () => request('/api/shelter/requests'),
  approve: (id, payload) => request(`/api/shelter/requests/${id}/approve`, { method: 'POST', body: payload || {} }),
  decline: (id, note) => request(`/api/shelter/requests/${id}/decline`, { method: 'POST', body: { note } }),

  arcadeHealth: () => request('/api/arcade/health'),
  arcadeAuthorize: (tool) => request('/api/arcade/authorize', { method: 'POST', body: { tool } }),
};
