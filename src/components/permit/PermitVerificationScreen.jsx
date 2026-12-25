import React, { useState, useMemo, useEffect, useRef } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { useLorryData } from '../../context/LorryDataContext';
import { useAuth } from '../../context/AuthContext';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { ThemeToggle } from '../common/ThemeToggle';
import { sortTeamsInOrder } from '../../utils/teamOrder';
import { PermitVerificationSection } from './PermitVerificationSection';
import {
  ALL_SITES,
  getSitePageBgClass,
  getSiteHeaderClass,
  getSiteHeaderBadgeClass,
  getSitePillActiveClass
} from '../../utils/siteTheme';

/**
 * Dedicated workspace for the individual Permit Team login (`role === 'permit'`).
 * Displays ONLY Section 2 — Permit / Team Verification across permitted sites,
 * with zero IN, OUT, Management Dashboard, or report/stats exposure.
 */
export const PermitVerificationScreen = () => {
  const {
    movements = [],
    activeLocation = 'Site A',
    setActiveLocation,
    siteLocations = ALL_SITES,
    allowedSites = siteLocations,
    canAccessAllSites = false,
    teams = [],
    todayIST,
    syncStatus,
    isSyncing,
    refreshData,
    verifyMovementPermit,
    getMovementTripNumber
  } = useLorryData();
  const { logout, profile } = useAuth();

  const [locationScope, setLocationScope] = useState(() => (canAccessAllSites ? 'ALL' : activeLocation));
  const [selectedDate, setSelectedDate] = useState(todayIST);
  const prevTodayRef = useRef(todayIST);

  useEffect(() => {
    if (prevTodayRef.current !== todayIST) {
      const oldToday = prevTodayRef.current;
      prevTodayRef.current = todayIST;
      setSelectedDate(prev => (prev === oldToday ? todayIST : prev));
    }
  }, [todayIST]);

  useEffect(() => {
    setLocationScope(prev => {
      if (prev === 'ALL' && canAccessAllSites) return 'ALL';
      if (allowedSites.includes(prev)) return prev;
      if (allowedSites.includes(activeLocation)) return activeLocation;
      return allowedSites[0] || 'Site A';
    });
  }, [activeLocation, allowedSites, canAccessAllSites]);

  const effectiveLocationFilter =
    locationScope === 'ALL' && canAccessAllSites
      ? 'ALL'
      : allowedSites.includes(locationScope)
      ? locationScope
      : activeLocation;

  const allowedSitesSet = useMemo(() => new Set(allowedSites), [allowedSites]);
  const orderedTeams = useMemo(() => sortTeamsInOrder(teams), [teams]);

  const scopedMovements = useMemo(() => {
    if (effectiveLocationFilter === 'ALL') {
      return (movements || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    return (movements || []).filter(m => (m.location || 'Site A') === effectiveLocationFilter);
  }, [movements, effectiveLocationFilter, allowedSitesSet]);

  return (
    <div className={`min-h-screen text-[#344054] dark:text-[#F1F5F9] flex flex-col font-sans pb-12 transition-colors duration-200 ${getSitePageBgClass(effectiveLocationFilter)}`}>
      {/* Header */}
      <header className={`backdrop-blur-md sticky top-0 z-30 safe-top shadow-xs transition-colors ${getSiteHeaderClass(effectiveLocationFilter)}`}>
        <div className="max-w-7xl w-full mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#12A89A] to-[#0E8378] flex items-center justify-center text-white shadow-md">
              <TipperTruckIcon className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight leading-none">
                  <span className="text-slate-900 dark:text-white">FLEET</span>
                  <span className="text-[#12A89A] dark:text-[#4AE0D2]">GATE</span>
                </h1>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider text-white border shadow-xs ${getSiteHeaderBadgeClass(effectiveLocationFilter)}`}>
                  <ShieldCheck className="w-3 h-3" />
                  <span>{effectiveLocationFilter === 'ALL' ? 'All Sites · Operations Permit Verify' : `${effectiveLocationFilter} · Operations Permit Verify`}</span>
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
                Private Operations Dashboard · Permit &amp; Duty Team Verification Only
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <div
              role="group"
              aria-label="Select Gate Location"
              className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D]"
            >
              {canAccessAllSites && (
                <button
                  type="button"
                  onClick={() => setLocationScope('ALL')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                    locationScope === 'ALL'
                      ? getSitePillActiveClass('ALL')
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  All Sites
                </button>
              )}
              {allowedSites.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => {
                    setLocationScope(loc);
                    if (loc !== activeLocation) setActiveLocation?.(loc);
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                    locationScope === loc
                      ? getSitePillActiveClass(loc)
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>

            <ThemeToggle className="w-9 h-9" />

            <span className="text-xs text-[#0E8378] dark:text-[#4AE0D2] font-bold hidden sm:inline px-2.5 py-1 rounded-lg bg-[#12A89A]/12 border border-[#12A89A]/30">
              {profile?.full_name || 'Permit Team'}
            </span>
            <button
              onClick={logout}
              className="h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-[#E34B3F]/10 hover:text-[#E34B3F] dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200 dark:border-[#24324D] transition shadow-xs flex items-center cursor-pointer"
              title="Sign Out"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-5">
        <div className="bg-white/95 dark:bg-[#131C31]/95 border border-slate-200/80 dark:border-[#24324D] rounded-2xl px-4 py-2.5 text-xs flex items-center justify-between text-slate-700 dark:text-slate-300 shadow-xs">
          <div className="flex items-center space-x-2.5">
            <span className={`w-2.5 h-2.5 rounded-full ${syncStatus === 'live' ? 'bg-[#35A66F] animate-pulse' : 'bg-[#D7A52E]'}`} />
            <span className="font-semibold">
              {syncStatus === 'live'
                ? 'Live Sync Active · Real-time Permit Verification Queue'
                : 'Syncing with Cloud...'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => refreshData({ force: true, includeConfig: true })}
            disabled={isSyncing}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 font-bold border border-slate-200 dark:border-[#24324D] text-[11px] transition cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 text-[#12A89A] ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>

        <PermitVerificationSection
          movements={scopedMovements}
          teams={orderedTeams}
          todayIST={todayIST}
          canVerify={true}
          onVerifyPermit={verifyMovementPermit}
          getMovementTripNumber={getMovementTripNumber}
          selectedDate={selectedDate}
          onDateChange={setSelectedDate}
          title="Permit / Team Verification Queue"
        />
      </main>
    </div>
  );
};
