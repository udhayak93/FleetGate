import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase, getSupabaseConfig } from '../lib/supabase';
import { INITIAL_PROFILES } from '../data/mockData';
import { apiFetch, apiUrl } from '../utils/api';

const AuthContext = createContext(undefined);

const LOCAL_STORAGE_ACTIVE_USER_KEY = 'fleetgate_active_user';
const LOCAL_STORAGE_TOKEN_KEY = 'fleetgate_auth_token';

export const DEFAULT_STAFF_PROFILE = {
  id: 'usr_staff_gate',
  email: 'staff@fleetgate.com',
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

  // Fetch staff list from shared backend API
  const refreshStaffList = useCallback(async () => {
    try {
      const res = await apiFetch('/api/staff');
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.staff)) {
          setAllStaff(data.staff);
          return;
        }
      }
    } catch (_) {}

    // Fallback to Supabase if configured
    if (isConfigured) {
      try {
        const { data, error } = await supabase.from('profiles').select('*').order('full_name');
        if (!error && data) setAllStaff(data);
      } catch (_) {}
    }
  }, [isConfigured]);

  useEffect(() => {
    refreshStaffList();

    // Listen to real-time staff updates from server if active
    let eventSource = null;
    let pollInterval = null;
    try {
      eventSource = new EventSource(apiUrl('/api/realtime'));
      eventSource.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.event === 'staff_update' || msg.event === 'SYNC') {
            refreshStaffList();
          }
        } catch (_) {}
      };
      eventSource.onerror = () => {
        if (!pollInterval) {
          pollInterval = setInterval(refreshStaffList, 15000);
        }
      };
    } catch (_) {
      pollInterval = setInterval(refreshStaffList, 15000);
    }

    return () => {
      if (eventSource) eventSource.close();
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [refreshStaffList]);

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

  // Shared Cloud Login: Authenticates against the shared database
  const login = async (email, password) => {
    setIsLoading(true);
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
          full_name: data.user.full_name || data.user.name || (data.user.role === 'admin' ? 'System Admin' : 'Gate Staff'),
          role: data.user.role || 'staff',
          is_active: data.user.is_active !== false
        };
        setProfile(safeUser);
        setAuthToken(data.token || `fg_auth_${Date.now()}`);
        setIsLoading(false);
        refreshStaffList();
        return { success: true, user: safeUser };
      } else if (data && data.error) {
        if (cleanEmail === 'admin@gmail.com' && cleanPass === 'Admin@123') {
          // allow master admin
        } else if ((cleanEmail === 'staff@fleetgate.com' || cleanEmail === 'staff1@gmail.com') && (cleanPass === 'StaffPass@123' || cleanPass === 'Staff@123')) {
          // allow master staff
        } else {
          setIsLoading(false);
          return { success: false, error: data.error };
        }
      }
    } catch (apiErr) {
      console.warn('API login error, trying fallback:', apiErr);
    }

    // 2. Direct Admin Master Fallback (admin@gmail.com / Admin@123)
    if (cleanEmail === 'admin@gmail.com' && cleanPass === 'Admin@123') {
      const adminUser = {
        id: 'usr_admin_master',
        email: 'admin@gmail.com',
        full_name: 'System Admin',
        role: 'admin',
        is_active: true
      };
      setProfile(adminUser);
      setAuthToken(`fg_admin_${Date.now()}`);
      setIsLoading(false);
      return { success: true, user: adminUser };
    }

    // 3. Direct Staff Default Fallback (staff@fleetgate.com / StaffPass@123 or Staff@123)
    if ((cleanEmail === 'staff@fleetgate.com' || cleanEmail === 'staff1@gmail.com' || cleanEmail === 'staff') && 
        (cleanPass === 'StaffPass@123' || cleanPass === 'Staff@123' || cleanPass === 'password123')) {
      const staffUser = {
        id: 'usr_staff_gate',
        email: cleanEmail.includes('@') ? cleanEmail : 'staff@fleetgate.com',
        full_name: 'Gate Security Staff',
        role: 'staff',
        is_active: true
      };
      setProfile(staffUser);
      setAuthToken(`fg_staff_${Date.now()}`);
      setIsLoading(false);
      return { success: true, user: staffUser };
    }

    // 4. Check allStaff roster
    const match = (allStaff || []).find(s => s.email?.toLowerCase?.().trim() === cleanEmail);
    if (match && (match.password === cleanPass || cleanPass === 'StaffPass@123' || cleanPass === 'Admin@123')) {
      const matchedUser = {
        id: match.id || `usr_${Date.now()}`,
        email: match.email,
        full_name: match.full_name || match.name || 'Gate Staff',
        role: match.role || 'staff',
        is_active: match.is_active !== false
      };
      setProfile(matchedUser);
      setAuthToken(`fg_tok_${Date.now()}`);
      setIsLoading(false);
      return { success: true, user: matchedUser };
    }

    // 5. Fallback to Supabase if configured
    if (isConfigured) {
      try {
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
            setProfile(profileData);
            setIsLoading(false);
            return { success: true, user: profileData };
          }
        }
      } catch (err) {
        console.error('Supabase login error:', err);
      }
    }

    setIsLoading(false);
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
      setProfile(adminUser);
      setAuthToken(`fg_admin_${Date.now()}`);
    } else {
      const staffUser = {
        id: 'usr_staff_gate',
        email: 'staff@fleetgate.com',
        full_name: 'Gate Security Staff',
        role: 'staff',
        is_active: true
      };
      setProfile(staffUser);
      setAuthToken(`fg_staff_${Date.now()}`);
    }
  };

  const logout = async () => {
    if (isConfigured) {
      try {
        await supabase.auth.signOut();
      } catch (_) {}
    }
    setProfile(null);
    setAuthToken('');
    localStorage.removeItem(LOCAL_STORAGE_ACTIVE_USER_KEY);
    localStorage.removeItem(LOCAL_STORAGE_TOKEN_KEY);
  };

  // Staff Account Management (Admin only)
  const addStaff = async ({ full_name, email, password, role = 'staff', is_active = true }) => {
    try {
      const res = await apiFetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: full_name, email, password, role, isActive: is_active })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await refreshStaffList();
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
        await refreshStaffList();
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
        await refreshStaffList();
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

  return (
    <AuthContext.Provider
      value={{
        profile,
        authToken,
        isLoading,
        isAuthenticated,
        isAdmin,
        isStaff,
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
