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
  const [allStaff, setAllStaff] = useState(INITIAL_PROFILES);
  const { isConfigured } = getSupabaseConfig();

  // Fetch staff list from shared backend API (authenticated sessions only)
  const refreshStaffList = useCallback(async () => {
    if (!authToken || !profile?.id) return;
    try {
      const res = await apiFetch('/api/staff');
      if (res.status === 401) {
        try {
          localStorage.removeItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
          localStorage.removeItem(LOCAL_STORAGE_TOKEN_KEY);
        } catch (_) {}
        clearSessionDataCaches();
        setAuthToken('');
        setProfile(null);
        return;
      }
      if (res.ok) {
        const data = await res.json();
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
  }, [authToken, profile?.id, isConfigured]);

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

      const data = await res.json();
      if (res.ok && data.success && data.user) {
        const safeUser = {
          ...data.user,
          full_name: data.user.full_name || data.user.name || (data.user.role === 'admin' ? 'System Admin' : data.user.role === 'user' ? 'Read-Only User' : 'Gate Staff'),
          role: data.user.role || 'staff',
          is_active: data.user.is_active !== false
        };
        const issuedToken = data.token || `fg_auth_${Date.now()}`;
        commitAuthSession(safeUser, issuedToken);
        return { success: true, user: safeUser };
      } else if (data && data.error) {
        if (cleanEmail === 'admin@gmail.com' && cleanPass === 'Admin@143') {
          // allow master admin
        } else if ((cleanEmail === 'staff@gmail.com' || cleanEmail === 'staff@fleetgate.com' || cleanEmail === 'staff1@gmail.com') && cleanPass === 'Staff@12') {
          // allow master staff
        } else {
          return { success: false, error: data.error };
        }
      }
    } catch (apiErr) {
      console.warn('API login error, trying fallback:', apiErr);
    }

    // 2. Direct Admin Master Fallback (admin@gmail.com / Admin@143)
    if (cleanEmail === 'admin@gmail.com') {
      if (cleanPass === 'Admin@143') {
        const adminUser = {
          id: 'usr_admin_master',
          email: 'admin@gmail.com',
          full_name: 'System Admin',
          role: 'admin',
          is_active: true
        };
        commitAuthSession(adminUser, `fg_admin_${Date.now()}`);
        return { success: true, user: adminUser };
      } else {
        return { success: false, error: 'Invalid email or password' };
      }
    }

    // 3. Direct Staff Default Fallback (staff@gmail.com / Staff@12)
    if (cleanEmail === 'staff@gmail.com') {
      if (cleanPass === 'Staff@12') {
        const staffUser = {
          id: 'usr_staff_gate',
          email: 'staff@gmail.com',
          full_name: 'Gate Security Staff',
          role: 'staff',
          is_active: true
        };
        commitAuthSession(staffUser, `fg_staff_${Date.now()}`);
        return { success: true, user: staffUser };
      } else {
        return { success: false, error: 'Invalid email or password' };
      }
    }

    // 3b. Direct Read-Only User Fallback (user@gmail.com / User@12)
    if (cleanEmail === 'user@gmail.com') {
      if (cleanPass === 'User@12') {
        const viewerUser = {
          id: 'usr_viewer_readonly',
          email: 'user@gmail.com',
          full_name: 'Read-Only User',
          role: 'user',
          is_active: true
        };
        commitAuthSession(viewerUser, `fg_user_${Date.now()}`);
        return { success: true, user: viewerUser };
      } else {
        return { success: false, error: 'Invalid email or password' };
      }
    }

    // 4. Check allStaff roster (custom added staff / user / admin)
    const match = (allStaff || []).find(s => s.email?.toLowerCase?.().trim() === cleanEmail);
    if (match && cleanEmail !== 'admin@gmail.com' && cleanEmail !== 'staff@gmail.com' && match.password === cleanPass) {
      const matchedUser = {
        id: match.id || `usr_${Date.now()}`,
        email: match.email,
        full_name: match.full_name || match.name || 'Gate Staff',
        role: match.role || 'staff',
        is_active: match.is_active !== false
      };
      commitAuthSession(matchedUser, `fg_tok_${Date.now()}`);
      return { success: true, user: matchedUser };
    }

    // 5. Fallback to Supabase if configured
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

  const loginAsDemoUser = (role = 'staff') => {
    if (role === 'admin') {
      const adminUser = {
        id: 'usr_admin_master',
        email: 'admin@gmail.com',
        full_name: 'System Admin',
        role: 'admin',
        is_active: true
      };
      commitAuthSession(adminUser, `fg_admin_${Date.now()}`);
    } else if (role === 'user') {
      const viewerUser = {
        id: 'usr_viewer_readonly',
        email: 'user@gmail.com',
        full_name: 'Read-Only User',
        role: 'user',
        is_active: true
      };
      commitAuthSession(viewerUser, `fg_user_${Date.now()}`);
    } else {
      const staffUser = {
        id: 'usr_staff_gate',
        email: 'staff@gmail.com',
        full_name: 'Gate Security Staff',
        role: 'staff',
        is_active: true
      };
      commitAuthSession(staffUser, `fg_staff_${Date.now()}`);
    }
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

  // Staff Account Management (Admin only — update state directly from authoritative API response)
  const addStaff = async ({ full_name, email, password, role = 'staff', is_active = true }) => {
    try {
      const res = await apiFetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: full_name, email, password, role, isActive: is_active })
      });
      const data = await res.json();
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

  const updateStaff = async (id, updates) => {
    try {
      const res = await apiFetch(`/api/staff/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });
      const data = await res.json();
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
      const data = await res.json();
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
  const isStaff = Boolean(profile && profile.role === 'staff');
  const isUser = Boolean(profile && profile.role === 'user');
  const userRole = profile?.role || null;

  return (
    <AuthContext.Provider
      value={{
        profile,
        authToken,
        isLoading,
        isAuthenticated,
        isAdmin,
        isStaff,
        isUser,
        userRole,
        allStaff,
        login,
        loginAsDemoUser,
        logout,
        refreshStaffList,
        addStaff,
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
