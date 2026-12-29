import React, { useState, useMemo, useCallback, Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import {
  ShieldCheck, ShieldOff, CheckCircle2, Clock, Search, Users, Pencil, X,
  Loader2, AlertCircle, History, MapPin, Truck, ChevronDown, QrCode
} from 'lucide-react';
import { format } from 'date-fns';
import {
  formatLorryNumber,
  formatStrictLorryNumber,
  isValidLorryNumber,
  normalizeVehicleTyping,
  normalizeStrictPlateTyping,
  applyCursorSafePlateInput,
  extractStateFromPlate,
  replaceStateInPlate,
  getTripBadgeStyle,
  getTripLabel
} from '../../utils/vehicleFormatter';
import { getISTDateString, formatISTDisplayDate } from '../../utils/reportCalculator';
import { ALL_SITES, getSiteInlineBadgeClass } from '../../utils/siteTheme';
import { useLorryData } from '../../context/LorryDataContext';
import { CustomSelect } from '../common/CustomSelect';

const VehicleQrScannerModal = lazy(() =>
  import('../gate/VehicleQrScannerModal').then(m => ({ default: m.VehicleQrScannerModal }))
);

function isPlateValidForStates(plate, activeStateCodes = ['TN', 'AP']) {
  const formatted = formatLorryNumber(plate || '');
  return Boolean(formatted && isValidLorryNumber(formatted, activeStateCodes));
}

function formatFullISTDateTime(isoString) {
  if (!isoString) return '-';
  try {
    const dt = new Date(isoString);
    if (isNaN(dt.getTime())) return '-';
    return format(dt, 'dd MMM yyyy, hh:mm a');
  } catch {
    return '-';
  }
}

export function isActiveOpenInMovement(m) {
  if (!m || m.is_deleted) return false;
  const exitTime = m.exit_time || m.out_time;
  if (exitTime !== null && exitTime !== undefined && String(exitTime).trim() !== '') {
    return false;
  }
  const status = String(m.status || '').trim().toUpperCase();
  if (status === 'OUT' || status === 'EXITED' || status === 'COMPLETED') {
    return false;
  }
  return m.is_active_inside === true || status === 'IN' || status === 'INSIDE';
}

export function isPermitVerifiedMovement(m) {
  if (!m) return false;
  const pStatus = String(m.permit_status || '').toUpperCase();
  if (m.requires_permit_verification === false || pStatus === 'NOT_REQUIRED' || pStatus === 'SKIPPED') {
    return true;
  }
  return pStatus === 'VERIFIED' || m.permit_verified === true;
}

export function requiresPermitVerification(m) {
  if (!m) return false;
  const pStatus = String(m.permit_status || '').toUpperCase();
  if (m.requires_permit_verification === false || pStatus === 'NOT_REQUIRED' || pStatus === 'SKIPPED') {
    return false;
  }
  return Boolean(m.requires_permit_verification) || pStatus === 'PENDING' || pStatus === 'VERIFIED';
}

/**
 * Section 2 — Permit / Team Verification module.
 * Shared between:
 *  1. Individual Permit Team Login (PermitVerificationScreen — full interactive verification access)
 *  2. Operations Staff Dashboard Section 2 (view-only verification status unless admin grants canVerifyPermit)
 */
export const PermitVerificationSection = ({
  movements = [],
  teams = [],
  todayIST = '',
  canVerify = false,
  onVerifyPermit,
  getMovementTripNumber,
  selectedDate = '',
  onDateChange,
  title = 'Section 2 — Permit / Team Verification'
}) => {
  const { siteLocations = ALL_SITES, permitAccessEnabled = true, states = [] } = useLorryData();
  const availableSites = useMemo(
    () => (Array.isArray(siteLocations) && siteLocations.length > 0 ? siteLocations : ALL_SITES),
    [siteLocations]
  );
  const activeStates = useMemo(() => {
    const list = (states || []).filter(s => s && s.is_active !== false);
    return list.length > 0
      ? list
      : [
          { code: 'TN', name: 'Tamil Nadu', is_default: true, is_active: true },
          { code: 'AP', name: 'Andhra Pradesh', is_default: false, is_active: true }
        ];
  }, [states]);
  const defaultStateCode = useMemo(
    () => activeStates.find(s => s.is_default)?.code || 'TN',
    [activeStates]
  );
  const activeStateCodes = useMemo(
    () => activeStates.map(s => String(s.code || '').toUpperCase()).filter(Boolean),
    [activeStates]
  );

  const [statusTab, setStatusTab] = useState('PENDING'); // 'PENDING' | 'VERIFIED' | 'ALL'
  const [searchQuery, setSearchQuery] = useState('');
  const [editingMov, setEditingMov] = useState(null);
  const [draftState, setDraftState] = useState(defaultStateCode);
  const [draftPlate, setDraftPlate] = useState('');
  const [draftTeam, setDraftTeam] = useState('');
  const [draftSite, setDraftSite] = useState('Site A');
  const [draftNotes, setDraftNotes] = useState('');
  const [isPermitQrOpen, setIsPermitQrOpen] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [saveSuccess, setSaveSuccess] = useState(null);
  const [isSaving, setIsSaving] = useState(false);

  const dateFilter = selectedDate || todayIST;

  const { pendingPool, verifiedPool, allPool } = useMemo(() => {
    const sortNewest = (arr) =>
      [...arr].sort((a, b) => {
        const ta = a?._entryMs || Date.parse(a?.entry_time || a?.in_time || a?.created_at || '') || 0;
        const tb = b?._entryMs || Date.parse(b?.entry_time || b?.in_time || b?.created_at || '') || 0;
        return tb - ta;
      });

    if (!Array.isArray(movements)) {
      return { pendingPool: [], verifiedPool: [], allPool: [] };
    }

    // All eligible open IN movements awaiting Permit Verification (never hide cross-midnight open INs)
    const pending = [];
    const verified = [];
    const allForDate = [];
    const seenAllIds = new Set();

    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      if (!m || m.is_deleted) continue;
      if (!requiresPermitVerification(m)) continue;
      const isVer = isPermitVerifiedMovement(m);
      const isOpen = isActiveOpenInMovement(m);

      if (!isVer && isOpen) {
        pending.push(m);
        if (m.id && !seenAllIds.has(m.id)) {
          seenAllIds.add(m.id);
          allForDate.push(m);
        }
      }

      const d = m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at);
      const matchesDate = dateFilter === 'ALL' || d === dateFilter;
      if (matchesDate) {
        if (isVer) verified.push(m);
        if (isVer || isOpen) {
          if (m.id && !seenAllIds.has(m.id)) {
            seenAllIds.add(m.id);
            allForDate.push(m);
          } else if (!m.id) {
            allForDate.push(m);
          }
        }
      }
    }

    return {
      pendingPool: sortNewest(pending),
      verifiedPool: sortNewest(verified),
      allPool: sortNewest(allForDate)
    };
  }, [movements, dateFilter]);

  const counts = useMemo(
    () => ({
      pending: pendingPool.length,
      verified: verifiedPool.length,
      all: allPool.length
    }),
    [pendingPool.length, verifiedPool.length, allPool.length]
  );

  const filteredQueue = useMemo(() => {
    let list = statusTab === 'PENDING' ? pendingPool : statusTab === 'VERIFIED' ? verifiedPool : allPool;
    const q = searchQuery.trim().toUpperCase();
    if (q) {
      const compactQ = q.replace(/[^A-Z0-9]/g, '');
      list = list.filter(m => {
        const p = String(m.plate_number || '').toUpperCase();
        const c = p.replace(/[^A-Z0-9]/g, '');
        const idStr = String(m.id || '').toUpperCase();
        return p.includes(q) || (compactQ && c.includes(compactQ)) || idStr.includes(q);
      });
    }
    return list;
  }, [pendingPool, verifiedPool, allPool, statusTab, searchQuery]);

  const openEditor = useCallback((mov) => {
    if (!canVerify || !mov || !permitAccessEnabled) return;
    const rawPlate = mov.plate_number || mov.vehicle_number || '';
    const detected = extractStateFromPlate(rawPlate, defaultStateCode);
    const resolvedState = activeStates.some(s => s.code === detected) ? detected : defaultStateCode;
    const formatted = formatStrictLorryNumber(rawPlate, resolvedState);
    setEditingMov(mov);
    setDraftState(resolvedState);
    setDraftPlate(formatted || `${resolvedState} `);
    setDraftTeam(mov.team_name || mov.team || teams[0]?.name || 'Team 1');
    setDraftSite(mov.location || 'Site A');
    setDraftNotes(mov.permit_notes || '');
    setSaveError(null);
  }, [canVerify, permitAccessEnabled, teams, defaultStateCode, activeStates]);

  const handleDraftStateChange = useCallback((nextState) => {
    setDraftState(nextState);
    setDraftPlate(prev => replaceStateInPlate(prev || '', nextState));
    setSaveError(null);
  }, []);

  const handleDraftPlateChange = useCallback((e) => {
    setSaveError(null);
    const val = e?.target?.value ?? '';
    if (!val || val.trim() === '' || val.trim() === draftState) {
      setDraftPlate(`${draftState} `);
      const inputEl = e?.target;
      if (inputEl && typeof inputEl.setSelectionRange === 'function' && typeof requestAnimationFrame === 'function') {
        const prefixLen = `${draftState} `.length;
        requestAnimationFrame(() => {
          try {
            if (document.activeElement === inputEl) inputEl.setSelectionRange(prefixLen, prefixLen);
          } catch (_) {}
        });
      }
      return;
    }
    const strictTransform = (txt) => normalizeStrictPlateTyping(txt, { defaultState: draftState });
    applyCursorSafePlateInput(e, (normalized) => {
      const m = normalized.match(/^([A-Z]{2})(?:\s|$)/);
      if (m && m[1] !== draftState && activeStates.some(s => s.code === m[1])) {
        setDraftState(m[1]);
      }
      setDraftPlate(normalized);
    }, strictTransform);
  }, [draftState, activeStates]);

  const handlePermitQrApply = useCallback((scannedPlate) => {
    const clean = formatLorryNumber(scannedPlate) || String(scannedPlate || '').toUpperCase().trim();
    if (!clean) return;
    const st = extractStateFromPlate(clean, draftState);
    if (st && activeStates.some(s => s.code === st)) {
      setDraftState(st);
    }
    setDraftPlate(clean);
    setSaveError(null);
  }, [activeStates, draftState]);

  const closeEditor = useCallback(() => {
    if (isSaving) return;
    setEditingMov(null);
    setSaveError(null);
  }, [isSaving]);

  const handleConfirmVerify = async (e) => {
    e.preventDefault();
    if (!editingMov || !canVerify || !onVerifyPermit || isSaving) return;
    if (!permitAccessEnabled) {
      setSaveError('Permit Verification is currently disabled by Administrator.');
      return;
    }
    setSaveError(null);

    const formatted = formatStrictLorryNumber(draftPlate, draftState);
    if (!isPlateValidForStates(formatted, activeStateCodes)) {
      setSaveError(`Please enter a valid vehicle number (e.g. ${draftState} 18 BT 8595).`);
      return;
    }

    const origFormatted = formatStrictLorryNumber(editingMov.plate_number || editingMov.vehicle_number || '', draftState);
    const origTeam = editingMov.team_name || editingMov.team || 'Team 1';
    const origSite = editingMov.location || 'Site A';
    const origNotes = String(editingMov.permit_notes || '').trim();
    if (
      isPermitVerifiedMovement(editingMov) &&
      formatted === origFormatted &&
      draftTeam === origTeam &&
      draftSite === origSite &&
      draftNotes.trim() === origNotes
    ) {
      setSaveError('This movement is already Permit Verified. Change the Vehicle Number, Destination Site, or Duty Team to save an update.');
      return;
    }

    setIsSaving(true);
    try {
      const matchedTeam = teams.find(t => t.name === draftTeam);
      const res = await onVerifyPermit(editingMov.id, {
        plate_number: formatted,
        team_name: draftTeam,
        team_id: matchedTeam?.id ?? editingMov.team_id ?? '',
        location: draftSite,
        permit_notes: draftNotes.trim(),
        expected_updated_at: editingMov.updated_at || null
      });
      if (res?.success) {
        const updated = res.movement || {};
        const finalSite = updated.location || draftSite;
        const hasWarning = Array.isArray(res.warnings) && res.warnings.length > 0;
        setSaveSuccess(
          hasWarning
            ? `${updated.plate_number || formatted} updated — ${res.warnings[0]}`
            : (finalSite === 'UNIQUE' || finalSite === 'Site UNIQUE'
                ? `Routed ${updated.plate_number || formatted} to UNIQUE (Priority Authorization · Ready for Direct OUT)`
                : `Verified ${updated.plate_number || formatted} · ${finalSite} · ${updated.team_name || draftTeam} (Movement ${editingMov.id.slice(0, 8)} synced for IN & OUT)`)
        );
        setEditingMov(null);
        setTimeout(() => setSaveSuccess(null), hasWarning ? 7000 : 5000);
      } else {
        setSaveError(res?.error || 'Failed to save verification.');
      }
    } catch (err) {
      setSaveError(err?.message || 'Error saving Permit Verification.');
    } finally {
      setIsSaving(false);
    }
  };

  const formattedDraftPlate = formatStrictLorryNumber(draftPlate, draftState);
  const isDraftValid = isPlateValidForStates(formattedDraftPlate, activeStateCodes);
  const isEditingAlreadyVerified = Boolean(editingMov && isPermitVerifiedMovement(editingMov));
  const origEditingPlate = editingMov ? formatLorryNumber(editingMov.plate_number || editingMov.vehicle_number || '') : '';
  const origEditingTeam = editingMov ? (editingMov.team_name || editingMov.team || 'Team 1') : '';
  const origEditingSite = editingMov ? (editingMov.location || 'Site A') : 'Site A';
  const origEditingNotes = editingMov ? String(editingMov.permit_notes || '').trim() : '';
  const hasEditingChanges = Boolean(
    editingMov && (
      formattedDraftPlate !== origEditingPlate ||
      draftTeam !== origEditingTeam ||
      draftSite !== origEditingSite ||
      draftNotes.trim() !== origEditingNotes
    )
  );

  return (
    <section
      id="permit-verification-section"
      data-gsap-reveal
      className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl overflow-hidden shadow-xs transition-colors"
    >
      {/* Header */}
      <div className="p-4 sm:p-5 bg-gradient-to-r from-[#12A89A]/10 via-white to-[#6555D9]/10 dark:from-[#12A89A]/15 dark:via-[#0F172A] dark:to-[#6555D9]/15 border-b border-slate-200 dark:border-[#24324D] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start space-x-3">
            <span className="p-2.5 rounded-xl bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/30 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div>
              <div className="flex items-center flex-wrap gap-2">
                <h2 className="text-sm sm:text-base font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  {title}
                </h2>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  canVerify
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}>
                  {canVerify ? 'Authorized Verifier' : 'Queue Status View'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {canVerify
                  ? 'Verify vehicles after Gate IN, correct plate numbers across IN/OUT on the same Movement ID, and confirm Duty Team.'
                  : 'Vehicles checked IN await Permit Team verification before Operations Staff can record Vehicle OUT.'}
              </p>
            </div>
          </div>

          {onDateChange && (
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <input
                type="date"
                value={dateFilter === 'ALL' ? todayIST : dateFilter}
                max={todayIST}
                onChange={(e) => onDateChange(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#24324D] bg-white dark:bg-[#0B1120] text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none"
              />
              {dateFilter !== todayIST && (
                <button
                  type="button"
                  onClick={() => onDateChange(todayIST)}
                  className="px-2.5 py-1.5 rounded-xl bg-[#6555D9]/12 text-[#6555D9] dark:text-[#A599FF] text-xs font-bold cursor-pointer"
                >
                  Today
                </button>
              )}
            </div>
          )}
        </div>

        {/* Filter Tabs & Search */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-[#24324D]/70">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setStatusTab('PENDING')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                statusTab === 'PENDING'
                  ? 'bg-[#D7A52E] text-white font-black shadow-xs'
                  : 'bg-white dark:bg-[#1B2640] text-[#9E720E] dark:text-[#F4CE6A] border border-[#D7A52E]/35'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Pending Verification</span>
              <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                statusTab === 'PENDING' ? 'bg-black/20 text-white' : 'bg-[#D7A52E]/15'
              }`}>
                {counts.pending}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStatusTab('VERIFIED')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                statusTab === 'VERIFIED'
                  ? 'bg-[#35A66F] text-white font-black shadow-xs'
                  : 'bg-white dark:bg-[#1B2640] text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/35'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Verified</span>
              <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                statusTab === 'VERIFIED' ? 'bg-black/20 text-white' : 'bg-[#35A66F]/15'
              }`}>
                {counts.verified}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStatusTab('ALL')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                statusTab === 'ALL'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-black shadow-xs'
                  : 'bg-white dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#24324D]'
              }`}
            >
              All ({counts.all})
            </button>
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => applyCursorSafePlateInput(e, setSearchQuery, normalizeVehicleTyping)}
              placeholder="Search plate / last 4 digits..."
              className="w-full min-h-[42px] pl-10 pr-9 py-2 rounded-xl border border-slate-300 dark:border-[#24324D] bg-white dark:bg-[#0B1120] text-sm font-mono font-bold uppercase text-slate-900 dark:text-white focus:outline-none focus:border-[#12A89A]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {!permitAccessEnabled && (
        <div className="mx-4 mt-3 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start space-x-2.5">
          <ShieldOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div>Permit Verification Access Disabled by Administrator</div>
            <div className="text-[11px] font-medium text-rose-700 dark:text-rose-300 mt-0.5">
              Permit Team verification actions are currently paused until re-enabled by a Permanent Admin. UNIQUE Priority Authorization workflows remain unaffected.
            </div>
          </div>
        </div>
      )}

      {saveSuccess && (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-400/50 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>{saveSuccess}</span>
          </div>
          <button type="button" onClick={() => setSaveSuccess(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Queue List / Table */}
      <div className="overflow-x-auto max-h-[420px] overflow-y-auto scrollbar-thin">
        {filteredQueue.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
            {statusTab === 'PENDING'
              ? `No vehicles waiting for Permit Verification (${dateFilter === todayIST ? 'Today' : formatISTDisplayDate(dateFilter)}).`
              : 'No matching vehicle movements found.'}
          </div>
        ) : (
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#0F172A] text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-[#24324D]">
              <tr className="font-black uppercase text-[10px] tracking-wider">
                <th className="py-2.5 px-3 text-center w-10">#</th>
                <th className="py-2.5 px-3">Vehicle &amp; Movement ID</th>
                <th className="py-2.5 px-3">Site &amp; Team</th>
                <th className="py-2.5 px-3">IN / OUT Times</th>
                <th className="py-2.5 px-3 text-center">Permit Status</th>
                {canVerify && <th className="py-2.5 px-3 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#24324D]/70">
              {filteredQueue.slice(0, 80).map((mov, idx) => {
                const isVerified = isPermitVerifiedMovement(mov);
                const tripNum = getMovementTripNumber ? getMovementTripNumber(mov) : (mov.trip_number || 1);
                const siteName = mov.location || 'Site A';
                const vehicleTypeLabel = mov.vehicle_type || mov.wheel_type || '12 Wheel';
                const plateHistory = Array.isArray(mov.plate_edit_history) ? mov.plate_edit_history : [];
                const lastPlateEdit = plateHistory.length > 0 ? plateHistory[plateHistory.length - 1] : null;

                return (
                  <tr
                    key={mov.id}
                    className={`hover:bg-slate-50 dark:hover:bg-[#1B2640]/80 transition ${
                      !isVerified ? 'bg-amber-50/40 dark:bg-amber-950/10' : ''
                    }`}
                  >
                    <td className="py-3 px-3 text-center font-mono font-bold text-slate-400">
                      {filteredQueue.length - idx}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center space-x-2">
                        <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                          {mov.plate_number}
                        </span>
                        <span className={getTripBadgeStyle(tripNum)}>{getTripLabel(tripNum)}</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span>{vehicleTypeLabel}</span>
                        <span>· ID: {String(mov.id || '').slice(0, 12)}</span>
                        {mov.remarks && (
                          <span className="italic text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                            · {mov.remarks}
                          </span>
                        )}
                        {lastPlateEdit && (
                          <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                            · Changed from {lastPlateEdit.old_plate}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${getSiteInlineBadgeClass(siteName)}`}>
                          {siteName}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#3478E5]/12 text-[#235FC2] dark:text-[#7AB0FF] font-bold">
                          {mov.team_name || mov.team || 'Team 1'}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono whitespace-nowrap">
                      <div className="text-[#D15B1B] dark:text-[#FF9B62] font-bold">
                        IN: {formatFullISTDateTime(mov.entry_time || mov.in_time || mov.created_at)}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 text-[11px]">
                        OUT: {mov.exit_time ? formatFullISTDateTime(mov.exit_time) : 'Inside / Awaiting OUT'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      {isVerified ? (
                        <div className="inline-flex flex-col items-center">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Verified</span>
                          </span>
                          {mov.permit_verified_by && (
                            <span className="text-[10px] text-slate-400 mt-0.5">
                              by {mov.permit_verified_by}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                          <Clock className="w-3 h-3" />
                          <span>Pending</span>
                        </span>
                      )}
                    </td>
                    {canVerify && (
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditor(mov)}
                          disabled={!permitAccessEnabled}
                          title={!permitAccessEnabled ? 'Permit Access disabled by Administrator' : undefined}
                          className={`inline-flex items-center space-x-1 px-3 py-1.5 rounded-xl text-xs font-black transition ${
                            !permitAccessEnabled
                              ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 border border-slate-300 dark:border-slate-700 cursor-not-allowed'
                              : isVerified
                              ? 'bg-slate-100 dark:bg-[#1B2640] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#24324D] hover:border-[#6555D9] cursor-pointer'
                              : 'bg-[#12A89A] hover:bg-[#0E8378] text-white shadow-xs cursor-pointer'
                          }`}
                        >
                          <Pencil className="w-3 h-3" />
                          <span>{isVerified ? 'Correct Plate / Site / Team' : 'Verify & Confirm'}</span>
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Verification / Correction Modal (portaled to document.body so backdrop-filter/overflow-hidden never clips it) */}
      {editingMov && canVerify && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto my-auto p-5 sm:p-6 shadow-2xl space-y-4 text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#24324D]">
              <div className="flex items-center space-x-2">
                <span className="p-2 rounded-xl bg-[#12A89A]/15 text-[#12A89A]">
                  <ShieldCheck className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm sm:text-base font-black">Permit &amp; Team Verification</h3>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Movement ID: {editingMov.id}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                disabled={isSaving}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B2640] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#6555D9]" />
                  <span>Current Gate Site:</span>
                </span>
                <strong className="font-bold">{editingMov.location || 'Site A'}</strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Original IN Time:</span>
                <span className="font-mono font-bold text-[#D15B1B] dark:text-[#FF9B62]">
                  {formatFullISTDateTime(editingMov.entry_time || editingMov.in_time || editingMov.created_at)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Associated OUT Time:</span>
                <span className="font-mono font-bold text-[#235FC2] dark:text-[#7AB0FF]">
                  {editingMov.exit_time ? formatFullISTDateTime(editingMov.exit_time) : 'Pending Vehicle OUT'}
                </span>
              </div>
            </div>

            {editingMov.permit_revoked && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-xs text-amber-900 dark:text-amber-200 space-y-0.5">
                <div className="font-black uppercase text-[10px] tracking-wider">
                  Verification Revoked by {editingMov.permit_revoked_by || 'Admin'}
                </div>
                {editingMov.permit_revoke_reason && (
                  <div className="text-[11px] font-medium">Reason: {editingMov.permit_revoke_reason}</div>
                )}
              </div>
            )}

            {saveError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-start space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{saveError}</span>
              </div>
            )}

            <form onSubmit={handleConfirmVerify} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1 uppercase text-[11px] tracking-wider">
                  Vehicle Number (Syncs IN &amp; OUT Automatically)
                </label>
                <div className={`flex items-stretch rounded-xl border-2 overflow-hidden bg-white dark:bg-[#0B1120] ${
                  isDraftValid
                    ? 'border-emerald-500'
                    : 'border-slate-300 dark:border-[#24324D] focus-within:border-[#12A89A]'
                }`}>
                  <div className="relative flex items-center gap-1 bg-slate-100 dark:bg-[#1B2640] border-r border-slate-200 dark:border-[#24324D] px-3 shrink-0 cursor-pointer select-none">
                    <span className="text-sm font-mono font-black text-[#12A89A]">{draftState}</span>
                    <ChevronDown className="w-4 h-4 text-[#12A89A] shrink-0 pointer-events-none" />
                    <select
                      value={draftState}
                      onChange={(e) => handleDraftStateChange(e.target.value)}
                      disabled={isSaving}
                      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                      aria-label="Permit Vehicle State Code"
                    >
                      {activeStates.map(s => (
                        <option key={s.code} value={s.code}>
                          {s.code} - {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="relative flex-1 min-w-0 flex items-center">
                    <input
                      type="text"
                      value={draftPlate}
                      onChange={handleDraftPlateChange}
                      onBlur={() => {
                        const clean = formatStrictLorryNumber(draftPlate, draftState);
                        if (isPlateValidForStates(clean, activeStateCodes)) setDraftPlate(clean);
                      }}
                      placeholder={`${draftState} 18 BT 8595`}
                      className="w-full min-w-0 bg-transparent pl-3 pr-10 py-2.5 font-mono text-sm font-black uppercase tracking-wider focus:outline-none"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setIsPermitQrOpen(true)}
                      disabled={isSaving}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-[#12A89A] cursor-pointer"
                      title="Scan Vehicle QR Code"
                      aria-label="Scan Permit Vehicle QR Code"
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {draftPlate !== editingMov.plate_number && (
                  <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1">
                    Correcting {editingMov.plate_number} → {formattedDraftPlate || draftPlate} across IN, OUT, History &amp; Reports.
                  </p>
                )}
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1 uppercase text-[11px] tracking-wider flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#6555D9]" />
                  <span>Destination Site</span>
                </label>
                <CustomSelect
                  value={draftSite}
                  onChange={(e) => setDraftSite(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#24324D] bg-white dark:bg-[#0B1120] font-bold"
                >
                  {availableSites.map(siteOpt => (
                    <option key={siteOpt} value={siteOpt}>
                      {siteOpt === 'UNIQUE' || siteOpt === 'Site UNIQUE' ? 'UNIQUE (Priority Authorization · Direct OUT)' : siteOpt}
                    </option>
                  ))}
                </CustomSelect>
                {draftSite === 'UNIQUE' || draftSite === 'Site UNIQUE' ? (
                  <p className="text-[11px] text-[#6F4E37] dark:text-[#DEC2AC] font-semibold mt-1">
                    UNIQUE uses Priority Authorization: saving assigns UNIQUE on this same Movement ID and moves directly to Vehicle OUT.
                  </p>
                ) : draftSite !== (editingMov.location || 'Site A') ? (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-1">
                    Routing to {draftSite} &amp; verifying on same Movement ID (timestamps preserved).
                  </p>
                ) : null}
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1 uppercase text-[11px] tracking-wider flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-[#3478E5]" />
                  <span>Duty Team</span>
                </label>
                <CustomSelect
                  value={draftTeam}
                  onChange={(e) => setDraftTeam(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#24324D] bg-white dark:bg-[#0B1120] font-bold"
                >
                  {teams.map(t => (
                    <option
                      key={t.id}
                      value={t.name}
                      disabled={t.is_active === false && t.name !== origEditingTeam}
                    >
                      {t.name} — {t.members || (t.is_active !== false ? 'Active' : 'Disabled')}
                      {t.is_active === false && t.name !== origEditingTeam ? ' (Disabled)' : ''}
                    </option>
                  ))}
                </CustomSelect>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1 uppercase text-[11px] tracking-wider">
                  Verification / Permit Notes (Optional)
                </label>
                <input
                  type="text"
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder="Permit slip / check notes"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#24324D] bg-white dark:bg-[#0B1120]"
                />
              </div>

              {Array.isArray(editingMov.plate_edit_history) && editingMov.plate_edit_history.length > 0 && (
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] space-y-1 max-h-28 overflow-y-auto">
                  <div className="text-[10px] font-black uppercase text-slate-400 flex items-center gap-1">
                    <History className="w-3 h-3" />
                    <span>Plate Correction History</span>
                  </div>
                  {editingMov.plate_edit_history.map((h, i) => (
                    <div key={h.id || i} className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                      {h.old_plate} → {h.new_plate} · {h.editor_name}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-[#24324D]">
                <button
                  type="button"
                  onClick={closeEditor}
                  disabled={isSaving}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-[#24324D] font-bold hover:bg-slate-100 dark:hover:bg-[#1B2640] disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !permitAccessEnabled || !isDraftValid || (isEditingAlreadyVerified && !hasEditingChanges)}
                  className="px-4 py-2 bg-[#12A89A] hover:bg-[#0E8378] disabled:opacity-50 text-white font-black rounded-xl cursor-pointer inline-flex items-center space-x-1.5"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {draftSite === 'UNIQUE' || draftSite === 'Site UNIQUE'
                          ? 'Route to UNIQUE (Priority Authorization)'
                          : isEditingAlreadyVerified
                          ? 'Save Plate / Site / Team Update'
                          : 'Confirm & Verify'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {isPermitQrOpen && (
        <Suspense fallback={null}>
          <VehicleQrScannerModal
            isOpen={isPermitQrOpen}
            onClose={() => setIsPermitQrOpen(false)}
            onVehicleDetected={handlePermitQrApply}
          />
        </Suspense>
      )}
    </section>
  );
};
