import React, { useState, Suspense, lazy } from 'react';
import { useAuth } from './context/AuthContext';

const StaffLoginView = lazy(() => import('./components/auth/StaffLoginView').then(m => ({ default: m.StaffLoginView })));
const ForcePasswordChangeModal = lazy(() => import('./components/auth/ForcePasswordChangeModal').then(m => ({ default: m.ForcePasswordChangeModal })));
const UserReadOnlyScreen = lazy(() => import('./components/user/UserReadOnlyScreen').then(m => ({ default: m.UserReadOnlyScreen })));
const PermitVerificationScreen = lazy(() => import('./components/permit/PermitVerificationScreen').then(m => ({ default: m.PermitVerificationScreen })));
const StaffSimpleScreen = lazy(() => import('./components/staff/StaffSimpleScreen').then(m => ({ default: m.StaffSimpleScreen })));
const AdminDashboard = lazy(() => import('./components/admin/AdminDashboard').then(m => ({ default: m.AdminDashboard })));

const ScreenFallback = () => (
  <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center text-slate-600 dark:text-slate-400 space-y-3 transition-colors">
    <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center animate-pulse">
      <span className="w-3 h-3 bg-emerald-500 dark:bg-emerald-400 rounded-full" />
    </div>
    <p className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
      Loading FLEET GATE...
    </p>
  </div>
);

export const App = () => {
  const { isAuthenticated, isLoading, isAdmin, isUser, isPermit, mustChangePassword } = useAuth();
  const [adminViewMode, setAdminViewMode] = useState('admin'); // 'admin' | 'staff'

  if (isLoading) {
    return <ScreenFallback />;
  }

  // 1. Mandatory Private Access Gate (NO LOGIN = NO ACCESS)
  // Opening the URL displays the Login Page. Unauthenticated users cannot access any internal screen.
  if (!isAuthenticated) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <StaffLoginView />
      </Suspense>
    );
  }

  // 1b. Force first-login password change before accessing any dashboard (e.g. Temporary Admin)
  if (mustChangePassword) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <ForcePasswordChangeModal />
      </Suspense>
    );
  }

  // 2. Authenticated USER (Read-Only): Strictly view-only dashboards, records & reports
  if (isUser) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <UserReadOnlyScreen />
      </Suspense>
    );
  }

  // 2b. Authenticated PERMIT TEAM: Directed exclusively to Section 2 — Permit / Team Verification
  if (isPermit) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <PermitVerificationScreen />
      </Suspense>
    );
  }

  // 3. Authenticated STAFF: Directed to permitted Staff Vehicle Entry workspace
  if (!isAdmin) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <StaffSimpleScreen />
      </Suspense>
    );
  }

  // 3. Authenticated Admin: Directed to complete Admin Console (with toggle to preview Staff screen)
  if (adminViewMode === 'staff') {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <div className="relative">
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 flex items-center justify-between text-xs text-amber-800 dark:text-amber-300 font-semibold sticky top-0 z-50">
            <span>Viewing Staff Screen (Admin Test Mode)</span>
            <button
              onClick={() => setAdminViewMode('admin')}
              className="px-2.5 py-1 bg-amber-500 text-slate-950 rounded font-bold hover:bg-amber-400 transition cursor-pointer"
            >
              Return to Admin Console
            </button>
          </div>
          <StaffSimpleScreen />
        </div>
      </Suspense>
    );
  }

  // Admin Console: Complete Admin Dashboard
  return (
    <Suspense fallback={<ScreenFallback />}>
      <AdminDashboard onOpenStaffView={() => setAdminViewMode('staff')} />
    </Suspense>
  );
};
