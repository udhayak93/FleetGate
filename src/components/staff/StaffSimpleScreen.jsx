import React, { useState, useMemo, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { useLorryData } from '../../context/LorryDataContext';
import { useAuth } from '../../context/AuthContext';
import { format } from 'date-fns';
import { 
  formatLorryNumber, 
  formatStrictLorryNumber, 
  isValidLorryNumber,
  normalizeVehicleTyping,
  normalizeStrictPlateTyping,
  applyCursorSafePlateInput,
  getTripLabel, 
  getTripBadgeStyle,
  getTripColorConfig,
  replaceStateInPlate,
  extractStateFromPlate,
  getTripOrdinal,
  extractTrailingDigits,
  buildKnownVehiclesList,
  findMatchingVehicleByLastDigits,
  getLast4VehicleSuggestions
} from '../../utils/vehicleFormatter';
import { 
  Lock, Shield, X, Eye, EyeOff, RefreshCw, CheckCircle2, Search, QrCode,
  Calendar, Truck, ChevronLeft, ChevronRight, ChevronDown, History,
  Users, ArrowDownRight, ArrowUpRight, Zap, Pencil, Check, Loader2, RotateCcw
} from 'lucide-react';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { ThemeToggle } from '../common/ThemeToggle';
import { ResponsiveLogoutButton } from '../common/ResponsiveLogoutButton';
import { CustomSelect } from '../common/CustomSelect';
import { VehicleTeamEditModal } from '../common/VehicleTeamEditModal';
import { PermitVerificationSection } from '../permit/PermitVerificationSection';
import { buildGlobalFirstEntrySiteMap, countGlobalScopedUniqueVehicles, countPerSiteUniqueVehicles, getISTDateString, formatISTDisplayDate } from '../../utils/reportCalculator';
import { useDashboardMotion, useModalMotion, useTableRowReveal, useViewTransition } from '../../utils/gsapMotion';
import { getClientDeviceId } from '../../utils/api';
import { getRegisteredVehicles } from '../../utils/vehicleRegistry';
import { sortTeamsInOrder, resolveDefaultTeamForSite } from '../../utils/teamOrder';

const VehicleQrScannerModal = lazy(() =>
  import('../gate/VehicleQrScannerModal').then(m => ({ default: m.VehicleQrScannerModal }))
);

function isMovementPendingOut(m) {
  if (!m) return false;
  const exitTime = m.exit_time || m.out_time;
  if (exitTime !== null && exitTime !== undefined && String(exitTime).trim() !== '') {
    return false;
  }
  const status = String(m.status || '').trim().toUpperCase();
  if (status === 'OUT' || status === 'EXITED' || status === 'COMPLETED') {
    return false;
  }
  if (m.is_active_inside === false) {
    return false;
  }
  return status === 'IN' || status === 'INSIDE' || m.is_active_inside === true;
}
import {
  ALL_SITES,
  getSitePageBgClass,
  getSiteHeaderClass,
  getSitePillActiveClass,
  getSiteHeaderBadgeClass,
  getSiteInlineBadgeClass,
  getSiteTableHeaderGradient
} from '../../utils/siteTheme';
import {
  isPermitVerifiedMovement,
  requiresPermitVerification
} from '../permit/PermitVerificationSection';

const getCompactTeamNumber = (mov) => {
  let t = mov?.team || mov?.team_name || 'Team 1';
  if (t.includes(':')) t = t.split(':')[0].trim();
  const match = t.match(/\d+/);
  return match ? match[0] : t.replace(/team/i, '').trim() || '1';
};

const getCanonicalTeamName = (mov) => {
  let t = mov?.team || mov?.team_name || 'Team 1';
  if (t.includes(':')) t = t.split(':')[0].trim();
  return t || 'Team 1';
};

const IST_TIME_ONLY_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true
});

const IST_DATETIME_LOCAL_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
});

const formatISTTimeOnly = (isoString) => {
  if (!isoString) return '';
  try {
    const dt = new Date(isoString);
    if (isNaN(dt.getTime())) return '';
    return IST_TIME_ONLY_FORMATTER.format(dt).toUpperCase();
  } catch {
    return '';
  }
};

const formatStaffTime = (isoString, todayIST = '', istDate = '', includeDate = false) => {
  if (!isoString) return '';
  try {
    const dt = new Date(isoString);
    if (includeDate || (todayIST && istDate && istDate !== todayIST)) {
      return format(dt, 'dd MMM, hh:mm a');
    }
    return format(dt, 'hh:mm a');
  } catch {
    return '';
  }
};

const toISTDateTimeLocal = (isoString) => {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    const parts = IST_DATETIME_LOCAL_FORMATTER.formatToParts(d);
    const get = (type) => parts.find(p => p.type === type)?.value || '';
    let hh = get('hour');
    if (hh === '24') hh = '00';
    return `${get('year')}-${get('month')}-${get('day')}T${hh}:${get('minute')}`;
  } catch {
    return '';
  }
};

const istDateTimeLocalToIso = (localStr) => {
  if (!localStr || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(localStr)) return null;
  const normalized = localStr.length === 16 ? `${localStr}:00` : localStr.slice(0, 19);
  const d = new Date(`${normalized}+05:30`);
  return isNaN(d.getTime()) ? null : d.toISOString();
};

const getMovementMsFast = (m, isExit = false) => {
  if (isExit) {
    if (typeof m?._exitMs === 'number' && !isNaN(m._exitMs)) return m._exitMs;
    const t = m?.exit_time || m?.out_time || m?.updated_at;
    const ms = typeof t === 'number' ? t : Date.parse(t || '');
    return isNaN(ms) ? 0 : ms;
  }
  if (typeof m?._entryMs === 'number' && !isNaN(m._entryMs)) return m._entryMs;
  const t = m?.entry_time || m?.in_time || m?.created_at;
  const ms = typeof t === 'number' ? t : Date.parse(t || '');
  return isNaN(ms) ? 0 : ms;
};

