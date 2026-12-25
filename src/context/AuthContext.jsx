import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getSupabaseClient, getSupabaseConfig } from '../lib/supabase';
import { INITIAL_PROFILES } from '../data/mockData';
import { apiFetch, apiUrl } from '../utils/api';

const AuthContext = createContext(undefined);

const LOCAL_STORAGE_ACTIVE_USER_KEY = 'fleetgate_active_user';
const LOCAL_STORAGE_TOKEN_KEY = 'fleetgate_auth_token';

// Selectively invalidate only session-bound data caches on user switch, logout, or 401 expiry
function clearSessionDataCaches() {
  try {
    localStorage.removeItem('fleetgate_cached_movements');
    localStorage.removeItem('fleetgate_cache_meta');
    localStorage.removeItem('fleetgate_undo_snapshot');
    localStorage.removeItem('fleetgate_cached_weekly_summaries');
  } catch (_) {}
}

export const DEFAULT_STAFF_PROFILE = {
  id: 'usr_staff_gate',
  email: 'staff@gmail.com',
  full_name: 'Gate Security Staff',
  role: 'staff',
  is_active: true
};

export const AuthProvider = ({ children }) => {
  const [profile, setProfile] = useState(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [authToken, setAuthToken] = useState(() => {
    return localStorage.getItem(LOCAL_STORAGE_TOKEN_KEY) || '';
  });

  const [isLoading, setIsLoading] = useState(false);
  const [authNotice, setAuthNotice] = useState(null);
  const [allStaff, setAllStaff] = useState(INITIAL_PROFILES);
  const { isConfigured } = getSupabaseConfig();

  const clearAuthNotice = useCallback(() => setAuthNotice(null), []);

  const expireSession = useCallback((noticeMsg = null) => {
    try {
      localStorage.removeItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
      localStorage.removeItem(LOCAL_STORAGE_TOKEN_KEY);
    } catch (_) {}
    clearSessionDataCaches();
    setAuthToken('');
    setProfile(null);
    if (noticeMsg) setAuthNotice(noticeMsg);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onExpired = (e) => {
      const msg = e?.detail?.message || 'Your session has expired or been deactivated. Please sign in again.';
      expireSession(msg);
    };
    window.addEventListener('fleetgate_auth_expired', onExpired);
    return () => window.removeEventListener('fleetgate_auth_expired', onExpired);
  }, [expireSession]);

  // Verify active session with backend on load + tab focus/visibility (enforces global logout & live permissions)
  useEffect(() => {
    if (!authToken || !profile?.id) return;
    let cancelled = false;
    let lastCheckedAt = 0;

    const verifyNow = (force = false) => {
      const nowMs = Date.now();
      if (!force && nowMs - lastCheckedAt < 10000) return;
      lastCheckedAt = nowMs;
      apiFetch('/api/auth/verify')
        .then(async (res) => {
          if (cancelled) return;
          const data = await res.json().catch(() => null);
          if (res.status === 401) {
            expireSession(data?.error || 'Session expired or invalid. Please sign in again.');
            return;
          }
          if (res.ok && data?.success && data?.user) {
            setProfile(prev => {
              if (!prev) return data.user;
              const merged = {
                ...prev,
                ...data.user,
                full_name: data.user.full_name || data.user.name || prev.full_name
              };
              return JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged;
            });
          }
        })
        .catch(() => {});
    };

    verifyNow(true);
    const onFocus = () => verifyNow(false);
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        verifyNow(false);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, [authToken, profile?.id, expireSession]);

  // Fetch staff list from shared backend API (authenticated sessions only)
  const refreshStaffList = useCallback(async () => {
    if (!authToken || !profile?.id || profile?.role !== 'admin') return;
    try {
      const res = await apiFetch('/api/staff');
      if (res.status === 401) {
        const data = await res.json().catch(() => null);
        expireSession(data?.error || 'Session expired. Please sign in again.');
        return;
      }
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.success && Array.isArray(data.staff)) {
          setAllStaff(data.staff);
          return;
        }
      }
    } catch (_) {}

    // Fallback to Supabase only if configured
    if (isConfigured) {
      try {
        const supabase = await getSupabaseClient();
        if (supabase) {
          const { data, error } = await supabase.from('profiles').select('id, email, full_name, role, is_active, created_at').order('full_name');
          if (!error && data) setAllStaff(data);
        }
      } catch (_) {}
    }
  }, [authToken, profile?.id, profile?.role, isConfigured, expireSession]);

  useEffect(() => {
    if (!authToken || !profile?.id || profile?.role !== 'admin') return;
    refreshStaffList();

    const isLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

    let pollInterval = null;
    const handleStaffSyncEvent = () => {
      refreshStaffList();
    };

    const startAdminPoll = () => {
      if (pollInterval || profile?.role !== 'admin') return;
      pollInterval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        refreshStaffList();
      }, 180000);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('fleetgate_staff_sync', handleStaffSyncEvent);
    }
    if (!isLocalHost) {
      startAdminPoll();
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('fleetgate_staff_sync', handleStaffSyncEvent);
      }
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [authToken, profile?.role, refreshStaffList]);

  // Persist session to local storage
  useEffect(() => {
    if (profile) {
      localStorage.setItem(LOCAL_STORAGE_ACTIVE_USER_KEY, JSON.stringify(profile));
    } else {
      localStorage.removeItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
    }
  }, [profile]);

  useEffect(() => {
    if (authToken) {
      localStorage.setItem(LOCAL_STORAGE_TOKEN_KEY, authToken);
    } else {
      localStorage.removeItem(LOCAL_STORAGE_TOKEN_KEY);
    }
  }, [authToken]);

  const commitAuthSession = useCallback((userObj, tokenStr) => {
    try {
      const prevRaw = localStorage.getItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
      const prevUser = prevRaw ? JSON.parse(prevRaw) : null;
      if (prevUser?.id && (!userObj || prevUser.id !== userObj.id)) {
        clearSessionDataCaches();
      }
      if (userObj) {
        localStorage.setItem(LOCAL_STORAGE_ACTIVE_USER_KEY, JSON.stringify(userObj));
      } else {
        localStorage.removeItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
      }
      if (tokenStr) {
        localStorage.setItem(LOCAL_STORAGE_TOKEN_KEY, tokenStr);
      } else {
        localStorage.removeItem(LOCAL_STORAGE_TOKEN_KEY);
      }
    } catch (_) {}
    setProfile(userObj);
    setAuthToken(tokenStr || '');
  }, []);

  // Shared Cloud Login: Authenticates against the shared database
  const login = async (email, password) => {
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPass = (password || '').trim();

    try {
      // 1. Try shared backend API first (works across all phones and devices)
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password: cleanPass })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.user) {
        const safeUser = {
          ...data.user,
          full_name: data.user.full_name || data.user.name || (data.user.role === 'admin' ? 'System Admin' : data.user.role === 'user' ? 'Read-Only User' : 'Gate Staff'),
          role: data.user.role || 'staff',
          is_active: data.user.is_active !== false,
          must_change_password: Boolean(data.mustChangePassword || data.user.must_change_password)
        };
        const issuedToken = data.token || `fg_auth_${Date.now()}`;
        setAuthNotice(null);
        commitAuthSession(safeUser, issuedToken);
        return { success: true, user: safeUser };
      } else if (data && data.error) {
        return { success: false, error: data.error, code: data.code };
      }
    } catch (apiErr) {
      console.warn('API login error:', apiErr);
      if (!isConfigured) {
        return { success: false, error: 'Unable to reach authentication server. Please check connection and try again.' };
      }
    }

    // 2. Fallback to Supabase only if configured
    if (isConfigured) {
      try {
        const supabase = await getSupabaseClient();
        if (supabase) {
          const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
            email: cleanEmail,
            password: cleanPass
          });

          if (!authError && authData?.user) {
            const { data: profileData } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', authData.user.id)
              .single();

            if (profileData) {
              commitAuthSession(profileData, authData.session?.access_token || '');
              return { success: true, user: profileData };
            }
          }
        }
      } catch (err) {
        console.error('Supabase login error:', err);
      }
    }

    return { success: false, error: 'Invalid Staff ID / Email or Password. Please check your credentials.' };
  };

  const loginAsDemoUser = () => {
    return { success: false, error: 'Direct client demo login is disabled. Please sign in with authorized credentials.' };
  };

  const logout = async () => {
    if (isConfigured) {
      try {
        const supabase = await getSupabaseClient();
        if (supabase) await supabase.auth.signOut();
      } catch (_) {}
    }
    setProfile(null);
    setAuthToken('');
    localStorage.removeItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
    localStorage.removeItem(LOCAL_STORAGE_TOKEN_KEY);
    clearSessionDataCaches();
  };

  const logoutAllSessions = async (reason = 'Administrator forced global logout across all applications') => {
    try {
      const res = await apiFetch('/api/auth/logout-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        expireSession('All FleetGate application sessions were logged out. Please sign in again.');
        return { success: true, ...data };
      }
      return { success: false, error: data.error || 'Failed to log out all sessions.' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  // Staff / User Account Management (Admin only — update state directly from authoritative API response)
  const addStaff = async ({ full_name, email, password, role = 'staff', is_active = true, allowed_sites = null }) => {
    try {
      const res = await apiFetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: full_name, email, password, role, isActive: is_active, allowed_sites })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        expireSession(data?.error || 'Session expired. Please sign in again.');
        return { success: false, error: data?.error || 'Session expired.' };
      }
      if (res.ok && data.success) {
        if (data.member) {
          setAllStaff(prev => [data.member, ...(prev || []).filter(s => s.id !== data.member.id)]);
        } else {
          await refreshStaffList();
        }
        return { success: true, member: data.member };
      }
      return { success: false, error: data.error || 'Failed to add staff member' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const createTempAdmin = async ({ full_name = 'Delete-Only Admin', email = 'temp.admin@fleetgate.com' } = {}) => {
    try {
      const res = await apiFetch('/api/staff/temp-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: full_name, email })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        expireSession(data?.error || 'Session expired. Please sign in again.');
        return { success: false, error: data?.error || 'Session expired.' };
      }
      if (res.ok && data.success) {
        if (data.member) {
          setAllStaff(prev => [data.member, ...(prev || []).filter(s => s.id !== data.member.id)]);
        } else {
          await refreshStaffList();
        }
        return { success: true, member: data.member };
      }
      return { success: false, error: data.error || 'Failed to create Admin account' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const deactivateTempAdmin = async (id) => {
    try {
      const res = await apiFetch(`/api/staff/${encodeURIComponent(id)}/deactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        expireSession(data?.error || 'Session expired. Please sign in again.');
        return { success: false, error: data?.error || 'Session expired.' };
      }
      if (res.ok && data.success) {
        if (data.member) {
          setAllStaff(prev => (prev || []).map(s => (s.id === id ? data.member : s)));
        } else {
          await refreshStaffList();
        }
        return { success: true, member: data.member };
      }
      return { success: false, error: data.error || 'Failed to deactivate Admin account' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const changePassword = async (currentPassword, newPassword) => {
    try {
      const res = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        expireSession(data?.error || 'Session expired. Please sign in again.');
        return { success: false, error: data?.error || 'Session expired.' };
      }
      if (res.ok && data.success && data.user) {
        const updatedUser = {
          ...data.user,
          full_name: data.user.full_name || data.user.name || profile?.full_name || 'Admin',
          must_change_password: false
        };
        commitAuthSession(updatedUser, data.token || authToken);
        return { success: true, user: updatedUser };
      }
      return { success: false, error: data.error || 'Failed to update password' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const updateStaff = async (id, updates) => {
    try {
      const res = await apiFetch(`/api/staff/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        expireSession(data?.error || 'Session expired. Please sign in again.');
        return { success: false, error: data?.error || 'Session expired.' };
      }
      if (res.ok && data.success) {
        if (data.member) {
          setAllStaff(prev => (prev || []).map(s => (s.id === id ? data.member : s)));
        } else {
          await refreshStaffList();
        }
        return { success: true, member: data.member };
      }
      return { success: false, error: data.error || 'Failed to update staff member' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const deleteStaff = async (id) => {
    try {
      const res = await apiFetch(`/api/staff/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        expireSession(data?.error || 'Session expired. Please sign in again.');
        return { success: false, error: data?.error || 'Session expired.' };
      }
      if (res.ok && data.success) {
        setAllStaff(prev => (prev || []).filter(s => s.id !== id));
        return { success: true };
      }
      return { success: false, error: data.error || 'Failed to delete staff member' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const isAuthenticated = Boolean(profile && profile.id);
  const isAdmin = Boolean(profile && profile.role === 'admin');
  const isTemporaryAdmin = Boolean(isAdmin && profile?.is_temporary_admin);
  const isPermanentAdmin = Boolean(isAdmin && !profile?.is_temporary_admin);
  const mustChangePassword = Boolean(profile?.must_change_password);
  const isStaff = Boolean(profile && profile.role === 'staff');
  const staffMode = isStaff && (profile?.staff_mode === 'in' || profile?.staff_mode === 'out') ? profile.staff_mode : null;
  const isStaffIn = Boolean(isStaff && staffMode === 'in');
  const isStaffOut = Boolean(isStaff && staffMode === 'out');
  const isPermit = Boolean(profile && profile.role === 'permit');
  const isUser = Boolean(profile && profile.role === 'user');
  const canVerifyPermit = Boolean(
    profile && (profile.role === 'permit' || (profile.role === 'admin' && !profile.is_temporary_admin))
  );
  const userRole = profile?.role || null;

  return (
    <AuthContext.Provider
      value={{
        profile,
        authToken,
        isLoading,
        isAuthenticated,
        isAdmin,
        isPermanentAdmin,
        isTemporaryAdmin,
        mustChangePassword,
        isStaff,
        staffMode,
        isStaffIn,
        isStaffOut,
        isPermit,
        canVerifyPermit,
        isUser,
        userRole,
        authNotice,
        clearAuthNotice,
        allStaff,
        login,
        loginAsDemoUser,
        logout,
        logoutAllSessions,
        refreshStaffList,
        addStaff,
        createTempAdmin,
        deactivateTempAdmin,
        changePassword,
        updateStaff,
        deleteStaff
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
