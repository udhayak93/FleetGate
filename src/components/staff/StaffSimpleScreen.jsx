import React, { useState, useMemo, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { useLorryData } from '../../context/LorryDataContext';
import { useAuth } from '../../context/AuthContext';
import { format } from 'date-fns';
import { 
  formatLorryNumber, 
  formatStrictLorryNumber, 
  isValidLorryNumber, 
  getTripLabel, 
  getTripBadgeStyle,
  replaceStateInPlate,
  extractStateFromPlate,
  getTripColorConfig,
  getTripOrdinal,
  extractTrailingDigits,
  findMatchingVehicleByLastDigits
} from '../../utils/vehicleFormatter';
import { 
  Lock, Shield, X, Eye, EyeOff, RefreshCw, CheckCircle2, Search, 
  FileText, Download, Calendar, TrendingUp, Truck, ChevronLeft, ChevronRight, ChevronDown, History,
  Users, ArrowDownRight, ArrowUpRight, Zap, Pencil, Check, Loader2
} from 'lucide-react';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { ThemeToggle } from '../common/ThemeToggle';
import { CustomSelect } from '../common/CustomSelect';
import { AdminOverview, ThroughputTrend7Days, TripFrequencyBreakdown, ShiftDutyPerformance, isMovementPendingOut } from '../admin/AdminOverview';
const HourlyLorryComparison = lazy(() => import('../admin/HourlyLorryComparison').then(m => ({ default: m.HourlyLorryComparison })));
import { calculateDailyReport, getISTDateString, formatISTDisplayDate, reconstructArchivedMovements } from '../../utils/reportCalculator';
import { generateDailyReportPDF } from '../../utils/pdfGenerator';
import { getRegisteredVehicles } from '../../utils/vehicleRegistry';
import { sortTeamsInOrder, resolveDefaultTeamForSite } from '../../utils/teamOrder';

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

const formatISTTimeOnly = (isoString) => {
  if (!isoString) return '';
  try {
    const dt = new Date(isoString);
    if (isNaN(dt.getTime())) return '';
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(dt).toUpperCase();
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
  canEditLimited = false,
  onStartStaffEdit
}) => {
  const isPending = mov.status === 'IN' && mov.is_active_inside;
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
      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition ${
        isPending ? 'bg-emerald-50/40 dark:bg-emerald-950/20' : ''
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
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className={`inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded ${
            siteName === 'Site B'
              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/70'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
          }`}>
            {siteName}
          </span>
          {isPending && entryIst && todayIST && entryIst !== todayIST && (
            <span className="text-[9px] font-sans font-bold uppercase px-1.5 py-0.2 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
              Carry-over ({formatISTDisplayDate(entryIst)})
            </span>
          )}
          {canEditLimited && (
            <button
              type="button"
              onClick={() => onStartStaffEdit(mov)}
              className="inline-flex items-center gap-1 text-[10px] font-sans font-bold px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70 transition cursor-pointer"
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
          <button
            type="button"
            onClick={() => onDirectRecordOut(mov)}
            disabled={isSubmitting}
            className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-sky-400 active:scale-95 text-white font-bold text-xs shadow-xs transition inline-flex items-center space-x-1 cursor-pointer"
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
        ) : (
          <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
            OUT Done
          </span>
        )}
      </td>

      {/* 4. IN Time */}
      <td className="py-3.5 px-3 sm:px-4 font-mono font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        {inTimeStr}
      </td>

      {/* 5. OUT Time */}
      <td className="py-3.5 px-3 sm:px-4 whitespace-nowrap">
        {isPending ? (
          <span className="text-amber-600 dark:text-amber-400 font-mono font-bold text-xs">
            Pending
          </span>
        ) : (
          <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
            {outTimeStr || 'Pending'}
          </span>
        )}
      </td>

      {/* 6. Duty Team (assigned team number only, e.g. 1) */}
      <td className="py-3.5 px-3 sm:px-4 text-xs whitespace-nowrap text-center">
        {isEditingTeam ? (
          <div
            onKeyDown={(e) => {
              if (e.key === 'Escape') onCancelTeamEdit();
            }}
            className="inline-flex items-center h-8 p-0.5 gap-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-500 shadow-sm ring-2 ring-blue-500/20"
          >
            {isCustomTeamMode ? (
              <input
                type="text"
                inputMode="numeric"
                maxLength={12}
                autoFocus
                value={customTeamInput}
                onChange={(e) => onCustomTeamInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onSaveTeamEdit(mov);
                  } else if (e.key === 'Escape') {
                    onCancelTeamEdit();
                  }
                }}
                placeholder="#"
                className="w-12 h-6 px-1.5 text-center rounded-md bg-blue-50/70 dark:bg-slate-800 border border-blue-200 dark:border-slate-700 text-xs font-mono font-black text-blue-700 dark:text-blue-300 focus:outline-none focus:border-blue-500"
                aria-label={`Custom Duty Team number for ${mov.plate_number}`}
              />
            ) : (
              <CustomSelect
                value={draftTeamValue}
                disabled={isSavingTeam}
                onChange={(e) => {
                  if (e.target.value === '__CUSTOM__') {
                    onCustomTeamMode(true);
                  } else {
                    onDraftTeamChange(e.target.value);
                  }
                }}
                className="h-6 min-w-[78px] px-2 rounded-md bg-blue-50/80 dark:bg-slate-800 border border-blue-200/80 dark:border-slate-700 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-slate-700/80"
                iconClassName="w-3 h-3 text-blue-500 dark:text-blue-400"
                title={`Select Duty Team for ${mov.plate_number}`}
              >
                {!hasTeamInList && <option value={canonicalTeam}>{canonicalTeam}</option>}
                {teams.map(t => (
                  <option key={t.id} value={t.name}>{t.name}</option>
                ))}
                <option value="__CUSTOM__">Custom #...</option>
              </CustomSelect>
            )}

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
            <button
              type="button"
              onClick={() => onStartTeamEdit(mov)}
              className="h-7 px-1.5 inline-flex items-center justify-center border-l border-blue-200/80 dark:border-slate-700 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition cursor-pointer"
              title={`Edit Duty Team (${canonicalTeam})`}
              aria-label={`Edit Duty Team for ${mov.plate_number}`}
            >
              <Pencil className="w-3 h-3" />
            </button>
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

export const StaffSimpleScreen = () => {
  const { 
    movements, 
    weeklySummaries = [],
    historicalMovements = [],
    activeLorries = [],
    activeLocation = 'Site A',
    setActiveLocation,
    siteLocations = ['Site A', 'Site B'],
    teams = [],
    states = [],
    tripTiers = [],
    checkLorryInsideStatus, 
    verifyLorryInsideStatusInDB,
    getLorryTripInfo, 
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
    addTeam,
    todayIST,
    yesterdayIST,
    allowedSites = siteLocations,
    canAccessAllSites = false
  } = useLorryData();
  const { login, logout, profile, isAdmin } = useAuth();

  // Site view scope: 'Site A' | 'Site B' | 'ALL' (restricted by allowedSites / canAccessAllSites)
  const [locationScope, setLocationScope] = useState(activeLocation);

  useEffect(() => {
    setLocationScope(prev => {
      if (prev === 'ALL' && canAccessAllSites) return 'ALL';
      if (allowedSites.includes(activeLocation)) return activeLocation;
      return allowedSites[0] || 'Site A';
    });
  }, [activeLocation, allowedSites, canAccessAllSites]);

  const effectiveScopeLabel = locationScope === 'ALL' && canAccessAllSites ? 'All Sites' : activeLocation;
  const effectiveLocationFilter = locationScope === 'ALL' && canAccessAllSites ? 'ALL' : (allowedSites.includes(locationScope) ? locationScope : activeLocation);
  const allowedSitesSet = useMemo(() => new Set(allowedSites), [allowedSites]);

  // Pure in-memory location scoping (Site A, Site B, All Sites, or any authorized site): 0 extra network/DB queries
  const siteMovements = useMemo(() => {
    if (locationScope === 'ALL' && canAccessAllSites) {
      return (movements || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    const targetLoc = allowedSitesSet.has(locationScope) ? locationScope : activeLocation;
    return (movements || []).filter(m => (m.location || 'Site A') === targetLoc);
  }, [movements, locationScope, activeLocation, allowedSitesSet, canAccessAllSites]);

  const siteActiveLorries = useMemo(() => {
    if (locationScope === 'ALL' && canAccessAllSites) {
      return (activeLorries || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    const targetLoc = allowedSitesSet.has(locationScope) ? locationScope : activeLocation;
    return (activeLorries || []).filter(m => (m.location || 'Site A') === targetLoc);
  }, [activeLorries, locationScope, activeLocation, allowedSitesSet, canAccessAllSites]);

  // Reuse deduplicated live + archived movements from LorryDataContext, scoped to authorized site(s)
  const siteAllHistoricalMovements = useMemo(() => {
    const src = Array.isArray(historicalMovements) && historicalMovements.length > 0 ? historicalMovements : movements;
    if (locationScope === 'ALL' && canAccessAllSites) {
      return (src || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    const targetLoc = allowedSitesSet.has(locationScope) ? locationScope : activeLocation;
    return (src || []).filter(m => (m.location || 'Site A') === targetLoc);
  }, [historicalMovements, movements, locationScope, canAccessAllSites, allowedSitesSet, activeLocation]);

  // Daily Report & PDF Date State synced reactively across IST midnight rollover
  const prevTodayRef = useRef(todayIST);
  const [selectedRecordsDate, setSelectedRecordsDate] = useState(todayIST);
  const [dailyReportDate, setDailyReportDate] = useState(todayIST);
  const [isExportingDailyPDF, setIsExportingDailyPDF] = useState(false);

  useEffect(() => {
    if (prevTodayRef.current !== todayIST) {
      const oldToday = prevTodayRef.current;
      prevTodayRef.current = todayIST;
      setSelectedRecordsDate(prev => (prev === oldToday ? todayIST : prev));
      setDailyReportDate(prev => (prev === oldToday ? todayIST : prev));
    }
  }, [todayIST]);

  const siteHistoricalMovements = useMemo(() => {
    if (dailyReportDate === todayIST || !Array.isArray(weeklySummaries) || weeklySummaries.length === 0) {
      return siteMovements;
    }
    return siteAllHistoricalMovements;
  }, [weeklySummaries, siteMovements, siteAllHistoricalMovements, dailyReportDate, todayIST]);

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
    return resolveDefaultTeamForSite(teams, activeLocation)?.id || (activeLocation === 'Site B' ? 'team-2' : 'team-1');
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

  // Quick OUT Picker Modal State
  const [isQuickOutPickerOpen, setIsQuickOutPickerOpen] = useState(false);
  const [quickOutSearch, setQuickOutSearch] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [exitingMovementId, setExitingMovementId] = useState(null);
  const submittingInRef = useRef(false);
  const submittingOutRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [lastSavedInTime, setLastSavedInTime] = useState(null);
  const [lastSavedOutTime, setLastSavedOutTime] = useState(null);
  const [activeFilter, setActiveFilter] = useState('ALL'); // 'ALL' | 'MULTI_TRIP' | 'INSIDE'
  const [selectedTripFilter, setSelectedTripFilter] = useState('ALL'); // 'ALL' | 1 | 2 | 3 | '2_PLUS'
  const [searchQuery, setSearchQuery] = useState(''); // Lorry Search Field state
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearchQuery(searchQuery), 150);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Inline Duty Team Editor State in Lorry Records
  const [editingTeamMovId, setEditingTeamMovId] = useState(null);
  const [draftTeamValue, setDraftTeamValue] = useState('');
  const [isCustomTeamMode, setIsCustomTeamMode] = useState(false);
  const [customTeamInput, setCustomTeamInput] = useState('');
  const [savingTeamMovId, setSavingTeamMovId] = useState(null);
  const [savedTeamMovId, setSavedTeamMovId] = useState(null);

  const handleStartTeamEdit = useCallback((mov) => {
    const canonical = getCanonicalTeamName(mov);
    setEditingTeamMovId(mov.id);
    setDraftTeamValue(canonical);
    setIsCustomTeamMode(false);
    setCustomTeamInput(getCompactTeamNumber(mov));
  }, []);

  const handleCancelTeamEdit = useCallback(() => {
    setEditingTeamMovId(null);
    setIsCustomTeamMode(false);
    setDraftTeamValue('');
    setCustomTeamInput('');
  }, []);

  const handleSaveTeamEdit = useCallback(async (mov) => {
    let finalName = draftTeamValue;
    if (isCustomTeamMode) {
      const raw = customTeamInput.trim();
      if (!raw) {
        handleCancelTeamEdit();
        return;
      }
      finalName = /^\d+$/.test(raw) ? `Team ${raw}` : raw;
    }

    const matchedTeam = teams.find(t => t.name.toLowerCase() === (finalName || '').toLowerCase());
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
  }, [draftTeamValue, isCustomTeamMode, customTeamInput, teams, assignMovementTeam, handleCancelTeamEdit]);

  // Staff Limited Edit Modal State (Site & Vehicle Number only — Admin-only fields never exposed)
  const [editingStaffMov, setEditingStaffMov] = useState(null);
  const [staffEditSite, setStaffEditSite] = useState('Site A');
  const [staffEditState, setStaffEditState] = useState(() => defaultStateCode);
  const [staffEditPlate, setStaffEditPlate] = useState('');
  const [staffEditError, setStaffEditError] = useState(null);
  const [staffEditSuccessNotice, setStaffEditSuccessNotice] = useState(null);
  const [isSavingStaffEdit, setIsSavingStaffEdit] = useState(false);
  const [staffEditDbCheck, setStaffEditDbCheck] = useState({ checking: false, conflict: null });

  const canStaffEditMovement = useCallback((mov) => {
    if (!mov?.id || String(mov.id).startsWith('offline_')) return false;
    const movSite = mov.location || 'Site A';
    if (!allowedSitesSet.has(movSite)) return false;
    if (isAdmin) return true;
    const ownerId = mov.created_by_id || mov.staff_id || null;
    return Boolean(profile?.id && ownerId && ownerId === profile.id);
  }, [allowedSitesSet, isAdmin, profile]);

  const handleStartStaffEdit = useCallback((mov) => {
    if (!canStaffEditMovement(mov)) return;
    const currentSite = mov.location || 'Site A';
    const nextSite = allowedSitesSet.has(currentSite) ? currentSite : (allowedSites[0] || 'Site A');
    const detected = extractStateFromPlate(mov.plate_number || '', defaultStateCode);
    const resolvedState = activeStates.some(s => s.code === detected) ? detected : defaultStateCode;
    const formatted = formatStrictLorryNumber(mov.plate_number || '', resolvedState);
    setEditingStaffMov(mov);
    setStaffEditSite(nextSite);
    setStaffEditState(resolvedState);
    setStaffEditPlate(formatted || `${resolvedState} `);
    setStaffEditError(null);
    setStaffEditDbCheck({ checking: false, conflict: null });
  }, [canStaffEditMovement, allowedSitesSet, allowedSites, defaultStateCode, activeStates]);

  const handleCancelStaffEdit = useCallback(() => {
    if (isSavingStaffEdit) return;
    setEditingStaffMov(null);
    setStaffEditError(null);
    setStaffEditDbCheck({ checking: false, conflict: null });
  }, [isSavingStaffEdit]);

  const handleStaffEditStateChange = useCallback((nextState) => {
    setStaffEditState(nextState);
    setStaffEditPlate(prev => replaceStateInPlate(prev || '', nextState));
    setStaffEditError(null);
  }, []);

  const handleStaffEditPlateChange = useCallback((val) => {
    setStaffEditError(null);
    if (!val || val.trim() === '' || val.trim() === staffEditState) {
      setStaffEditPlate(`${staffEditState} `);
      return;
    }
    const formatted = formatStrictLorryNumber(val, staffEditState);
    const detected = extractStateFromPlate(formatted, staffEditState);
    if (detected !== staffEditState && activeStates.some(s => s.code === detected)) {
      setStaffEditState(detected);
    }
    setStaffEditPlate(formatted === staffEditState ? `${staffEditState} ` : formatted);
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
        const recentConflict = res?.recentCompletedMovement && res.recentCompletedMovement.id !== editingStaffMov.id
          ? res.recentCompletedMovement
          : null;
        if (isOtherSameDayActive) {
          setStaffEditDbCheck({
            checking: false,
            conflict: `Vehicle ${staffEditFormattedPlate} already has an active entry today at ${conflictingMov.location || 'another site'}.`
          });
        } else if (recentConflict) {
          setStaffEditDbCheck({
            checking: false,
            conflict: `Vehicle ${staffEditFormattedPlate} completed OUT less than 1 hour ago (${recentConflict.location || 'Site'}).`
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

    const originalSite = editingStaffMov.location || 'Site A';
    if (!staffEditPlateChanged && staffEditSite === originalSite) {
      setStaffEditError('No changes made to Site or Vehicle Number.');
      return;
    }

    setIsSavingStaffEdit(true);
    setStaffEditError(null);
    try {
      const res = await staffEditMovement(editingStaffMov.id, {
        location: staffEditSite,
        plate_number: staffEditFormattedPlate,
        expected_updated_at: editingStaffMov.updated_at || null
      });
      if (res?.success) {
        const updated = res.movement || {};
        setEditingStaffMov(null);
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
    staffEditMovement,
    staffEditFormattedPlate
  ]);

  // Admin Login Modal State (Staff requires NO login, only Admin needs login)
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [adminLoginError, setAdminLoginError] = useState(null);
  const [isAdminLoggingIn, setIsAdminLoggingIn] = useState(false);

  // 4-Digit Smart Return Matcher state (Enter last 4 digits on Trip 2 onwards)
  const [autoMatchedNotice, setAutoMatchedNotice] = useState(null);
  const [matchingSuggestions, setMatchingSuggestions] = useState([]);
  const [partialSuggestions, setPartialSuggestions] = useState([]);

  // Comprehensive vehicle registry & movement history for smart lookup (uses precomputed compact_plate & _istDate)
  const knownVehicles = useMemo(() => {
    const map = new Map();

    // 1. Vehicles from registry
    try {
      const regList = getRegisteredVehicles();
      (regList || []).forEach(v => {
        const plate = v.plate_number;
        if (!plate) return;
        const compact = plate.toUpperCase().replace(/\s+/g, '');
        const digits = extractTrailingDigits(plate);
        if (compact && digits) {
          const state = extractStateFromPlate(plate, 'TN');
          map.set(compact, {
            plate,
            compact,
            digits,
            state,
            isToday: false,
            totalTripsToday: 0,
            lastSeen: v.registered_at || null,
            transporter: v.transporter || ''
          });
        }
      });
    } catch (_) {}

    // 2. Vehicles from movements (active or historical)
    for (let i = 0; i < (movements || []).length; i++) {
      const m = movements[i];
      const plate = m.plate_number || m.vehicle_number;
      if (!plate) continue;
      const compact = m.compact_plate || plate.toUpperCase().replace(/\s+/g, '');
      const digits = compact.length >= 4 ? compact.slice(-4) : null;
      if (!compact || !digits || !/^\d{4}$/.test(digits)) continue;

      const entryTime = m.entry_time || m.in_time || m.created_at;
      const entryDate = m._istDate || getISTDateString(entryTime);
      const isTodayMov = entryDate === todayIST;

      let existing = map.get(compact);
      if (!existing) {
        const prefix = compact.slice(0, 2);
        const state = /^[A-Z]{2}$/.test(prefix) ? prefix : 'TN';
        existing = {
          plate,
          compact,
          digits,
          state,
          isToday: false,
          totalTripsToday: 0,
          lastSeen: entryTime,
          transporter: m.transporter || ''
        };
        map.set(compact, existing);
      } else if (entryTime && (!existing.lastSeen || entryTime > existing.lastSeen)) {
        existing.lastSeen = entryTime;
        existing.plate = plate;
      }

      if (isTodayMov) {
        existing.isToday = true;
        existing.totalTripsToday += 1;
      }
    }

    return Array.from(map.values());
  }, [movements, todayIST]);

  const handleSelectSuggestedVehicle = (match) => {
    if (!match) return;
    setLorryNumber(match.plate);
    if (match.state && activeStates.some(s => s.code === match.state)) {
      setSelectedState(match.state);
    }
    setAutoMatchedNotice({
      plate: match.plate,
      digits: match.digits || extractTrailingDigits(match.plate),
      bestMatch: match,
      allMatches: matchingSuggestions.length > 0 ? matchingSuggestions : [match]
    });
    setPartialSuggestions([]);
  };

  const handleClearAutoMatch = () => {
    setAutoMatchedNotice(null);
    setMatchingSuggestions([]);
    setPartialSuggestions([]);
    setLorryNumber(`${selectedState} `);
  };

  const handleLorryNumberChange = (val) => {
    if (!val || val.trim() === '' || val.trim() === selectedState) {
      setLorryNumber(`${selectedState} `);
      setAutoMatchedNotice(null);
      setMatchingSuggestions([]);
      setPartialSuggestions([]);
      return;
    }

    // Check if user is typing last 4 digits for a returning lorry
    const matchResult = findMatchingVehicleByLastDigits(val, knownVehicles, selectedState);

    if (matchResult.is4DigitQuery) {
      if (matchResult.bestMatch) {
        const best = matchResult.bestMatch;
        setLorryNumber(best.plate);
        if (best.state && activeStates.some(s => s.code === best.state)) {
          setSelectedState(best.state);
        }
        setAutoMatchedNotice({
          plate: best.plate,
          digits: matchResult.digits,
          bestMatch: best,
          allMatches: matchResult.allMatches
        });
        setMatchingSuggestions(matchResult.allMatches || []);
        setPartialSuggestions([]);
        return;
      } else {
        setAutoMatchedNotice(null);
        setMatchingSuggestions([]);
        setPartialSuggestions([]);
        setLorryNumber(`${selectedState} ${matchResult.digits}`);
        return;
      }
    }

    if (matchResult.isPartialQuery) {
      setPartialSuggestions(matchResult.matches || []);
      setAutoMatchedNotice(null);
      setMatchingSuggestions([]);
    } else {
      setPartialSuggestions([]);
      setAutoMatchedNotice(null);
      setMatchingSuggestions([]);
    }

    // Normal full plate entry for 1st trip or manual editing
    const formatted = formatStrictLorryNumber(val, selectedState);
    const detectedState = extractStateFromPlate(formatted, selectedState);
    if (detectedState !== selectedState && activeStates.some(s => s.code === detectedState)) {
      setSelectedState(detectedState);
    }
    setLorryNumber(formatted === selectedState ? `${selectedState} ` : formatted);
  };

  // Available historical report dates for the active location (live + archived summaries without full row reconstruction)
  const availableDates = useMemo(() => {
    const set = new Set();
    for (let i = 0; i < (siteMovements || []).length; i++) {
      const m = siteMovements[i];
      const d = m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at);
      if (d) set.add(d);
    }
    for (let w = 0; w < (weeklySummaries || []).length; w++) {
      const dbList = weeklySummaries[w]?.daily_breakdown;
      if (!Array.isArray(dbList)) continue;
      for (let k = 0; k < dbList.length; k++) {
        if (dbList[k]?.date) set.add(dbList[k].date);
      }
    }
    return Array.from(set).sort().reverse();
  }, [siteMovements, weeklySummaries]);

  const handlePrevReportDay = () => {
    const base = dailyReportDate === 'ALL' ? todayIST : dailyReportDate;
    const cur = new Date(base + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() - 1);
    const d = getISTDateString(cur);
    setDailyReportDate(d);
    setSelectedRecordsDate(d);
  };

  const handleNextReportDay = () => {
    const base = dailyReportDate === 'ALL' ? todayIST : dailyReportDate;
    const cur = new Date(base + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() + 1);
    const d = getISTDateString(cur);
    setDailyReportDate(d);
    setSelectedRecordsDate(d);
  };

  const handlePrevRecordsDay = () => {
    const base = selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate;
    const cur = new Date(base + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() - 1);
    const d = getISTDateString(cur);
    setSelectedRecordsDate(d);
    setDailyReportDate(d);
  };

  const handleNextRecordsDay = () => {
    const base = selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate;
    const cur = new Date(base + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() + 1);
    const d = getISTDateString(cur);
    setSelectedRecordsDate(d);
    setDailyReportDate(d);
  };

  const staffDailyReport = useMemo(() => {
    return calculateDailyReport(siteHistoricalMovements, dailyReportDate, tripTiers);
  }, [siteHistoricalMovements, dailyReportDate, tripTiers]);

  const handleDownloadStaffDailyPDF = async () => {
    try {
      setIsExportingDailyPDF(true);
      await generateDailyReportPDF(staffDailyReport);
    } catch (err) {
      console.error('Error generating daily PDF from staff screen:', err);
      alert('Failed to generate Daily PDF: ' + err.message);
    } finally {
      setIsExportingDailyPDF(false);
    }
  };

  // Click handler for Trip-Wise Vehicle Count cards in Daily Reports & Audit
  const handleDailyReportTripCardClick = (tierNumber) => {
    const isCurrentlySelected = selectedTripFilter === tierNumber;
    const newFilter = isCurrentlySelected ? 'ALL' : tierNumber;

    setSelectedTripFilter(newFilter);
    setActiveFilter('ALL');

    if (dailyReportDate && dailyReportDate !== selectedRecordsDate) {
      setSelectedRecordsDate(dailyReportDate);
    }

    if (!isCurrentlySelected) {
      setTimeout(() => {
        const el = document.getElementById('lorry-records-section');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 80);
    }
  };

  // Vehicles matching selected trip filter from staffDailyReport
  const selectedTierVehicles = useMemo(() => {
    if (selectedTripFilter === 'ALL' || !staffDailyReport?.vehicleWiseRows) return [];
    if (selectedTripFilter === 'OVERFLOW') {
      const configuredTierSet = new Set(tripTiers.map(t => t.tier));
      return staffDailyReport.vehicleWiseRows.filter(v => !configuredTierSet.has(v.total_trips));
    }
    return staffDailyReport.vehicleWiseRows.filter(v => v.total_trips === selectedTripFilter);
  }, [selectedTripFilter, staffDailyReport]);

  // Check strict format: TN + 2 digits + 1-2 letters + 4 digits
  const isValidPlate = isValidLorryNumber(lorryNumber);
  const compactLorryNumber = (lorryNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Verify against live database records before displaying duplicate warning (global across all sites + 1-hour repeat window)
  const [dbInsideState, setDbInsideState] = useState(null);
  const lastVerifiedRef = useRef({ key: '', ts: 0 });
  const globalActiveCount = activeLorries.length;
  const globalMovementCount = (movements || []).length;
  useEffect(() => {
    if (!isValidPlate || !compactLorryNumber) {
      setDbInsideState(null);
      return;
    }
    let cancelled = false;
    const checkedLocation = activeLocation;
    const cacheKey = `${todayIST}:${checkedLocation}:${compactLorryNumber}:${globalActiveCount}:${globalMovementCount}`;
    if (lastVerifiedRef.current.key === cacheKey && Date.now() - lastVerifiedRef.current.ts < 5000) {
      return;
    }
    const timer = setTimeout(async () => {
      const res = await verifyLorryInsideStatusInDB(lorryNumber, checkedLocation);
      if (!cancelled) {
        lastVerifiedRef.current = { key: cacheKey, ts: Date.now() };
        const activeMov = res?.activeMovement || null;
        const recentMov = res?.recentMovement || null;
        const refMov = activeMov || recentMov;
        const entryRaw = refMov?.entry_time || refMov?.in_time || refMov?.created_at;
        setDbInsideState({
          compact: compactLorryNumber,
          todayIST,
          checkedLocation,
          isInside: Boolean(res?.isInside),
          isCooldownBlocked: Boolean(!res?.isInside && res?.isCooldownBlocked),
          remainingMinutes: Number(res?.remainingMinutes || 0),
          nextAllowedTime: res?.nextAllowedTime || null,
          existingSite: res?.existingSite || refMov?.location || null,
          entryDate: res?.entryDate || (entryRaw ? getISTDateString(entryRaw) : null),
          entryDateDisplay: res?.entryDateDisplay || (entryRaw ? formatISTDisplayDate(entryRaw) : ''),
          entryTime: res?.entryTime || (entryRaw ? formatISTTimeOnly(entryRaw) : ''),
          activeMovement: activeMov,
          recentMovement: recentMov,
          movement: activeMov,
          verifiedFromDB: Boolean(res?.verifiedFromDB),
          activeSnapshotCount: globalActiveCount,
          movementSnapshotCount: globalMovementCount
        });
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isValidPlate, compactLorryNumber, lorryNumber, activeLocation, todayIST, globalActiveCount, globalMovementCount, verifyLorryInsideStatusInDB]);

  const duplicateCheck = useMemo(() => {
    if (!isValidPlate || !compactLorryNumber) {
      return { isInside: false, isCooldownBlocked: false, isBlocked: false, remainingMinutes: 0, nextAllowedTime: null, activeMovement: null, movement: null, existingSite: null, entryDateDisplay: '', entryTime: '', isDifferentSite: false, canDirectOutHere: false };
    }
    if (
      dbInsideState &&
      dbInsideState.compact === compactLorryNumber &&
      dbInsideState.todayIST === todayIST &&
      dbInsideState.checkedLocation === activeLocation &&
      dbInsideState.activeSnapshotCount === globalActiveCount &&
      dbInsideState.movementSnapshotCount === globalMovementCount
    ) {
      const existingSite = dbInsideState.existingSite || dbInsideState.activeMovement?.location || dbInsideState.recentMovement?.location || activeLocation;
      const isDifferentSite = Boolean(dbInsideState.isInside && existingSite && existingSite !== activeLocation);
      const canDirectOutHere = Boolean(dbInsideState.isInside && dbInsideState.activeMovement && (!isDifferentSite || allowedSitesSet.has(existingSite)));
      const isBlocked = Boolean(dbInsideState.isInside || dbInsideState.isCooldownBlocked);
      return {
        ...dbInsideState,
        existingSite,
        isDifferentSite,
        canDirectOutHere,
        isBlocked
      };
    }
    // Never flash a stale local warning before DB verification finishes
    return { isInside: false, isCooldownBlocked: false, isBlocked: false, remainingMinutes: 0, nextAllowedTime: null, activeMovement: null, movement: null, existingSite: null, entryDateDisplay: '', entryTime: '', isDifferentSite: false, canDirectOutHere: false };
  }, [isValidPlate, compactLorryNumber, todayIST, activeLocation, dbInsideState, globalActiveCount, globalMovementCount, allowedSitesSet]);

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

  // Strict Date-Wise Today's Lorry Filtering: match original IN entry IST date only
  // Overnight / older open INs remain in Inside Now & Quick OUT, never carried forward into Today's Lorry
  const staffDayMovements = useMemo(() => {
    if (selectedRecordsDate === 'ALL') {
      return siteMovements;
    }

    return siteMovements.filter(m => {
      try {
        const entryDate = m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at);
        return entryDate === selectedRecordsDate;
      } catch {
        return false;
      }
    });
  }, [siteMovements, selectedRecordsDate]);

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

  const dateScopedActiveLorries = useMemo(() => {
    if (selectedRecordsDate === todayIST) {
      return siteActiveLorries;
    }
    return staffDayMovements.filter(isMovementPendingOut);
  }, [selectedRecordsDate, todayIST, siteActiveLorries, staffDayMovements]);

  // Breakdown of vehicles by their exact trip counts (1st Trip, 2nd Trip, 3rd Trip, etc.)
  const vehicleTripBreakdown = useMemo(() => {
    const vehicleTripsMap = {}; // compact -> count of trips today
    const vehicleMovementsMap = {}; // compact -> list of movements
    const vehiclePlateMap = {}; // compact -> formatted plate number

    for (let i = 0; i < staffDayMovements.length; i++) {
      const m = staffDayMovements[i];
      const compact = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (!compact) continue;
      vehicleTripsMap[compact] = (vehicleTripsMap[compact] || 0) + 1;
      vehiclePlateMap[compact] = m.plate_number;
      if (!vehicleMovementsMap[compact]) vehicleMovementsMap[compact] = [];
      vehicleMovementsMap[compact].push(m);
    }

    // Group vehicles by their exact trip count: 1, 2, 3...
    const tripBuckets = {};
    Object.entries(vehicleTripsMap).forEach(([compact, count]) => {
      if (!tripBuckets[count]) tripBuckets[count] = [];
      tripBuckets[count].push(compact);
    });

    const totalUniqueVehicles = Object.keys(vehicleTripsMap).length;
    const maxTrips = Math.max(3, ...Object.keys(tripBuckets).map(Number));

    // Dynamic categories: 1st Trip, 2nd Trip, 3rd Trip...
    const tripCategories = [];
    for (let k = 1; k <= maxTrips; k++) {
      const vehicles = tripBuckets[k] || [];
      if (k <= 3 || vehicles.length > 0) {
        tripCategories.push({
          tripNumber: k,
          label: k === 1 ? '1st Trip Vehicles' : k === 2 ? '2nd Trip Vehicles' : k === 3 ? '3rd Trip Vehicles' : `${k}th Trip Vehicles`,
          shortLabel: `${k}${k === 1 ? 'st' : k === 2 ? 'nd' : k === 3 ? 'rd' : 'th'} Trip`,
          count: vehicles.length,
          vehicles: vehicles.map(compact => ({
            compact,
            plate: vehiclePlateMap[compact] || compact,
            movements: vehicleMovementsMap[compact] || []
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
  }, [staffDayMovements]);

  // Filtered movements for display based on staff filter selection, trip count category, and search
  const displayedMovements = useMemo(() => {
    let list = staffDayMovements;

    if (activeFilter === 'RECENT_OUT') {
      // Recent OUT: strictly completed OUT records across siteMovements, honoring date selection on OUT date, sorted latest OUT first
      const completedPool = siteMovements.filter(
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
    if (selectedTripFilter === '2_PLUS' || activeFilter === 'MULTI_TRIP') {
      list = list.filter(m => {
        const compact = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        return (vehicleTripBreakdown.vehicleTripsMap[compact] || 0) >= 2;
      });
    } else if (selectedTripFilter === '4_PLUS') {
      list = list.filter(m => {
        const compact = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        return (vehicleTripBreakdown.vehicleTripsMap[compact] || 0) >= 4;
      });
    } else if (selectedTripFilter === 'OVERFLOW') {
      const configuredTierSet = new Set(tripTiers.map(t => t.tier));
      list = list.filter(m => {
        const compact = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        return !configuredTierSet.has(vehicleTripBreakdown.vehicleTripsMap[compact] || 0);
      });
    } else if (typeof selectedTripFilter === 'number') {
      list = list.filter(m => {
        const compact = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        return vehicleTripBreakdown.vehicleTripsMap[compact] === selectedTripFilter;
      });
    }

    if (teamFilter !== 'ALL') {
      list = list.filter(m => (m.team_name || m.team) === teamFilter);
    }

    if (debouncedSearchQuery && debouncedSearchQuery.trim()) {
      const cleanSearch = debouncedSearchQuery.toUpperCase().replace(/\s+/g, '');
      const upperTrimmed = debouncedSearchQuery.toUpperCase().trim();
      list = list.filter(m => {
        const plateCompact = m.compact_plate || (m.plate_number || m.vehicle_number || '').toUpperCase().replace(/\s+/g, '');
        const plateFormatted = (m.plate_number || m.vehicle_number || '').toUpperCase();
        return plateCompact.includes(cleanSearch) || plateFormatted.includes(upperTrimmed);
      });
    }

    return [...list].sort((a, b) => {
      if (activeFilter === 'RECENT_OUT') {
        return getMovementMsFast(b, true) - getMovementMsFast(a, true);
      }
      return getMovementMsFast(b, false) - getMovementMsFast(a, false);
    });
  }, [staffDayMovements, siteMovements, dateScopedActiveLorries, selectedRecordsDate, activeFilter, selectedTripFilter, vehicleTripBreakdown.vehicleTripsMap, tripTiers, teamFilter, debouncedSearchQuery]);

  // Progressive windowing for 10,000+ records so DOM stays light and responsive
  const [visibleRowsLimit, setVisibleRowsLimit] = useState(50);

  useEffect(() => {
    setVisibleRowsLimit(50);
  }, [locationScope, activeLocation, selectedRecordsDate, activeFilter, selectedTripFilter, teamFilter, debouncedSearchQuery]);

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

  // Precompute trip numbers in O(N log N) instead of O(N^2) per rendered row
  const movementTripNumberMap = useMemo(() => {
    const map = new Map();
    const pool = (staffDayMovements && staffDayMovements.length > 0) ? staffDayMovements : (siteMovements || []);
    const byPlate = new Map();
    for (let i = 0; i < pool.length; i++) {
      const m = pool[i];
      if (!m || m.trip_number || m.visit_number) continue;
      const compact = (m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!compact) continue;
      let arr = byPlate.get(compact);
      if (!arr) {
        arr = [];
        byPlate.set(compact, arr);
      }
      arr.push(m);
    }
    byPlate.forEach((arr) => {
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

  // Helper to determine exact trip number for any row in O(1)
  const getMovementTripNumber = useCallback((mov) => {
    if (!mov) return 1;
    if (mov.trip_number) return mov.trip_number;
    if (mov.visit_number) return mov.visit_number;
    return movementTripNumberMap.get(mov.id) || 1;
  }, [movementTripNumberMap]);

  // Memoized dashboard & sidebar callbacks (preserves React.memo effectiveness while typing)
  const scrollToLorryRecords = useCallback(() => {
    const el = document.getElementById('lorry-records-section');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleOverviewSelectFilter = useCallback((filter) => {
    setActiveFilter(filter);
    setSelectedTripFilter('ALL');
    scrollToLorryRecords();
  }, [scrollToLorryRecords]);

  const handleOverviewSelectTripBucket = useCallback((bucket) => {
    setSelectedTripFilter(bucket);
    setActiveFilter('ALL');
    scrollToLorryRecords();
  }, [scrollToLorryRecords]);

  const handleOverviewSelectTeam = useCallback((teamName) => {
    setTeamFilter(teamName);
    scrollToLorryRecords();
  }, [scrollToLorryRecords]);

  const handleOverviewDateRangeChange = useCallback((preset, particularDateVal) => {
    if (preset === 'TODAY') {
      setSelectedRecordsDate(todayIST);
      setDailyReportDate(todayIST);
    } else if (preset === 'YESTERDAY') {
      setSelectedRecordsDate(yesterdayIST);
      setDailyReportDate(yesterdayIST);
    } else if (preset === 'ALL') {
      setSelectedRecordsDate('ALL');
      setDailyReportDate('ALL');
    } else if (preset === 'PARTICULAR_DATE' && particularDateVal) {
      setSelectedRecordsDate(particularDateVal);
      setDailyReportDate(particularDateVal);
    }
  }, [todayIST, yesterdayIST]);

  const handleSideTripBucket = useCallback((bucket) => {
    setSelectedTripFilter(bucket);
    setActiveFilter('ALL');
  }, []);

  const handleSideTeamSelect = useCallback((team) => {
    setTeamFilter(team);
    setActiveFilter('ALL');
  }, []);

  const handleThroughputSelectDate = useCallback((dateStr) => {
    setSelectedRecordsDate(dateStr);
    setDailyReportDate(dateStr);
    setActiveFilter('ALL');
    setSelectedTripFilter('ALL');
    setTeamFilter('ALL');
    setSearchQuery('');
    scrollToLorryRecords();
  }, [scrollToLorryRecords]);

  // Handle Lorry IN using exact mobile time + optional remarks
  const handleRecordIn = async (e) => {
    e.preventDefault();
    if (submittingInRef.current || isSubmitting) return;
    setErrorMsg(null);
    setLastSavedInTime(null);
    setLastSavedOutTime(null);

    const normPlate = formatStrictLorryNumber(lorryNumber, selectedState);
    if (!isValidLorryNumber(normPlate)) {
      setErrorMsg(`Strict format required: ${selectedState} [2 Digits] [1-2 Letters] [4 Digits] (e.g. ${selectedState} 20 BV 4231).`);
      return;
    }

    if (duplicateCheck.isInside) {
      const conflictSite = duplicateCheck.existingSite || activeLocation;
      const detail = duplicateCheck.entryDateDisplay
        ? ` (Entered on ${duplicateCheck.entryDateDisplay} at ${duplicateCheck.entryTime} IST)`
        : '';
      setErrorMsg(`Vehicle Already Inside ${conflictSite}.${detail} Record OUT before entering again.`);
      return;
    }

    if (duplicateCheck.isCooldownBlocked) {
      const conflictSite = duplicateCheck.existingSite || activeLocation;
      const waitStr = duplicateCheck.remainingMinutes ? ` Wait ${duplicateCheck.remainingMinutes} min` : '';
      const untilStr = duplicateCheck.nextAllowedTime ? ` (until ${duplicateCheck.nextAllowedTime} IST)` : '';
      setErrorMsg(`1-Hour Repeat Blocked: ${normPlate} already entered ${conflictSite} on ${duplicateCheck.entryDateDisplay} at ${duplicateCheck.entryTime} IST.${waitStr}${untilStr} before entering at any site.`);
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
        setLastSavedInTime({
          plate: normPlate,
          time: exactFormattedTime,
          tripLabel: intendedTripLabel,
          isSecondPlusTrip: intendedTripNumber > 1,
          remarks: remarks.trim(),
          teamName: activeTeam ? activeTeam.name : 'Team 1'
        });
        setLorryNumber(`${selectedState} `);
        setRemarks('');
        setAutoMatchedNotice(null);
        setMatchingSuggestions([]);
        setPartialSuggestions([]);
      }
    } finally {
      submittingInRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Direct one-click Vehicle OUT using exact mobile time (no extra confirmation modal)
  const handleDirectRecordOut = useCallback(async (movement) => {
    if (!movement || submittingOutRef.current || submittingInRef.current) return;

    setErrorMsg(null);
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
      const res = await recordExit({
        movementId: movement.id,
        plateNumber: exitedPlate,
        location: movement.location || activeLocation,
        exitGate: movement.location || activeLocation,
        exitTime: exactMobileExitIso,
      });

      if (!res.success) {
        setErrorMsg(res.error || 'Failed to record exit.');
      } else {
        setLastSavedInTime(null);
        setLastSavedOutTime({
          plate: exitedPlate,
          time: exactOutFormatted,
          tripLabel: exitedTripLabel,
          queuedOffline: Boolean(res.queuedOffline),
        });
        setIsQuickOutPickerOpen(false);
        setQuickOutSearch('');
      }
    } finally {
      submittingOutRef.current = false;
      setIsSubmitting(false);
      setExitingMovementId(null);
    }
  }, [activeLocation, getMovementTripNumber, recordExit]);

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
    <div className="min-h-screen bg-[#f8fafc] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans select-none pb-12 transition-colors duration-200">
      
      {/* Top Header */}
      <header className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 sticky top-0 z-30 safe-top shadow-xs transition-colors">
        <div className="max-w-7xl w-full mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-800 border border-emerald-500/40 flex items-center justify-center text-white shadow-md shadow-emerald-950/20">
              <TipperTruckIcon className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight leading-none">
                  <span className="text-slate-900 dark:text-white">FLEET</span><span className="text-emerald-500">GATE</span>
                </h1>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  Gate Security
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
                Intelligent Gate Logistics & Fleet Transit Control
              </p>
            </div>
          </div>

          {/* Top Right: Site Location Switcher + Theme Toggle + Staff Profile / Logout */}
          <div className="flex items-center space-x-2">
            {/* Zero-refetch Site A / Site B / All Sites Pill Switcher (permission-scoped) */}
            <div
              role="group"
              aria-label="Select Gate Location"
              className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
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
                      ? 'bg-emerald-600 text-white shadow-2xs'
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
                      if (loc !== activeLocation) {
                        setActiveLocation?.(loc);
                      }
                    }}
                    className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {loc}
                  </button>
                );
              })}
            </div>

            {/* Light / Dark Mode Toggle */}
            <ThemeToggle className="w-9 h-9" />

            {isAdmin ? (
              <div className="flex items-center space-x-2">
                <span className="text-xs text-amber-600 dark:text-amber-400 font-bold hidden sm:inline px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
                  Administrator
                </span>
                <button
                  onClick={logout}
                  className="h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition shadow-xs flex items-center cursor-pointer"
                  title="Sign Out"
                >
                  Logout
                </button>
              </div>
            ) : (
              <div className="flex items-center space-x-2">
                <span className="text-xs text-blue-600 dark:text-blue-400 font-bold hidden sm:inline px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60">
                  {profile?.full_name || 'Gate Staff'}
                </span>
                <button
                  onClick={logout}
                  className="h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition shadow-xs flex items-center cursor-pointer"
                  title="Sign Out to Login Page"
                >
                  Logout
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-5">

        {/* Real-Time Shared Cloud Sync Status Bar */}
        <div className="bg-white/90 dark:bg-slate-900/90 glass-surface border border-slate-200/80 dark:border-slate-800 rounded-2xl px-4 py-2.5 text-xs flex items-center justify-between text-slate-700 dark:text-slate-300 shadow-xs">
          <div className="flex items-center space-x-2.5">
            <span className={`w-2.5 h-2.5 rounded-full ${syncStatus === 'live' ? 'bg-emerald-500 dark:bg-emerald-400 animate-pulse ring-4 ring-emerald-500/20' : syncStatus === 'syncing' ? 'bg-amber-500 animate-spin' : 'bg-rose-500'}`} />
            <span className="font-semibold text-xs">
              {isInitialSyncPending ? (
                <span className="text-sky-600 dark:text-sky-400 font-bold flex items-center">
                  Cached Data Loaded <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-normal hidden sm:inline">(Verifying live cloud records...)</span>
                </span>
              ) : syncStatus === 'live' ? (
                <span className="text-slate-800 dark:text-emerald-400 font-bold flex items-center">
                  Shared Cloud Database Active <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-normal hidden sm:inline">(Auto-syncs all gate security devices in real time)</span>
                </span>
              ) : syncStatus === 'syncing' ? (
                <span className="text-amber-600 dark:text-amber-400 font-semibold">Syncing with Cloud...</span>
              ) : (
                <span className="text-rose-600 dark:text-rose-400 font-semibold">
                  Offline Cache{pendingSyncCount > 0 ? ` (${pendingSyncCount} pending sync)` : ''}
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={() => refreshData({ force: true, includeConfig: true })}
              disabled={isSyncing}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold border border-slate-200 dark:border-slate-700 text-[11px] transition active:scale-95 shadow-xs cursor-pointer"
              title="Sync now across all phones"
            >
              <RefreshCw className={`w-3 h-3 text-emerald-600 dark:text-emerald-400 ${isSyncing ? 'animate-spin' : ''}`} />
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
          <div className="bg-rose-50 dark:bg-rose-950/80 border-2 border-rose-400 dark:border-rose-500/60 rounded-xl p-3 text-rose-800 dark:text-rose-300 text-xs sm:text-sm font-semibold shadow-xs">
            {errorMsg}
          </div>
        )}

        {/* Quick Navigation Jump Pills */}
        <div className="flex items-center space-x-2 overflow-x-auto pb-1 text-xs font-bold scrollbar-none">
          <a
            href="#lorry-entry-form"
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 hover:border-emerald-300 transition flex items-center space-x-1.5 shadow-2xs whitespace-nowrap"
          >
            <Truck className="w-3.5 h-3.5 text-emerald-500" />
            <span>Lorry Entry Form</span>
          </a>
          <a
            href="#staff-executive-dashboard"
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:border-amber-300 transition flex items-center space-x-1.5 shadow-2xs whitespace-nowrap"
          >
            <TrendingUp className="w-3.5 h-3.5 text-amber-500" />
            <span>Operations Dashboard</span>
          </a>
          <a
            href="#lorry-records-section"
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-300 transition flex items-center space-x-1.5 shadow-2xs whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-blue-500" />
            <span>Lorry Records ({displayedMovements.length})</span>
          </a>
          <a
            href="#staff-daily-reports"
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-purple-600 dark:hover:text-purple-400 hover:border-purple-300 transition flex items-center space-x-1.5 shadow-2xs whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-purple-500" />
            <span>Daily Reports & PDF</span>
          </a>
        </div>

        {/* LORRY ENTRY FORM: LORRY NUMBER, DUTY TEAM, REMARKS, AND IN / OUT ACTIONS */}
        <div id="lorry-entry-form" className="bg-white/95 dark:bg-slate-900/95 glass-surface border border-slate-200/90 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-sm shadow-slate-200/50 dark:shadow-none transition-all">
          <form onSubmit={handleRecordIn} className="space-y-4">
            
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4">
              
              {/* Field 1: Lorry Number with Auto-Spacing & State Selector Dropdown (Default: TN, AP, etc.) */}
              <div className="md:col-span-5">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center space-x-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Lorry Number
                    </label>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                      ⚡ 2nd Trip+: Type last 4 digits
                    </span>
                  </div>

                  {/* Trip Indicator Badge beside the label */}
                  {lorryNumber.trim().length >= 4 && !duplicateCheck.isBlocked && (
                    <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded ${
                      tripInfo.isReturning
                        ? 'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40'
                        : 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950 dark:text-emerald-400 dark:border-emerald-800'
                    }`}>
                      {getTripLabel(tripInfo.nextTripNumber)}
                    </span>
                  )}
                </div>

                {/* Integrated Input Group with State Dropdown on the Left */}
                <div className={`flex rounded-xl border-2 overflow-hidden shadow-xs transition-colors ${
                  isValidPlate
                    ? 'border-emerald-500 dark:border-emerald-500 focus-within:ring-4 focus-within:ring-emerald-500/10'
                    : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 focus-within:border-emerald-600 focus-within:ring-4 focus-within:ring-emerald-500/10'
                }`}>
                  {/* State Dropdown Selector (Default TN, AP, etc.) */}
                  <div className="relative flex items-center gap-1 bg-slate-100 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 px-2.5 sm:px-3 shrink-0 cursor-pointer hover:bg-slate-200/60 dark:hover:bg-slate-800 transition select-none">
                    <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500 hidden xl:inline">STATE</span>
                    <span className="text-sm sm:text-base font-mono font-black text-blue-700 dark:text-blue-400">
                      {selectedState}
                    </span>
                    <ChevronDown className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 pointer-events-none" />
                    
                    <select
                      value={selectedState}
                      onChange={(e) => handleStateChange(e.target.value)}
                      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                      title="Select Registration State (Default: TN)"
                    >
                      {activeStates.map(s => (
                        <option key={s.code} value={s.code} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-sans font-medium">
                          {s.code} - {s.name}{s.is_default ? ' (Default)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Lorry Number Input Box */}
                  <input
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
                    onChange={(e) => handleLorryNumberChange(e.target.value)}
                    className="w-full min-w-0 bg-white dark:bg-slate-950 px-2.5 sm:px-3 py-3 text-base sm:text-lg font-mono font-bold uppercase tracking-wide text-slate-900 dark:text-emerald-300 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none"
                  />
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
                  <div className="mt-2.5 bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/15 dark:from-emerald-950/80 dark:to-teal-950/60 border border-emerald-500/40 dark:border-emerald-500/50 rounded-xl px-3 py-2.5 flex items-center justify-between text-xs shadow-xs animate-in fade-in duration-150">
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Zap className="w-3.5 h-3.5 fill-emerald-500 text-emerald-500" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center space-x-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-white">
                            Auto-filled Returning Lorry:
                          </span>
                          <span className="font-mono font-black text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-1.5 py-0.5 rounded border border-emerald-400/40">
                            {autoMatchedNotice.plate}
                          </span>
                          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/80 px-1.5 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-800">
                            Matched by "{autoMatchedNotice.digits}"
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {tripInfo.isReturning ? `Ready to record ${getTripLabel(tripInfo.nextTripNumber)}` : 'Recognized from vehicle records'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearAutoMatch}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800 transition text-[11px] font-bold flex items-center space-x-1 shrink-0 ml-2"
                      title="Clear and enter another lorry"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Clear</span>
                    </button>
                  </div>
                )}

                {/* MULTIPLE MATCHING VEHICLES CHIPS */}
                {matchingSuggestions.length > 1 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center space-x-1">
                      <Truck className="w-3 h-3 text-slate-400" />
                      <span>Matching Lorries:</span>
                    </span>
                    {matchingSuggestions.map(m => {
                      const isSelected = lorryNumber === m.plate;
                      return (
                        <button
                          key={m.plate}
                          type="button"
                          onClick={() => handleSelectSuggestedVehicle(m)}
                          className={`px-2 py-0.5 rounded-lg font-mono text-xs font-bold transition flex items-center space-x-1.5 border ${
                            isSelected
                              ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400'
                          }`}
                        >
                          <span>{m.plate}</span>
                          {m.isToday && (
                            <span className={`text-[9px] px-1 py-0.2 rounded font-sans font-semibold ${
                              isSelected ? 'bg-emerald-700 text-emerald-100' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            }`}>
                              Today ({m.totalTripsToday} {m.totalTripsToday === 1 ? 'trip' : 'trips'})
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 3-DIGIT PARTIAL QUICK PICK */}
                {partialSuggestions.length > 0 && !autoMatchedNotice && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs animate-in fade-in duration-150">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Quick Pick:
                    </span>
                    {partialSuggestions.map(m => (
                      <button
                        key={m.plate}
                        type="button"
                        onClick={() => handleSelectSuggestedVehicle(m)}
                        className="px-2 py-0.5 rounded-lg font-mono text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition"
                      >
                        {m.plate}
                      </button>
                    ))}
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

                {/* DUPLICATE ACTIVE IN NOTICE */}
                {isValidPlate && duplicateCheck.isInside && (
                  <div className="mt-2 bg-rose-50 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-500/60 rounded-xl px-3 py-2 text-xs text-rose-800 dark:text-rose-300 font-medium">
                    ⚠️ <strong>Vehicle Already Inside {duplicateCheck.existingSite}.</strong>{' '}
                    (Lorry {lorryNumber} entered on <strong>{duplicateCheck.entryDateDisplay}</strong> at <strong>{duplicateCheck.entryTime} IST</strong>.{' '}
                    {duplicateCheck.canDirectOutHere
                      ? <>Tap <strong>RECORD OUT</strong> on the right to complete visit.</>
                      : <>Record OUT at <strong>{duplicateCheck.existingSite}</strong> before entering here.</>})
                  </div>
                )}

                {/* 1-HOUR CROSS-SITE ANTI-REPEAT NOTICE */}
                {isValidPlate && !duplicateCheck.isInside && duplicateCheck.isCooldownBlocked && (
                  <div className="mt-2 bg-rose-50 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-500/60 rounded-xl px-3 py-2 text-xs text-rose-800 dark:text-rose-300 font-medium">
                    ⏳ <strong>1-Hour Repeat Blocked ({duplicateCheck.existingSite}).</strong>{' '}
                    Lorry {lorryNumber} already entered <strong>{duplicateCheck.existingSite}</strong> on{' '}
                    <strong>{duplicateCheck.entryDateDisplay}</strong> at <strong>{duplicateCheck.entryTime} IST</strong>.{' '}
                    Wait <strong>{duplicateCheck.remainingMinutes} min</strong>
                    {duplicateCheck.nextAllowedTime ? <> (until <strong>{duplicateCheck.nextAllowedTime} IST</strong>)</> : null} before entering at any site.
                  </div>
                )}
              </div>

              {/* Field 2: Team Selection Dropdown (Clean, Corporate Design) */}
              <div className="md:col-span-4">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center space-x-1.5">
                    <Users className="w-3.5 h-3.5 text-blue-500" />
                    <span>Duty Team</span>
                  </label>
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold flex items-center space-x-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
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
                  className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 rounded-xl px-3.5 py-3 text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/10 shadow-xs transition-colors"
                >
                  {orderedTeams.map(t => (
                    <option
                      key={t.id}
                      value={t.id}
                      disabled={!t.is_active}
                      className={!t.is_active ? 'text-slate-400 dark:text-slate-600 bg-slate-100 dark:bg-slate-900 font-normal italic' : 'text-slate-900 dark:text-white font-semibold'}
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
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400' 
                      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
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
                  className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 rounded-xl px-3.5 py-3 text-sm sm:text-base font-medium text-slate-900 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 shadow-xs transition-colors"
                />
                <div className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                  Driver or cargo notes
                </div>
              </div>

            </div>

            {/* ACTION SECTION: IN Action (Left) & OUT Section (Right) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {/* Left Button: RECORD IN */}
              <button
                type="submit"
                disabled={isSubmitting || !isValidPlate || duplicateCheck.isBlocked}
                className={`w-full py-4 px-4 rounded-xl font-black text-sm uppercase tracking-wider flex items-center justify-center space-x-2 shadow-lg transition-all transform active:scale-98 ${
                  !isValidPlate || duplicateCheck.isBlocked
                    ? 'bg-slate-300 dark:bg-slate-800 text-slate-500 cursor-not-allowed shadow-none'
                    : tripInfo.isReturning
                    ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/25 ring-2 ring-amber-400/50 cursor-pointer animate-pulse'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30 cursor-pointer'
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
                ) : duplicateCheck.isCooldownBlocked ? (
                  <span>1-Hour Cooldown Active ({duplicateCheck.remainingMinutes}m left)</span>
                ) : tripInfo.isReturning ? (
                  <span>RECORD IN ({getTripLabel(tripInfo.nextTripNumber)}){locationScope === 'ALL' ? ` • ${activeLocation}` : ''}</span>
                ) : (
                  <span>RECORD IN{locationScope === 'ALL' ? ` (${activeLocation})` : ''}</span>
                )}
              </button>

              {/* Right Button / Section: OUT Section */}
              <button
                type="button"
                onClick={() => {
                  const activeMov = duplicateCheck.activeMovement || duplicateCheck.movement;
                  if (duplicateCheck.isInside && activeMov && duplicateCheck.canDirectOutHere) {
                    handleDirectRecordOut(activeMov);
                  } else {
                    setIsQuickOutPickerOpen(true);
                  }
                }}
                disabled={isSubmitting}
                className={`w-full py-4 px-4 rounded-xl font-black text-sm uppercase tracking-wider flex items-center justify-center space-x-2 shadow-lg transition-all transform active:scale-98 cursor-pointer disabled:opacity-70 ${
                  duplicateCheck.isInside && duplicateCheck.canDirectOutHere
                    ? 'bg-sky-600 hover:bg-sky-500 text-white shadow-sky-600/30 ring-2 ring-sky-400 animate-pulse'
                    : 'bg-slate-800 hover:bg-slate-700 text-sky-400 border border-slate-700 shadow-slate-900/30'
                }`}
              >
                {duplicateCheck.isInside && duplicateCheck.canDirectOutHere && exitingMovementId === (duplicateCheck.activeMovement?.id || duplicateCheck.movement?.id) ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>Saving OUT...</span>
                  </>
                ) : (
                  <>
                    <ArrowUpRight className="w-5 h-5 stroke-[2.5]" />
                    {duplicateCheck.isInside && duplicateCheck.canDirectOutHere ? (
                      <span>
                        RECORD OUT — {lorryNumber}{' '}
                        {duplicateCheck.isDifferentSite ? `(${duplicateCheck.existingSite})` : '(Ready to Exit)'}
                      </span>
                    ) : (
                      <span>RECORD OUT ({siteActiveLorries.length} Inside)</span>
                    )}
                  </>
                )}
              </button>
            </div>
          </form>
        </div>

        {/* =========================================================================
            EXECUTIVE OPERATIONS DASHBOARD (Identical to Admin Console Overview)
            Features: Live IST Sync, Date Presets (Today, Yesterday, 7 Days, etc.),
            8 KPI Metric Cards, 7-Day Throughput Trend, Trip Frequency Breakdown,
            and Shift Duty Performance.
            ========================================================================= */}
        <div id="staff-executive-dashboard">
          <AdminOverview
            movements={siteMovements}
            historicalMovements={siteAllHistoricalMovements}
            locationFilter={effectiveLocationFilter}
            allowedSites={allowedSites}
            teams={teams}
            selectedDate={selectedRecordsDate}
            isHistoryLoading={isHistoryLoading}
            historyProgress={historyProgress}
            isInitialSyncPending={isInitialSyncPending}
            onNavigateToMovements={scrollToLorryRecords}
            onSelectFilter={handleOverviewSelectFilter}
            onSelectTripBucket={handleOverviewSelectTripBucket}
            onSelectTeam={handleOverviewSelectTeam}
            onDateRangeChange={handleOverviewDateRangeChange}
            activeFilter={activeFilter}
            selectedTripFilter={selectedTripFilter}
            teamFilter={teamFilter}
            hideThroughputTrend={true}
            hideTripFrequency={true}
            hideShiftDuty={true}
            hideHourlyComparison={true}
          />
        </div>

        {/* =========================================================================
            TODAY'S LORRY RECORDS & 7-DAY THROUGHPUT TREND (SIDE-BY-SIDE)
            ========================================================================= */}
        <div id="lorry-records-section" className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          
          {/* LEFT: Today's Lorry Records Table */}
          <div className="min-w-0 lg:col-span-7 xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs transition-colors">
          
          {/* Clean Unified Corporate Table Header */}
          <div className="p-4 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-3">
            
            {/* Row 1: Section Title, Active Filter Badge, and Date Controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center space-x-2">
                <span className="text-slate-900 dark:text-white font-black uppercase tracking-wider text-xs sm:text-sm">
                  {selectedTripFilter !== 'ALL'
                    ? typeof selectedTripFilter === 'number'
                      ? `${selectedTripFilter}${getTripOrdinal(selectedTripFilter)} Trip Vehicle Details`
                      : selectedTripFilter === 'OVERFLOW'
                      ? `${(staffDailyReport?.tripCategories?.maxTier || 5) + 1}+ Trips Vehicle Details`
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

              {/* Date Navigation */}
              <div className="flex items-center space-x-1.5">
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
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-extrabold shadow-xs'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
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
                        ? 'bg-emerald-600 text-white font-extrabold shadow-xs ring-2 ring-emerald-500/25'
                        : 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                    }`}
                  >
                    <span>Inside Now</span>
                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold ${
                      activeFilter === 'INSIDE' ? 'bg-black/20 text-white' : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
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
                        ? 'bg-sky-600 text-white font-extrabold shadow-xs ring-2 ring-sky-500/25'
                        : 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60 hover:bg-sky-50 dark:hover:bg-sky-950/40'
                    }`}
                  >
                    <span>Recent OUT</span>
                  </button>
                </div>

                {/* Lorry Search Field */}
                <div className="relative flex items-center w-full sm:w-60 shrink-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Search Lorry (e.g. 5432)"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value.toUpperCase())}
                    className="w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-500 rounded-xl pl-8 pr-8 py-1.5 text-xs font-mono font-bold uppercase tracking-wider text-slate-900 dark:text-white placeholder:normal-case placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/10 shadow-2xs transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 p-0.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
                      title="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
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

          <div
            onScroll={handleRecordsTableScroll}
            className="overflow-x-auto max-h-[500px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-300 dark:scrollbar-thumb-slate-700"
          >
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-slate-950/95 backdrop-blur-xs shadow-xs">
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] sm:text-xs tracking-wider">
                  <th className="py-3 px-2.5 w-12 text-center">S.No</th>
                  <th className="py-3 px-3 sm:px-4">Lorry Number</th>
                  <th className="py-3 px-2.5 sm:px-3 text-center">OUT</th>
                  <th className="py-3 px-3 sm:px-4">IN Time</th>
                  <th className="py-3 px-3 sm:px-4">OUT Time</th>
                  <th className="py-3 px-3 sm:px-4 text-center">Duty Team</th>
                  <th className="py-3 px-3 sm:px-4">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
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
                      serialNumber={idx + 1}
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
                      canEditLimited={canStaffEditMovement(mov)}
                      onStartStaffEdit={handleStartStaffEdit}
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

          {/* RIGHT: Trip Frequency Breakdown, 7-Day Throughput Trend & Shift Duty Performance */}
          <div className="min-w-0 lg:col-span-5 xl:col-span-4 sticky top-16 space-y-4">
            <TripFrequencyBreakdown 
              movements={staffDayMovements} 
              onSelectTripBucket={handleSideTripBucket}
              selectedTripFilter={selectedTripFilter}
            />
            <ThroughputTrend7Days
              movements={siteMovements}
              historicalMovements={siteAllHistoricalMovements}
              weeklySummaries={weeklySummaries}
              locationFilter={effectiveLocationFilter}
              allowedSites={allowedSites}
              selectedDate={selectedRecordsDate}
              onSelectDate={handleThroughputSelectDate}
            />
            <ShiftDutyPerformance 
              movements={staffDayMovements}
              teams={orderedTeams}
              onSelectTeam={handleSideTeamSelect}
              teamFilter={teamFilter}
            />
          </div>

        </div>

        {/* =========================================================================
            HOURLY LORRY COUNT COMPARISON (2-DATE GROUPED BAR CHART)
            ========================================================================= */}
        <Suspense fallback={null}>
          <HourlyLorryComparison movements={siteAllHistoricalMovements} />
        </Suspense>

        {/* =========================================================================
            DAILY REPORT & AUDIT SECTION (Staff Screen - At Bottom)
            ========================================================================= */}
        <div id="staff-daily-reports" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs transition-colors space-y-4">
          
          {/* Section Header: Title, Date Selector, Prev/Next, and PDF Download Button */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="flex items-center space-x-2">
                <span className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <FileText className="w-5 h-5" />
                </span>
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-wide">
                  DAILY REPORTS & AUDIT
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Trip distribution statistics and official A4 Daily Report PDF download.
              </p>
            </div>

            {/* Controls: Date Picker & PDF Download CTA */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Prev Day */}
              <button
                type="button"
                onClick={handlePrevReportDay}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                title="Previous Day"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {/* Date Input */}
              <div className="flex items-center bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 shadow-inner">
                <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mr-2 shrink-0" />
                <input
                  type="date"
                  value={dailyReportDate === 'ALL' ? todayIST : dailyReportDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDailyReportDate(val);
                    setSelectedRecordsDate(val);
                  }}
                  className="bg-transparent text-xs font-semibold text-slate-900 dark:text-slate-100 outline-none cursor-pointer"
                />
              </div>

              {/* Next Day */}
              <button
                type="button"
                onClick={handleNextReportDay}
                disabled={dailyReportDate >= todayIST}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40 disabled:cursor-not-allowed"
                title="Next Day"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {/* Download PDF Button */}
              <button
                type="button"
                onClick={handleDownloadStaffDailyPDF}
                disabled={isExportingDailyPDF}
                className="flex items-center space-x-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md hover:shadow-lg transition-all active:scale-95 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingDailyPDF ? 'Generating...' : 'Download Daily Report (PDF)'}</span>
              </button>
            </div>
          </div>

          {/* Quick Available Date Pills */}
          {availableDates.length > 0 && (
            <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 scrollbar-none">
              <span className="text-[10px] font-bold text-slate-400 uppercase shrink-0">Dates:</span>
              {availableDates.slice(0, 7).map(dStr => (
                <button
                  key={dStr}
                  type="button"
                  onClick={() => {
                    setDailyReportDate(dStr);
                    setSelectedRecordsDate(dStr);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold transition shrink-0 cursor-pointer ${
                    dailyReportDate === dStr
                      ? 'bg-emerald-600 text-white font-bold shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200/80 dark:border-slate-700/80'
                  }`}
                >
                  {formatISTDisplayDate(dStr)}
                </button>
              ))}
            </div>
          )}

          {/* Trip-Wise Distinct Category Cards (1st Trip, 2nd Trip, 3rd Trip, 4th Trip, 5+ Trips) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center space-x-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
                <span>Trip-Wise Vehicle Count ({staffDailyReport.displayDate})</span>
              </h3>
              <span className="text-[10px] text-slate-400 italic">Each vehicle counted once in final category</span>
            </div>

            {(() => {
              const totalCards = tripTiers.length + (staffDailyReport.tripCategories.trips8Plus > 0 ? 1 : 0);
              const lgGridCols =
                totalCards <= 1 ? 'lg:grid-cols-1' :
                totalCards === 2 ? 'lg:grid-cols-2' :
                totalCards === 3 ? 'lg:grid-cols-3' :
                totalCards === 4 ? 'lg:grid-cols-4' :
                totalCards === 5 ? 'lg:grid-cols-5' :
                totalCards === 6 ? 'lg:grid-cols-6' :
                totalCards >= 8 ? 'lg:grid-cols-8' :
                'lg:grid-cols-7';
              return (
            <div className={`grid grid-cols-2 sm:grid-cols-4 ${lgGridCols} gap-2 sm:gap-2.5`}>
              {tripTiers.map((tier) => {
                const count = (staffDailyReport?.tripCategories?.tierCounts?.[tier.tier] ?? (
                  tier.tier === 1 ? staffDailyReport?.tripCategories?.trips1 :
                  tier.tier === 2 ? staffDailyReport?.tripCategories?.trips2 :
                  tier.tier === 3 ? staffDailyReport?.tripCategories?.trips3 :
                  tier.tier === 4 ? staffDailyReport?.tripCategories?.trips4 :
                  tier.tier === 5 ? staffDailyReport?.tripCategories?.trips5 :
                  tier.tier === 6 ? staffDailyReport?.tripCategories?.trips6 :
                  tier.tier === 7 ? staffDailyReport?.tripCategories?.trips7 : 0
                )) || 0;
                const colorCfg = getTripColorConfig(tier.tier);
                const isSelected = selectedTripFilter === tier.tier;

                return (
                  <button
                    key={tier.tier}
                    type="button"
                    onClick={() => handleDailyReportTripCardClick(tier.tier)}
                    className={`p-3 rounded-xl border text-center transition-all cursor-pointer ${
                      isSelected
                        ? `${colorCfg.badge} ring-2 ring-offset-1 ring-amber-500 shadow-md scale-[1.03]`
                        : `${colorCfg.card} hover:scale-[1.02] hover:shadow-xs active:scale-95`
                    }`}
                    title={`Click to filter vehicles on ${tier.label}`}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider">{tier.label}</div>
                    <div className="text-xl sm:text-2xl font-black font-mono mt-1">
                      {count}
                    </div>
                    <div className="text-[10px] opacity-80 mt-0.5">
                      {count === 1 ? '1 vehicle' : `${count} vehicles`}
                    </div>
                  </button>
                );
              })}

              {/* Overflow tier card if any vehicles exceed configured max tier */}
              {staffDailyReport.tripCategories.trips8Plus > 0 && (
                <button
                  type="button"
                  onClick={() => handleDailyReportTripCardClick('OVERFLOW')}
                  className={`col-span-2 sm:col-span-1 p-3 rounded-xl border text-center transition-all cursor-pointer ${
                    selectedTripFilter === 'OVERFLOW'
                      ? 'bg-rose-500 text-white border-rose-600 ring-2 ring-offset-1 ring-rose-400 shadow-md scale-[1.03]'
                      : 'bg-rose-50/50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 hover:scale-[1.02] active:scale-95'
                  }`}
                  title="Click to filter vehicles with extended trips"
                >
                  <div className="text-[10px] font-bold uppercase tracking-wider">
                    {(staffDailyReport.tripCategories.maxTier || 5) + 1}+ Trips
                  </div>
                  <div className="text-xl sm:text-2xl font-black font-mono mt-1">
                    {staffDailyReport.tripCategories.trips8Plus}
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    Exceeding tiers
                  </div>
                </button>
              )}
            </div>
              );
            })()}

            {/* Inline Filtered Vehicles Banner & Quick Chips */}
            {selectedTripFilter !== 'ALL' && (
              <div className="mt-3.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5 animate-fadeIn">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center space-x-2.5">
                    <span className="p-1.5 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/20">
                      <Truck className="w-4 h-4" />
                    </span>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                        <span>
                          {typeof selectedTripFilter === 'number'
                            ? `${selectedTripFilter}${getTripOrdinal(selectedTripFilter)} Trip Vehicles`
                            : 'Extended Trips Vehicles'} ({selectedTierVehicles.length} {selectedTierVehicles.length === 1 ? 'vehicle' : 'vehicles'})
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
                          {staffDailyReport.displayDate}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Active filter applied. Click "View in Main Records Table" to inspect full chronological gate movements.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => {
                        const el = document.getElementById('lorry-records-section');
                        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-600 transition shadow-xs flex items-center space-x-1"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>View in Main Table ↑</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTripFilter('ALL');
                        setActiveFilter('ALL');
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition"
                    >
                      Clear Filter (✕)
                    </button>
                  </div>
                </div>

                {/* Quick Vehicle Plate Badges */}
                {selectedTierVehicles.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-1">Vehicles:</span>
                    {selectedTierVehicles.map((v, idx) => (
                      <span
                        key={v.plate_number}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 shadow-xs"
                      >
                        <span className="text-[10px] font-sans font-bold text-slate-400 dark:text-slate-500">{idx + 1}.</span>
                        <span>{v.plate_number}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400 italic pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                    No vehicles found in this category for {staffDailyReport.displayDate}.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

      </main>

            {/* ================= MODAL: QUICK OUT PICKER ================= */}
{isQuickOutPickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-5 space-y-4 shadow-2xl text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-2">
                <span className="p-2 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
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
                onClick={() => {
                  setIsQuickOutPickerOpen(false);
                  setQuickOutSearch('');
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {siteActiveLorries.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter by plate number..."
                  value={quickOutSearch}
                  onChange={(e) => setQuickOutSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            )}

            <div className="max-h-64 overflow-y-auto space-y-2 pr-1 scrollbar-thin">
              {siteActiveLorries.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No vehicles are currently inside {effectiveScopeLabel}.
                </div>
              ) : (
                siteActiveLorries
                  .filter(m => !quickOutSearch.trim() || (m.plate_number || '').toLowerCase().includes(quickOutSearch.toLowerCase().replace(/\s+/g, '')))
                  .map((mov, idx) => (
                    <div
                      key={mov.id}
                      className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 hover:border-sky-400 transition"
                    >
                      <div className="min-w-0 pr-2">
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
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => handleDirectRecordOut(mov)}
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
                    </div>
                  ))
              )}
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
                  placeholder="admin@gmail.com"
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

      {/* ================= MODAL: STAFF LIMITED EDIT (SITE & VEHICLE NUMBER ONLY) ================= */}
      {editingStaffMov && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 dark:bg-slate-950/85 backdrop-blur-sm animate-fadeIn"
          onKeyDown={(e) => {
            if (e.key === 'Escape') handleCancelStaffEdit();
          }}
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-xl bg-indigo-100 dark:bg-indigo-500/10 border border-indigo-300 dark:border-indigo-500/30 flex items-center justify-center text-indigo-700 dark:text-indigo-400">
                  <Pencil className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Edit Site / Vehicle Number</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Only Site and Vehicle Number can be modified</p>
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
                    onChange={(e) => handleStaffEditPlateChange(e.target.value)}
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

              {/* Action Buttons */}
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCancelStaffEdit}
                  disabled={isSavingStaffEdit}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingStaffEdit || !isStaffEditPlateValid || Boolean(staffEditDbCheck.conflict)}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-400 active:scale-[0.99] text-white font-black text-xs shadow-md transition inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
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

    </div>
  );
};
