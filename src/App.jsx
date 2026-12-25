import React, { useState, useEffect, Suspense, lazy } from 'react';
import { useAuth } from './context/AuthContext';

const StaffLoginView = lazy(() => import('./components/auth/StaffLoginView').then(m => ({ default: m.StaffLoginView })));
const ForcePasswordChangeModal = lazy(() => import('./components/auth/ForcePasswordChangeModal').then(m => ({ default: m.ForcePasswordChangeModal })));
const UserReadOnlyScreen = lazy(() => import('./components/user/UserReadOnlyScreen').then(m => ({ default: m.UserReadOnlyScreen })));
const OperationsDashboard = lazy(() => import('./components/operations/OperationsDashboard').then(m => ({ default: m.OperationsDashboard })));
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

function getCurrentPath() {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname || '/';
}

export const App = () => {
  const { isAuthenticated, isLoading, isAdmin, isUser, isStaff, isPermit, mustChangePassword } = useAuth();
  const [pathname, setPathname] = useState(getCurrentPath);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePop = () => setPathname(getCurrentPath());
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  // Enforce strict route separation between Management Dashboard (/), Read-Only (/), and Operations Dashboard (/operations)
  useEffect(() => {
    if (typeof window === 'undefined' || isLoading || !isAuthenticated || mustChangePassword) return;
    const isOpsUser = isStaff || isPermit;
    if (isOpsUser && pathname !== '/operations') {
      const hash = window.location.hash || '';
      window.history.replaceState(null, '', `/operations${hash}`);
      setPathname('/operations');
    } else if (!isOpsUser && pathname.startsWith('/operations')) {
      window.history.replaceState(null, '', '/');
      setPathname('/');
    }
  }, [isLoading, isAuthenticated, mustChangePassword, isStaff, isPermit, pathname]);

  if (isLoading) {
    return <ScreenFallback />;
  }

  // 1. Mandatory Private Access Gate (NO LOGIN = NO ACCESS, including direct /operations URL visits)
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

  // 2. Completely Separate Private Operations Dashboard (/operations):
  // Accessible strictly by existing Operations Staff (IN & OUT) and Permit Team (Verification only) accounts.
  if (isStaff || isPermit) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <OperationsDashboard />
      </Suspense>
    );
  }

  // 3. Authenticated USER (Read-Only): Strictly view-only dashboards, records & reports (blocked from /operations)
  if (isUser) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <UserReadOnlyScreen />
      </Suspense>
    );
  }

  // 4. Management / Admin Console: Separate Management Dashboard (blocked from /operations)
  if (isAdmin) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <AdminDashboard />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<ScreenFallback />}>
      <StaffLoginView />
    </Suspense>
  );
};
