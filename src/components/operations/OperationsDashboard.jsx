import React, { useEffect, useState } from 'react';
import { ShieldAlert, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../utils/api';
import { StaffSimpleScreen } from '../staff/StaffSimpleScreen';

/**
 * Unified Staff / Operations Workspace (/operations).
 * - Uses existing Operations Staff (staff@gmail.com) and individual Permit Team (permit@123) accounts.
 * - Verifies role & permitted sections with the backend (/api/operations/access):
 *   * staff  -> Staff Dashboard Sections 1 & 3 (Vehicle IN & Vehicle OUT; Permit section hidden & blocked)
 *   * permit -> Same Staff Dashboard Section 2 ONLY (Permit / Team Verification; IN & OUT hidden & blocked)
 * - Blocks all other users (Admin/Management, Read-Only User, Temp Admin, unauthenticated).
 */
export const OperationsDashboard = () => {
  const { profile, authToken, logout, isStaff, isPermit } = useAuth();
  const staffFallbackSections = profile?.staff_mode === 'in'
    ? ['in']
    : (profile?.staff_mode === 'out' ? ['out'] : ['in', 'out']);
  const [accessState, setAccessState] = useState({
    checking: true,
    authorized: isStaff || isPermit,
    allowedSections: isPermit ? ['permit'] : isStaff ? staffFallbackSections : [],
    error: null
  });

  useEffect(() => {
    let cancelled = false;

    if (!isStaff && !isPermit) {
      setAccessState({
        checking: false,
        authorized: false,
        allowedSections: [],
        error: 'Access Denied: Only authorized Operations Staff and Permit Team accounts can access the Operations Dashboard.'
      });
      return;
    }

    const verifyAccess = async () => {
      try {
        const res = await apiFetch('/api/operations/access', {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data?.authorized) {
          setAccessState({
            checking: false,
            authorized: true,
            allowedSections: Array.isArray(data.allowedSections) ? data.allowedSections : (isPermit ? ['permit'] : staffFallbackSections),
            error: null
          });
        } else if (res.status === 403 || res.status === 401) {
          setAccessState({
            checking: false,
            authorized: false,
            allowedSections: [],
            error: data?.error || 'Forbidden: Not authorized for Operations Dashboard.'
          });
        } else {
          // Offline fallback strictly matching authenticated JWT role
          setAccessState({
            checking: false,
            authorized: isStaff || isPermit,
            allowedSections: isPermit ? ['permit'] : staffFallbackSections,
            error: null
          });
        }
      } catch {
        if (!cancelled) {
          setAccessState({
            checking: false,
            authorized: isStaff || isPermit,
            allowedSections: isPermit ? ['permit'] : staffFallbackSections,
            error: null
          });
        }
      }
    };

    verifyAccess();
    return () => {
      cancelled = true;
    };
  }, [profile?.id, profile?.role, profile?.staff_mode, authToken, isStaff, isPermit]);

  if (accessState.checking && !accessState.authorized) {
    return (
      <div className="min-h-screen bg-[#EFF6FF] dark:bg-[#08142B] flex flex-col items-center justify-center space-y-3 text-slate-600 dark:text-slate-300">
        <Loader2 className="w-7 h-7 animate-spin text-[#3478E5]" />
        <p className="text-xs font-bold uppercase tracking-wider">Verifying Operations Access...</p>
      </div>
    );
  }

  if (!accessState.authorized || (!isStaff && !isPermit)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B1120] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white dark:bg-[#131C31] border border-rose-300 dark:border-rose-800 rounded-3xl p-6 text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">
            Operations Dashboard Access Restricted
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {accessState.error || 'Only authorized Operations Staff and Permit Team accounts can access this workspace.'}
          </p>
          <button
            type="button"
            onClick={logout}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black cursor-pointer"
          >
            Return to Sign In
          </button>
        </div>
      </div>
    );
  }

  // Render the SAME Staff Dashboard for Operations Staff (mode-scoped Sections 1 / 3) and Permit Team (Section 2 only)
  if (
    (isPermit && accessState.allowedSections.includes('permit')) ||
    (isStaff && (accessState.allowedSections.includes('in') || accessState.allowedSections.includes('out')))
  ) {
    return <StaffSimpleScreen allowedSections={accessState.allowedSections} />;
  }

  return null;
};
