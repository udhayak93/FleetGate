import React, { useEffect, useState } from 'react';
import { ShieldAlert, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../utils/api';
import { StaffSimpleScreen } from '../staff/StaffSimpleScreen';
import { PermitVerificationScreen } from '../permit/PermitVerificationScreen';

/**
 * Completely separate, private Operations Dashboard (/operations).
 * - Uses existing Operations Staff (staff@gmail.com) and Permit Team (permit@123) accounts.
 * - Verifies role & permitted sections with the backend (/api/operations/access):
 *   * staff  -> Vehicle IN & Vehicle OUT sections ONLY (Permit Verification hidden & blocked)
 *   * permit -> Permit / Team Verification section ONLY (Vehicle IN & OUT hidden & blocked)
 * - Blocks all other users (Admin/Management, Read-Only User, Temp Admin, unauthenticated).
 */
export const OperationsDashboard = () => {
  const { profile, authToken, logout, isStaff, isPermit } = useAuth();
  const [accessState, setAccessState] = useState({
    checking: true,
    authorized: isStaff || isPermit,
    allowedSections: isPermit ? ['permit'] : isStaff ? ['in', 'out'] : [],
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
            allowedSections: Array.isArray(data.allowedSections) ? data.allowedSections : (isPermit ? ['permit'] : ['in', 'out']),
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
            allowedSections: isPermit ? ['permit'] : ['in', 'out'],
            error: null
          });
        }
      } catch {
        if (!cancelled) {
          setAccessState({
            checking: false,
            authorized: isStaff || isPermit,
            allowedSections: isPermit ? ['permit'] : ['in', 'out'],
            error: null
          });
        }
      }
    };

    verifyAccess();
    return () => {
      cancelled = true;
    };
  }, [profile?.id, profile?.role, authToken, isStaff, isPermit]);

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

  // Permit Team: ONLY Permit / Team Verification Section (no Vehicle IN, no Vehicle OUT)
  if (isPermit && accessState.allowedSections.includes('permit')) {
    return <PermitVerificationScreen />;
  }

  // Operations Staff: ONLY Vehicle IN and Vehicle OUT Sections (no Permit Verification)
  if (isStaff && accessState.allowedSections.includes('in') && accessState.allowedSections.includes('out')) {
    return <StaffSimpleScreen />;
  }

  return null;
};
