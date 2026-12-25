import React, { useState, useEffect, useCallback, Suspense, lazy } from 'react';
import { useAuth } from './context/AuthContext';

const StaffLoginView = lazy(() => import('./components/auth/StaffLoginView').then(m => ({ default: m.StaffLoginView })));
const ForcePasswordChangeModal = lazy(() => import('./components/auth/ForcePasswordChangeModal').then(m => ({ default: m.ForcePasswordChangeModal })));
const UserReadOnlyScreen = lazy(() => import('./components/user/UserReadOnlyScreen').then(m => ({ default: m.UserReadOnlyScreen })));
const OperationsDashboard = lazy(() => import('./components/operations/OperationsDashboard').then(m => ({ default: m.OperationsDashboard })));
const ExecutiveManagementDashboard = lazy(() => import('./components/executive/ExecutiveManagementDashboard').then(m => ({ default: m.ExecutiveManagementDashboard })));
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
  const { profile, isAuthenticated, isLoading, isAdmin, isUser, isStaff, isPermit, mustChangePassword } = useAuth();
  const [pathname, setPathname] = useState(getCurrentPath);
  const [adminInitialTab, setAdminInitialTab] = useState('movements');
  const isTempAdmin = Boolean(isAdmin && profile?.is_temporary_admin);
  const isPermanentAdmin = Boolean(isAdmin && !isTempAdmin);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePop = () => setPathname(getCurrentPath());
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const navigateTo = useCallback((targetPath) => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    setPathname(targetPath);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Enforce strict role-based separation between:
  // - /operations (Operations Staff IN/OUT & Permit Verification Team only)
  // - /executive  (Dedicated Executive Management Dashboard for Permanent Admin only)
  // - /admin      (Full Admin Console / Temp Admin Delete-Only Gate Movements)
  // - /           (Read-Only User Dashboard for USER role)
  useEffect(() => {
    if (typeof window === 'undefined' || isLoading || !isAuthenticated || mustChangePassword) return;
    const hash = window.location.hash || '';

    if (isStaff || isPermit) {
      if (pathname !== '/operations') {
        window.history.replaceState(null, '', `/operations${hash}`);
        setPathname('/operations');
      }
      return;
    }

    if (isTempAdmin) {
      if (pathname !== '/admin') {
        window.history.replaceState(null, '', `/admin${hash}`);
        setPathname('/admin');
      }
      return;
    }

    if (isPermanentAdmin) {
      if (pathname !== '/executive' && pathname !== '/admin') {
        window.history.replaceState(null, '', `/executive${hash}`);
        setPathname('/executive');
      }
      return;
    }

    if (isUser && (pathname.startsWith('/operations') || pathname.startsWith('/executive') || pathname.startsWith('/admin'))) {
      window.history.replaceState(null, '', '/');
      setPathname('/');
    }
  }, [isLoading, isAuthenticated, mustChangePassword, isStaff, isPermit, isTempAdmin, isPermanentAdmin, isUser, pathname]);

  if (isLoading) {
    return <ScreenFallback />;
  }

  // 1. Mandatory Private Access Gate (NO LOGIN = NO ACCESS, including direct /executive or /operations URLs)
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

  // 3. Authenticated USER (Read-Only): Strictly view-only dashboards, records & reports
  if (isUser) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <UserReadOnlyScreen />
      </Suspense>
    );
  }

  // 4. Dedicated Executive Management Dashboard (/executive) & Admin Console (/admin)
  if (isAdmin) {
    if (isPermanentAdmin && pathname !== '/admin') {
      return (
        <Suspense fallback={<ScreenFallback />}>
          <ExecutiveManagementDashboard
            onOpenAdminConsole={(tab = 'movements') => {
              setAdminInitialTab(tab || 'movements');
              navigateTo('/admin');
            }}
          />
        </Suspense>
      );
    }

    return (
      <Suspense fallback={<ScreenFallback />}>
        <AdminDashboard
          initialTab={adminInitialTab}
          onOpenExecutiveDashboard={isPermanentAdmin ? () => navigateTo('/executive') : undefined}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<ScreenFallback />}>
      <StaffLoginView />
    </Suspense>
  );
};