const StaffRecordRow = React.memo(({
  mov,
  serialNumber,
  todayIST,
  isRecentOutView = false,
  tripNumber,
  teams,
  isEditingTeam,
  isCustomTeamMode,
  draftTeamValue,
  customTeamInput,
  isSavingTeam,
  isJustSaved,
  isSubmitting,
  isExiting,
  onStartTeamEdit,
  onCancelTeamEdit,
  onSaveTeamEdit,
  onDraftTeamChange,
  onCustomTeamMode,
  onCustomTeamInputChange,
  onDirectRecordOut,
  onOutPointerDown,
  canEditLimited = false,
  onStartStaffEdit,
  canEditTeamInline = false,
  canRevokeOut = false,
  onRequestRevertOut,
  isAdminActor = false,
  isReadOnlyRecords = false,
  isOutBlockedSameOperator = false
}) => {
  const isPending = mov.status === 'IN' && mov.is_active_inside;
  const needsPermit = !isAdminActor && requiresPermitVerification(mov) && !isPermitVerifiedMovement(mov);
  const entryIst = mov._istDate || (mov.entry_time ? getISTDateString(mov.entry_time) : '');
  const exitIst = mov._exitIstDate || (mov.exit_time ? getISTDateString(mov.exit_time) : '');
  const inTimeStr = formatStaffTime(mov.entry_time, todayIST, entryIst, isRecentOutView);
  const outTimeStr = mov.exit_time ? formatStaffTime(mov.exit_time, todayIST, exitIst, isRecentOutView) : null;
  const tripLabel = getTripLabel(tripNumber);
  const canonicalTeam = getCanonicalTeamName(mov);
  const compactNum = getCompactTeamNumber(mov);
  const hasTeamInList = isEditingTeam && teams.some(t => t.name === canonicalTeam);
  const siteName = mov.location || 'Site A';

  return (
    <tr
      className={`hover:bg-slate-50/90 dark:hover:bg-[#1B2640]/80 transition ${
        isPending ? 'bg-[#12A89A]/6 dark:bg-[#12A89A]/10' : ''
      }`}
    >
      {/* 1. S.No */}
      <td className="py-3.5 px-2.5 text-center font-mono text-xs font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">
        {serialNumber}
      </td>

      {/* 2. Lorry Number */}
      <td className="py-3.5 px-3 sm:px-4 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
        <div className="flex items-center space-x-2">
          <span>{mov.plate_number}</span>
          <span className={getTripBadgeStyle(tripNumber)}>{tripLabel}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
          <span className={`inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border ${getSiteInlineBadgeClass(siteName)}`}>
            {siteName}
          </span>
          {(siteName === 'UNIQUE' || siteName === 'Site UNIQUE') ? (
            <span className="inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border bg-[#6F4E37]/15 dark:bg-[#6F4E37]/30 text-[#6F4E37] dark:text-[#DEC2AC] border-[#6F4E37]/35 dark:border-[#9B7256]/55">
              Priority Authorization
            </span>
          ) : requiresPermitVerification(mov) ? (
            <span className={`inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border ${
              isPermitVerifiedMovement(mov)
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35'
            }`}>
              {isPermitVerifiedMovement(mov) ? 'Permit OK' : 'Permit Pending'}
            </span>
          ) : null}
          {mov.needs_admin_review && (
            <span
              title={mov.trip_conflict_reason || 'Conflicting vehicle history flagged for Admin review'}
              className="inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35"
            >
              Review Flag
            </span>
          )}
          {canEditLimited && (
            <button
              type="button"
              onClick={() => onStartStaffEdit(mov)}
              className="inline-flex items-center gap-1 text-[10px] font-sans font-bold px-1.5 py-0.5 rounded bg-[#6555D9]/10 hover:bg-[#6555D9]/20 text-[#6555D9] dark:text-[#A599FF] border border-[#6555D9]/25 transition cursor-pointer"
              title={`Edit Site or Vehicle Number for ${mov.plate_number}`}
              aria-label={`Edit Site or Vehicle Number for ${mov.plate_number}`}
            >
              <Pencil className="w-2.5 h-2.5" />
              <span>Edit</span>
            </button>
          )}
        </div>
      </td>

      {/* 3. OUT Button */}
      <td className="py-3.5 px-2.5 sm:px-3 text-center whitespace-nowrap">
        {isPending ? (
          isReadOnlyRecords ? (
            <span
              className="inline-flex items-center justify-center px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
              title={`Read-only view for ${mov.plate_number}`}
            >
              Inside (Read-Only)
            </span>
          ) : needsPermit ? (
            <span
              className="inline-flex items-center justify-center px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700"
              title={`Awaiting Permit / Team Verification before OUT for ${mov.plate_number}`}
            >
              Awaiting Verify
            </span>
          ) : (
            <button
              type="button"
              onMouseDown={onOutPointerDown}
              onClick={() => onDirectRecordOut(mov)}
              disabled={isSubmitting}
              className="px-3 py-1 rounded-lg bg-[#3478E5] hover:bg-[#2968CC] disabled:bg-[#3478E5]/50 active:scale-95 text-white font-bold text-xs shadow-xs transition inline-flex items-center space-x-1 cursor-pointer"
              title={`Record Quick OUT for ${mov.plate_number} (${siteName})`}
            >
              {isExiting ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <span>OUT</span>
              )}
            </button>
          )
        ) : (
          <div className="inline-flex items-center justify-center gap-1.5">
            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#35A66F]/12 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/25">
              OUT Done
            </span>
            {canRevokeOut && (
              <button
                type="button"
                onClick={() => onRequestRevertOut?.(mov)}
                disabled={isSubmitting}
                className="px-2 py-0.5 rounded-md bg-[#D7A52E]/12 hover:bg-[#D7A52E]/25 text-[#A87D16] dark:text-[#F4CB62] border border-[#D7A52E]/40 text-[10px] font-black transition cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                title={`Revoke accidental OUT for ${mov.plate_number} (${siteName})`}
                aria-label={`Revoke OUT for ${mov.plate_number}`}
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>Revoke</span>
              </button>
            )}
          </div>
        )}
      </td>

      {/* 4. IN Time */}
      <td className="py-3.5 px-3 sm:px-4 font-mono font-bold text-[#D15B1B] dark:text-[#FF9B62] whitespace-nowrap">
        {inTimeStr}
      </td>

      {/* 5. OUT Time */}
      <td className="py-3.5 px-3 sm:px-4 whitespace-nowrap">
        {isPending ? (
          <span className="text-[#A87D16] dark:text-[#F4CB62] font-mono font-bold text-xs">
            Pending
          </span>
        ) : (
          <span className="font-mono font-semibold text-[#235FC2] dark:text-[#7AB0FF]">
            {outTimeStr || 'Pending'}
          </span>
        )}
      </td>

      {/* 6. Duty Team (configured Duty Team options only) */}
      <td className="py-3.5 px-3 sm:px-4 text-xs whitespace-nowrap text-center">
        {isEditingTeam ? (
          <div
            onKeyDown={(e) => {
              if (e.key === 'Escape') onCancelTeamEdit();
            }}
            className="inline-flex items-center h-8 p-0.5 gap-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-500 shadow-sm ring-2 ring-blue-500/20"
          >
            <CustomSelect
              value={draftTeamValue}
              disabled={isSavingTeam}
              onChange={(e) => onDraftTeamChange(e.target.value)}
              className="h-6 min-w-[78px] px-2 rounded-md bg-blue-50/80 dark:bg-slate-800 border border-blue-200/80 dark:border-slate-700 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-slate-700/80"
              iconClassName="w-3 h-3 text-blue-500 dark:text-blue-400"
              title={`Select Duty Team for ${mov.plate_number}`}
            >
              {!hasTeamInList && <option value={canonicalTeam}>{canonicalTeam}</option>}
              {teams.map(t => (
                <option key={t.id} value={t.name} disabled={t.is_active === false && t.name !== canonicalTeam}>
                  {t.name}{t.is_active === false && t.name !== canonicalTeam ? ' (Disabled)' : ''}
                </option>
              ))}
            </CustomSelect>

            <button
              type="button"
              onClick={() => onSaveTeamEdit(mov)}
              disabled={isSavingTeam}
              className="h-6 px-2 inline-flex items-center justify-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
              title="Save Duty Team"
              aria-label={`Save Duty Team for ${mov.plate_number}`}
            >
              <Check className="w-3 h-3 stroke-[3]" />
              <span>Save</span>
            </button>
            <button
              type="button"
              onClick={onCancelTeamEdit}
              disabled={isSavingTeam}
              className="h-6 w-6 inline-flex items-center justify-center rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer disabled:opacity-50"
              title="Cancel"
              aria-label={`Cancel Duty Team edit for ${mov.plate_number}`}
            >
              <X className="w-3 h-3 stroke-[2.5]" />
            </button>
          </div>
        ) : (
          <div
            className={`inline-flex items-center rounded-lg border overflow-hidden shadow-2xs transition ${
              isJustSaved
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 ring-2 ring-emerald-400/30'
                : 'bg-blue-50/70 dark:bg-slate-800/80 border-blue-200/80 dark:border-slate-700'
            }`}
          >
            <span
              className={`inline-flex items-center justify-center min-w-[26px] h-7 px-2 text-xs font-black font-mono ${
                isJustSaved ? 'text-emerald-700 dark:text-emerald-300' : 'text-blue-700 dark:text-blue-300'
              }`}
              title={canonicalTeam}
            >
              {compactNum}
            </span>
            {canEditTeamInline && (
              <button
                type="button"
                onClick={() => onStartTeamEdit(mov)}
                className="h-7 px-1.5 inline-flex items-center justify-center border-l border-blue-200/80 dark:border-slate-700 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition cursor-pointer"
                title={`Edit Duty Team (${canonicalTeam})`}
                aria-label={`Edit Duty Team for ${mov.plate_number}`}
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </td>

      {/* 7. Remarks */}

      <td className="py-3.5 px-3 sm:px-4 text-xs">
        {mov.remarks || mov.entry_notes || mov.exit_remarks || mov.exit_notes ? (
          <div className="space-y-0.5 max-w-[220px]">
            {(mov.remarks || mov.entry_notes) && (
              <span className="block truncate text-slate-700 dark:text-slate-200 font-medium">
                {mov.remarks || mov.entry_notes}
              </span>
            )}
            {(mov.exit_remarks || mov.exit_notes) && (
              <span className="block truncate text-[11px] text-amber-700 dark:text-amber-300/80 font-mono">
                OUT: {mov.exit_remarks || mov.exit_notes}
              </span>
            )}
          </div>
        ) : (
          <span className="text-slate-400 dark:text-slate-600 font-mono text-xs">-</span>
        )}
      </td>
    </tr>
  );
});

export const StaffSimpleScreen = ({ allowedSections = null }) => {
  const { 
    movements, 
    weeklySummaries = [],
    historicalMovements = [],
    activeLorries = [],
    activeLocation = 'Site A',
    setActiveLocation,
    selectedSiteScope: locationScope = 'ALL',
    setSelectedSiteScope: setLocationScope,
    siteLocations = ALL_SITES,
    teams = [],
    states = [],
    tripTiers = [],
    stats,
    checkLorryInsideStatus, 
    verifyLorryInsideStatusInDB,
    getLorryTripInfo, 
    getMovementTripNumber: getGlobalMovementTripNumber,
    recordEntry, 
    recordExit,
    isSyncing,
    isInitialSyncPending = false,
    isHistoryLoading,
    historyProgress,
    syncStatus,
    pendingSyncCount = 0,
    offlineSyncNotice,
    dismissOfflineSyncNotice,
    refreshData,
    fetchActiveInsideByDate,
    assignMovementTeam,
    staffEditMovement,
    revertMovementOut,
    verifyMovementPermit,
    addTeam,
    todayIST,
    yesterdayIST,
    allowedSites = siteLocations,
    canAccessAllSites = false
  } = useLorryData();
  const { login, logout, profile, isAdmin, isStaff, isPermit, staffMode, isStaffIn, isStaffOut } = useAuth();
  const isPermitTeamOnly = Boolean(isPermit || profile?.role === 'permit');
  const effectiveStaffMode = (isStaff || profile?.role === 'staff')
    ? (staffMode || profile?.staff_mode || (Array.isArray(allowedSections) && allowedSections.length === 1 ? allowedSections[0] : null))
    : null;
  const isStaffInReadOnly = Boolean(!isAdmin && !isPermitTeamOnly && (isStaffIn || effectiveStaffMode === 'in'));
  const isStaffOutOnly = Boolean(!isAdmin && !isPermitTeamOnly && (isStaffOut || effectiveStaffMode === 'out'));
  const hasInSection = Boolean(
    !isPermitTeamOnly && (
      isAdmin ||
      (Array.isArray(allowedSections) ? allowedSections.includes('in') : true)
    )
  );
  const hasOutSection = Boolean(
    !isPermitTeamOnly && (
      isAdmin ||
      (Array.isArray(allowedSections) ? allowedSections.includes('out') : !isStaffInReadOnly)
    )
  );
  const canUseInSection = Boolean(hasInSection && (isStaff || profile?.role === 'staff' || isAdmin));
  const canPerformOutActions = Boolean(hasOutSection && !isStaffInReadOnly && (isStaff || profile?.role === 'staff' || isAdmin));
  const canViewRecordsSection = Boolean(!isPermitTeamOnly && (canUseInSection || canPerformOutActions));
  const isMovementOutBlockedForStaff = useCallback(() => false, []);

  // Persistent Site view scope: 'ALL' | 'Site A' | ... | 'UNIQUE' (Permit Team always operates on All Sites queue)
  const effectiveLocationFilter = isPermitTeamOnly
    ? (canAccessAllSites ? 'ALL' : (allowedSites[0] || 'Site A'))
    : (locationScope === 'ALL' && canAccessAllSites ? 'ALL' : (allowedSites.includes(locationScope) ? locationScope : activeLocation));
  const effectiveScopeLabel = effectiveLocationFilter === 'ALL' ? 'All Sites' : effectiveLocationFilter;
  const isSiteAView = effectiveLocationFilter === 'Site A';
  const isSiteBView = effectiveLocationFilter === 'Site B';
  const isSiteCView = effectiveLocationFilter === 'Site C';
  const isSiteDView = effectiveLocationFilter === 'Site D';
  const isSiteEView = effectiveLocationFilter === 'Site E';
  const isSiteUniqueView = effectiveLocationFilter === 'UNIQUE' || effectiveLocationFilter === 'Site UNIQUE';
  const isAllSitesView = effectiveLocationFilter === 'ALL';
  const isSiteAEntry = activeLocation === 'Site A';
  const isSiteBEntry = activeLocation === 'Site B';
  const isSiteCEntry = activeLocation === 'Site C';
  const isSiteDEntry = activeLocation === 'Site D';
  const isSiteEEntry = activeLocation === 'Site E';
  const isSiteUniqueEntry = activeLocation === 'UNIQUE' || activeLocation === 'Site UNIQUE';
  const allowedSitesSet = useMemo(() => new Set(allowedSites), [allowedSites]);

  // Pure in-memory location scoping (Site A, Site B, All Sites, or any authorized site): 0 extra network/DB queries
  const siteMovements = useMemo(() => {
    if (effectiveLocationFilter === 'ALL') {
      return (movements || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    return (movements || []).filter(m => (m.location || 'Site A') === effectiveLocationFilter);
  }, [movements, effectiveLocationFilter, allowedSitesSet]);

  const siteActiveLorries = useMemo(() => {
    if (effectiveLocationFilter === 'ALL') {
      return (activeLorries || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    return (activeLorries || []).filter(m => (m.location || 'Site A') === effectiveLocationFilter);
  }, [activeLorries, effectiveLocationFilter, allowedSitesSet]);

  // Records Date State synced reactively across IST midnight rollover
  const prevTodayRef = useRef(todayIST);
  const [selectedRecordsDate, setSelectedRecordsDate] = useState(todayIST);

  useEffect(() => {
    if (prevTodayRef.current !== todayIST) {
      const oldToday = prevTodayRef.current;
      prevTodayRef.current = todayIST;
      setSelectedRecordsDate(prev => (prev === oldToday ? todayIST : prev));
    }
  }, [todayIST]);

  // Active Vehicle States (Default: TN, AP, plus customizable KA, KL, etc.)
  const activeStates = useMemo(() => {
    const list = (states || []).filter(s => s.is_active !== false);
    return list.length > 0 ? list : [
      { code: 'TN', name: 'Tamil Nadu', is_default: true, is_active: true },
      { code: 'AP', name: 'Andhra Pradesh', is_default: false, is_active: true }
    ];
  }, [states]);

  const defaultStateCode = useMemo(() => {
    return activeStates.find(s => s.is_default)?.code || 'TN';
  }, [activeStates]);

  const [selectedState, setSelectedState] = useState(() => defaultStateCode);

  const [lorryNumber, setLorryNumber] = useState(() => `${defaultStateCode} `);
  const [remarks, setRemarks] = useState(''); // Replaced Wheel Type with optional Remarks
  const lorryInputRef = useRef(null);
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);

  const handleQrPopulateVehicle = useCallback((scannedPlate) => {
    const formatted = formatLorryNumber(scannedPlate) || String(scannedPlate || '').toUpperCase().trim();
    if (!formatted) return;
    const stateCode = extractStateFromPlate(formatted, selectedState);
    if (stateCode && activeStates.some(s => s.code === stateCode)) {
      setSelectedState(stateCode);
    }
    setAutoMatchedNotice(null);
    setErrorMsg(null);
    setLorryNumber(formatted);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        const el = lorryInputRef.current;
        if (el && typeof el.focus === 'function') {
          el.focus();
          const len = formatted.length;
          if (typeof el.setSelectionRange === 'function') {
            try { el.setSelectionRange(len, len); } catch (_) {}
          }
        }
      });
    }
  }, [activeStates, selectedState]);

  // Handler for state dropdown change (e.g. switching from TN to AP)
  const handleStateChange = (nextState) => {
    setSelectedState(nextState);
    setLorryNumber(prev => replaceStateInPlate(prev, nextState));
  };
  
  // Strict order-wise teams (Team 1, Team 2, Team 3, Team 4, ...) and per-site default (Site A -> Team 1, Site B -> Team 2)
  const orderedTeams = useMemo(() => sortTeamsInOrder(teams), [teams]);

  const [selectedTeamId, setSelectedTeamId] = useState(() => {
    try {
      const siteSaved = localStorage.getItem(`fleetgate_site_team_v1_${activeLocation}`);
      if (siteSaved) return siteSaved;
    } catch (_) {}
    return resolveDefaultTeamForSite(teams, activeLocation)?.id || (activeLocation === 'Site B' ? 'team-2' : (activeLocation === 'Site C' ? 'team-3' : (activeLocation === 'Site D' ? 'team-4' : 'team-1')));
  });

  useEffect(() => {
    let savedForSite = '';
    try {
      savedForSite = localStorage.getItem(`fleetgate_site_team_v1_${activeLocation}`) || '';
    } catch (_) {}
    const savedValid = savedForSite
      ? orderedTeams.find(t => t.id === savedForSite && t.is_active !== false)
      : null;
    const siteDefault = resolveDefaultTeamForSite(orderedTeams, activeLocation);
    const nextTeam = savedValid || siteDefault;
    if (nextTeam?.id) {
      setSelectedTeamId(prev => (prev === nextTeam.id ? prev : nextTeam.id));
    }
  }, [activeLocation, orderedTeams]);

  const [teamFilter, setTeamFilter] = useState('ALL'); // 'ALL' | team name

  const activeTeam = useMemo(() => {
    return orderedTeams.find(t => t.id === selectedTeamId) || resolveDefaultTeamForSite(orderedTeams, activeLocation);
  }, [orderedTeams, selectedTeamId, activeLocation]);

  // Quick OUT Picker Modal State (continuous multiple OUT + mobile keyboard persistence)
  const [isQuickOutPickerOpen, setIsQuickOutPickerOpen] = useState(false);
  const [quickOutSearch, setQuickOutSearch] = useState('');
  const [quickOutFeedback, setQuickOutFeedback] = useState(null);
  const quickOutSearchInputRef = useRef(null);
  const recordsSearchInputRef = useRef(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [exitingMovementId, setExitingMovementId] = useState(null);
  const submittingInRef = useRef(false);
  const submittingOutRef = useRef(false);
  const staffMainRef = useRef(null);
  const staffRecordsCardRef = useRef(null);
  const staffTbodyRef = useRef(null);
  const quickOutBackdropRef = useRef(null);
  const quickOutPanelRef = useRef(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [lastSavedInTime, setLastSavedInTime] = useState(null);
  const [lastSavedOutTime, setLastSavedOutTime] = useState(null);
  const [activeFilter, setActiveFilter] = useState('ALL'); // 'ALL' | 'MULTI_TRIP' | 'INSIDE'
  const [selectedTripFilter, setSelectedTripFilter] = useState('ALL'); // 'ALL' | 1 | 2 | 3 | '2_PLUS'
  const [searchQuery, setSearchQuery] = useState(''); // Instant Lorry Search Field state (no artificial delay)
  useDashboardMotion(staffMainRef, []);
  useViewTransition(staffRecordsCardRef, `${locationScope}_${selectedRecordsDate}_${activeFilter}_${selectedTripFilter}`);
  useTableRowReveal(staffTbodyRef, `${locationScope}_${selectedRecordsDate}_${activeFilter}_${selectedTripFilter}`);
  useModalMotion(quickOutBackdropRef, quickOutPanelRef, isQuickOutPickerOpen);

  // Vehicle & Duty Team Edit Modal State (IN Staff own IN + OUT Staff all authorized site records)
  const [editingVehicleTeamMov, setEditingVehicleTeamMov] = useState(null);

  // Inline Duty Team Editor State in Lorry Records
  const [editingTeamMovId, setEditingTeamMovId] = useState(null);
  const [draftTeamValue, setDraftTeamValue] = useState('');
  const [isCustomTeamMode, setIsCustomTeamMode] = useState(false);
  const [customTeamInput, setCustomTeamInput] = useState('');
  const [savingTeamMovId, setSavingTeamMovId] = useState(null);
  const [savedTeamMovId, setSavedTeamMovId] = useState(null);

  const canEditVehicleTeamRecord = useCallback((mov) => {
    if (!mov?.id || String(mov.id).startsWith('offline_')) return false;
    const movSite = mov.location || 'Site A';
    if (!allowedSitesSet.has(movSite)) return false;
    if (isAdmin || canPerformOutActions) return true;
    if (isStaffInReadOnly) {
      if (mov.created_by_staff_mode === 'out') return false;
      const myId = profile?.id ? String(profile.id) : null;
      const myEmail = profile?.email ? String(profile.email).toLowerCase().trim() : null;
      const ownerEmail = (mov.created_by_email || '').toLowerCase().trim();
      return Boolean(
        (myId && (mov.created_by_id === myId || mov.staff_id === myId)) ||
        (myEmail && ownerEmail === myEmail)
      );
    }
    return false;
  }, [allowedSitesSet, isAdmin, canPerformOutActions, isStaffInReadOnly, profile?.id, profile?.email]);

  const handleStartTeamEdit = useCallback((mov) => {
    if (!canEditVehicleTeamRecord(mov)) return;
    const canonical = getCanonicalTeamName(mov);
    setEditingTeamMovId(mov.id);
    setDraftTeamValue(canonical);
    setIsCustomTeamMode(false);
    setCustomTeamInput(getCompactTeamNumber(mov));
  }, [canEditVehicleTeamRecord]);

  const handleCancelTeamEdit = useCallback(() => {
    setEditingTeamMovId(null);
    setIsCustomTeamMode(false);
    setDraftTeamValue('');
    setCustomTeamInput('');
  }, []);

  const handleSaveTeamEdit = useCallback(async (mov) => {
    const finalName = String(draftTeamValue || '').trim();
    const currentTeam = getCanonicalTeamName(mov);
    if (!finalName || finalName.toLowerCase() === currentTeam.toLowerCase()) {
      handleCancelTeamEdit();
      return;
    }

    const matchedTeam = teams.find(t => t.name.toLowerCase() === finalName.toLowerCase());
    setSavingTeamMovId(mov.id);
    const res = await assignMovementTeam(
      mov.id,
      matchedTeam ? matchedTeam.name : finalName,
      matchedTeam?.id || null
    );
    setSavingTeamMovId(null);
    setEditingTeamMovId(null);
    setIsCustomTeamMode(false);
    if (res?.success) {
      setSavedTeamMovId(mov.id);
      setTimeout(() => setSavedTeamMovId(prev => (prev === mov.id ? null : prev)), 1500);
    } else if (res?.error) {
      setErrorMsg(res.error);
    }
  }, [draftTeamValue, teams, assignMovementTeam, handleCancelTeamEdit]);

  // Staff Edit Modal State (Site, Vehicle Number & IN/OUT Time)
  const [editingStaffMov, setEditingStaffMov] = useState(null);
  const [staffEditSite, setStaffEditSite] = useState('Site A');
  const [staffEditState, setStaffEditState] = useState(() => defaultStateCode);
  const [staffEditPlate, setStaffEditPlate] = useState('');
  const [staffEditEntryTime, setStaffEditEntryTime] = useState('');
  const [staffEditExitTime, setStaffEditExitTime] = useState('');
  const [staffEditError, setStaffEditError] = useState(null);
  const [staffEditSuccessNotice, setStaffEditSuccessNotice] = useState(null);
  const [isSavingStaffEdit, setIsSavingStaffEdit] = useState(false);
  const [staffEditDbCheck, setStaffEditDbCheck] = useState({ checking: false, conflict: null });

  const canStaffEditMovement = useCallback((mov) => {
    return canEditVehicleTeamRecord(mov);
  }, [canEditVehicleTeamRecord]);

  const handleStartStaffEdit = useCallback((mov) => {
    if (!canEditVehicleTeamRecord(mov)) return;
    setEditingVehicleTeamMov(mov);
  }, [canEditVehicleTeamRecord]);

  const handleLegacyStartStaffEdit = useCallback((mov) => {
    if (isStaffInReadOnly || !canPerformOutActions) return;
    const currentSite = mov.location || 'Site A';
    const nextSite = allowedSitesSet.has(currentSite) ? currentSite : (allowedSites[0] || 'Site A');
    const detected = extractStateFromPlate(mov.plate_number || '', defaultStateCode);
    const resolvedState = activeStates.some(s => s.code === detected) ? detected : defaultStateCode;
    const formatted = formatStrictLorryNumber(mov.plate_number || '', resolvedState);
    const origEntryRaw = mov.entry_time || mov.in_time || mov.created_at;
    const origExitRaw = mov.exit_time || mov.out_time || '';
    setEditingStaffMov(mov);
    setStaffEditSite(nextSite);
    setStaffEditState(resolvedState);
    setStaffEditPlate(formatted || `${resolvedState} `);
    setStaffEditEntryTime(toISTDateTimeLocal(origEntryRaw));
    setStaffEditExitTime(origExitRaw && !(mov.status === 'IN' && mov.is_active_inside) ? toISTDateTimeLocal(origExitRaw) : '');
    setStaffEditError(null);
    setStaffEditDbCheck({ checking: false, conflict: null });
  }, [canStaffEditMovement, allowedSitesSet, allowedSites, defaultStateCode, activeStates]);

  const handleCancelStaffEdit = useCallback(() => {
    if (isSavingStaffEdit) return;
    setEditingStaffMov(null);
    setStaffEditEntryTime('');
    setStaffEditExitTime('');
    setStaffEditError(null);
    setStaffEditDbCheck({ checking: false, conflict: null });
  }, [isSavingStaffEdit]);

  const handleStaffEditStateChange = useCallback((nextState) => {
    setStaffEditState(nextState);
    setStaffEditPlate(prev => replaceStateInPlate(prev || '', nextState));
    setStaffEditError(null);
  }, []);

  const handleStaffEditPlateChange = useCallback((eventOrVal) => {
    setStaffEditError(null);
    const val = typeof eventOrVal === 'string' ? eventOrVal : (eventOrVal?.target?.value ?? '');
    if (!val || val.trim() === '' || val.trim() === staffEditState) {
      setStaffEditPlate(`${staffEditState} `);
      const inputEl = typeof eventOrVal !== 'string' ? eventOrVal?.target : null;
      if (inputEl && typeof inputEl.setSelectionRange === 'function' && typeof requestAnimationFrame === 'function') {
        const prefixLen = `${staffEditState} `.length;
        requestAnimationFrame(() => {
          try {
            if (document.activeElement === inputEl) inputEl.setSelectionRange(prefixLen, prefixLen);
          } catch (_) {}
        });
      }
      return;
    }

    const applyNormalized = (normalizedVal) => {
      const stateMatch = normalizedVal.match(/^([A-Z]{2})(?:\s|$)/);
      if (stateMatch && stateMatch[1] !== staffEditState && activeStates.some(s => s.code === stateMatch[1])) {
        setStaffEditState(stateMatch[1]);
      }
      setStaffEditPlate(normalizedVal);
    };

    const strictEditTransform = (inputText) => normalizeStrictPlateTyping(inputText, { defaultState: staffEditState });
    if (typeof eventOrVal === 'string') {
      applyNormalized(strictEditTransform(val));
      return;
    }

    applyCursorSafePlateInput(eventOrVal, applyNormalized, strictEditTransform);
  }, [staffEditState, activeStates]);

  const staffEditFormattedPlate = useMemo(
    () => formatStrictLorryNumber(staffEditPlate || '', staffEditState),
    [staffEditPlate, staffEditState]
  );
  const activeStateCodes = useMemo(
    () => activeStates.map(s => String(s.code || '').toUpperCase()).filter(Boolean),
    [activeStates]
  );
  const isStaffEditPlateValid = useMemo(
    () => isValidLorryNumber(staffEditFormattedPlate, activeStateCodes),
    [staffEditFormattedPlate, activeStateCodes]
  );
  const staffEditCompactPlate = useMemo(
    () => staffEditFormattedPlate.replace(/\s+/g, '').toUpperCase(),
    [staffEditFormattedPlate]
  );
  const originalEditCompactPlate = useMemo(() => {
    if (!editingStaffMov) return '';
    return String(editingStaffMov.compact_plate || editingStaffMov.plate_number || '')
      .replace(/\s+/g, '')
      .toUpperCase();
  }, [editingStaffMov]);
  const staffEditPlateChanged = Boolean(
    editingStaffMov && staffEditCompactPlate && staffEditCompactPlate !== originalEditCompactPlate
  );

  // Live duplicate active vehicle check when staff edits vehicle number
  useEffect(() => {
    if (!editingStaffMov || !staffEditPlateChanged || !isStaffEditPlateValid) {
      setStaffEditDbCheck({ checking: false, conflict: null });
      return;
    }
    let cancelled = false;
    setStaffEditDbCheck({ checking: true, conflict: null });
    const timer = setTimeout(async () => {
      try {
        const res = await verifyLorryInsideStatusInDB(staffEditFormattedPlate, staffEditSite);
        if (cancelled) return;
        const conflictingMov = res?.activeMovement || null;
        const isOtherSameDayActive = Boolean(
          res?.isInside &&
          conflictingMov &&
          conflictingMov.id !== editingStaffMov.id
        );
        if (isOtherSameDayActive) {
          setStaffEditDbCheck({
            checking: false,
            conflict: `Vehicle ${staffEditFormattedPlate} already has an active entry today at ${conflictingMov.location || 'another site'}.`
          });
        } else {
          setStaffEditDbCheck({ checking: false, conflict: null });
        }
      } catch {
        if (!cancelled) setStaffEditDbCheck({ checking: false, conflict: null });
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editingStaffMov, staffEditPlateChanged, isStaffEditPlateValid, staffEditFormattedPlate, staffEditSite, verifyLorryInsideStatusInDB]);

  const staffEditHasExit = Boolean(
    editingStaffMov &&
    !(editingStaffMov.status === 'IN' && editingStaffMov.is_active_inside) &&
    (editingStaffMov.exit_time || editingStaffMov.out_time)
  );
  const origEditEntryLocal = useMemo(
    () => (editingStaffMov ? toISTDateTimeLocal(editingStaffMov.entry_time || editingStaffMov.in_time || editingStaffMov.created_at) : ''),
    [editingStaffMov]
  );
  const origEditExitLocal = useMemo(
    () => (staffEditHasExit ? toISTDateTimeLocal(editingStaffMov.exit_time || editingStaffMov.out_time) : ''),
    [editingStaffMov, staffEditHasExit]
  );
  const staffEditEntryChanged = Boolean(editingStaffMov && staffEditEntryTime && staffEditEntryTime !== origEditEntryLocal);
  const staffEditExitChanged = Boolean(staffEditHasExit && staffEditExitTime && staffEditExitTime !== origEditExitLocal);

  const handleSaveStaffEdit = useCallback(async (e) => {
    e?.preventDefault();
    if (!editingStaffMov || isSavingStaffEdit) return;

    if (!allowedSitesSet.has(staffEditSite)) {
      setStaffEditError('You are not authorized to assign this site.');
      return;
    }
    if (!isStaffEditPlateValid) {
      setStaffEditError(`Strict format required: ${staffEditState} [2 Digits] [1-2 Letters] [4 Digits] (e.g. ${staffEditState} 20 BV 4231).`);
      return;
    }

    const nextEntryIso = staffEditEntryChanged ? istDateTimeLocalToIso(staffEditEntryTime) : null;
    if (staffEditEntryChanged && !nextEntryIso) {
      setStaffEditError('Please enter a valid IN Time.');
      return;
    }
    const nextExitIso = staffEditExitChanged ? istDateTimeLocalToIso(staffEditExitTime) : null;
    if (staffEditExitChanged && !nextExitIso) {
      setStaffEditError('Please enter a valid OUT Time.');
      return;
    }

    const effectiveEntryIso = nextEntryIso || editingStaffMov.entry_time || editingStaffMov.in_time || editingStaffMov.created_at;
    const effectiveExitIso = staffEditHasExit ? (nextExitIso || editingStaffMov.exit_time || editingStaffMov.out_time) : null;
    if (effectiveEntryIso && effectiveExitIso && new Date(effectiveExitIso).getTime() < new Date(effectiveEntryIso).getTime()) {
      setStaffEditError('OUT Time cannot be earlier than IN Time.');
      return;
    }

    const originalSite = editingStaffMov.location || 'Site A';
    if (!staffEditPlateChanged && staffEditSite === originalSite && !staffEditEntryChanged && !staffEditExitChanged) {
      setStaffEditError('No changes made to Site, Vehicle Number, or Time.');
      return;
    }

    setIsSavingStaffEdit(true);
    setStaffEditError(null);
    try {
      const res = await staffEditMovement(editingStaffMov.id, {
        location: staffEditSite,
        plate_number: staffEditFormattedPlate,
        ...(nextEntryIso ? { entry_time: nextEntryIso } : {}),
        ...(nextExitIso ? { exit_time: nextExitIso } : {}),
        expected_updated_at: editingStaffMov.updated_at || null
      });
      if (res?.success) {
        const updated = res.movement || {};
        setEditingStaffMov(null);
        setStaffEditEntryTime('');
        setStaffEditExitTime('');
        setStaffEditDbCheck({ checking: false, conflict: null });
        setStaffEditSuccessNotice(
          `Updated ${updated.plate_number || staffEditFormattedPlate} (${updated.location || staffEditSite})`
        );
        setTimeout(() => {
          setStaffEditSuccessNotice(null);
        }, 4000);
      } else {
        setStaffEditError(res?.error || 'Failed to update movement record.');
      }
    } catch (err) {
      setStaffEditError(err?.message || 'Failed to update movement record.');
    } finally {
      setIsSavingStaffEdit(false);
    }
  }, [
    editingStaffMov,
    isSavingStaffEdit,
    allowedSitesSet,
    staffEditSite,
    isStaffEditPlateValid,
    staffEditState,
    staffEditPlateChanged,
    staffEditEntryChanged,
    staffEditExitChanged,
    staffEditEntryTime,
    staffEditExitTime,
    staffEditHasExit,
    staffEditMovement,
    staffEditFormattedPlate
  ]);

  // Staff Revoke OUT State & Handlers (site-authorized reversal back to Inside Yard)
  const [revertingStaffMov, setRevertingStaffMov] = useState(null);
  const [staffRevertReason, setStaffRevertReason] = useState('');
  const [isRevertingStaffOut, setIsRevertingStaffOut] = useState(false);
  const [staffRevertError, setStaffRevertError] = useState(null);
  const [lastRevertedOut, setLastRevertedOut] = useState(null);
  const staffRevertLockRef = useRef(false);

  const canStaffRevokeOut = useCallback((mov) => {
    if (isStaffInReadOnly || !canPerformOutActions) return false;
    if (!mov?.id || String(mov.id).startsWith('offline_')) return false;
    if (mov.status === 'IN' && mov.is_active_inside) return false;
    if (!mov.exit_time && !mov.out_time) return false;
    const movSite = mov.location || 'Site A';
    return allowedSitesSet.has(movSite);
  }, [isStaffInReadOnly, canPerformOutActions, allowedSitesSet]);

  const handleStartStaffRevertOut = useCallback((mov) => {
    if (!canStaffRevokeOut(mov)) return;
    setRevertingStaffMov(mov);
    setStaffRevertReason('');
    setStaffRevertError(null);
  }, [canStaffRevokeOut]);

  const handleCancelStaffRevertOut = useCallback(() => {
    if (isRevertingStaffOut) return;
    setRevertingStaffMov(null);
    setStaffRevertReason('');
    setStaffRevertError(null);
  }, [isRevertingStaffOut]);

  const handleConfirmStaffRevertOut = useCallback(async () => {
    if (!revertingStaffMov || staffRevertLockRef.current || !revertMovementOut) return;
    staffRevertLockRef.current = true;
    setIsRevertingStaffOut(true);
    setStaffRevertError(null);
    try {
      const res = await revertMovementOut(revertingStaffMov.id, staffRevertReason.trim());
      if (res?.success) {
        setLastRevertedOut({
          plate: revertingStaffMov.plate_number,
          site: revertingStaffMov.location || 'Site A',
          reason: staffRevertReason.trim()
        });
        setRevertingStaffMov(null);
        setStaffRevertReason('');
        setTimeout(() => {
          setLastRevertedOut(null);
        }, 5000);
      } else {
        setStaffRevertError(res?.error || 'Failed to revoke completed OUT record.');
      }
    } catch (err) {
      setStaffRevertError(err?.message || 'Failed to revoke completed OUT record.');
    } finally {
      setIsRevertingStaffOut(false);
      staffRevertLockRef.current = false;
    }
  }, [revertingStaffMov, staffRevertReason, revertMovementOut]);

  // Admin Login Modal State (Staff requires NO login, only Admin needs login)
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [adminLoginError, setAdminLoginError] = useState(null);
  const [isAdminLoggingIn, setIsAdminLoggingIn] = useState(false);

  // 4-Digit Vehicle Number Suggestion State (UI-only removal persisted in localStorage; never deletes DB records)
  const REMOVED_SUGGESTIONS_STORAGE_KEY = 'fleetgate_removed_vehicle_suggestions_v1';
  const [autoMatchedNotice, setAutoMatchedNotice] = useState(null);
  const [removedSuggestions, setRemovedSuggestions] = useState(() => {
    try {
      const saved = localStorage.getItem('fleetgate_removed_vehicle_suggestions_v1');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? new Set(parsed) : new Set();
    } catch {
      return new Set();
    }
  });

  const persistRemovedSuggestions = useCallback((nextSet) => {
    setRemovedSuggestions(nextSet);
    try {
      localStorage.setItem(REMOVED_SUGGESTIONS_STORAGE_KEY, JSON.stringify(Array.from(nextSet)));
    } catch (_) {}
  }, []);

  const cachedRegisteredVehicles = useMemo(() => {
    try {
      return getRegisteredVehicles();
    } catch (_) {
      return [];
    }
  }, []);

  // Comprehensive vehicle history for smart lookup (>= 1 distinct IN visit, counting live + archived history across Site A & B)
  const knownVehicles = useMemo(() => {
    const sourceMovements = Array.isArray(historicalMovements) && historicalMovements.length > 0
      ? historicalMovements
      : (movements || []);
    return buildKnownVehiclesList(sourceMovements, todayIST, cachedRegisteredVehicles);
  }, [historicalMovements, movements, todayIST, cachedRegisteredVehicles]);

  const last4SuggestionState = useMemo(
    () =>
      getLast4VehicleSuggestions(lorryNumber, knownVehicles, selectedState, {
        minVisits: 1,
        dismissedPlates: removedSuggestions,
        limit: 16
      }),
    [lorryNumber, knownVehicles, selectedState, removedSuggestions]
  );

  const handleSelectSuggestedVehicle = (match, groupMatches = null) => {
    if (!match) return;
    setLorryNumber(match.plate);
    if (match.state && activeStates.some(s => s.code === match.state)) {
      setSelectedState(match.state);
    }
    const allMatches = Array.isArray(groupMatches) && groupMatches.length > 0
      ? groupMatches
      : (last4SuggestionState.flatMatches.filter(v => v.digits === (match.digits || extractTrailingDigits(match.plate))) || [match]);
    setAutoMatchedNotice({
      plate: match.plate,
      digits: match.digits || extractTrailingDigits(match.plate),
      bestMatch: match,
      allMatches: allMatches.length > 0 ? allMatches : [match]
    });
  };

  // UI-only removal of incorrect/unwanted vehicle suggestion (never touches MongoDB/Supabase movement records)
  const handleRemoveSuggestionGroup = (groupOrMatch) => {
    if (!groupOrMatch) return;
    const targets = Array.isArray(groupOrMatch.allMatches) && groupOrMatch.allMatches.length > 0
      ? groupOrMatch.allMatches
      : [groupOrMatch];
    const next = new Set(removedSuggestions);
    let added = false;
    for (const item of targets) {
      const compactKey = (item?.compact || item?.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (compactKey) {
        next.add(compactKey);
        added = true;
      }
    }
    if (!added) return;
    persistRemovedSuggestions(next);

    if (autoMatchedNotice) {
      const remaining = (autoMatchedNotice.allMatches || []).filter(m => {
        const k = (m.compact || m.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        return !next.has(k);
      });
      const currentKey = (autoMatchedNotice.bestMatch?.compact || autoMatchedNotice.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (remaining.length === 0) {
        setAutoMatchedNotice(null);
        setLorryNumber(`${selectedState} `);
      } else if (next.has(currentKey)) {
        const fallback = remaining[0];
        setLorryNumber(fallback.plate);
        setAutoMatchedNotice({
          plate: fallback.plate,
          digits: fallback.digits || extractTrailingDigits(fallback.plate),
          bestMatch: fallback,
          allMatches: remaining
        });
      } else {
        setAutoMatchedNotice({ ...autoMatchedNotice, allMatches: remaining });
      }
    }
  };

  const handleRestoreRemovedSuggestions = () => {
    persistRemovedSuggestions(new Set());
  };

  const handleClearAutoMatch = () => {
    setAutoMatchedNotice(null);
    setLorryNumber(`${selectedState} `);
  };

  const handleLorryNumberChange = (eventOrVal) => {
    const val = typeof eventOrVal === 'string' ? eventOrVal : (eventOrVal?.target?.value ?? '');
    if (!val || val.trim() === '' || val.trim() === selectedState) {
      setLorryNumber(`${selectedState} `);
      setAutoMatchedNotice(null);
      const inputEl = typeof eventOrVal !== 'string' ? eventOrVal?.target : null;
      if (inputEl && typeof inputEl.setSelectionRange === 'function' && typeof requestAnimationFrame === 'function') {
        const prefixLen = `${selectedState} `.length;
        requestAnimationFrame(() => {
          try {
            if (document.activeElement === inputEl) inputEl.setSelectionRange(prefixLen, prefixLen);
          } catch (_) {}
        });
      }
      return;
    }

    setAutoMatchedNotice(null);

    const applyNormalized = (normalizedVal) => {
      const stateMatch = normalizedVal.match(/^([A-Z]{2})(?:\s|$)/);
      if (stateMatch && stateMatch[1] !== selectedState && activeStates.some(s => s.code === stateMatch[1])) {
        setSelectedState(stateMatch[1]);
      }
      setLorryNumber(normalizedVal);
    };

    const matchCheck = findMatchingVehicleByLastDigits(val, knownVehicles, selectedState, {
      minVisits: 1,
      dismissedPlates: removedSuggestions
    });
    const allow4DigitQuery = Boolean(
      matchCheck.is4DigitQuery ||
      (matchCheck.isPartialQuery && Array.isArray(matchCheck.matches) && matchCheck.matches.length > 0)
    );
    const strictInTransform = (inputText) =>
      normalizeStrictPlateTyping(inputText, {
        defaultState: selectedState,
        allow4DigitQuery
      });

    if (typeof eventOrVal === 'string') {
      applyNormalized(strictInTransform(val));
      return;
    }

    applyCursorSafePlateInput(eventOrVal, applyNormalized, strictInTransform);
  };

  // Available recent dates from live operational movements (for empty-state date navigation)
  const availableDates = useMemo(() => {
    const set = new Set();
    for (let i = 0; i < (siteMovements || []).length; i++) {
      const m = siteMovements[i];
      const d = m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at);
      if (d && d !== selectedRecordsDate) set.add(d);
    }
    return Array.from(set).sort().reverse();
  }, [siteMovements, selectedRecordsDate]);

  const handlePrevRecordsDay = () => {
    const base = selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate;
    const cur = new Date(base + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() - 1);
    setSelectedRecordsDate(getISTDateString(cur));
  };

  const handleNextRecordsDay = () => {
    const base = selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate;
    const cur = new Date(base + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() + 1);
    setSelectedRecordsDate(getISTDateString(cur));
  };

  // Check strict format: [Active State] + 2 digits + 1-2 letters + 4 digits
  const isValidPlate = isValidLorryNumber(lorryNumber, activeStateCodes);
  const compactLorryNumber = (lorryNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Verify against live database records before displaying duplicate warning (global across all sites for current IST operational day)
  const [dbInsideState, setDbInsideState] = useState(null);
  const lastVerifiedRef = useRef({ key: '', ts: 0 });
  const globalActiveCount = activeLorries.length;
  const todayInCount = Number(stats?.today_in || 0);
  const todayOutCount = Number(stats?.today_out || 0);
  const liveSnapshotKey = `${globalActiveCount}:${todayInCount}:${todayOutCount}`;
  useEffect(() => {
    if (!canUseInSection || !isValidPlate || !compactLorryNumber) {
      setDbInsideState(null);
      return;
    }
    let cancelled = false;
    const checkedLocation = activeLocation;
    const cacheKey = `${todayIST}:${checkedLocation}:${compactLorryNumber}:${liveSnapshotKey}`;
    if (lastVerifiedRef.current.key === cacheKey && Date.now() - lastVerifiedRef.current.ts < 5000) {
      return;
    }
    const timer = setTimeout(async () => {
      const res = await verifyLorryInsideStatusInDB(lorryNumber, checkedLocation);
      if (!cancelled) {
        lastVerifiedRef.current = { key: cacheKey, ts: Date.now() };
        const activeMov = res?.activeMovement || null;
        const entryRaw = activeMov?.entry_time || activeMov?.in_time || activeMov?.created_at;
        setDbInsideState({
          compact: compactLorryNumber,
          todayIST,
          checkedLocation,
          isInside: Boolean(res?.isInside),
          existingSite: res?.existingSite || activeMov?.location || null,
          entryDate: res?.entryDate || (entryRaw ? getISTDateString(entryRaw) : null),
          entryDateDisplay: res?.entryDateDisplay || (entryRaw ? formatISTDisplayDate(entryRaw) : ''),
          entryTime: res?.entryTime || (entryRaw ? formatISTTimeOnly(entryRaw) : ''),
          activeMovement: activeMov,
          movement: activeMov,
          verifiedFromDB: Boolean(res?.verifiedFromDB),
          activeSnapshotCount: liveSnapshotKey
        });
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [canUseInSection, isValidPlate, compactLorryNumber, lorryNumber, activeLocation, todayIST, liveSnapshotKey, verifyLorryInsideStatusInDB]);

  const duplicateCheck = useMemo(() => {
    if (!isValidPlate || !compactLorryNumber) {
      return { isInside: false, isBlocked: false, activeMovement: null, movement: null, existingSite: null, entryDateDisplay: '', entryTime: '', isDifferentSite: false, canDirectOutHere: false };
    }
    if (
      dbInsideState &&
      dbInsideState.compact === compactLorryNumber &&
      dbInsideState.todayIST === todayIST &&
      dbInsideState.checkedLocation === activeLocation &&
      dbInsideState.activeSnapshotCount === liveSnapshotKey
    ) {
      const existingSite = dbInsideState.existingSite || dbInsideState.activeMovement?.location || activeLocation;
      const isDifferentSite = Boolean(dbInsideState.isInside && existingSite && existingSite !== activeLocation);
      const canDirectOutHere = Boolean(
        dbInsideState.isInside &&
        dbInsideState.activeMovement &&
        (locationScope === 'ALL' ? allowedSitesSet.has(existingSite) : !isDifferentSite)
      );
      const isBlocked = Boolean(dbInsideState.isInside);
      return {
        ...dbInsideState,
        existingSite,
        isDifferentSite,
        canDirectOutHere,
        isBlocked
      };
    }
    // Never flash a stale local warning before DB verification finishes
    return { isInside: false, isBlocked: false, activeMovement: null, movement: null, existingSite: null, entryDateDisplay: '', entryTime: '', isDifferentSite: false, canDirectOutHere: false };
  }, [isValidPlate, compactLorryNumber, todayIST, activeLocation, locationScope, dbInsideState, liveSnapshotKey, allowedSitesSet]);

  // Check trip history for the entered lorry at the active location (intimation for 2nd Trip, 3rd Trip, etc.)
  const tripInfo = getLorryTripInfo(lorryNumber, activeLocation);

  // Helper to format timestamp to hh:mm a (e.g. 08:30 AM)
  const formatTime = (isoString) => {
    if (!isoString) return '';
    try {
      return format(new Date(isoString), 'hh:mm a');
    } catch {
      return '';
    }
  };

  // IN Staff sees strictly their own IN records in Read-Only mode; OUT Staff / Admin see all site movements
  const roleScopedMovements = useMemo(() => {
    if (!isStaffInReadOnly) return siteMovements;
    const myId = profile?.id ? String(profile.id) : null;
    const myEmail = profile?.email ? String(profile.email).toLowerCase().trim() : null;
    return siteMovements.filter((m) => {
      if (m.created_by_staff_mode === 'out') return false;
      const ownerEmail = (m.created_by_email || '').toLowerCase().trim();
      const matchesIdentity = Boolean(
        (myId && (m.created_by_id === myId || m.staff_id === myId)) ||
        (myEmail && ownerEmail === myEmail)
      );
      if (!matchesIdentity) return false;
      return true;
    });
  }, [isStaffInReadOnly, siteMovements, profile?.id, profile?.email]);

  // Strict Date-Wise Today's Lorry Filtering: match original IN entry IST date only
  // Overnight / older open INs remain in Inside Now & Quick OUT, never carried forward into Today's Lorry
  const staffDayMovements = useMemo(() => {
    if (selectedRecordsDate === 'ALL') {
      return roleScopedMovements;
    }

    return roleScopedMovements.filter(m => {
      try {
        const entryDate = m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at);
        return entryDate === selectedRecordsDate;
      } catch {
        return false;
      }
    });
  }, [roleScopedMovements, selectedRecordsDate]);

  // Targeted fetch for unexited records when viewing a non-today date (e.g. Yesterday) without fetching all history
  useEffect(() => {
    if (
      selectedRecordsDate &&
      selectedRecordsDate !== 'ALL' &&
      selectedRecordsDate !== todayIST &&
      typeof fetchActiveInsideByDate === 'function'
    ) {
      fetchActiveInsideByDate(selectedRecordsDate, effectiveLocationFilter);
    }
  }, [selectedRecordsDate, todayIST, effectiveLocationFilter, fetchActiveInsideByDate]);

  const roleScopedActiveLorries = useMemo(() => {
    if (!isStaffInReadOnly) return siteActiveLorries;
    const myId = profile?.id ? String(profile.id) : null;
    const myEmail = profile?.email ? String(profile.email).toLowerCase().trim() : null;
    return siteActiveLorries.filter((m) => {
      if (m.created_by_staff_mode === 'out') return false;
      const ownerEmail = (m.created_by_email || '').toLowerCase().trim();
      return Boolean(
        (myId && (m.created_by_id === myId || m.staff_id === myId)) ||
        (myEmail && ownerEmail === myEmail)
      );
    });
  }, [isStaffInReadOnly, siteActiveLorries, profile?.id, profile?.email]);

  const dateScopedActiveLorries = useMemo(() => {
    if (selectedRecordsDate === todayIST || selectedRecordsDate === 'ALL') {
      return roleScopedActiveLorries;
    }
    return staffDayMovements.filter(isMovementPendingOut);
  }, [selectedRecordsDate, todayIST, roleScopedActiveLorries, staffDayMovements]);

  const globalFirstSiteMap = useMemo(
    () => buildGlobalFirstEntrySiteMap(movements),
    [movements]
  );

  // Breakdown of vehicles by their exact trip counts (site-qualified when All Sites is active so Site A + B + C + D + E = All Sites)
  const vehicleTripBreakdown = useMemo(() => {
    const vehicleTripsMap = {}; // bucketKey -> count of trips today
    const vehicleMovementsMap = {}; // bucketKey -> list of movements
    const vehiclePlateMap = {}; // bucketKey -> formatted plate number

    for (let i = 0; i < staffDayMovements.length; i++) {
      const m = staffDayMovements[i];
      const compact = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!compact) continue;
      const bucketKey = effectiveLocationFilter === 'ALL'
        ? `${m.location || 'Site A'}:${compact}`
        : compact;
      vehicleTripsMap[bucketKey] = (vehicleTripsMap[bucketKey] || 0) + 1;
      vehiclePlateMap[bucketKey] = m.plate_number;
      if (!vehicleMovementsMap[bucketKey]) vehicleMovementsMap[bucketKey] = [];
      vehicleMovementsMap[bucketKey].push(m);
    }

    // Group vehicles by their exact trip count: 1, 2, 3...
    const tripBuckets = {};
    Object.entries(vehicleTripsMap).forEach(([bucketKey, count]) => {
      if (!tripBuckets[count]) tripBuckets[count] = [];
      tripBuckets[count].push(bucketKey);
    });

    const totalUniqueVehicles = selectedRecordsDate === todayIST
      ? countPerSiteUniqueVehicles(staffDayMovements, effectiveLocationFilter).scopedUniqueCount
      : countGlobalScopedUniqueVehicles(
          staffDayMovements,
          effectiveLocationFilter,
          globalFirstSiteMap
        );
    const maxTrips = Math.max(3, ...Object.keys(tripBuckets).map(Number));

    // Dynamic categories: 1st Trip, 2nd Trip, 3rd Trip...
    const tripCategories = [];
    for (let k = 1; k <= maxTrips; k++) {
      const keys = tripBuckets[k] || [];
      if (k <= 3 || keys.length > 0) {
        tripCategories.push({
          tripNumber: k,
          label: k === 1 ? '1st Trip Vehicles' : k === 2 ? '2nd Trip Vehicles' : k === 3 ? '3rd Trip Vehicles' : `${k}th Trip Vehicles`,
          shortLabel: `${k}${k === 1 ? 'st' : k === 2 ? 'nd' : k === 3 ? 'rd' : 'th'} Trip`,
          count: keys.length,
          vehicles: keys.map(bucketKey => ({
            compact: bucketKey.includes(':') ? bucketKey.split(':').slice(1).join(':') : bucketKey,
            plate: vehiclePlateMap[bucketKey] || bucketKey,
            movements: vehicleMovementsMap[bucketKey] || []
          }))
        });
      }
    }

    return {
      vehicleTripsMap,
      tripBuckets,
      totalUniqueVehicles,
      tripCategories
    };
  }, [staffDayMovements, effectiveLocationFilter, globalFirstSiteMap]);

  // Filtered movements for display based on staff filter selection, trip count category, and search
  const displayedMovements = useMemo(() => {
    let list = staffDayMovements;

    if (activeFilter === 'RECENT_OUT') {
      // Recent OUT: strictly completed OUT records across roleScopedMovements, honoring date selection on OUT date, sorted latest OUT first
      const completedPool = roleScopedMovements.filter(
        m => !m.is_active_inside && m.status !== 'IN' && Boolean(m.exit_time || m.out_time)
      );
      if (selectedRecordsDate !== 'ALL') {
        list = completedPool.filter(m => {
          const exitDate = m._exitIstDate || getISTDateString(m.exit_time || m.out_time) || m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at);
          return exitDate === selectedRecordsDate;
        });
      } else {
        list = completedPool;
      }
    } else if (activeFilter === 'INSIDE') {
      // Strictly scope Inside Now table filter to the selected operational date (never mix yesterday into Today's Lorry Records)
      list = dateScopedActiveLorries;
    } else if (activeFilter === 'COMPLETED') {
      list = list.filter(m => !m.is_active_inside && m.status !== 'IN' && (m.status === 'OUT' || Boolean(m.exit_time || m.out_time)));
    }

    // Filter by specific Trip Count Category (1st Trip Vehicles, 2nd Trip Vehicles, 3rd Trip Vehicles, 4+ Trips, 2+ Trips)
    const getMovTierBucketKey = (m) => {
      const compact = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      return effectiveLocationFilter === 'ALL' ? `${m.location || 'Site A'}:${compact}` : compact;
    };
    if (selectedTripFilter === '2_PLUS' || activeFilter === 'MULTI_TRIP') {
      list = list.filter(m => (vehicleTripBreakdown.vehicleTripsMap[getMovTierBucketKey(m)] || 0) >= 2);
    } else if (selectedTripFilter === '4_PLUS') {
      list = list.filter(m => (vehicleTripBreakdown.vehicleTripsMap[getMovTierBucketKey(m)] || 0) >= 4);
    } else if (selectedTripFilter === 'OVERFLOW') {
      const configuredTierSet = new Set(tripTiers.map(t => t.tier));
      list = list.filter(m => !configuredTierSet.has(vehicleTripBreakdown.vehicleTripsMap[getMovTierBucketKey(m)] || 0));
    } else if (typeof selectedTripFilter === 'number') {
      list = list.filter(m => vehicleTripBreakdown.vehicleTripsMap[getMovTierBucketKey(m)] === selectedTripFilter);
    }

    if (teamFilter !== 'ALL') {
      list = list.filter(m => (m.team_name || m.team) === teamFilter);
    }

    if (searchQuery && searchQuery.trim()) {
      const cleanSearch = searchQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const upperTrimmed = searchQuery.toUpperCase().trim();
      list = list.filter(m => {
        const plateCompact = m.compact_plate || (m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const plateFormatted = (m.plate_number || m.vehicle_number || '').toUpperCase();
        return (cleanSearch && plateCompact.includes(cleanSearch)) || plateFormatted.includes(upperTrimmed);
      });
    }

    return [...list].sort((a, b) => {
      if (activeFilter === 'RECENT_OUT') {
        return getMovementMsFast(b, true) - getMovementMsFast(a, true);
      }
      return getMovementMsFast(b, false) - getMovementMsFast(a, false);
    });
  }, [staffDayMovements, roleScopedMovements, siteMovements, dateScopedActiveLorries, selectedRecordsDate, activeFilter, selectedTripFilter, vehicleTripBreakdown.vehicleTripsMap, effectiveLocationFilter, tripTiers, teamFilter, searchQuery]);

  // Progressive windowing for 10,000+ records so DOM stays light and responsive
  const [visibleRowsLimit, setVisibleRowsLimit] = useState(50);

  useEffect(() => {
    setVisibleRowsLimit(50);
  }, [locationScope, activeLocation, selectedRecordsDate, activeFilter, selectedTripFilter, teamFilter, searchQuery]);

  const visibleMovements = useMemo(
    () => displayedMovements.slice(0, visibleRowsLimit),
    [displayedMovements, visibleRowsLimit]
  );

  const handleRecordsTableScroll = useCallback((e) => {
    const el = e.currentTarget;
    if (!el || visibleRowsLimit >= displayedMovements.length) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
      setVisibleRowsLimit(prev => Math.min(prev + 100, displayedMovements.length));
    }
  }, [visibleRowsLimit, displayedMovements.length]);

  // Precompute trip numbers in O(N log N) grouped by vehicle + IST day as fallback
  const movementTripNumberMap = useMemo(() => {
    const map = new Map();
    const pool = (staffDayMovements && staffDayMovements.length > 0) ? staffDayMovements : (siteMovements || []);
    const byPlateDay = new Map();
    for (let i = 0; i < pool.length; i++) {
      const m = pool[i];
      if (!m || m.is_deleted || m.trip_number || m.visit_number) continue;
      const compact = (m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!compact) continue;
      const day = m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at) || 'day';
      const key = `${compact}:${day}`;
      let arr = byPlateDay.get(key);
      if (!arr) {
        arr = [];
        byPlateDay.set(key, arr);
      }
      arr.push(m);
    }
    byPlateDay.forEach((arr) => {
      if (arr.length <= 1) {
        if (arr[0]?.id) map.set(arr[0].id, 1);
        return;
      }
      arr.sort((a, b) => new Date(a.entry_time || a.in_time || 0) - new Date(b.entry_time || b.in_time || 0));
      for (let i = 0; i < arr.length; i++) {
        if (arr[i]?.id) map.set(arr[i].id, i + 1);
      }
    });
    return map;
  }, [staffDayMovements, siteMovements]);

  // Helper to determine exact cross-site trip number for any row in O(1)
  const getMovementTripNumber = useCallback((mov) => {
    if (!mov) return 1;
    if (getGlobalMovementTripNumber) {
      return getGlobalMovementTripNumber(mov);
    }
    if (mov.trip_number) return mov.trip_number;
    if (mov.visit_number) return mov.visit_number;
    return movementTripNumberMap.get(mov.id) || 1;
  }, [getGlobalMovementTripNumber, movementTripNumberMap]);

  // Scroll helper for IN/OUT sections
  const scrollToLorryRecords = useCallback(() => {
    const el = document.getElementById('lorry-records-section');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // Handle Lorry IN using exact mobile time + optional remarks
  const handleRecordIn = async (e) => {
    e.preventDefault();
    if (!canUseInSection || submittingInRef.current || isSubmitting) return;
    setErrorMsg(null);
    setLastSavedInTime(null);
    setLastSavedOutTime(null);

    const normPlate = formatStrictLorryNumber(lorryNumber, selectedState);
    if (!isValidLorryNumber(normPlate, activeStateCodes)) {
      setErrorMsg(`Strict format required: ${selectedState} [2 Digits] [1-2 Letters] [4 Digits] (e.g. ${selectedState} 20 BV 4231).`);
      return;
    }

    if (duplicateCheck.isInside) {
      const conflictSite = duplicateCheck.existingSite || activeLocation;
      const detail = duplicateCheck.entryDateDisplay
        ? ` (${duplicateCheck.entryDateDisplay} at ${duplicateCheck.entryTime} IST)`
        : '';
      setErrorMsg(`Vehicle ${normPlate} is already INSIDE ${conflictSite} today${detail}. Please record OUT at ${conflictSite} before entering another site.`);
      return;
    }

    // Capture exact mobile device timestamp at the moment IN is clicked
    const mobileNow = new Date();
    const exactMobileIso = mobileNow.toISOString();
    const exactFormattedTime = format(mobileNow, 'hh:mm a');
    const intendedTripNumber = tripInfo.nextTripNumber;
    const intendedTripLabel = getTripLabel(intendedTripNumber);

    submittingInRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await recordEntry({
        plateNumber: normPlate,
        location: activeLocation,
        entryGate: activeLocation,
        wheelType: '12 Wheel',
        vehicleType: '12 Wheel',
        remarks: remarks.trim(),
        entryNotes: remarks.trim(),
        team: activeTeam ? activeTeam.name : 'Team 1',
        team_name: activeTeam ? activeTeam.name : 'Team 1',
        team_id: activeTeam?.id || selectedTeamId,
        entryTime: exactMobileIso
      });

      if (!res.success) {
        setErrorMsg(res.error || 'Failed to record entry.');
      } else {
        const savedLoc = res.movement?.location || activeLocation;
        setLastSavedInTime({
          plate: normPlate,
          time: exactFormattedTime,
          tripLabel: getTripLabel(res.movement?.trip_number || intendedTripNumber),
          isSecondPlusTrip: res.movement?.requires_permit_verification === false,
          isSiteUnique: savedLoc === 'UNIQUE' || savedLoc === 'Site UNIQUE',
          requiresPermit: res.movement?.requires_permit_verification !== false,
          remarks: remarks.trim(),
          teamName: activeTeam ? activeTeam.name : 'Team 1'
        });
        setLorryNumber(`${selectedState} `);
        setRemarks('');
        setAutoMatchedNotice(null);
      }
    } finally {
      submittingInRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Fast pre-filtered list for Quick OUT modal (exact trailing-4-digits first, zero space-mismatch)
  const filteredQuickOutLorries = useMemo(() => {
    const cleanQ = quickOutSearch.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanQ) return siteActiveLorries;
    const matched = [];
    for (let i = 0; i < siteActiveLorries.length; i++) {
      const m = siteActiveLorries[i];
      const compact = m.compact_plate || (m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (compact.includes(cleanQ)) {
        matched.push({ m, exactEnd: compact.endsWith(cleanQ) ? 1 : 0 });
      }
    }
    matched.sort((a, b) => b.exactEnd - a.exactEnd);
    return matched.map(x => x.m);
  }, [siteActiveLorries, quickOutSearch]);

  const handleOutButtonPointerDown = useCallback((e) => {
    if (typeof document === 'undefined') return;
    if (
      document.activeElement === recordsSearchInputRef.current ||
      document.activeElement === quickOutSearchInputRef.current
    ) {
      e.preventDefault();
    }
  }, []);

  // Direct one-click Vehicle OUT using exact mobile time (keeps Search focused & mobile keyboard open)
  const handleDirectRecordOut = useCallback(async (movement, options = {}) => {
    const fromQuickOutModal = Boolean(options?.fromQuickOutModal);
    if (!canPerformOutActions || !movement || submittingOutRef.current || submittingInRef.current) return;
    if (isMovementOutBlockedForStaff(movement)) {
      const msg = `Blocked: OUT Staff cannot perform OUT for ${movement.plate_number} registered through your own IN entry.`;
      if (fromQuickOutModal) setQuickOutFeedback({ type: 'error', text: msg });
      else setErrorMsg(msg);
      return;
    }
    if (!isAdmin && requiresPermitVerification(movement) && !isPermitVerifiedMovement(movement)) {
      const msg = `Permit / Team Verification must be completed for ${movement.plate_number} before recording OUT.`;
      if (fromQuickOutModal) setQuickOutFeedback({ type: 'error', text: msg });
      else setErrorMsg(msg);
      return;
    }

    const wasQuickOutFocused = typeof document !== 'undefined' && document.activeElement === quickOutSearchInputRef.current;
    const wasRecordsSearchFocused = typeof document !== 'undefined' && document.activeElement === recordsSearchInputRef.current;

    if (fromQuickOutModal) setQuickOutFeedback(null);
    else setErrorMsg(null);

    submittingOutRef.current = true;
    setIsSubmitting(true);
    setExitingMovementId(movement.id);

    const mobileExitNow = new Date();
    const exactMobileExitIso = mobileExitNow.toISOString();
    const exactOutFormatted = format(mobileExitNow, 'hh:mm a');
    const exitedPlate = movement.plate_number;
    const exitedTripNumber = getMovementTripNumber(movement);
    const exitedTripLabel = getTripLabel(exitedTripNumber);

    try {
      const outSite = locationScope === 'ALL' ? (movement.location || activeLocation) : activeLocation;
      const res = await recordExit({
        movementId: movement.id,
        plateNumber: exitedPlate,
        location: outSite,
        exitGate: outSite,
        exitTime: exactMobileExitIso,
      });

      if (!res.success) {
        const errText = res.error || 'Failed to record exit.';
        if (fromQuickOutModal) setQuickOutFeedback({ type: 'error', text: errText });
        else setErrorMsg(errText);
      } else {
        setLastSavedInTime(null);
        setLastSavedOutTime({
          plate: exitedPlate,
          time: exactOutFormatted,
          tripLabel: exitedTripLabel,
          queuedOffline: Boolean(res.queuedOffline),
        });

        if (fromQuickOutModal) {
          // Stay inside Quick OUT modal for continuous multi-vehicle OUT & preserve keyboard focus
          setQuickOutSearch('');
          setQuickOutFeedback({
            type: 'success',
            text: `${exitedPlate} marked OUT at ${exactOutFormatted}${res.queuedOffline ? ' (Offline Queue)' : ''}`
          });
          if (wasQuickOutFocused && typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              const el = quickOutSearchInputRef.current;
              if (el && document.activeElement !== el) {
                try { el.focus({ preventScroll: true }); } catch (_) {}
              }
            });
          }
        } else if (wasRecordsSearchFocused) {
          // Clear searched plate and preserve mobile keyboard focus for immediate next vehicle search
          setSearchQuery('');
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              const el = recordsSearchInputRef.current;
              if (el && document.activeElement !== el) {
                try { el.focus({ preventScroll: true }); } catch (_) {}
              }
            });
          }
        }
      }
    } finally {
      submittingOutRef.current = false;
      setIsSubmitting(false);
      setExitingMovementId(null);
    }
  }, [activeLocation, locationScope, getMovementTripNumber, recordExit, isAdmin, canPerformOutActions, isMovementOutBlockedForStaff]);

  // Handle Admin Login Submission
  const handleAdminLoginSubmit = async (e) => {
    e.preventDefault();
    setAdminLoginError(null);
    setIsAdminLoggingIn(true);
    const res = await login(adminEmail, adminPassword);
    setIsAdminLoggingIn(false);

    if (!res.success) {
      setAdminLoginError(res.error || 'Invalid email or password.');
    } else {
      setIsAdminModalOpen(false);
    }
  };

  return (
    <div className={`min-h-screen text-[#344054] dark:text-[#F1F5F9] flex flex-col font-sans select-none pb-12 transition-colors duration-200 ${getSitePageBgClass(effectiveLocationFilter)}`}>
      
      {/* Top Header */}
      <header className={`backdrop-blur-md sticky top-0 z-30 safe-top shadow-xs transition-colors ${getSiteHeaderClass(effectiveLocationFilter)}`}>
        <div className="max-w-7xl w-full mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-3">
            <div className={`w-10 h-10 rounded-xl bg-gradient-to-br border flex items-center justify-center text-white shadow-md ${
              isSiteAView
                ? 'from-[#1D4ED8] to-[#2563EB] border-[#2563EB]/40 shadow-[#2563EB]/25'
                : isSiteBView
                ? 'from-[#B44BC2] to-[#E11D48] border-[#B44BC2]/40 shadow-[#B44BC2]/25'
                : isSiteCView
                ? 'from-[#059669] to-[#0D9488] border-[#059669]/40 shadow-[#059669]/25'
                : isSiteDView
                ? 'from-[#0891B2] to-[#06B6D4] border-[#0891B2]/40 shadow-[#0891B2]/25'
                : isSiteEView
                ? 'from-[#D97706] to-[#F59E0B] border-[#D97706]/40 shadow-[#D97706]/25'
                : isSiteUniqueView
                ? 'from-[#563B29] to-[#6F4E37] border-[#6F4E37]/50 shadow-[#6F4E37]/25'
                : 'from-[#AB274F] to-[#D6336C] border-[#AB274F]/40 shadow-[#AB274F]/25'
            }`}>
              <TipperTruckIcon className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight leading-none">
                  <span className="text-slate-900 dark:text-white">FLEET</span><span className={
                    isSiteAView
                      ? 'text-[#2563EB] dark:text-[#60A5FA]'
                      : isSiteBView
                      ? 'text-[#B44BC2] dark:text-[#DC84E8]'
                      : isSiteCView
                      ? 'text-[#059669] dark:text-[#34D399]'
                      : isSiteDView
                      ? 'text-[#0891B2] dark:text-[#22D3EE]'
                      : isSiteEView
                      ? 'text-[#D97706] dark:text-[#FBBF24]'
                      : isSiteUniqueView
                      ? 'text-[#6F4E37] dark:text-[#DEC2AC]'
                      : 'text-[#AB274F] dark:text-[#FF7AA2]'
                  }>GATE</span>
                </h1>
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider text-white shadow-xs border ${getSiteHeaderBadgeClass(effectiveLocationFilter)}`}>
                  {isPermitTeamOnly
                    ? (isAllSitesView ? 'All Sites · Permit Team' : `${effectiveLocationFilter} · Permit Team`)
                    : isStaffInReadOnly
                    ? (isAllSitesView ? 'All Sites · IN Staff (Read-Only)' : `${effectiveLocationFilter} · IN Staff (Read-Only)`)
                    : isStaffOutOnly
                    ? (isAllSitesView ? 'All Sites · OUT Staff' : `${effectiveLocationFilter} · OUT Staff`)
                    : (isAllSitesView ? 'All Sites · Operations IN & OUT' : `${effectiveLocationFilter} · Operations IN & OUT`)}
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
                {isPermitTeamOnly
                  ? 'Staff Dashboard · Section 2: Permit / Team Verification Only'
                  : isStaffInReadOnly
                  ? 'Staff Dashboard · Section 1: Vehicle IN + Read-Only Own IN Records'
                  : 'Staff Dashboard · Vehicle IN & Vehicle OUT'}
              </p>
            </div>
          </div>

          {/* Top Right: Site Location Switcher + Theme Toggle + Staff Profile / Logout */}
          <div className="flex flex-wrap items-center justify-end gap-2 max-w-full">
            {/* Zero-refetch Site A–E / UNIQUE / All Sites Pill Switcher (Permit Team sees All Sites only) */}
            {isPermitTeamOnly ? (
              <div
                role="group"
                aria-label="Permit Queue Location Scope"
                className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D]"
              >
                <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#AB274F] text-white shadow-xs whitespace-nowrap">
                  All Sites
                </span>
              </div>
            ) : (
              <div
                role="group"
                aria-label="Select Gate Location"
                className="inline-flex max-w-full overflow-x-auto scrollbar-none items-center p-0.5 rounded-xl bg-slate-100 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D]"
              >
                {canAccessAllSites && (
                  <button
                    type="button"
                    onClick={() => {
                      if (locationScope !== 'ALL') {
                        setErrorMsg(null);
                        setLocationScope('ALL');
                      }
                    }}
                    className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                      locationScope === 'ALL'
                        ? 'bg-[#AB274F] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    All Sites
                  </button>
                )}
                {allowedSites.map((loc) => {
                  const isSelected = locationScope === loc;
                  return (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setLastSavedInTime(null);
                        setLastSavedOutTime(null);
                        setLocationScope(loc);
                      }}
                      className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                        isSelected
                          ? getSitePillActiveClass(loc)
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {loc}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Light / Dark Mode Toggle */}
            <ThemeToggle className="w-9 h-9" />

            {isAdmin ? (
              <div className="flex items-center space-x-2">
                <span className="text-xs text-[#A87D16] dark:text-[#F4CB62] font-bold hidden sm:inline px-2.5 py-1 rounded-lg bg-[#D7A52E]/12 border border-[#D7A52E]/30">
                  Administrator
                </span>
                <ResponsiveLogoutButton onClick={logout} title="Sign Out" />
              </div>
            ) : (
              <div className="flex items-center space-x-2">
                <span className={`text-xs font-bold hidden sm:inline px-2.5 py-1 rounded-lg border ${
                  isPermitTeamOnly
                    ? 'text-[#0E8378] dark:text-[#4AE0D2] bg-[#12A89A]/12 border-[#12A89A]/30'
                    : 'text-[#235FC2] dark:text-[#7AB0FF] bg-[#3478E5]/12 border-[#3478E5]/25'
                }`}>
                  {isPermitTeamOnly ? 'Permit Team' : isStaffInReadOnly ? 'IN Staff · Read-Only' : isStaffOutOnly ? 'OUT Staff' : (profile?.full_name || 'Gate Staff')}
                </span>
                <ResponsiveLogoutButton onClick={logout} title="Sign Out to Login Page" />
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main ref={staffMainRef} className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-5">

        {/* Real-Time Shared Cloud Sync Status Bar */}
        <div data-gsap-enter className="bg-white/95 dark:bg-[#131C31]/95 glass-surface border border-slate-200/80 dark:border-[#24324D] rounded-2xl px-4 py-2.5 text-xs flex items-center justify-between text-slate-700 dark:text-slate-300 shadow-xs">
          <div className="flex items-center space-x-2.5">
            <span className={`w-2.5 h-2.5 rounded-full ${syncStatus === 'live' ? 'bg-[#35A66F] animate-pulse ring-4 ring-[#35A66F]/20' : syncStatus === 'syncing' ? 'bg-[#D7A52E] animate-spin' : 'bg-[#E34B3F]'}`} />
            <span className="font-semibold text-xs">
              {isInitialSyncPending ? (
                <span className="text-[#28A6C5] font-bold flex items-center">
                  Cached Data Loaded <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-normal hidden sm:inline">(Verifying live cloud records...)</span>
                </span>
              ) : syncStatus === 'live' ? (
                <span className="text-slate-800 dark:text-[#5EE0A0] font-bold flex items-center">
                  Shared Cloud Database Active <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-normal hidden sm:inline">(Auto-syncs all gate security devices in real time)</span>
                </span>
              ) : syncStatus === 'syncing' ? (
                <span className="text-[#D7A52E] font-semibold">Syncing with Cloud...</span>
              ) : (
                <span className="text-[#E34B3F] font-semibold">
                  Offline Cache{pendingSyncCount > 0 ? ` (${pendingSyncCount} pending sync)` : ''}
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={() => refreshData({ force: true, includeConfig: true })}
              disabled={isSyncing}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 font-bold border border-slate-200 dark:border-[#24324D] text-[11px] transition active:scale-95 shadow-xs cursor-pointer"
              title="Sync now across all phones"
            >
              <RefreshCw className={`w-3 h-3 text-[#6555D9] dark:text-[#A599FF] ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          </div>
        </div>

        {/* Success Notice: Display IN Time, Trip Label & optional Remarks immediately after saving */}
        {lastSavedInTime && (
          <div className="bg-emerald-50 dark:bg-emerald-950/80 border-2 border-emerald-500/60 rounded-xl p-3 text-emerald-800 dark:text-emerald-300 text-sm flex items-center justify-between shadow-xs">
            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
              <span className="font-bold text-slate-900 dark:text-white font-mono text-base">{lastSavedInTime.plate}</span>
              <span className={`px-2 py-0.5 rounded text-xs font-mono font-bold border ${
                lastSavedInTime.isSecondPlusTrip 
                  ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-400' 
                  : 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-900/80 dark:text-emerald-300 dark:border-emerald-600'
              }`}>
                {lastSavedInTime.tripLabel}
              </span>
              <span className="text-slate-600 dark:text-slate-300 text-xs sm:text-sm">IN Time recorded:</span>
              <span className="font-bold font-mono text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-2 py-0.5 rounded">
                {lastSavedInTime.time}
              </span>
              {lastSavedInTime.isSiteUnique ? (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#6F4E37]/15 dark:bg-[#6F4E37]/30 text-[#6F4E37] dark:text-[#DEC2AC] border border-[#6F4E37]/35 dark:border-[#9B7256]/55">
                  Priority Authorization → Ready for Vehicle OUT
                </span>
              ) : lastSavedInTime.requiresPermit === false ? (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-200 border border-sky-300/70 dark:border-sky-600/60">
                  Permit Skipped (Repeat Trip) → Ready for Vehicle OUT
                </span>
              ) : (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 border border-amber-300/70 dark:border-amber-600/60">
                  First Trip → Sent to Permit / Team Verification
                </span>
              )}
              {lastSavedInTime.remarks && (
                <span className="text-xs text-slate-700 dark:text-slate-300 italic bg-slate-100 dark:bg-emerald-900/40 px-2 py-0.5 rounded border border-slate-200 dark:border-emerald-600/40">
                  Note: {lastSavedInTime.remarks}
                </span>
              )}
            </div>
            <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold bg-emerald-100 dark:bg-emerald-900/50 px-2.5 py-1 rounded-md">✓ Saved</span>
          </div>
        )}

        {/* Success Notice: Display OUT Time immediately after saving */}
        {lastSavedOutTime && (
          <div className="bg-sky-50 dark:bg-sky-950/80 border-2 border-sky-500/60 rounded-xl p-3 text-sky-900 dark:text-sky-200 text-sm flex items-center justify-between shadow-xs">
            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
              <span className="font-bold text-slate-900 dark:text-white font-mono text-base">{lastSavedOutTime.plate}</span>
              <span className="px-2 py-0.5 rounded text-xs font-mono font-bold border bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-900/80 dark:text-sky-300 dark:border-sky-600">
                {lastSavedOutTime.tripLabel}
              </span>
              <span className="text-slate-600 dark:text-slate-300 text-xs sm:text-sm">OUT Time recorded:</span>
              <span className="font-bold font-mono text-sky-800 dark:text-sky-300 bg-sky-100 dark:bg-sky-900/60 px-2 py-0.5 rounded">
                {lastSavedOutTime.time}
              </span>
            </div>
            <span className="text-xs text-sky-700 dark:text-sky-300 font-bold bg-sky-100 dark:bg-sky-900/50 px-2.5 py-1 rounded-md">
              {lastSavedOutTime.queuedOffline ? '⏳ Queued Offline' : '✓ Saved OUT'}
            </span>
          </div>
        )}

        {/* Success Notice: Revoked OUT restored back to Inside Yard */}
        {lastRevertedOut && (
          <div className="bg-[#D7A52E]/12 dark:bg-[#D7A52E]/18 border-2 border-[#D7A52E]/50 rounded-xl p-3 text-[#A87D16] dark:text-[#F4CB62] text-sm flex items-center justify-between shadow-xs">
            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white font-mono text-base">{lastRevertedOut.plate}</span>
              <span className="text-xs sm:text-sm font-medium">
                OUT revoked at <strong>{lastRevertedOut.site}</strong> — vehicle restored to <strong>Inside Now</strong> with original IN time preserved.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setLastRevertedOut(null)}
              className="p-1 rounded-md hover:bg-[#D7A52E]/20 cursor-pointer"
              aria-label="Dismiss revoke OUT notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Offline Sync Conflict Notice (if queued op conflicted on reconnect) */}
        {offlineSyncNotice && (
          <div className="bg-amber-50 dark:bg-amber-950/80 border border-amber-400 dark:border-amber-500/60 rounded-xl p-3 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-semibold shadow-xs flex items-center justify-between gap-2">
            <span>Sync Notice: {offlineSyncNotice}</span>
            <button
              type="button"
              onClick={() => dismissOfflineSyncNotice?.()}
              className="p-1 rounded-md hover:bg-amber-200/60 dark:hover:bg-amber-900/60 cursor-pointer"
              aria-label="Dismiss sync notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Error Notice */}
        {errorMsg && (
          <div className="bg-[#E34B3F]/10 dark:bg-[#E34B3F]/18 border-2 border-[#E34B3F]/50 rounded-xl p-3 text-[#C93B30] dark:text-[#FF857D] text-xs sm:text-sm font-semibold shadow-xs">
            {errorMsg}
          </div>
        )}

        {/* Quick Navigation Jump Pills (Role-scoped inside the Single Staff Dashboard) */}
        <div className="flex items-center space-x-2 overflow-x-auto pb-1 text-xs font-bold scrollbar-none">
          {canUseInSection && (
            <a
              href="#lorry-entry-form"
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] text-slate-700 dark:text-slate-200 hover:text-[#F07835] hover:border-[#F07835]/50 transition flex items-center space-x-1.5 shadow-2xs whitespace-nowrap"
            >
              <Truck className="w-3.5 h-3.5 text-[#F07835]" />
              <span>Section 1 · Vehicle IN</span>
            </a>
          )}
          {canViewRecordsSection && (
            <a
              href="#lorry-records-section"
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] text-slate-700 dark:text-slate-200 hover:text-[#3478E5] dark:hover:text-[#7AB0FF] hover:border-[#3478E5]/50 transition flex items-center space-x-1.5 shadow-2xs whitespace-nowrap"
            >
              <ArrowUpRight className="w-3.5 h-3.5 text-[#3478E5]" />
              <span>
                {isStaffInReadOnly
                  ? `My IN Records · Read-Only (${displayedMovements.length})`
                  : `Section 3 · Vehicle OUT (${displayedMovements.length})`}
              </span>
            </a>
          )}
          {isPermitTeamOnly && (
            <a
              href="#permit-verification-section"
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#131C31] border border-[#12A89A]/40 text-[#0E8378] dark:text-[#4AE0D2] transition flex items-center space-x-1.5 shadow-2xs whitespace-nowrap"
            >
              <Shield className="w-3.5 h-3.5 text-[#12A89A]" />
              <span>Section 2 · Permit / Team Verification</span>
            </a>
          )}
        </div>

        {/* SECTION 1 — LORRY IN ENTRY FORM (IN Staff / Admin only — hidden & blocked for OUT Staff & Permit Team) */}
        {canUseInSection && (
        <div id="lorry-entry-form" data-gsap-enter className={`relative overflow-hidden glass-surface rounded-3xl p-5 sm:p-6 shadow-sm transition-all bg-[#F3F4F6]/72 dark:bg-[#22252B]/65 ${
          isSiteAEntry
            ? 'border-2 border-[#2563EB]/50 dark:border-[#3B82F6]/45'
            : isSiteBEntry
            ? 'border-2 border-[#B44BC2]/50 dark:border-[#B44BC2]/45'
            : isSiteCEntry
            ? 'border-2 border-[#059669]/50 dark:border-[#10B981]/45'
            : isSiteDEntry
            ? 'border-2 border-[#0891B2]/50 dark:border-[#22D3EE]/45'
            : isSiteEEntry
            ? 'border-2 border-[#D97706]/50 dark:border-[#F59E0B]/45'
            : isSiteUniqueEntry
            ? 'border-2 border-[#6F4E37]/55 dark:border-[#9B7256]/50'
            : 'border border-slate-200/90 dark:border-[#24324D]'
        }`}>
          <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${
            isSiteAEntry
              ? 'from-[#1D4ED8] via-[#2563EB] to-[#F07835]'
              : isSiteBEntry
              ? 'from-[#B44BC2] via-[#E11D48] to-[#F07835]'
              : isSiteCEntry
              ? 'from-[#059669] via-[#10B981] to-[#14B8A6]'
              : isSiteDEntry
              ? 'from-[#0891B2] via-[#06B6D4] to-[#2563EB]'
              : isSiteEEntry
              ? 'from-[#D97706] via-[#F59E0B] to-[#F07835]'
              : isSiteUniqueEntry
              ? 'from-[#563B29] via-[#6F4E37] to-[#8C6447]'
              : 'from-[#F07835] via-[#6555D9] to-[#3478E5]'
          }`} />
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#F07835]/12 text-[#C95516] dark:text-[#FF9B62] border border-[#F07835]/30">
              <span>Section 1 · Vehicle IN Entry ({activeLocation})</span>
            </span>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {isSiteUniqueEntry
                ? 'Workflow: IN Entry → Priority Authorization → Direct Vehicle OUT'
                : 'Workflow: IN Entry → Permit Verification → Vehicle OUT'}
            </span>
          </div>
          <form onSubmit={handleRecordIn} className="space-y-4">
            
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4">
              
              {/* Field 1: Lorry Number with Auto-Spacing & State Selector Dropdown (Default: TN, AP, etc.) */}
              <div className="md:col-span-5">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center space-x-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Lorry Number
                    </label>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F07835]/12 text-[#C95516] dark:text-[#FF9B62] border border-[#F07835]/25">
                      ⚡ Type plate or last 4 digits
                    </span>
                  </div>

                  {/* Trip Indicator Badge beside the label */}
                  {lorryNumber.trim().length >= 4 && !duplicateCheck.isBlocked && (
                    <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                      tripInfo.isReturning
                        ? 'bg-[#D7A52E]/15 text-[#A87D16] dark:text-[#F4CB62] border-[#D7A52E]/35'
                        : 'bg-[#F07835]/12 text-[#C95516] dark:text-[#FF9B62] border-[#F07835]/30'
                    }`}>
                      {getTripLabel(tripInfo.nextTripNumber)}
                    </span>
                  )}
                </div>

                {/* Integrated Input Group with State Dropdown on the Left */}
                <div className={`flex rounded-xl border-2 overflow-hidden shadow-xs transition-colors ${
                  isValidPlate
                    ? 'border-[#35A66F] focus-within:ring-4 focus-within:ring-[#35A66F]/15'
                    : 'border-slate-200 dark:border-[#24324D] hover:border-slate-300 dark:hover:border-[#34466B] focus-within:border-[#F07835] focus-within:ring-4 focus-within:ring-[#F07835]/15'
                }`}>
                  {/* State Dropdown Selector (Default TN, AP, etc.) */}
                  <div className="relative flex items-center gap-1 bg-slate-100 dark:bg-[#1B2640] border-r border-slate-200 dark:border-[#24324D] px-2.5 sm:px-3 shrink-0 cursor-pointer hover:bg-slate-200/60 dark:hover:bg-[#24324D] transition select-none">
                    <span className="text-[10px] font-bold text-slate-400 dark:text-slate-400 hidden xl:inline">STATE</span>
                    <span className="text-sm sm:text-base font-mono font-black text-[#6555D9] dark:text-[#A599FF]">
                      {selectedState}
                    </span>
                    <ChevronDown className="w-4 h-4 text-[#6555D9] dark:text-[#A599FF] shrink-0 pointer-events-none" />
                    
                    <select
                      value={selectedState}
                      onChange={(e) => handleStateChange(e.target.value)}
                      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                      title="Select Registration State (Default: TN)"
                    >
                      {activeStates.map(s => (
                        <option key={s.code} value={s.code} className="bg-white dark:bg-[#131C31] text-slate-900 dark:text-white font-sans font-medium">
                          {s.code} - {s.name}{s.is_default ? ' (Default)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Lorry Number Input Box with QR Scanner Icon inside on the right */}
                  <div className="relative flex-1 min-w-0 flex items-center bg-white dark:bg-[#0B1120]">
                    <input
                      ref={lorryInputRef}
                      type="text"
                      required
                      autoFocus
                      placeholder={`${selectedState} 20 BV 4231`}
                      value={lorryNumber}
                      onFocus={(e) => {
                        if (e.target.value === `${selectedState} `) {
                          e.target.setSelectionRange(3, 3);
                        }
                      }}
                      onChange={handleLorryNumberChange}
                      onBlur={() => {
                        const formatted = formatStrictLorryNumber(lorryNumber, selectedState);
                        if (isValidLorryNumber(formatted)) {
                          setLorryNumber(formatted);
                        }
                      }}
                      className="w-full min-w-0 bg-transparent pl-3 pr-11 py-3 text-base sm:text-lg font-mono font-bold uppercase tracking-wide text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setIsQrScannerOpen(true)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-[#6555D9] dark:text-slate-400 dark:hover:text-[#A599FF] hover:bg-slate-100 dark:hover:bg-[#1B2640] transition cursor-pointer"
                      title="Scan Vehicle QR Code"
                      aria-label="Scan Vehicle QR Code"
                    >
                      <QrCode className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {/* Strict Format Progress & Indicator (PAN card style) */}
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                  {isValidPlate ? (
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center space-x-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Strict Format Complete ({selectedState})</span>
                    </span>
                  ) : (
                    <>
                      <span className="text-slate-500 dark:text-slate-400 font-medium">
                        Must be: <span className="font-mono font-bold text-slate-700 dark:text-slate-300">{selectedState} [2 Digits] [1-2 Letters] [4 Digits]</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                        e.g. {selectedState} 20 BV 4231
                      </span>
                    </>
                  )}
                </div>

                {/* 4-DIGIT SMART AUTO-FILLED RETURNING VEHICLE BANNER */}
                {autoMatchedNotice && (
                  <div className="mt-2.5 bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/15 dark:from-emerald-950/80 dark:to-teal-950/60 border border-emerald-500/40 dark:border-emerald-500/50 rounded-xl px-3 py-2.5 space-y-2 text-xs shadow-xs animate-in fade-in duration-150">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2.5 min-w-0">
                        <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Zap className="w-3.5 h-3.5 fill-emerald-500 text-emerald-500" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center space-x-1.5 flex-wrap">
                            <span className="font-bold text-slate-900 dark:text-white">
                              Selected Suggestion:
                            </span>
                            <span className="font-mono font-black text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-1.5 py-0.5 rounded border border-emerald-400/40">
                              {autoMatchedNotice.plate}
                            </span>
                            <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/80 px-1.5 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-800">
                              Last 4: {autoMatchedNotice.digits}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {autoMatchedNotice.bestMatch?.totalVisits ? `${autoMatchedNotice.bestMatch.totalVisits} entries · ` : ''}
                            {tripInfo.isReturning ? `Ready to record ${getTripLabel(tripInfo.nextTripNumber)}` : 'Auto-filled to avoid manual re-entry'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center space-x-1 shrink-0 ml-2">
                        <button
                          type="button"
                          onClick={() => handleRemoveSuggestionGroup(autoMatchedNotice.bestMatch)}
                          className="text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300 p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 transition text-[11px] font-bold flex items-center space-x-1 cursor-pointer"
                          title={`Delete ${autoMatchedNotice.plate} from suggestions (keeps database records)`}
                          aria-label={`Remove suggestion ${autoMatchedNotice.plate}`}
                        >
                          <X className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Delete</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleClearAutoMatch}
                          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800 transition text-[11px] font-bold flex items-center space-x-1 cursor-pointer"
                          title="Clear and enter another lorry"
                        >
                          <span>Clear</span>
                        </button>
                      </div>
                    </div>

                    {Array.isArray(autoMatchedNotice.allMatches) && autoMatchedNotice.allMatches.length > 1 && (
                      <div className="pt-1.5 border-t border-emerald-500/20 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                          Other vehicles ending in {autoMatchedNotice.digits}:
                        </span>
                        {autoMatchedNotice.allMatches.map(alt => {
                          const isCurrent = lorryNumber === alt.plate;
                          return (
                            <div key={alt.compact || alt.plate} className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                              <button
                                type="button"
                                onClick={() => handleSelectSuggestedVehicle(alt, autoMatchedNotice.allMatches)}
                                className={`px-2 py-0.5 font-mono text-[11px] font-bold cursor-pointer ${
                                  isCurrent ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300 hover:text-emerald-600'
                                }`}
                              >
                                {alt.plate}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSuggestionGroup(alt)}
                                className="pr-1.5 pl-0.5 py-0.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                                title={`Remove ${alt.plate} suggestion`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* VEHICLE SUGGESTIONS (>= 1 IN ENTRY ACROSS SITES, FULL/PARTIAL/LAST-4, UI-ONLY DELETE) */}
                {!autoMatchedNotice && !isValidPlate && last4SuggestionState.isSuggestionContext && ((last4SuggestionState.items || []).length > 0 || removedSuggestions.size > 0) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center space-x-1">
                      <Truck className="w-3 h-3 text-emerald-500" />
                      <span>Suggestions:</span>
                    </span>
                    {(last4SuggestionState.items || []).map(item => {
                      const sameDigitMatches = (last4SuggestionState.flatMatches || []).filter(v => v.digits === item.digits);
                      return (
                        <div
                          key={item.compact}
                          className="inline-flex items-center rounded-lg border bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition shadow-2xs"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectSuggestedVehicle(item, sameDigitMatches)}
                            className="px-2.5 py-1 font-mono text-xs font-black tracking-wider cursor-pointer hover:text-emerald-600 dark:hover:text-emerald-400"
                            title={`Select ${item.plate}`}
                            aria-label={`Select vehicle suggestion ${item.plate}`}
                          >
                            {item.plate}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveSuggestionGroup(item);
                            }}
                            className="pr-1.5 pl-1 py-1 rounded-r-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                            title={`Remove suggestion ${item.plate} (keeps database records intact)`}
                            aria-label={`Remove vehicle suggestion ${item.plate}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                    {removedSuggestions.size > 0 && (
                      <button
                        type="button"
                        onClick={handleRestoreRemovedSuggestions}
                        className="text-[10px] font-semibold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 underline ml-1 cursor-pointer"
                        title="Restore removed vehicle suggestions in this browser"
                      >
                        Restore hidden ({removedSuggestions.size})
                      </button>
                    )}
                  </div>
                )}

                {/* INTIMATION BANNER FOR 2nd TRIP / RETURNING LORRY */}
                {isValidPlate && tripInfo.isReturning && !duplicateCheck.isBlocked && (
                  <div className="mt-2 bg-amber-50 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-500/50 rounded-xl px-3 py-2 text-xs flex items-center justify-between text-amber-900 dark:text-amber-300 font-medium">
                    <div className="flex items-center space-x-2">
                      <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse inline-block" />
                      <span>
                        Notice: Lorry <strong>{lorryNumber}</strong> entering for{' '}
                        <strong className="underline text-amber-700 dark:text-amber-200">{getTripLabel(tripInfo.nextTripNumber)}</strong>
                      </span>
                    </div>
                    <span className="text-[11px] text-amber-700 dark:text-amber-400 font-mono hidden sm:inline">
                      ({tripInfo.totalTrips} completed today)
                    </span>
                  </div>
                )}

                {/* GLOBAL ACTIVE IN NOTICE */}
                {isValidPlate && duplicateCheck.isInside && (
                  <div className="mt-2 bg-[#E34B3F]/10 dark:bg-[#E34B3F]/18 border border-[#E34B3F]/45 rounded-xl px-3 py-2 text-xs text-[#C93B30] dark:text-[#FF857D] font-medium">
                    ⚠️ <strong>Vehicle {lorryNumber} is already INSIDE {duplicateCheck.existingSite} today.</strong>{' '}
                    (Entered on <strong>{duplicateCheck.entryDateDisplay}</strong> at <strong>{duplicateCheck.entryTime} IST</strong>.{' '}
                    {duplicateCheck.canDirectOutHere
                      ? <>Tap <strong>RECORD OUT</strong> on the right to complete visit.</>
                      : <>Please record OUT at <strong>{duplicateCheck.existingSite}</strong> before entering another site.</>})
                  </div>
                )}
              </div>

              {/* Field 2: Team Selection Dropdown (Clean, Corporate Design) */}
              <div className="md:col-span-4">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center space-x-1.5">
                    <Users className="w-3.5 h-3.5 text-[#3478E5]" />
                    <span>Duty Team</span>
                  </label>
                  <span className="text-[11px] text-[#12A89A] dark:text-[#4AE0D2] font-bold flex items-center space-x-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#12A89A] animate-pulse"></span>
                    <span>Gate Shift</span>
                  </span>
                </div>

                <CustomSelect
                  value={selectedTeamId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedTeamId(val);
                    try { localStorage.setItem(`fleetgate_site_team_v1_${activeLocation}`, val); } catch {}
                  }}
                  className="w-full bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] hover:border-slate-300 dark:hover:border-[#34466B] rounded-xl px-3.5 py-3 text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 focus-within:border-[#3478E5] focus-within:ring-4 focus-within:ring-[#3478E5]/15 shadow-xs transition-colors"
                >
                  {orderedTeams.map(t => (
                    <option
                      key={t.id}
                      value={t.id}
                      disabled={!t.is_active}
                      className={!t.is_active ? 'text-slate-400 dark:text-slate-600 bg-slate-100 dark:bg-[#0F172A] font-normal italic' : 'text-slate-900 dark:text-white font-semibold'}
                    >
                      {t.name} — {t.members} {!t.is_active ? '(Disabled)' : ''}
                    </option>
                  ))}
                </CustomSelect>

                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="truncate">
                    Staff on Duty: <strong className="text-slate-800 dark:text-slate-200">{activeTeam?.members || 'Unassigned'}</strong>
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                    activeTeam?.is_active 
                      ? 'bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0]' 
                      : 'bg-slate-100 text-slate-500 dark:bg-[#1B2640] dark:text-slate-400'
                  }`}>
                    {activeTeam?.is_active ? 'Active' : 'Disabled'}
                  </span>
                </div>
              </div>

              {/* Field 3: Remarks (Optional for check-in) */}
              <div className="md:col-span-3">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Remarks
                  </label>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Optional</span>
                </div>
                <input
                  type="text"
                  placeholder="e.g. Driver Kumar / Sand load (Optional)"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  className="w-full bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] hover:border-slate-300 dark:hover:border-[#34466B] rounded-xl px-3.5 py-3 text-sm sm:text-base font-medium text-slate-900 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#6555D9] focus:ring-4 focus:ring-[#6555D9]/15 shadow-xs transition-colors"
                />
                <div className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                  Driver or cargo notes
                </div>
              </div>

            </div>

            {/* ACTION SECTION: Vehicle IN Only (Trip 1 -> Permit Verification; Trip 2+ -> Direct to Vehicle OUT) */}
            <div className="pt-1">
              <button
                type="submit"
                data-gsap-btn
                disabled={isSubmitting || !isValidPlate || duplicateCheck.isBlocked}
                className={`w-full py-4 px-4 rounded-xl font-black text-sm uppercase tracking-wider flex items-center justify-center space-x-2 shadow-lg transition-all transform active:scale-98 ${
                  !isValidPlate || duplicateCheck.isBlocked
                    ? 'bg-slate-200 dark:bg-[#1B2640] text-slate-400 dark:text-slate-500 border border-slate-300 dark:border-[#24324D] cursor-not-allowed shadow-none'
                    : tripInfo.isReturning
                    ? 'bg-gradient-to-r from-[#D7A52E] to-[#F07835] hover:opacity-95 text-white shadow-[#F07835]/30 ring-2 ring-[#D7A52E]/50 cursor-pointer animate-pulse'
                    : 'bg-gradient-to-r from-[#F07835] to-[#E65372] hover:opacity-95 text-white shadow-[#F07835]/30 cursor-pointer'
                }`}
              >
                <ArrowDownRight className="w-5 h-5 stroke-[2.5]" />
                {!isValidPlate ? (
                  <span>
                    {lorryNumber.trim() === selectedState || !lorryNumber.trim()
                      ? `IN — Enter ${selectedState} Lorry Number`
                      : 'IN — Complete 4-Digit Number Required'}
                  </span>
                ) : duplicateCheck.isInside ? (
                  <span>Vehicle Already Inside {duplicateCheck.existingSite}</span>
                ) : tripInfo.isReturning ? (
                  <span>RECORD IN ({getTripLabel(tripInfo.nextTripNumber)}){locationScope === 'ALL' ? ` • ${activeLocation}` : ''}</span>
                ) : (
                  <span>RECORD IN{locationScope === 'ALL' ? ` (${activeLocation})` : ''}</span>
                )}
              </button>
            </div>
          </form>
        </div>
        )}

        {/* =========================================================================
            SECTION 2 — PERMIT / TEAM VERIFICATION (Inside Staff Dashboard — Permit Team only)
            ========================================================================= */}
        {isPermitTeamOnly && (
          <PermitVerificationSection
            movements={siteMovements}
            teams={orderedTeams}
            todayIST={todayIST}
            canVerify={true}
            onVerifyPermit={verifyMovementPermit}
            getMovementTripNumber={getMovementTripNumber}
            selectedDate={selectedRecordsDate}
            onDateChange={setSelectedRecordsDate}
            title="Section 2 · Permit / Team Verification"
          />
        )}

        {/* =========================================================================
            SECTION 3 — VEHICLE OUT & LORRY RECORDS TABLE (Read-Only Own IN Records for IN Staff; OUT Operations for OUT Staff)
            ========================================================================= */}
        {canViewRecordsSection && (
        <div id="lorry-records-section" className="w-full">
          <div ref={staffRecordsCardRef} data-gsap-reveal className="w-full min-w-0 bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl overflow-hidden shadow-xs transition-colors">
          
          {/* Clean Unified Corporate Table Header */}
          <div className="p-4 bg-slate-50 dark:bg-[#0F172A] border-b border-slate-200 dark:border-[#24324D] space-y-3">
            
            {/* Row 1: Section Title, Active Filter Badge, and Date Controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center space-x-2">
                <span className="text-slate-900 dark:text-white font-black uppercase tracking-wider text-xs sm:text-sm">
                  {selectedTripFilter !== 'ALL'
                    ? typeof selectedTripFilter === 'number'
                      ? `${selectedTripFilter}${getTripOrdinal(selectedTripFilter)} Trip Vehicle Details`
                      : selectedTripFilter === 'OVERFLOW'
                      ? `${(tripTiers.length || 5) + 1}+ Trips Vehicle Details`
                      : '2+ Trips Vehicle Details'
                    : selectedRecordsDate === todayIST
                    ? "Today's Lorry Records"
                    : selectedRecordsDate === yesterdayIST
                    ? "Yesterday's Lorry Records"
                    : selectedRecordsDate === 'ALL'
                    ? "All Lorry Records"
                    : `Lorry Records (${formatISTDisplayDate(selectedRecordsDate)})`}
                </span>
                <span className="text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300 bg-slate-200/80 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-300/80 dark:border-slate-700">
                  {displayedMovements.length} {displayedMovements.length === 1 ? 'record' : 'records'}
                </span>
                {activeFilter !== 'ALL' && selectedTripFilter === 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setActiveFilter('ALL')}
                    className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 transition cursor-pointer"
                  >
                    ✕ {activeFilter === 'INSIDE' ? 'Inside Now' : activeFilter === 'RECENT_OUT' ? 'Recent OUT' : activeFilter === 'COMPLETED' ? 'Completed (OUT)' : '2+ Trips'}
                  </button>
                )}
                {selectedTripFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTripFilter('ALL');
                      setActiveFilter('ALL');
                    }}
                    className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 hover:bg-blue-200 transition cursor-pointer"
                  >
                    ✕ Reset Trip Filter
                  </button>
                )}
                {teamFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => {
                      setTeamFilter('ALL');
                      setActiveFilter('ALL');
                    }}
                    className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 hover:bg-amber-200 transition cursor-pointer"
                  >
                    ✕ {teamFilter} Filter
                  </button>
                )}
              </div>

              {/* Quick OUT Picker & Date Navigation */}
              <div className="flex flex-wrap items-center gap-1.5">
                {canPerformOutActions && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOutFeedback(null);
                      setIsQuickOutPickerOpen(true);
                    }}
                    className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-[#3478E5] hover:bg-[#2968CC] text-white text-xs font-black shadow-xs transition cursor-pointer"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>Vehicle OUT ({siteActiveLorries.length})</span>
                  </button>
                )}
                {isStaffInReadOnly && (
                  <span className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-200/75 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300/80 dark:border-slate-700 text-xs font-bold">
                    <Lock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>Read-Only My IN Records</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={handlePrevRecordsDay}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                  title="Previous Day"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                <div className="flex items-center bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1">
                  <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 mr-1.5 shrink-0" />
                  <input
                    type="date"
                    value={selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate}
                    onChange={(e) => setSelectedRecordsDate(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleNextRecordsDay}
                  disabled={selectedRecordsDate >= todayIST && selectedRecordsDate !== 'ALL'}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  title="Next Day"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Row 2: Quick Status Filter Pills, Clickable Trip Counts & Search */}
            <div className="flex flex-col gap-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-1.5 overflow-x-auto scrollbar-none pb-0.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0 mr-1">
                    Status:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFilter('ALL');
                      setSelectedTripFilter('ALL');
                    }}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                      activeFilter === 'ALL'
                        ? `${getSitePillActiveClass(effectiveLocationFilter)} font-extrabold`
                        : 'bg-white dark:bg-[#1B2640] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#24324D] hover:bg-slate-100 dark:hover:bg-[#24324D]'
                    }`}
                  >
                    All Status
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTripFilter('ALL');
                      setActiveFilter(prev => (prev === 'INSIDE' ? 'ALL' : 'INSIDE'));
                    }}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                      activeFilter === 'INSIDE'
                        ? 'bg-[#12A89A] text-white font-extrabold shadow-xs ring-2 ring-[#12A89A]/30'
                        : 'bg-white dark:bg-[#1B2640] text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/30 hover:bg-[#12A89A]/10'
                    }`}
                  >
                    <span>Inside Now</span>
                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold ${
                      activeFilter === 'INSIDE' ? 'bg-black/20 text-white' : 'bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2]'
                    }`}>
                      {dateScopedActiveLorries.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTripFilter('ALL');
                      setActiveFilter(prev => (prev === 'RECENT_OUT' ? 'ALL' : 'RECENT_OUT'));
                    }}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                      activeFilter === 'RECENT_OUT'
                        ? 'bg-[#3478E5] text-white font-extrabold shadow-xs ring-2 ring-[#3478E5]/30'
                        : 'bg-white dark:bg-[#1B2640] text-[#235FC2] dark:text-[#7AB0FF] border border-[#3478E5]/30 hover:bg-[#3478E5]/10'
                    }`}
                  >
                    <span>Recent OUT</span>
                  </button>
                </div>

                {/* Lorry Search Field */}
                <div className="relative flex items-center w-full sm:w-80 shrink-0">
                  <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 pointer-events-none" />
                  <input
                    ref={recordsSearchInputRef}
                    type="text"
                    placeholder="Search Lorry (e.g. 5432)"
                    value={searchQuery}
                    onChange={(e) => applyCursorSafePlateInput(e, setSearchQuery, normalizeVehicleTyping)}
                    className="w-full min-h-[42px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-500 rounded-xl pl-10 pr-9 py-2 text-sm font-mono font-bold uppercase tracking-wider text-slate-900 dark:text-white placeholder:normal-case placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/10 shadow-2xs transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onMouseDown={handleOutButtonPointerDown}
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 p-0.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
                      title="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Clickable Trip Counts Filter Pills */}
              <div className="flex items-center space-x-1.5 overflow-x-auto scrollbar-none pb-0.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0 mr-1">
                  Trip Count:
                </span>

                {/* All Vehicles */}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTripFilter('ALL');
                    setActiveFilter('ALL');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                    selectedTripFilter === 'ALL'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-extrabold shadow-xs'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  All ({vehicleTripBreakdown.totalUniqueVehicles})
                </button>

                {/* Dynamic Trip Tier Filters (1st to 7th Trips, plus any custom admin tiers) */}
                {tripTiers.map(tier => {
                  const count = vehicleTripBreakdown.tripBuckets[tier.tier]?.length || 0;
                  const isSelected = selectedTripFilter === tier.tier;
                  const colorCfg = getTripColorConfig(tier.tier);

                  // Show tier button if tier <= 3 OR if there are vehicles in this bucket
                  if (tier.tier > 3 && count === 0) return null;

                  return (
                    <button
                      key={tier.tier}
                      type="button"
                      onClick={() => {
                        setSelectedTripFilter(isSelected ? 'ALL' : tier.tier);
                        setActiveFilter('ALL');
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                        isSelected
                          ? `${colorCfg.badge} font-extrabold shadow-sm ring-2 ring-amber-400/50`
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60'
                      }`}
                    >
                      <span>{tier.tier}{getTripOrdinal(tier.tier)} Trip</span>
                      <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold ${
                        isSelected ? 'bg-black/20 text-current' : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                      }`}>
                        {count}
                      </span>
                    </button>
                  );
                })}

                {/* Overflow if any vehicles exceed or fall outside configured tiers */}
                {(() => {
                  const configuredTierSet = new Set(tripTiers.map(t => t.tier));
                  const maxTier = Math.max(...tripTiers.map(t => t.tier), 5);
                  const overflowCount = Object.entries(vehicleTripBreakdown.tripBuckets)
                    .filter(([k]) => !configuredTierSet.has(Number(k)))
                    .reduce((sum, [_, arr]) => sum + arr.length, 0);
                  if (overflowCount <= 0) return null;
                  return (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTripFilter(selectedTripFilter === 'OVERFLOW' ? 'ALL' : 'OVERFLOW');
                      setActiveFilter('ALL');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                      selectedTripFilter === 'OVERFLOW'
                        ? 'bg-rose-600 text-white font-extrabold shadow-sm ring-2 ring-rose-400/50'
                        : 'bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                    }`}
                  >
                    <span>{maxTier + 1}+ Trips</span>
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300">
                      {overflowCount}
                    </span>
                  </button>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Mobile Stacked Record Cards (< sm) */}
          <div
            onScroll={handleRecordsTableScroll}
            className="sm:hidden divide-y divide-slate-100 dark:divide-[#24324D]/70 max-h-[500px] overflow-y-auto"
          >
            {displayedMovements.length === 0 ? (
              <div className="py-10 px-4 text-center text-slate-400 dark:text-slate-500 text-xs">
                {searchQuery && searchQuery.trim()
                  ? `No lorry records found matching "${searchQuery.trim()}"`
                  : 'No lorry records found for selected filter.'}
              </div>
            ) : (
              visibleMovements.map((mov, idx) => {
                const isPending = mov.status === 'IN' && mov.is_active_inside;
                const entryIst = mov._istDate || (mov.entry_time ? getISTDateString(mov.entry_time) : '');
                const exitIst = mov._exitIstDate || (mov.exit_time ? getISTDateString(mov.exit_time) : '');
                const inTimeStr = formatStaffTime(mov.entry_time, todayIST, entryIst, activeFilter === 'RECENT_OUT');
                const outTimeStr = mov.exit_time ? formatStaffTime(mov.exit_time, todayIST, exitIst, activeFilter === 'RECENT_OUT') : null;
                const tripNumber = getMovementTripNumber(mov);
                const siteName = mov.location || 'Site A';
                const compactNum = getCompactTeamNumber(mov);
                return (
                  <div
                    key={`mob-${mov.id}`}
                    className={`p-3.5 space-y-2 ${isPending ? 'bg-[#12A89A]/6 dark:bg-[#12A89A]/10' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-mono text-slate-400">#{displayedMovements.length - idx}</span>
                          <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                            {mov.plate_number}
                          </span>
                          <span className={getTripBadgeStyle(tripNumber)}>{getTripLabel(tripNumber)}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${getSiteInlineBadgeClass(siteName)}`}>
                            {siteName}
                          </span>
                          {(siteName === 'UNIQUE' || siteName === 'Site UNIQUE') ? (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded border bg-[#6F4E37]/15 dark:bg-[#6F4E37]/30 text-[#6F4E37] dark:text-[#DEC2AC] border-[#6F4E37]/35 dark:border-[#9B7256]/55">
                              Priority Authorization
                            </span>
                          ) : requiresPermitVerification(mov) ? (
                            <span className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${
                              isPermitVerifiedMovement(mov)
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35'
                            }`}>
                              {isPermitVerifiedMovement(mov) ? 'Permit OK' : 'Permit Pending'}
                            </span>
                          ) : null}
                          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#3478E5]/12 text-[#235FC2] dark:text-[#7AB0FF]">
                            Team {compactNum}
                          </span>
                          {canStaffEditMovement(mov) && (
                            <button
                              type="button"
                              onClick={() => handleStartStaffEdit(mov)}
                              className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#6555D9]/12 text-[#6555D9] dark:text-[#A599FF] border border-[#6555D9]/25"
                            >
                              <Pencil className="w-2.5 h-2.5" />
                              <span>Edit</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {isPending ? (
                        isStaffInReadOnly ? (
                          <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-[10px] shrink-0">
                            Inside (Read-Only)
                          </span>
                        ) : (!isAdmin && requiresPermitVerification(mov) && !isPermitVerifiedMovement(mov)) ? (
                          <span className="px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold text-[10px] shrink-0">
                            Awaiting Verify
                          </span>
                        ) : (
                          <button
                            type="button"
                            onMouseDown={handleOutButtonPointerDown}
                            onClick={() => handleDirectRecordOut(mov)}
                            disabled={isSubmitting}
                            className="px-3 py-1.5 rounded-lg bg-[#3478E5] hover:bg-[#2968CC] text-white font-black text-xs shadow-xs shrink-0"
                          >
                            {exitingMovementId === mov.id ? 'Saving...' : 'OUT'}
                          </button>
                        )
                      ) : (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/25">
                            OUT Done
                          </span>
                          {canStaffRevokeOut(mov) && (
                            <button
                              type="button"
                              onClick={() => handleStartStaffRevertOut(mov)}
                              disabled={isSubmitting}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#D7A52E]/15 hover:bg-[#D7A52E]/25 text-[#A87D16] dark:text-[#F4CB62] border border-[#D7A52E]/40 text-[10px] font-black transition cursor-pointer"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              <span>Revoke</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono pt-1">
                      <span className="text-[#D15B1B] dark:text-[#FF9B62] font-bold">IN: {inTimeStr}</span>
                      <span className={isPending ? 'text-[#A87D16] dark:text-[#F4CB62] font-bold' : 'text-[#235FC2] dark:text-[#7AB0FF] font-semibold'}>
                        OUT: {isPending ? 'Pending' : (outTimeStr || 'Pending')}
                      </span>
                    </div>
                    {(mov.remarks || mov.entry_notes) && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        Note: {mov.remarks || mov.entry_notes}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div
            onScroll={handleRecordsTableScroll}
            className="hidden sm:block overflow-x-auto max-h-[500px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-300 dark:scrollbar-thumb-[#24324D]"
          >
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead className={`sticky top-0 z-10 bg-gradient-to-r shadow-xs ${getSiteTableHeaderGradient(effectiveLocationFilter)}`}>
                <tr className="text-white font-bold uppercase text-[11px] sm:text-xs tracking-wider">
                  <th className="py-3 px-2.5 w-12 text-center">S.No</th>
                  <th className="py-3 px-3 sm:px-4">Lorry Number</th>
                  <th className="py-3 px-2.5 sm:px-3 text-center">{isStaffInReadOnly ? 'Status' : 'OUT'}</th>
                  <th className="py-3 px-3 sm:px-4">IN Time</th>
                  <th className="py-3 px-3 sm:px-4">OUT Time</th>
                  <th className="py-3 px-3 sm:px-4 text-center">Duty Team</th>
                  <th className="py-3 px-3 sm:px-4">Remarks</th>
                </tr>
              </thead>
              <tbody ref={staffTbodyRef} className="divide-y divide-slate-100 dark:divide-[#24324D]/70 font-medium">
                {displayedMovements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400 dark:text-slate-500 text-xs sm:text-sm font-normal">
                      {searchQuery && searchQuery.trim() ? (
                        <div className="space-y-1.5">
                          <p>
                            No lorry records found matching{' '}
                            <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                              "{searchQuery.trim()}"
                            </span>
                          </p>
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-emerald-600 dark:text-emerald-400 text-xs font-bold transition"
                          >
                            <span>Clear Search</span>
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <p>
                            No lorry records found for{' '}
                            <strong className="text-slate-700 dark:text-slate-300">
                              {selectedRecordsDate === todayIST
                                ? 'today'
                                : selectedRecordsDate === yesterdayIST
                                ? 'yesterday'
                                : formatISTDisplayDate(selectedRecordsDate)}
                            </strong>.
                          </p>
                          {availableDates.length > 0 && availableDates[0] !== selectedRecordsDate && (
                            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setSelectedRecordsDate(availableDates[0])}
                                className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-xs transition active:scale-95"
                              >
                                <span>View Previous Day's Records ({formatISTDisplayDate(availableDates[0])})</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedRecordsDate('ALL')}
                                className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs border border-slate-200 dark:border-slate-700 transition active:scale-95"
                              >
                                <span>View All Records ({siteMovements.length})</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  visibleMovements.map((mov, idx) => (
                    <StaffRecordRow
                      key={mov.id}
                      mov={mov}
                      serialNumber={displayedMovements.length - idx}
                      todayIST={todayIST}
                      isRecentOutView={activeFilter === 'RECENT_OUT'}
                      tripNumber={getMovementTripNumber(mov)}
                      teams={orderedTeams}
                      isEditingTeam={editingTeamMovId === mov.id}
                      isCustomTeamMode={editingTeamMovId === mov.id && isCustomTeamMode}
                      draftTeamValue={editingTeamMovId === mov.id ? draftTeamValue : ''}
                      customTeamInput={editingTeamMovId === mov.id ? customTeamInput : ''}
                      isSavingTeam={savingTeamMovId === mov.id}
                      isJustSaved={savedTeamMovId === mov.id}
                      isSubmitting={isSubmitting}
                      isExiting={exitingMovementId === mov.id}
                      onStartTeamEdit={handleStartTeamEdit}
                      onCancelTeamEdit={handleCancelTeamEdit}
                      onSaveTeamEdit={handleSaveTeamEdit}
                      onDraftTeamChange={setDraftTeamValue}
                      onCustomTeamMode={setIsCustomTeamMode}
                      onCustomTeamInputChange={setCustomTeamInput}
                      onDirectRecordOut={handleDirectRecordOut}
                      onOutPointerDown={handleOutButtonPointerDown}
                      canEditLimited={canEditVehicleTeamRecord(mov)}
                      onStartStaffEdit={handleStartStaffEdit}
                      canEditTeamInline={canEditVehicleTeamRecord(mov)}
                      canRevokeOut={canStaffRevokeOut(mov)}
                      onRequestRevertOut={handleStartStaffRevertOut}
                      isAdminActor={isAdmin}
                      isReadOnlyRecords={isStaffInReadOnly}
                      isOutBlockedSameOperator={isMovementOutBlockedForStaff(mov)}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>

          {displayedMovements.length > 10 && (
            <div className="px-4 py-2 bg-slate-50/90 dark:bg-slate-950/80 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 text-center font-medium">
              {visibleMovements.length < displayedMovements.length
                ? `Showing first ${visibleMovements.length} of ${displayedMovements.length} records. Scroll vertically to load more.`
                : `Showing first 10 records. Scroll vertically to view all ${displayedMovements.length} records.`}
            </div>
          )}
          </div>
        </div>
        )}

      </main>

            {/* ================= MODAL: QUICK OUT PICKER (CONTINUOUS MULTI-OUT + KEYBOARD PERSISTENT) ================= */}
{canPerformOutActions && isQuickOutPickerOpen && (
        <div ref={quickOutBackdropRef} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 dark:bg-[#0B1120]/85 backdrop-blur-sm">
          <div ref={quickOutPanelRef} className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl max-w-md w-full p-5 space-y-3.5 shadow-2xl text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#24324D]">
              <div className="flex items-center space-x-2">
                <span className="p-2 rounded-xl bg-[#3478E5]/15 text-[#3478E5] dark:text-[#7AB0FF]">
                  <ArrowUpRight className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Record Vehicle OUT ({effectiveScopeLabel})</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {siteActiveLorries.length} vehicle{siteActiveLorries.length === 1 ? '' : 's'} currently inside {effectiveScopeLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsQuickOutPickerOpen(false);
                  setQuickOutSearch('');
                  setQuickOutFeedback(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-[#1B2640] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
                aria-label="Close Quick OUT"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {quickOutFeedback && (
              <div className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between border ${
                quickOutFeedback.type === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300'
                  : 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
              }`}>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{quickOutFeedback.text}</span>
                </span>
                <button
                  type="button"
                  onMouseDown={handleOutButtonPointerDown}
                  onClick={() => setQuickOutFeedback(null)}
                  className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                  aria-label="Dismiss quick OUT feedback"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {siteActiveLorries.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#3478E5] pointer-events-none" />
                <input
                  ref={quickOutSearchInputRef}
                  type="text"
                  autoFocus
                  placeholder="Type plate / last 4 digits..."
                  value={quickOutSearch}
                  onChange={(e) => applyCursorSafePlateInput(e, setQuickOutSearch, normalizeVehicleTyping)}
                  className="w-full min-h-[42px] pl-10 pr-9 py-2 bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] rounded-xl text-sm font-mono font-bold uppercase text-slate-900 dark:text-white placeholder:normal-case placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#3478E5]"
                />
                {quickOutSearch && (
                  <button
                    type="button"
                    onMouseDown={handleOutButtonPointerDown}
                    onClick={() => setQuickOutSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label="Clear Quick OUT search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <div className="max-h-64 overflow-y-auto space-y-2 pr-1 scrollbar-thin">
              {siteActiveLorries.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No vehicles are currently inside {effectiveScopeLabel}.
                </div>
              ) : filteredQuickOutLorries.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No inside vehicle matches "{quickOutSearch}".
                </div>
              ) : (
                filteredQuickOutLorries.map((mov, idx) => (
                    <div
                      key={mov.id}
                      className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 hover:border-sky-400 transition gap-2"
                    >
                      <div className="min-w-0 pr-1">
                        <div className="flex items-center gap-2 font-mono font-bold text-sm text-slate-900 dark:text-white">
                          <span className="text-[11px] font-sans font-bold text-slate-400 dark:text-slate-500">{idx + 1}.</span>
                          <span>{mov.plate_number}</span>
                          <span className="text-[10px] font-sans font-bold px-1.5 py-0.2 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                            {mov.location || 'Site A'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 pl-4">
                          <span>IN: {formatStaffTime(mov.entry_time, todayIST, mov._istDate) || formatTime(mov.entry_time)}</span>
                          <span className="text-blue-600 dark:text-blue-400 font-semibold font-mono">
                            • Trip {getMovementTripNumber(mov)}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 font-medium">
                            • {getCanonicalTeamName(mov)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canEditVehicleTeamRecord(mov) && (
                          <button
                            type="button"
                            onClick={() => setEditingVehicleTeamMov(mov)}
                            className="p-1.5 rounded-lg border border-[#6555D9]/30 text-[#6555D9] dark:text-[#A599FF] hover:bg-[#6555D9]/10 transition cursor-pointer"
                            title={`Edit Vehicle Number / Duty Team for ${mov.plate_number}`}
                            aria-label={`Edit Vehicle Number or Duty Team for ${mov.plate_number}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!isAdmin && requiresPermitVerification(mov) && !isPermitVerifiedMovement(mov) ? (
                          <span className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold text-[10px]">
                            Awaiting Verify
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onMouseDown={handleOutButtonPointerDown}
                            onClick={() => handleDirectRecordOut(mov, { fromQuickOutModal: true })}
                            className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-sky-400 text-white font-bold text-xs shadow-xs transition active:scale-95 flex items-center space-x-1 cursor-pointer"
                          >
                            {exitingMovementId === mov.id ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>Saving...</span>
                              </>
                            ) : (
                              <>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                                <span>OUT</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  ))
              )}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-[#24324D] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Search stays active for rapid multi-vehicle OUT</span>
              <button
                type="button"
                onClick={() => {
                  setIsQuickOutPickerOpen(false);
                  setQuickOutSearch('');
                  setQuickOutFeedback(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL: ADMIN LOGIN ================= */}
      {isAdminModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 dark:bg-slate-950/85 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl text-slate-900 dark:text-slate-100">
            
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 flex items-center justify-center text-amber-700 dark:text-amber-400">
                  <Shield className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Admin Console Login</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Staff does not need login</p>
                </div>
              </div>
              <button
                onClick={() => setIsAdminModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {adminLoginError && (
              <div className="p-2.5 bg-rose-50 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-500/50 rounded-xl text-xs text-rose-800 dark:text-rose-300 font-medium">
                {adminLoginError}
              </div>
            )}

            <form onSubmit={handleAdminLoginSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500 shadow-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="••••••••"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl pl-3.5 pr-10 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500 shadow-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isAdminLoggingIn}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-slate-950 font-black text-sm shadow-md transition"
              >
                {isAdminLoggingIn ? 'Verifying...' : 'Sign In as Admin'}
              </button>
            </form>

          </div>
        </div>
      )}

      {/* ================= TOAST: STAFF LIMITED EDIT SUCCESS ================= */}
      {staffEditSuccessNotice && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm bg-emerald-600 text-white px-4 py-3 rounded-2xl shadow-xl border border-emerald-400/40 flex items-center gap-2.5 text-xs font-bold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{staffEditSuccessNotice}</span>
        </div>
      )}

      {/* ================= MODAL: CONTROLLED VEHICLE NUMBER & DUTY TEAM EDIT ================= */}
      <VehicleTeamEditModal
        movement={editingVehicleTeamMov}
        isOpen={Boolean(editingVehicleTeamMov)}
        onClose={() => setEditingVehicleTeamMov(null)}
        title={isStaffInReadOnly ? 'Edit Own IN: Lorry, Team & Site' : 'Edit Lorry, Team & Site'}
        subtitle="Preserves Movement ID, original IN/OUT timestamps & Permit Verification history."
        onSaved={(updatedMov, meta) => {
          if (updatedMov) {
            const hasWarning = Array.isArray(meta?.warnings) && meta.warnings.length > 0;
            setStaffEditSuccessNotice(
              hasWarning
                ? `Updated ${updatedMov.plate_number} — ${meta.warnings[0]}`
                : `Updated ${updatedMov.plate_number} · ${updatedMov.location || 'Site A'} · ${updatedMov.team_name || updatedMov.team || 'Team 1'}`
            );
            setTimeout(() => setStaffEditSuccessNotice(null), hasWarning ? 7000 : 4000);
          }
        }}
      />

      {/* ================= MODAL: STAFF LIMITED EDIT (SITE & VEHICLE NUMBER ONLY) ================= */}
      {editingStaffMov && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 dark:bg-slate-950/85 backdrop-blur-sm animate-fadeIn"
          onKeyDown={(e) => {
            if (e.key === 'Escape') handleCancelStaffEdit();
          }}
        >
          <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#24324D]">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#6555D9]/15 border border-[#6555D9]/30 flex items-center justify-center text-[#6555D9] dark:text-[#A599FF]">
                  <Pencil className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Edit Movement Details</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Update Site, Vehicle Number & IN/OUT Time (IST)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelStaffEdit}
                disabled={isSavingStaffEdit}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer disabled:opacity-50"
                aria-label="Close staff edit modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {staffEditError && (
              <div className="p-2.5 bg-rose-50 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-500/50 rounded-xl text-xs text-rose-800 dark:text-rose-300 font-medium">
                {staffEditError}
              </div>
            )}

            {staffEditDbCheck.conflict && !staffEditError && (
              <div className="p-2.5 bg-amber-50 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-500/50 rounded-xl text-xs text-amber-800 dark:text-amber-300 font-semibold">
                {staffEditDbCheck.conflict}
              </div>
            )}

            <form onSubmit={handleSaveStaffEdit} className="space-y-4">
              {/* 1. Authorized Site Selection */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Site
                </label>
                <select
                  value={staffEditSite}
                  onChange={(e) => {
                    setStaffEditSite(e.target.value);
                    setStaffEditError(null);
                  }}
                  disabled={isSavingStaffEdit || allowedSites.length <= 1}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-bold text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-70"
                >
                  {allowedSites.map(site => (
                    <option key={site} value={site}>
                      {site}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Vehicle Number (State Dropdown + Formatted Registration Input) */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Vehicle Number
                </label>
                <div className={`flex items-stretch rounded-xl border-2 transition overflow-hidden shadow-xs bg-white dark:bg-slate-950 ${
                  staffEditDbCheck.conflict
                    ? 'border-amber-500 ring-2 ring-amber-500/20'
                    : isStaffEditPlateValid
                      ? 'border-emerald-500 dark:border-emerald-500/80 ring-2 ring-emerald-500/15'
                      : 'border-slate-300 dark:border-slate-700 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20'
                }`}>
                  <div className="relative flex items-center gap-1 bg-slate-100 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 px-3 shrink-0 cursor-pointer hover:bg-slate-200/60 dark:hover:bg-slate-800 transition select-none">
                    <span className="text-sm font-mono font-black text-blue-700 dark:text-blue-400">
                      {staffEditState}
                    </span>
                    <ChevronDown className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 pointer-events-none" />
                    <select
                      value={staffEditState}
                      onChange={(e) => handleStaffEditStateChange(e.target.value)}
                      disabled={isSavingStaffEdit}
                      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                      title="Select Registration State (Default: TN)"
                      aria-label="Edit Vehicle State Code"
                    >
                      {activeStates.map(s => (
                        <option key={s.code} value={s.code} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-sans font-medium">
                          {s.code} - {s.name}{s.is_default ? ' (Default)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <input
                    type="text"
                    required
                    autoFocus
                    disabled={isSavingStaffEdit}
                    placeholder={`${staffEditState} 20 BV 4231`}
                    value={staffEditPlate}
                    onChange={handleStaffEditPlateChange}
                    onBlur={() => {
                      const formatted = formatStrictLorryNumber(staffEditPlate, staffEditState);
                      if (isValidLorryNumber(formatted)) {
                        setStaffEditPlate(formatted);
                      }
                    }}
                    className="w-full min-w-0 bg-white dark:bg-slate-950 px-3 py-2.5 text-base font-mono font-bold uppercase tracking-wide text-slate-900 dark:text-emerald-300 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none"
                    aria-label="Edit Vehicle Number"
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                  {isStaffEditPlateValid ? (
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center space-x-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Valid Format ({staffEditFormattedPlate})</span>
                    </span>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400 font-medium">
                      Must be: <span className="font-mono font-bold text-slate-700 dark:text-slate-300">{staffEditState} [2 Digits] [1-2 Letters] [4 Digits]</span>
                    </span>
                  )}
                </div>
              </div>

              {/* 3. IN Time & OUT Time (IST) */}
              <div className={`grid grid-cols-1 ${staffEditHasExit ? 'sm:grid-cols-2' : ''} gap-3`}>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#D15B1B] dark:text-[#FF9B62] mb-1.5">
                    IN Time (IST)
                  </label>
                  <input
                    type="datetime-local"
                    required
                    disabled={isSavingStaffEdit}
                    value={staffEditEntryTime}
                    onChange={(e) => {
                      setStaffEditEntryTime(e.target.value);
                      setStaffEditError(null);
                    }}
                    className="w-full bg-slate-50 dark:bg-[#0B1120] border border-slate-300 dark:border-[#24324D] rounded-xl px-3 py-2.5 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#F07835]"
                    aria-label="Edit IN Time"
                  />
                </div>

                {staffEditHasExit && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-[#235FC2] dark:text-[#7AB0FF] mb-1.5">
                      OUT Time (IST)
                    </label>
                    <input
                      type="datetime-local"
                      required
                      disabled={isSavingStaffEdit}
                      value={staffEditExitTime}
                      onChange={(e) => {
                        setStaffEditExitTime(e.target.value);
                        setStaffEditError(null);
                      }}
                      className="w-full bg-slate-50 dark:bg-[#0B1120] border border-slate-300 dark:border-[#24324D] rounded-xl px-3 py-2.5 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#3478E5]"
                      aria-label="Edit OUT Time"
                    />
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCancelStaffEdit}
                  disabled={isSavingStaffEdit}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 font-bold text-xs transition cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingStaffEdit || !isStaffEditPlateValid || Boolean(staffEditDbCheck.conflict)}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#6555D9] to-[#3478E5] hover:opacity-95 disabled:opacity-50 active:scale-[0.99] text-white font-black text-xs shadow-md transition inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                >
                  {isSavingStaffEdit ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Changes</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL: STAFF REVOKE ACCIDENTAL OUT ================= */}
      {revertingStaffMov && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 dark:bg-[#0B1120]/85 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#24324D]">
              <div className="flex items-center space-x-2.5">
                <span className="p-2 rounded-xl bg-[#D7A52E]/15 text-[#A87D16] dark:text-[#F4CB62] border border-[#D7A52E]/30">
                  <RotateCcw className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-base font-black">Revoke Accidental OUT?</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Restores vehicle back to <strong>Inside Yard</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelStaffRevertOut}
                disabled={isRevertingStaffOut}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-[#1B2640] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
                aria-label="Close revoke OUT modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] rounded-2xl p-3.5 text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Vehicle Number:</span>
                <span className="font-mono font-black text-slate-900 dark:text-white">{revertingStaffMov.plate_number}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Site & Duty Team:</span>
                <span className="font-bold">
                  {revertingStaffMov.location || 'Site A'} • {revertingStaffMov.team_name || revertingStaffMov.team || 'Team 1'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Original IN Time:</span>
                <span className="font-mono font-bold text-[#D15B1B] dark:text-[#FF9B62]">
                  {revertingStaffMov.entry_time ? format(new Date(revertingStaffMov.entry_time), 'dd MMM yyyy, hh:mm a') : '-'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Completed OUT Time:</span>
                <span className="font-mono font-bold text-[#235FC2] dark:text-[#7AB0FF]">
                  {revertingStaffMov.exit_time ? format(new Date(revertingStaffMov.exit_time), 'dd MMM yyyy, hh:mm a') : '-'}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Audit Reason (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Accidental OUT click at gate"
                value={staffRevertReason}
                onChange={(e) => setStaffRevertReason(e.target.value)}
                disabled={isRevertingStaffOut}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D7A52E]/50"
              />
            </div>

            {staffRevertError && (
              <div className="p-2.5 rounded-xl bg-[#E34B3F]/10 dark:bg-[#E34B3F]/18 border border-[#E34B3F]/45 text-xs font-bold text-[#C93B30] dark:text-[#FF857D]">
                {staffRevertError}
              </div>
            )}

            <div className="flex items-center space-x-2 pt-1">
              <button
                type="button"
                onClick={handleCancelStaffRevertOut}
                disabled={isRevertingStaffOut}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmStaffRevertOut}
                disabled={isRevertingStaffOut}
                className="flex-1 py-2.5 bg-[#D7A52E] hover:bg-[#C49422] disabled:opacity-50 text-slate-950 rounded-xl text-xs font-black transition cursor-pointer inline-flex items-center justify-center space-x-1.5 shadow-md"
              >
                {isRevertingStaffOut ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Revoking OUT...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Confirm Revoke OUT</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {isQrScannerOpen && canUseInSection && (
        <Suspense fallback={null}>
          <VehicleQrScannerModal
            isOpen={isQrScannerOpen}
            onClose={() => setIsQrScannerOpen(false)}
            onVehicleScanned={handleQrPopulateVehicle}
          />
        </Suspense>
      )}

    </div>
  );
};
