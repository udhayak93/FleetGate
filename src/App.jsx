import React, { useState } from 'react';
import { useAuth } from './context/AuthContext';
import { StaffLoginView } from './components/auth/StaffLoginView';
import { StaffEntryScreen } from './components/staff/StaffEntryScreen';
import { AdminDashboard } from './components/admin/AdminDashboard';

export const App = () => {
  const { isAuthenticated, isLoading, isAdmin, profile } = useAuth();
  const [adminViewMode, setAdminViewMode] = useState('admin'); // 'admin' | 'staff'

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center text-slate-600 dark:text-slate-400 space-y-3 transition-colors">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center animate-pulse">
          <span className="w-3 h-3 bg-amber-500 dark:bg-amber-400 rounded-full" />
        </div>
        <p className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
          Loading FLEET GATE...
        </p>
      </div>
    );
  }

  // 1. If not authenticated: Show Professional Staff Login Page
  if (!isAuthenticated || !profile) {
    return <StaffLoginView />;
  }

  // 2. If authenticated as Admin:
  if (isAdmin) {
    // If Admin chooses to preview Staff Entry Screen in Test Mode:
    if (adminViewMode === 'staff') {
      return (
        <div className="relative">
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 flex items-center justify-between text-xs text-amber-800 dark:text-amber-300 font-semibold sticky top-0 z-50">
            <span>Viewing Staff Entry Screen (Admin Test Mode)</span>
            <button
              onClick={() => setAdminViewMode('admin')}
              className="px-2.5 py-1 bg-amber-500 text-slate-950 rounded font-bold hover:bg-amber-400 transition cursor-pointer"
            >
              Return to Admin Console
            </button>
          </div>
          <StaffEntryScreen />
        </div>
      );
    }

    // Default Admin view: Complete Admin Dashboard
    return (
      <AdminDashboard onOpenStaffView={() => setAdminViewMode('staff')} />
    );
  }

  // 3. If authenticated as Staff: Directly show Dedicated Staff Vehicle Entry Screen
  return (
    <StaffEntryScreen />
  );
};
