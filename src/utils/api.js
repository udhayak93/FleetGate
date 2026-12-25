/**
 * FleetGate Unified API Helper
 * Automatically handles API endpoints across:
 * - GitHub Pages (udhayak93.github.io) -> proxies to live cloud backend
 * - Vercel (fleetgate-five.vercel.app) -> relative /api
 * - Render (fleetgate.onrender.com) -> relative /api
 * - Local Development -> relative /api
 */

export function getApiBaseUrl() {
  if (typeof window === 'undefined') return '';
  const host = window.location.hostname;
  // If running on GitHub Pages or file:// protocol, route to live cloud backend
  if (host.includes('github.io') || window.location.protocol === 'file:') {
    return 'https://fleet-gate.vercel.app';
  }
  return '';
}

export function apiUrl(path) {
  const base = getApiBaseUrl();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
}

export async function apiFetch(path, options = {}) {
  const url = apiUrl(path);
  const headers = { ...(options.headers || {}) };
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('fleetgate_auth_token') : null;
  if (token && !headers['Authorization'] && !headers['authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const hasAuthHeader = Boolean(headers['Authorization'] || headers['authorization']);
  const res = await fetch(url, { ...options, headers });
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (res.status === 401 && hasAuthHeader && !cleanPath.startsWith('/api/auth/login') && typeof window !== 'undefined') {
    try {
      const errData = await res.clone().json().catch(() => null);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('fleetgate_active_user');
        localStorage.removeItem('fleetgate_auth_token');
      }
      window.dispatchEvent(new CustomEvent('fleetgate_auth_expired', {
        detail: { message: errData?.error || 'Session signed out. Please sign in again.' }
      }));
    } catch (_) {}
  }
  return res;
}
