import React, { useState, useMemo, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import { format } from 'date-fns';
import {
  Pencil, X, CheckCircle2, Loader2, ChevronDown, Users, QrCode, Truck, AlertCircle, MapPin
} from 'lucide-react';
import { useLorryData } from '../../context/LorryDataContext';
import { sortTeamsInOrder } from '../../utils/teamOrder';
import { ALL_SITES } from '../../utils/siteTheme';
import { CustomSelect } from './CustomSelect';
import {
  formatLorryNumber,
  formatStrictLorryNumber,
  isValidLorryNumber,
  normalizeStrictPlateTyping,
  applyCursorSafePlateInput,
  extractStateFromPlate,
  replaceStateInPlate,
  buildKnownVehiclesList,
  findMatchingVehicleByLastDigits
} from '../../utils/vehicleFormatter';

const VehicleQrScannerModal = lazy(() =>
  import('../gate/VehicleQrScannerModal').then(m => ({ default: m.VehicleQrScannerModal }))
);

function formatISTDateTimeLabel(raw) {
  if (!raw) return '-';
  try {
    const d = new Date(raw);
    if (isNaN(d.getTime())) return '-';
    return format(d, 'dd MMM yyyy, hh:mm a');
  } catch {
    return '-';
  }
}

/**
 * Shared, responsive modal for correcting Vehicle Number and/or Duty Team
 * on an existing movement without altering Movement ID, timestamps, permit status, or trip count.
 */
export const VehicleTeamEditModal = ({
  movement,
  isOpen,
  onClose,
  onSaved,
  title = 'Edit Lorry, Team & Site',
  subtitle = 'Updates the existing movement across IN, Permit, OUT, History & Reports (timestamps preserved).'
}) => {
  const {
    movements = [],
    teams = [],
    states = [],
    siteLocations = ALL_SITES,
    allowedSites = siteLocations,
    todayIST = '',
    editMovementVehicleAndTeam,
    verifyLorryInsideStatusInDB
  } = useLorryData();

  const editableSites = useMemo(() => {
    const base = Array.isArray(allowedSites) && allowedSites.length > 0 ? allowedSites : (Array.isArray(siteLocations) && siteLocations.length > 0 ? siteLocations : ALL_SITES);
    return base;
  }, [allowedSites, siteLocations]);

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
  const orderedTeams = useMemo(() => sortTeamsInOrder(teams), [teams]);

  const [selectedState, setSelectedState] = useState(defaultStateCode);
  const [plateInput, setPlateInput] = useState('');
  const [selectedTeam, setSelectedTeam] = useState('Team 1');
  const [selectedSite, setSelectedSite] = useState('Site A');
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isQrOpen, setIsQrOpen] = useState(false);
  const [dbConflict, setDbConflict] = useState({ checking: false, conflict: null });
  const saveLockRef = useRef(false);
  const plateInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen || !movement) return;
    const rawPlate = movement.plate_number || movement.vehicle_number || '';
    const detected = extractStateFromPlate(rawPlate, defaultStateCode);
    const resolvedState = activeStates.some(s => s.code === detected) ? detected : defaultStateCode;
    const formatted = formatStrictLorryNumber(rawPlate, resolvedState);
    let currentTeam = movement.team_name || movement.team || orderedTeams[0]?.name || 'Team 1';
    if (currentTeam.includes(':')) currentTeam = currentTeam.split(':')[0].trim();

    setSelectedState(resolvedState);
    setPlateInput(formatted || `${resolvedState} `);
    setSelectedTeam(currentTeam);
    setSelectedSite(movement.location || editableSites[0] || 'Site A');
    setReason('');
    setErrorMsg(null);
    setIsSaving(false);
    setDbConflict({ checking: false, conflict: null });
    saveLockRef.current = false;
  }, [isOpen, movement, defaultStateCode, activeStates, orderedTeams, editableSites]);

  const formattedPlate = useMemo(
    () => formatStrictLorryNumber(plateInput || '', selectedState),
    [plateInput, selectedState]
  );
  const isPlateValid = useMemo(
    () => isValidLorryNumber(formattedPlate, activeStateCodes),
    [formattedPlate, activeStateCodes]
  );
  const compactPlate = useMemo(
    () => formattedPlate.replace(/\s+/g, '').toUpperCase(),
    [formattedPlate]
  );
  const originalCompact = useMemo(() => {
    if (!movement) return '';
    return String(movement.compact_plate || movement.plate_number || movement.vehicle_number || '')
      .replace(/\s+/g, '')
      .toUpperCase();
  }, [movement]);
  const originalTeam = useMemo(() => {
    if (!movement) return 'Team 1';
    let t = movement.team_name || movement.team || 'Team 1';
    if (t.includes(':')) t = t.split(':')[0].trim();
    return t || 'Team 1';
  }, [movement]);

  const originalSite = useMemo(() => (movement?.location || 'Site A'), [movement]);

  const plateChanged = Boolean(movement && compactPlate && compactPlate !== originalCompact);
  const teamChanged = Boolean(movement && selectedTeam && selectedTeam !== originalTeam);
  const siteChanged = Boolean(movement && selectedSite && selectedSite !== originalSite);

  const knownVehicles = useMemo(
    () => buildKnownVehiclesList(movements, todayIST, []),
    [movements, todayIST]
  );
  const digitSuggestions = useMemo(() => {
    const clean = String(plateInput || '').replace(/[^0-9]/g, '');
    if (isPlateValid || clean.length < 2 || clean.length > 4) return [];
    const lookup = findMatchingVehicleByLastDigits(plateInput, knownVehicles, selectedState);
    if (lookup.is4DigitQuery && Array.isArray(lookup.allMatches)) return lookup.allMatches.slice(0, 4);
    if (lookup.isPartialQuery && Array.isArray(lookup.matches)) return lookup.matches.slice(0, 4);
    return [];
  }, [plateInput, isPlateValid, knownVehicles, selectedState]);

  useEffect(() => {
    if (!isOpen || !movement || !plateChanged || !isPlateValid || !verifyLorryInsideStatusInDB) {
      setDbConflict({ checking: false, conflict: null });
      return;
    }
    const isMovActive =
      !(movement.exit_time || movement.out_time) &&
      movement.is_active_inside !== false &&
      String(movement.status || '').toUpperCase() !== 'OUT';
    if (!isMovActive) {
      setDbConflict({ checking: false, conflict: null });
      return;
    }

    let cancelled = false;
    setDbConflict({ checking: true, conflict: null });
    const timer = setTimeout(async () => {
      try {
        const res = await verifyLorryInsideStatusInDB(formattedPlate, movement.location || 'Site A');
        if (cancelled) return;
        const conflictMov = res?.activeMovement || null;
        if (res?.isInside && conflictMov && conflictMov.id !== movement.id) {
          setDbConflict({
            checking: false,
            conflict: `Vehicle ${formattedPlate} is already active INSIDE ${conflictMov.location || 'another site'} today.`
          });
        } else {
          setDbConflict({ checking: false, conflict: null });
        }
      } catch {
        if (!cancelled) setDbConflict({ checking: false, conflict: null });
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, movement, plateChanged, isPlateValid, formattedPlate, verifyLorryInsideStatusInDB]);

  const handleStateChange = useCallback((nextState) => {
    setSelectedState(nextState);
    setPlateInput(prev => replaceStateInPlate(prev || '', nextState));
    setErrorMsg(null);
  }, []);

  const handlePlateChange = useCallback((e) => {
    setErrorMsg(null);
    const val = e?.target?.value ?? '';
    if (!val || val.trim() === '' || val.trim() === selectedState) {
      setPlateInput(`${selectedState} `);
      const inputEl = e?.target;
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

    const strictTransform = (txt) => normalizeStrictPlateTyping(txt, { defaultState: selectedState });
    applyCursorSafePlateInput(e, (normalized) => {
      const m = normalized.match(/^([A-Z]{2})(?:\s|$)/);
      if (m && m[1] !== selectedState && activeStates.some(s => s.code === m[1])) {
        setSelectedState(m[1]);
      }
      setPlateInput(normalized);
    }, strictTransform);
  }, [selectedState, activeStates]);

  const handleQrApply = useCallback((scannedPlate) => {
    const clean = formatLorryNumber(scannedPlate) || String(scannedPlate || '').toUpperCase().trim();
    if (!clean) return;
    const st = extractStateFromPlate(clean, selectedState);
    if (st && activeStates.some(s => s.code === st)) {
      setSelectedState(st);
    }
    setPlateInput(clean);
    setErrorMsg(null);
  }, [activeStates, selectedState]);

  const handleSave = async (e) => {
    e?.preventDefault();
    if (!movement || isSaving || saveLockRef.current) return;
    setErrorMsg(null);

    if (!isPlateValid) {
      setErrorMsg(`Valid vehicle number required: ${selectedState} [2 Digits] [1-2 Letters] [4 Digits] (e.g. ${selectedState} 18 BT 8595).`);
      return;
    }
    if (!selectedTeam) {
      setErrorMsg('Please select a valid configured Duty Team.');
      return;
    }
    if (!selectedSite) {
      setErrorMsg('Please select a valid Site.');
      return;
    }
    if (!plateChanged && !teamChanged && !siteChanged) {
      setErrorMsg('No changes made to Lorry Number, Duty Team, or Site.');
      return;
    }
    if (dbConflict.conflict) {
      setErrorMsg(dbConflict.conflict);
      return;
    }

    saveLockRef.current = true;
    setIsSaving(true);
    try {
      const matchedTeam = orderedTeams.find(t => t.name === selectedTeam);
      const res = await editMovementVehicleAndTeam(movement.id, {
        ...(plateChanged ? { plate_number: formattedPlate } : {}),
        ...(teamChanged ? { team_name: matchedTeam ? matchedTeam.name : selectedTeam, ...(matchedTeam?.id ? { team_id: matchedTeam.id } : {}) } : {}),
        ...(siteChanged ? { location: selectedSite } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        expected_updated_at: movement.updated_at || null
      });
      if (res?.success) {
        onSaved?.(res.movement, res);
        onClose?.();
      } else {
        setErrorMsg(res?.error || 'Failed to update Vehicle Number / Duty Team.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Error saving Vehicle Number / Duty Team.');
    } finally {
      setIsSaving(false);
      saveLockRef.current = false;
    }
  };

  if (!isOpen || !movement || typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm overflow-y-auto"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !isSaving) onClose?.();
        }}
      >
        <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4 text-slate-900 dark:text-white my-auto">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#24324D]">
            <div className="flex items-center space-x-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#6555D9]/15 border border-[#6555D9]/30 flex items-center justify-center text-[#6555D9] dark:text-[#A599FF]">
                <Pencil className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black">{title}</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{subtitle}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => !isSaving && onClose?.()}
              disabled={isSaving}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B2640] cursor-pointer disabled:opacity-50"
              aria-label="Close edit modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] text-[11px] space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Movement ID:</span>
              <span className="font-mono font-bold">{String(movement.id || '').slice(0, 14)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <MapPin className="w-3 h-3 text-[#6555D9]" />
                <span>Site &amp; Saved Plate:</span>
              </span>
              <span className="font-mono font-bold">
                {movement.location || 'Site A'} · {movement.plate_number}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Original IN Time:</span>
              <span className="font-mono font-bold text-[#D15B1B] dark:text-[#FF9B62]">
                {formatISTDateTimeLabel(movement.entry_time || movement.in_time || movement.created_at)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Original OUT Time:</span>
              <span className="font-mono font-bold text-[#235FC2] dark:text-[#7AB0FF]">
                {movement.exit_time || movement.out_time ? formatISTDateTimeLabel(movement.exit_time || movement.out_time) : 'Inside / Pending OUT'}
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {dbConflict.conflict && !errorMsg && (
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-xs font-bold text-amber-800 dark:text-amber-300">
              {dbConflict.conflict}
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-3.5 text-xs">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 text-[11px]">
                  Vehicle Number
                </label>
                <span className="text-[10px] font-mono text-slate-400">Current: {movement.plate_number}</span>
              </div>
              <div className={`flex items-stretch rounded-xl border-2 overflow-hidden bg-white dark:bg-[#0B1120] transition ${
                dbConflict.conflict
                  ? 'border-amber-500'
                  : isPlateValid
                  ? 'border-[#35A66F]'
                  : 'border-slate-300 dark:border-[#24324D] focus-within:border-[#6555D9]'
              }`}>
                <div className="relative flex items-center gap-1 bg-slate-100 dark:bg-[#1B2640] border-r border-slate-200 dark:border-[#24324D] px-3 shrink-0 cursor-pointer select-none">
                  <span className="text-sm font-mono font-black text-[#6555D9] dark:text-[#A599FF]">
                    {selectedState}
                  </span>
                  <ChevronDown className="w-4 h-4 text-[#6555D9] dark:text-[#A599FF] shrink-0 pointer-events-none" />
                  <select
                    value={selectedState}
                    onChange={(e) => handleStateChange(e.target.value)}
                    disabled={isSaving}
                    className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                    aria-label="Vehicle Registration State"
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
                    ref={plateInputRef}
                    type="text"
                    required
                    disabled={isSaving}
                    value={plateInput}
                    onChange={handlePlateChange}
                    onBlur={() => {
                      const clean = formatStrictLorryNumber(plateInput, selectedState);
                      if (isValidLorryNumber(clean, activeStateCodes)) setPlateInput(clean);
                    }}
                    placeholder={`${selectedState} 18 BT 8595`}
                    className="w-full min-w-0 bg-transparent pl-3 pr-10 py-2.5 text-sm sm:text-base font-mono font-bold uppercase tracking-wider text-slate-900 dark:text-white focus:outline-none"
                    aria-label="Vehicle Number Input"
                  />
                  <button
                    type="button"
                    onClick={() => setIsQrOpen(true)}
                    disabled={isSaving}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-[#6555D9] cursor-pointer"
                    title="Scan Vehicle QR Code"
                    aria-label="Scan Vehicle QR Code"
                  >
                    <QrCode className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="mt-1 flex items-center justify-between text-[11px]">
                {isPlateValid ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Valid Format ({formattedPlate})</span>
                  </span>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">
                    Format: <strong className="font-mono">{selectedState} [2D] [1-2L] [4D]</strong>
                  </span>
                )}
              </div>

              {digitSuggestions.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <span className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                    <Truck className="w-3 h-3 text-emerald-500" />
                    <span>Suggestions:</span>
                  </span>
                  {digitSuggestions.map(s => (
                    <button
                      key={s.compact || s.plate}
                      type="button"
                      onClick={() => handleQrApply(s.plate)}
                      className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#0B1120] font-mono text-[11px] font-bold hover:border-[#6555D9] cursor-pointer"
                    >
                      {s.plate}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 text-[11px] flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-[#3478E5]" />
                  <span>Duty Team</span>
                </label>
                <span className="text-[10px] font-mono text-slate-400">Current: {originalTeam}</span>
              </div>
              <CustomSelect
                value={selectedTeam}
                disabled={isSaving}
                onChange={(e) => {
                  setSelectedTeam(e.target.value);
                  setErrorMsg(null);
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] bg-white dark:bg-[#0B1120] font-bold text-slate-900 dark:text-white"
              >
                {!orderedTeams.some(t => t.name === originalTeam) && (
                  <option value={originalTeam}>{originalTeam}</option>
                )}
                {orderedTeams.map(t => (
                  <option
                    key={t.id}
                    value={t.name}
                    disabled={t.is_active === false && t.name !== originalTeam}
                  >
                    {t.name} — {t.members || (t.is_active !== false ? 'Active' : 'Disabled')}
                    {t.is_active === false && t.name !== originalTeam ? ' (Disabled)' : ''}
                  </option>
                ))}
              </CustomSelect>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 text-[11px] flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#6555D9]" />
                  <span>Site</span>
                </label>
                <span className="text-[10px] font-mono text-slate-400">Current: {originalSite}</span>
              </div>
              <CustomSelect
                value={selectedSite}
                disabled={isSaving}
                onChange={(e) => {
                  setSelectedSite(e.target.value);
                  setErrorMsg(null);
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] bg-white dark:bg-[#0B1120] font-bold text-slate-900 dark:text-white"
              >
                {!editableSites.includes(originalSite) && (
                  <option value={originalSite}>{originalSite}</option>
                )}
                {editableSites.map(siteOpt => (
                  <option key={siteOpt} value={siteOpt}>
                    {siteOpt === 'UNIQUE' || siteOpt === 'Site UNIQUE' ? 'UNIQUE (Priority Authorization · Direct OUT)' : siteOpt}
                  </option>
                ))}
              </CustomSelect>
              {siteChanged && (
                <p className="text-[11px] text-[#6F4E37] dark:text-[#DEC2AC] font-semibold mt-1">
                  {selectedSite === 'UNIQUE' || selectedSite === 'Site UNIQUE'
                    ? 'Switching to UNIQUE assigns Priority Authorization on the same Movement ID.'
                    : `Moving ${originalSite} → ${selectedSite} and recalculating trip eligibility (timestamps preserved).`}
                </p>
              )}
            </div>

            <div>
              <label className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 text-[11px] block mb-1">
                Reason for Correction (Optional Audit Note)
              </label>
              <input
                type="text"
                disabled={isSaving}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Gate plate typo or wrong shift team"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#24324D] bg-white dark:bg-[#0B1120] text-xs"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#24324D]">
              <button
                type="button"
                onClick={() => !isSaving && onClose?.()}
                disabled={isSaving}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] font-bold hover:bg-slate-100 dark:hover:bg-[#1B2640] disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving || !isPlateValid || (!plateChanged && !teamChanged && !siteChanged) || Boolean(dbConflict.conflict)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#6555D9] to-[#3478E5] hover:opacity-95 disabled:opacity-50 text-white font-black inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Save Changes</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>

      {isQrOpen && (
        <Suspense fallback={null}>
          <VehicleQrScannerModal
            isOpen={isQrOpen}
            onClose={() => setIsQrOpen(false)}
            onVehicleDetected={handleQrApply}
          />
        </Suspense>
      )}
    </>,
    document.body
  );
};
