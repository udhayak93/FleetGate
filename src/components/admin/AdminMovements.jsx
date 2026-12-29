// src/components/admin/AdminMovements.jsx
import React, { useState, useMemo, useRef, useEffect, useCallback, Suspense, lazy } from 'react';
import { format, isToday } from 'date-fns';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import {
  formatLorryNumber,
  formatStrictLorryNumber,
  isValidLorryNumber,
  normalizeVehicleTyping,
  normalizeStrictPlateTyping,
  applyCursorSafePlateInput,
  extractStateFromPlate,
  replaceStateInPlate
} from '../../utils/vehicleFormatter';
import { logAuditEvent } from '../../utils/auditLogger';
import { exportMovementsToCSV } from '../../utils/csvExport';
import { CustomSelect } from '../common/CustomSelect';
import { VehicleTeamEditModal } from '../common/VehicleTeamEditModal';
import { sortTeamsInOrder, resolveDefaultTeamForSite } from '../../utils/teamOrder';
import { ALL_SITES, getSiteInlineBadgeClass } from '../../utils/siteTheme';
import { useLorryData } from '../../context/LorryDataContext';
import {
  Search,
  Calendar,
  Clock,
  RotateCcw,
  Trash2,
  Edit3,
  Plus,
  Download,
  FileText,
  History,
  CheckCircle2,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  Filter,
  ShieldCheck,
  ShieldOff,
  MapPin,
  Printer,
  Check,
  Loader2,
  ArrowRightLeft,
  QrCode
} from 'lucide-react';

const VehicleQrScannerModal = lazy(() =>
  import('../gate/VehicleQrScannerModal').then(m => ({ default: m.VehicleQrScannerModal }))
);

const IST_OFFSET_MS = 19800000;

const IST_ROW_DATETIME_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true
});

function formatMovementISTDisplay(raw) {
  if (!raw) return '-';
  const d = new Date(raw);
  return isNaN(d.getTime()) ? '-' : IST_ROW_DATETIME_FMT.format(d);
}

/**
 * Formats an ISO/Date value as YYYY-MM-DDTHH:mm in Asia/Kolkata (IST) for <input type="datetime-local">.
 */
function toISTDateTimeLocalValue(raw) {
  if (!raw) return '';
  const ms = typeof raw === 'number' ? raw : Date.parse(raw);
  if (isNaN(ms)) return '';
  const ist = new Date(ms + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

/**
 * Parses a YYYY-MM-DDTHH:mm string explicitly as Asia/Kolkata (+05:30) and returns an ISO UTC string.
 */
function parseISTDateTimeLocalToISO(dtLocal) {
  if (!dtLocal || typeof dtLocal !== 'string') return null;
  const trimmed = dtLocal.trim();
  if (!trimmed) return null;
  const withSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed) ? `${trimmed}:00+05:30` : `${trimmed}+05:30`;
  const ms = Date.parse(withSeconds);
  if (!isNaN(ms)) return new Date(ms).toISOString();
  const fallback = new Date(trimmed);
  return isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

const getMovementISTDateFast = (m) => {
  if (m?._istDate) return m._istDate;
  const time = m?.entry_time || m?.in_time || m?.created_at;
  if (!time) return '';
  const ms = typeof time === 'number' ? time : Date.parse(time);
  if (isNaN(ms)) return '';
  const ist = new Date(ms + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
};

const getExitISTDateFast = (m) => {
  if (m?._exitIstDate) return m._exitIstDate;
  const time = m?.exit_time || m?.out_time;
  if (!time) return '';
  const ms = typeof time === 'number' ? time : Date.parse(time);
  if (isNaN(ms)) return '';
  const ist = new Date(ms + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
};

const getMovementTimeMs = (m, isExit = false) => {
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

const MovementTableRow = React.memo(({
  mov,
  serialNumber,
  tripNumber,
  isRowSelected,
  teams,
  assignMovementTeam,
  isEditingTeamRow,
  draftRowTeam,
  isSavingTeam,
  isCheckingOut,
  onToggleRow,
  onSelectVehicleHistory,
  onStartEditTeam,
  onDraftRowTeamChange,
  onSaveTeamRow,
  onCancelEditTeam,
  onQuickCheckout,
  onRequestRevertOut,
  onRequestRevokePermit,
  onRequestMoveToUnique,
  onOpenGatePass,
  onStartEditMovement,
  onStartTempAdminEdit,
  onRequestDelete,
  isDeleteOnlyTempAdmin = false
}) => {
  const inTimeFormatted = formatMovementISTDisplay(mov.entry_time);
  const outTimeFormatted = mov.exit_time ? formatMovementISTDisplay(mov.exit_time) : 'Pending';
  const isInside = mov.status === 'IN' && mov.is_active_inside;
  const tripNum = tripNumber || mov.trip_number || mov.visit_number || 1;

  let dwell = '-';
  let isLongStay = false;
  if (mov.entry_time) {
    const s = new Date(mov.entry_time).getTime();
    const e = mov.exit_time ? new Date(mov.exit_time).getTime() : Date.now();
    const diffM = Math.floor((e - s) / (1000 * 60));
    dwell = `${Math.floor(diffM / 60)}h ${diffM % 60}m`;
    if (isInside && diffM >= 240) {
      isLongStay = true;
    }
  }

  const rowSiteNorm = mov.location || 'Site A';
  const rowPermitStatusUpper = String(mov.permit_status || '').toUpperCase();
  const isRowUniqueSite = rowSiteNorm === 'UNIQUE' || rowSiteNorm === 'Site UNIQUE';
  const isRowPermitPending = Boolean(
    !isRowUniqueSite &&
    mov.requires_permit_verification !== false &&
    rowPermitStatusUpper !== 'NOT_REQUIRED' &&
    rowPermitStatusUpper !== 'SKIPPED' &&
    rowPermitStatusUpper !== 'VERIFIED' &&
    mov.permit_verified !== true &&
    (Boolean(mov.requires_permit_verification) || rowPermitStatusUpper === 'PENDING')
  );

  let canonicalTeam = mov.team_name || mov.team || 'Team 1';
  if (canonicalTeam.includes(':')) {
    canonicalTeam = canonicalTeam.split(':')[0].trim();
  }
  const numMatch = canonicalTeam.match(/\d+/);
  const compactNum = numMatch ? numMatch[0] : canonicalTeam.replace(/team/i, '').trim() || '1';
  const hasTeamInList = teams.some(t => t.name === canonicalTeam);

  return (
    <tr className={`transition ${isRowSelected ? 'bg-[#6555D9]/10 dark:bg-[#6555D9]/15' : 'hover:bg-slate-50 dark:hover:bg-[#1B2640]/80'}`}>
      <td className="py-3.5 px-3 text-center whitespace-nowrap">
        <input
          type="checkbox"
          checked={isRowSelected}
          onChange={() => onToggleRow(mov.id)}
          className="w-4 h-4 rounded text-[#6555D9] border-slate-300 dark:border-[#24324D] focus:ring-[#6555D9] cursor-pointer accent-[#6555D9]"
        />
      </td>

      <td className="py-3.5 px-2 text-center font-mono text-xs font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">
        {serialNumber}
      </td>

      <td className="py-3.5 px-4 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
        <button
          type="button"
          onClick={() => onSelectVehicleHistory(mov.plate_number)}
          className="hover:text-[#6555D9] dark:hover:text-[#A599FF] hover:underline flex items-center space-x-1.5 cursor-pointer text-left"
          title="Click to view full visit history"
        >
          <TipperTruckIcon className="w-4 h-4 text-[#6555D9]/70 dark:text-[#A599FF]/80" />
          <span>{mov.plate_number}</span>
        </button>
        <div className="mt-0.5 pl-5.5 flex items-center gap-1 flex-wrap">
          <span className={`inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border ${getSiteInlineBadgeClass(mov.location || 'Site A')}`}>
            {mov.location || 'Site A'}
          </span>
          {(mov.location || 'Site A') === 'UNIQUE' || (mov.location || 'Site A') === 'Site UNIQUE' ? (
            <span className="inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border bg-[#6F4E37]/15 dark:bg-[#6F4E37]/30 text-[#6F4E37] dark:text-[#DEC2AC] border-[#6F4E37]/35 dark:border-[#9B7256]/55">
              Priority Authorization
            </span>
          ) : (mov.requires_permit_verification || (mov.permit_status && mov.permit_status !== 'NOT_REQUIRED')) ? (
            <span className={`inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border ${
              mov.permit_status === 'VERIFIED' || mov.permit_verified
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : mov.permit_revoked
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
            }`}>
              {isRowPermitPending ? (
                <>
                  <span>Permit Pending</span>
                </>
              ) : mov.permit_status === 'VERIFIED' || mov.permit_verified
                ? 'Permit OK'
                : mov.permit_revoked
                ? 'Permit Revoked'
                : 'Permit Pending'}
            </span>
          ) : mov.permit_status === 'NOT_REQUIRED' ? (
            <span className="inline-block text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30">
              Trip 2+ Direct OUT
            </span>
          ) : null}
          {isRowPermitPending && (
            <button
              type="button"
              onClick={() => onRequestMoveToUnique?.(mov)}
              className="inline-flex items-center gap-1 text-[9px] font-sans font-black uppercase px-1.5 py-0.5 rounded bg-[#6F4E37] hover:bg-[#5A3F2C] text-white shadow-2xs transition cursor-pointer"
              title="Move Permit-Pending vehicle from this site to UNIQUE (Priority Authorization)"
            >
              <ArrowRightLeft className="w-2.5 h-2.5" />
              <span>Move to UNIQUE</span>
            </button>
          )}
        </div>
      </td>

      <td className="py-3.5 px-4 whitespace-nowrap text-center">
        {assignMovementTeam && isEditingTeamRow ? (
          <div
            onKeyDown={(e) => {
              if (e.key === 'Escape') onCancelEditTeam();
            }}
            className="inline-flex items-center h-8 p-0.5 gap-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-500 shadow-sm ring-2 ring-blue-500/20"
          >
            <CustomSelect
              value={draftRowTeam}
              disabled={isSavingTeam}
              onChange={(e) => onDraftRowTeamChange(e.target.value)}
              className="h-6 min-w-[78px] px-2 rounded-md bg-blue-50/80 dark:bg-slate-800 border border-blue-200/80 dark:border-slate-700 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-slate-700/80"
              iconClassName="w-3 h-3 text-blue-500 dark:text-blue-400"
              title={`Select Duty Team for ${mov.plate_number}`}
            >
              {!hasTeamInList && (
                <option value={canonicalTeam}>{canonicalTeam}</option>
              )}
              {teams.map(t => (
                <option key={t.id} value={t.name}>{t.name}</option>
              ))}
            </CustomSelect>
            <button
              type="button"
              onClick={() => onSaveTeamRow(mov, canonicalTeam)}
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
              onClick={onCancelEditTeam}
              disabled={isSavingTeam}
              className="h-6 w-6 inline-flex items-center justify-center rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer disabled:opacity-50"
              title="Cancel"
              aria-label={`Cancel Duty Team edit for ${mov.plate_number}`}
            >
              <X className="w-3 h-3 stroke-[2.5]" />
            </button>
          </div>
        ) : (
          <div className="inline-flex items-center rounded-lg border overflow-hidden shadow-2xs bg-blue-50/70 dark:bg-slate-800/80 border-blue-200/80 dark:border-slate-700">
            <span
              className="inline-flex items-center justify-center min-w-[26px] h-7 px-2 text-xs font-black font-mono text-blue-700 dark:text-blue-300"
              title={canonicalTeam}
            >
              {compactNum}
            </span>
            {assignMovementTeam && (
              <button
                type="button"
                onClick={() => onStartEditTeam(mov.id, canonicalTeam)}
                className="h-7 px-1.5 inline-flex items-center justify-center border-l border-blue-200/80 dark:border-slate-700 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition cursor-pointer"
                title={`Edit Duty Team (${canonicalTeam})`}
                aria-label={`Edit Duty Team for ${mov.plate_number}`}
              >
                <Edit3 className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </td>

      <td className="py-3.5 px-4 font-mono font-bold text-[#6555D9] dark:text-[#A599FF] whitespace-nowrap">
        #{tripNum}
      </td>

      <td className="py-3.5 px-4 text-xs font-mono font-semibold text-[#D15B1B] dark:text-[#FF9B62] whitespace-nowrap">
        {inTimeFormatted}
      </td>

      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
        {mov.exit_time ? (
          <span className="font-mono text-[#235FC2] dark:text-[#7AB0FF]">{outTimeFormatted}</span>
        ) : (
          <span className="text-[#A87D16] dark:text-[#F4CB62] font-bold flex items-center space-x-1">
            <Clock className="w-3 h-3 animate-spin" />
            <span>Pending OUT</span>
          </span>
        )}
      </td>

      <td className="py-3.5 px-4 text-xs font-mono font-semibold whitespace-nowrap">
        <span className={isLongStay ? 'text-[#E34B3F] dark:text-[#FF786E] font-black' : 'text-slate-700 dark:text-slate-300'}>
          {dwell}
        </span>
      </td>

      <td className="py-3.5 px-4 whitespace-nowrap">
        <div className="flex items-center space-x-1.5">
          {isInside ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/35 animate-pulse">
              ● Inside Yard
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/30">
              ✓ Cleared OUT
            </span>
          )}
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${getSiteInlineBadgeClass(mov.location || 'Site A')}`}>
            {mov.location || 'Site A'}
          </span>
        </div>
      </td>

      <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
        {mov.remarks || mov.entry_notes || '-'}
      </td>

      <td className="py-3.5 px-4 text-right whitespace-nowrap">
        <div className="flex items-center justify-end space-x-1.5">
          {isRowPermitPending && (
            <button
              type="button"
              onClick={() => onRequestMoveToUnique?.(mov)}
              className="px-2 py-1 rounded-lg bg-[#6F4E37]/12 hover:bg-[#6F4E37]/22 text-[#6F4E37] dark:text-[#DEC2AC] border border-[#6F4E37]/35 dark:border-[#9B7256]/55 text-[11px] font-black transition cursor-pointer shadow-2xs inline-flex items-center space-x-1"
              title="Move Permit-Pending vehicle from this site to UNIQUE (Priority Authorization)"
            >
              <ArrowRightLeft className="w-3 h-3" />
              <span>Move to UNIQUE</span>
            </button>
          )}

          {!isDeleteOnlyTempAdmin && (
            <>
              {isInside ? (
                <button
                  type="button"
                  onClick={() => onQuickCheckout(mov)}
                  disabled={isCheckingOut}
                  className="px-2.5 py-1 rounded-lg bg-[#3478E5] hover:bg-[#2968CC] disabled:bg-[#3478E5]/50 disabled:cursor-not-allowed text-white text-[11px] font-black transition cursor-pointer shadow-xs inline-flex items-center space-x-1"
                  title="Force OUT (Clock out now)"
                >
                  {isCheckingOut ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Exiting...</span>
                    </>
                  ) : (
                    <span>Quick OUT</span>
                  )}
                </button>
              ) : Boolean(mov.exit_time || mov.out_time) && (
                <button
                  type="button"
                  onClick={() => onRequestRevertOut?.(mov)}
                  className="px-2 py-1 rounded-lg bg-[#D7A52E]/12 hover:bg-[#D7A52E]/22 text-[#A87D16] dark:text-[#F4CB62] border border-[#D7A52E]/35 text-[11px] font-black transition cursor-pointer shadow-2xs inline-flex items-center space-x-1"
                  title="Revoke accidental OUT and return vehicle to Inside Yard"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Revoke OUT</span>
                </button>
              )}

              {(mov.location || 'Site A') !== 'UNIQUE' &&
                (mov.location || 'Site A') !== 'Site UNIQUE' &&
                (String(mov.permit_status || '').toUpperCase() === 'VERIFIED' || mov.permit_verified === true) && (
                <button
                  type="button"
                  onClick={() => onRequestRevokePermit?.(mov)}
                  className="px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[11px] font-black transition cursor-pointer shadow-2xs inline-flex items-center space-x-1"
                  title="Revoke Permit Verification (returns to Permit Pending & blocks OUT until re-verified)"
                >
                  <ShieldOff className="w-3 h-3" />
                  <span>Revoke Permit</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onOpenGatePass(mov)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2640] transition cursor-pointer"
                title="Generate Gate Pass Slip"
              >
                <FileText className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onStartEditMovement(mov)}
                className="p-1.5 rounded-lg border border-[#6555D9]/30 dark:border-[#6555D9]/40 text-[#6555D9] dark:text-[#A599FF] hover:bg-[#6555D9]/10 transition cursor-pointer"
                title="Edit Record"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {isDeleteOnlyTempAdmin && (
            <button
              type="button"
              onClick={() => onStartTempAdminEdit?.(mov)}
              className="px-2 py-1 rounded-lg border border-[#6555D9]/30 dark:border-[#6555D9]/40 text-[#6555D9] dark:text-[#A599FF] hover:bg-[#6555D9]/10 text-[11px] font-bold transition cursor-pointer inline-flex items-center space-x-1"
              title="Edit Vehicle Number & Duty Team"
            >
              <Edit3 className="w-3 h-3" />
              <span>Edit Plate/Team</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onRequestDelete(mov.id)}
            className="p-1.5 rounded-lg border border-[#E34B3F]/30 dark:border-[#E34B3F]/40 text-[#E34B3F] dark:text-[#FF786E] hover:bg-[#E34B3F]/10 transition cursor-pointer"
            title="Delete Record"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
});

export const AdminMovements = ({
  movements = [],
  teams = [],
  activeLocationFilter = 'ALL',
  selectedDateFilter = null,
  selectedStatusFilter = null,
  recordEntry,
  recordExit,
  updateMovement,
  revertMovementOut,
  deletedMovements = [],
  isLoadingDeleted = false,
  fetchDeletedMovements,
  restoreDeletedRecord,
  permanentlyDeleteArchivedRecord,
  assignMovementTeam,
  deleteMovement,
  deleteMultipleMovements,
  clearDailyData,
  resetAllRecords,
  undoSnapshot,
  restoreMovements,
  dismissUndoSnapshot,
  onOpenGatePass,
  onSelectVehicleHistory,
  isDeleteOnlyTempAdmin = false
}) => {
  // Status filter definitions with Select All capability + Recent OUT view
  const STATUS_OPTIONS = [
    { id: 'INSIDE', label: 'Inside Now' },
    { id: 'PERMIT_PENDING', label: 'Permit Pending' },
    { id: 'COMPLETED', label: 'Completed (OUT)' },
    { id: 'RECENT_OUT', label: 'Recent OUT' },
    { id: 'MULTI', label: '2+ Trips' },
    { id: 'LONG_STAY', label: 'Long Stay (>4h)' }
  ];
  const ALL_STATUS_IDS = ['INSIDE', 'COMPLETED', 'MULTI', 'LONG_STAY'];

  // Filters State
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearchQuery(searchQuery), 150);
    return () => clearTimeout(t);
  }, [searchQuery]);
  const [isSelectAll, setIsSelectAll] = useState(true);
  const [selectedStatuses, setSelectedStatuses] = useState(ALL_STATUS_IDS);
  const [teamFilter, setTeamFilter] = useState('ALL');
  const [dateFilterMode, setDateFilterMode] = useState('ALL'); // 'ALL' | 'TODAY' | 'CUSTOM'
  const [customDate, setCustomDate] = useState('');

  // Row Selection State for Movements Table
  const [selectedRowIds, setSelectedRowIds] = useState(new Set());
  const selectAllCheckboxRef = useRef(null);
  const [isDeleteSelectedModalOpen, setIsDeleteSelectedModalOpen] = useState(false);
  const [isDeletingSelected, setIsDeletingSelected] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Modals
  const orderedTeams = useMemo(() => sortTeamsInOrder(teams), [teams]);
  const [isManualInModalOpen, setIsManualInModalOpen] = useState(false);
  const defaultManualLoc = ALL_SITES.includes(activeLocationFilter) ? activeLocationFilter : 'Site A';
  const defaultManualTeam = resolveDefaultTeamForSite(orderedTeams, defaultManualLoc)?.name || (defaultManualLoc === 'Site B' ? 'Team 2' : (defaultManualLoc === 'Site C' ? 'Team 3' : (defaultManualLoc === 'Site D' ? 'Team 4' : 'Team 1')));
  const [manualInForm, setManualInForm] = useState({
    plateNumber: '',
    team: defaultManualTeam,
    location: defaultManualLoc,
    remarks: '',
    entryTime: ''
  });
  const [manualInError, setManualInError] = useState(null);

  const { states = [] } = useLorryData();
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

  const [editStateCode, setEditStateCode] = useState(defaultStateCode);
  const [isEditQrOpen, setIsEditQrOpen] = useState(false);
  const [tempAdminEditMov, setTempAdminEditMov] = useState(null);

  const [editingMovement, setEditingMovement] = useState(null);
  const [editForm, setEditForm] = useState({
    plateNumber: '',
    team: 'Team 1',
    location: 'Site A',
    initialLocation: 'Site A',
    entryTime: '',
    exitTime: '',
    initialEntryTime: '',
    initialExitTime: '',
    remarks: '',
    status: 'IN'
  });
  const [editError, setEditError] = useState(null);

  const [deletingId, setDeletingId] = useState(null);
  const [isDeletingSingle, setIsDeletingSingle] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [deleteSuccessMsg, setDeleteSuccessMsg] = useState(null);
  const [isSubmittingManualIn, setIsSubmittingManualIn] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [checkingOutId, setCheckingOutId] = useState(null);
  const deleteLockRef = useRef(false);
  const batchDeleteLockRef = useRef(false);
  const manualInLockRef = useRef(false);
  const editLockRef = useRef(false);

  // Admin Revoke OUT, Revoke Permit Verification & Recently Deleted (Last 10) States
  const [revertingMovement, setRevertingMovement] = useState(null);
  const [revertReason, setRevertReason] = useState('');
  const [isRevertingOut, setIsRevertingOut] = useState(false);
  const [revertError, setRevertError] = useState(null);
  const revertLockRef = useRef(false);

  const [revokingPermitMovement, setRevokingPermitMovement] = useState(null);
  const [revokePermitReason, setRevokePermitReason] = useState('');
  const [isRevokingPermit, setIsRevokingPermit] = useState(false);
  const [revokePermitError, setRevokePermitError] = useState(null);
  const revokePermitLockRef = useRef(false);

  const [movingToUniqueMovement, setMovingToUniqueMovement] = useState(null);
  const [moveUniqueReason, setMoveUniqueReason] = useState('');
  const [isMovingToUnique, setIsMovingToUnique] = useState(false);
  const [moveUniqueError, setMoveUniqueError] = useState(null);
  const moveUniqueLockRef = useRef(false);

  const [isRecentlyDeletedOpen, setIsRecentlyDeletedOpen] = useState(false);
  const [deletedEntryDateFilter, setDeletedEntryDateFilter] = useState('');
  const [restoringDeletedRecord, setRestoringDeletedRecord] = useState(null);
  const [isRestoringDeleted, setIsRestoringDeleted] = useState(false);
  const [restoreDeletedError, setRestoreDeletedError] = useState(null);
  const restoreDeletedLockRef = useRef(false);

  const [purgingDeletedRecord, setPurgingDeletedRecord] = useState(null);
  const [isPurgingDeleted, setIsPurgingDeleted] = useState(false);
  const [purgeDeletedError, setPurgeDeletedError] = useState(null);
  const purgeDeletedLockRef = useRef(false);
  const [isClearDailyModalOpen, setIsClearDailyModalOpen] = useState(false);
  const [isClearingDaily, setIsClearingDaily] = useState(false);
  const [isResetAllModalOpen, setIsResetAllModalOpen] = useState(false);
  const [isResettingAll, setIsResettingAll] = useState(false);
  const [resetConfirmationText, setResetConfirmationText] = useState('');
  const clearDailyLockRef = useRef(false);
  const resetAllLockRef = useRef(false);
  const [isRestoringUndo, setIsRestoringUndo] = useState(false);
  const [undoSuccessMsg, setUndoSuccessMsg] = useState(null);

  // Inline Duty Team Editor State (non-editable until Edit icon is clicked)
  const [editingTeamRowId, setEditingTeamRowId] = useState(null);
  const [draftRowTeam, setDraftRowTeam] = useState('');
  const [savingTeamRowId, setSavingTeamRowId] = useState(null);

  // Reactive IST Date String & configured site list
  const { todayIST, siteLocations = ALL_SITES, getMovementTripNumber, revokePermitVerification, movePermitPendingToUnique } = useLorryData();

  const movementByIdMap = useMemo(() => {
    return new Map(movements.map(m => [m.id, m]));
  }, [movements]);

  // Apply external date navigation filter (e.g. clicking a date in 7-Day Throughput Trend)
  useEffect(() => {
    if (!selectedDateFilter?.date) return;
    setCustomDate(selectedDateFilter.date);
    setDateFilterMode(selectedDateFilter.date === todayIST ? 'TODAY' : 'CUSTOM');
    setIsSelectAll(true);
    setSelectedStatuses(ALL_STATUS_IDS);
    setTeamFilter('ALL');
    setSearchQuery('');
    setSelectedRowIds(new Set());
    setCurrentPage(1);
  }, [selectedDateFilter, todayIST]);

  // Apply external KPI status preset from AdminOverview cards (Inside Now, Completed, Recent OUT, 2+ Trips, All)
  useEffect(() => {
    if (!selectedStatusFilter?.filter) return;
    const preset = selectedStatusFilter.filter;
    if (preset === 'INSIDE') {
      setIsSelectAll(false);
      setSelectedStatuses(['INSIDE']);
      setDateFilterMode('TODAY');
      setCustomDate('');
    } else if (preset === 'COMPLETED') {
      setIsSelectAll(false);
      setSelectedStatuses(['COMPLETED']);
    } else if (preset === 'RECENT_OUT') {
      setIsSelectAll(false);
      setSelectedStatuses(['RECENT_OUT']);
    } else if (preset === 'MULTI_TRIP') {
      setIsSelectAll(false);
      setSelectedStatuses(['MULTI']);
    } else {
      setIsSelectAll(true);
      setSelectedStatuses(ALL_STATUS_IDS);
    }
    setCurrentPage(1);
  }, [selectedStatusFilter]);

  // Multi-Trip Map for filtering (reuses precomputed compact_plate)
  const vehicleTripsMap = useMemo(() => {
    const map = {};
    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      const p = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (p) map[p] = (map[p] || 0) + 1;
    }
    return map;
  }, [movements]);

  const isRecentOutActive = !isSelectAll && selectedStatuses.length === 1 && selectedStatuses[0] === 'RECENT_OUT';
  const isPermitPendingFilterActive = !isSelectAll && selectedStatuses.length === 1 && selectedStatuses[0] === 'PERMIT_PENDING';

  // Filtered Movements
  const filteredMovements = useMemo(() => {
    let list = movements;

    if (isPermitPendingFilterActive) {
      if (dateFilterMode === 'TODAY') {
        list = list.filter(m => getMovementISTDateFast(m) === todayIST);
      } else if (dateFilterMode === 'CUSTOM' && customDate) {
        list = list.filter(m => getMovementISTDateFast(m) === customDate);
      }
      list = list.filter(m => {
        const loc = m.location || 'Site A';
        const pStatus = String(m.permit_status || '').toUpperCase();
        if (loc === 'UNIQUE' || loc === 'Site UNIQUE') return false;
        if (m.requires_permit_verification === false || pStatus === 'NOT_REQUIRED' || pStatus === 'SKIPPED') return false;
        if (pStatus === 'VERIFIED' || m.permit_verified === true) return false;
        return Boolean(m.requires_permit_verification) || pStatus === 'PENDING';
      });
    } else if (isRecentOutActive) {
      // Strictly completed OUT movements only; never mix pending OUT entries
      list = list.filter(m => !m.is_active_inside && m.status !== 'IN' && Boolean(m.exit_time || m.out_time));

      if (dateFilterMode === 'TODAY') {
        list = list.filter(m => {
          const exitDate = getExitISTDateFast(m) || getMovementISTDateFast(m);
          return exitDate === todayIST;
        });
      } else if (dateFilterMode === 'CUSTOM' && customDate) {
        list = list.filter(m => {
          const exitDate = getExitISTDateFast(m) || getMovementISTDateFast(m);
          return exitDate === customDate;
        });
      }
    } else {
      // Date Filter: strict original IN entry date (each operational day starts fresh with Inside Now = 0)
      if (dateFilterMode === 'TODAY') {
        list = list.filter(m => getMovementISTDateFast(m) === todayIST);
      } else if (dateFilterMode === 'CUSTOM' && customDate) {
        list = list.filter(m => getMovementISTDateFast(m) === customDate);
      }

      // Status Filter (Multi-select checkbox supported with Select All)
      if (!isSelectAll) {
        if (selectedStatuses.length === 0) {
          list = [];
        } else {
          const now = Date.now();
          const wantInside = selectedStatuses.includes('INSIDE');
          const wantCompleted = selectedStatuses.includes('COMPLETED');
          const wantMulti = selectedStatuses.includes('MULTI');
          const wantLongStay = selectedStatuses.includes('LONG_STAY');
          list = list.filter(m => {
            const isInside = m.is_active_inside && m.status === 'IN';
            const isCompleted = !isInside && (m.status === 'OUT' || Boolean(m.exit_time));
            const p = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
            const isMulti = (vehicleTripsMap[p] || 0) >= 2;
            let isLongStay = false;
            if (wantLongStay && isInside && m.entry_time) {
              const hours = (now - Date.parse(m.entry_time)) / (1000 * 60 * 60);
              isLongStay = hours >= 4;
            }

            return (
              (wantInside && isInside) ||
              (wantCompleted && isCompleted) ||
              (wantMulti && isMulti) ||
              (wantLongStay && isLongStay)
            );
          });
        }
      }
    }

    // Team Filter
    if (teamFilter !== 'ALL') {
      list = list.filter(m => (m.team_name || m.team) === teamFilter);
    }

    // Debounced Search Query
    if (debouncedSearchQuery.trim()) {
      const q = debouncedSearchQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const rawUpper = debouncedSearchQuery.toUpperCase();
      list = list.filter(m => {
        const p = m.compact_plate || (m.plate_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const r = (m.remarks || m.entry_notes || '').toUpperCase();
        return (q && p.includes(q)) || r.includes(rawUpper);
      });
    }

    return [...list].sort((a, b) => {
      if (isRecentOutActive) {
        return getMovementTimeMs(b, true) - getMovementTimeMs(a, true);
      }
      return getMovementTimeMs(b, false) - getMovementTimeMs(a, false);
    });
  }, [movements, dateFilterMode, customDate, todayIST, isSelectAll, isRecentOutActive, isPermitPendingFilterActive, selectedStatuses, teamFilter, debouncedSearchQuery, vehicleTripsMap]);

  // Pagination calculation
  const totalPages = Math.ceil(filteredMovements.length / pageSize) || 1;
  const paginatedMovements = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredMovements.slice(start, start + pageSize);
  }, [filteredMovements, currentPage, pageSize]);

  // Selected Movements for bulk export/action
  const selectedMovements = useMemo(() => {
    return filteredMovements.filter(m => selectedRowIds.has(m.id));
  }, [filteredMovements, selectedRowIds]);

  const isAllRowsSelected = useMemo(() => {
    if (paginatedMovements.length === 0) return false;
    return paginatedMovements.every(m => selectedRowIds.has(m.id));
  }, [paginatedMovements, selectedRowIds]);

  const isSomeRowsSelected = useMemo(() => {
    return selectedRowIds.size > 0 && !isAllRowsSelected;
  }, [selectedRowIds, isAllRowsSelected]);

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = isSomeRowsSelected;
    }
  }, [isSomeRowsSelected]);

  const handleToggleSelectAllRows = () => {
    if (isAllRowsSelected) {
      setSelectedRowIds(prev => {
        const next = new Set(prev);
        paginatedMovements.forEach(m => next.delete(m.id));
        return next;
      });
    } else {
      setSelectedRowIds(prev => {
        const next = new Set(prev);
        paginatedMovements.forEach(m => next.add(m.id));
        return next;
      });
    }
  };

  const handleToggleRow = useCallback((id) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleStartEditTeam = useCallback((movId, canonicalTeam) => {
    setEditingTeamRowId(movId);
    setDraftRowTeam(canonicalTeam);
  }, []);

  const handleCancelEditTeam = useCallback(() => {
    setEditingTeamRowId(null);
  }, []);

  const handleSaveTeamRow = useCallback(async (mov, canonicalTeam) => {
    if (!assignMovementTeam) return;
    const nextTeamName = draftRowTeam || canonicalTeam;
    const targetTeam = teams.find(t => t.name === nextTeamName);
    setSavingTeamRowId(mov.id);
    const res = await assignMovementTeam(mov.id, nextTeamName, targetTeam?.id || null);
    setSavingTeamRowId(null);
    setEditingTeamRowId(null);
    if (res?.success) {
      logAuditEvent({
        action: 'MOVEMENT_TEAM_UPDATED',
        target: mov.plate_number,
        details: `Updated Duty Team from ${canonicalTeam} to ${nextTeamName}.`,
        severity: 'info'
      });
    }
  }, [assignMovementTeam, draftRowTeam, teams]);

  const handleStartEditMovement = useCallback((mov) => {
    const istEntryLocal = toISTDateTimeLocalValue(mov.entry_time || mov.in_time);
    const istExitLocal = toISTDateTimeLocalValue(mov.exit_time || mov.out_time);
    const origLoc = mov.location || 'Site A';
    const detectedState = extractStateFromPlate(mov.plate_number || '', defaultStateCode);
    const resolvedState = activeStates.some(s => s.code === detectedState) ? detectedState : defaultStateCode;
    setEditStateCode(resolvedState);
    setEditingMovement(mov);
    setEditForm({
      plateNumber: formatStrictLorryNumber(mov.plate_number || '', resolvedState),
      team: mov.team_name || mov.team || 'Team 1',
      location: origLoc,
      initialLocation: origLoc,
      entryTime: istEntryLocal,
      exitTime: istExitLocal,
      initialEntryTime: istEntryLocal,
      initialExitTime: istExitLocal,
      remarks: mov.remarks || mov.entry_notes || '',
      status: mov.status || 'IN'
    });
    setEditError(null);
  }, [defaultStateCode, activeStates]);

  const handleRequestDelete = useCallback((id) => {
    setDeleteError(null);
    setDeletingId(id);
  }, []);

  const handleRequestRevertOut = useCallback((mov) => {
    setRevertError(null);
    setRevertReason('');
    setRevertingMovement(mov);
  }, []);

  const handleRequestRevokePermit = useCallback((mov) => {
    setRevokePermitError(null);
    setRevokePermitReason('');
    setRevokingPermitMovement(mov);
  }, []);

  const handleRequestMoveToUnique = useCallback((mov) => {
    setMoveUniqueError(null);
    setMoveUniqueReason('');
    setMovingToUniqueMovement(mov);
  }, []);

  const handleConfirmRevertOut = async () => {
    if (!revertingMovement || revertLockRef.current || !revertMovementOut) return;
    revertLockRef.current = true;
    setIsRevertingOut(true);
    setRevertError(null);

    try {
      const res = await revertMovementOut(revertingMovement.id, revertReason.trim());
      if (res?.success) {
        logAuditEvent({
          action: 'OUT_REVERTED',
          target: revertingMovement.plate_number,
          details: `Admin revoked accidental OUT (was ${revertingMovement.exit_time ? format(new Date(revertingMovement.exit_time), 'dd MMM, hh:mm a') : 'N/A'}) back to Inside Yard (${revertingMovement.location || 'Site A'}).`,
          severity: 'warning'
        });
        setDeleteSuccessMsg(`OUT revoked for ${revertingMovement.plate_number}. Vehicle restored to Inside Yard & Pending OUT.`);
        setRevertingMovement(null);
        setRevertReason('');
      } else {
        setRevertError(res?.error || 'Failed to revoke OUT record.');
      }
    } finally {
      setIsRevertingOut(false);
      revertLockRef.current = false;
    }
  };

  const handleConfirmRevokePermit = async () => {
    if (!revokingPermitMovement || revokePermitLockRef.current || !revokePermitVerification) return;
    revokePermitLockRef.current = true;
    setIsRevokingPermit(true);
    setRevokePermitError(null);

    try {
      const res = await revokePermitVerification(revokingPermitMovement.id, revokePermitReason.trim());
      if (res?.success) {
        logAuditEvent({
          action: 'PERMIT_VERIFICATION_REVOKED',
          target: revokingPermitMovement.plate_number,
          details: `Admin revoked Permit Verification for #${revokingPermitMovement.id} (${revokingPermitMovement.location || 'Site A'}). Reason: ${revokePermitReason.trim() || 'Admin override'}`,
          severity: 'warning'
        });
        setDeleteSuccessMsg(
          `Permit Verification revoked for ${revokingPermitMovement.plate_number}. Returned to Permit Pending (OUT blocked until re-verified).`
        );
        setRevokingPermitMovement(null);
        setRevokePermitReason('');
      } else {
        setRevokePermitError(res?.error || 'Failed to revoke Permit Verification.');
      }
    } finally {
      setIsRevokingPermit(false);
      revokePermitLockRef.current = false;
    }
  };

  const handleConfirmMoveToUnique = async () => {
    if (!movingToUniqueMovement || moveUniqueLockRef.current || !movePermitPendingToUnique) return;
    if (!moveUniqueReason.trim()) {
      setMoveUniqueError('Please enter a mandatory reason before moving this vehicle to UNIQUE.');
      return;
    }
    moveUniqueLockRef.current = true;
    setIsMovingToUnique(true);
    setMoveUniqueError(null);

    try {
      const origSite = movingToUniqueMovement.location || 'Site A';
      const actorLabel = isDeleteOnlyTempAdmin ? 'Temp Admin' : 'Admin';
      const res = await movePermitPendingToUnique(movingToUniqueMovement.id, moveUniqueReason.trim());
      if (res?.success) {
        logAuditEvent({
          action: 'MOVED_PERMIT_PENDING_TO_UNIQUE',
          target: movingToUniqueMovement.plate_number,
          details: `${actorLabel} moved Permit-Pending vehicle #${movingToUniqueMovement.id} from ${origSite} to UNIQUE. Reason: ${moveUniqueReason.trim()}`,
          severity: 'warning'
        });
        setDeleteSuccessMsg(
          `Moved ${movingToUniqueMovement.plate_number} from ${origSite} to UNIQUE (Priority Authorization enabled on existing Movement ID).`
        );
        setMovingToUniqueMovement(null);
        setMoveUniqueReason('');
      } else {
        setMoveUniqueError(res?.error || 'Failed to move vehicle to UNIQUE.');
      }
    } finally {
      setIsMovingToUnique(false);
      moveUniqueLockRef.current = false;
    }
  };

  useEffect(() => {
    if (isRecentlyDeletedOpen && fetchDeletedMovements) {
      fetchDeletedMovements(activeLocationFilter, {
        limit: deletedEntryDateFilter ? 200 : 50,
        entryDate: deletedEntryDateFilter || undefined
      });
    }
  }, [isRecentlyDeletedOpen, activeLocationFilter, deletedEntryDateFilter, fetchDeletedMovements]);

  const handleConfirmRestoreDeleted = async () => {
    const recId = restoringDeletedRecord?.original_id || restoringDeletedRecord?.id;
    if (!recId || restoreDeletedLockRef.current || !restoreDeletedRecord) return;
    restoreDeletedLockRef.current = true;
    setIsRestoringDeleted(true);
    setRestoreDeletedError(null);

    try {
      const res = await restoreDeletedRecord(recId);
      if (res?.success) {
        logAuditEvent({
          action: 'MOVEMENT_RESTORED',
          target: restoringDeletedRecord.plate_number || recId,
          details: `Admin restored deleted movement #${recId} (${restoringDeletedRecord.location || 'Site A'}).`,
          severity: 'success'
        });
        setDeleteSuccessMsg(
          `Restored ${restoringDeletedRecord.plate_number || recId} back into ${restoringDeletedRecord.location || 'Site A'}.`
        );
        setRestoringDeletedRecord(null);
      } else {
        setRestoreDeletedError(res?.error || 'Failed to restore deleted record.');
      }
    } finally {
      setIsRestoringDeleted(false);
      restoreDeletedLockRef.current = false;
    }
  };

  const handleConfirmPurgeDeleted = async () => {
    const recId = purgingDeletedRecord?.original_id || purgingDeletedRecord?.id;
    if (!recId || purgeDeletedLockRef.current || !permanentlyDeleteArchivedRecord) return;
    purgeDeletedLockRef.current = true;
    setIsPurgingDeleted(true);
    setPurgeDeletedError(null);

    try {
      const res = await permanentlyDeleteArchivedRecord(recId);
      if (res?.success) {
        logAuditEvent({
          action: 'PERMANENT_DELETE_ARCHIVED_RECORD',
          target: purgingDeletedRecord.plate_number || recId,
          details: `Admin permanently deleted archived record #${recId}. Cannot be recovered.`,
          severity: 'danger'
        });
        setDeleteSuccessMsg(`Archived record ${purgingDeletedRecord.plate_number || recId} permanently removed.`);
        setPurgingDeletedRecord(null);
      } else {
        setPurgeDeletedError(res?.error || 'Failed to permanently delete archived record.');
      }
    } finally {
      setIsPurgingDeleted(false);
      purgeDeletedLockRef.current = false;
    }
  };

  const handleSelectAllAcrossPages = () => {
    setSelectedRowIds(new Set(filteredMovements.map(m => m.id)));
  };

  useEffect(() => {
    if (!deleteSuccessMsg) return;
    const timer = setTimeout(() => setDeleteSuccessMsg(null), 4500);
    return () => clearTimeout(timer);
  }, [deleteSuccessMsg]);

  const handleBatchDeleteConfirm = async () => {
    if (selectedRowIds.size === 0 || batchDeleteLockRef.current) return;
    batchDeleteLockRef.current = true;
    setIsDeletingSelected(true);
    const idsToDelete = Array.from(selectedRowIds);

    try {
      const res = deleteMultipleMovements
        ? await deleteMultipleMovements(idsToDelete)
        : await (async () => {
            const results = await Promise.all(idsToDelete.map(id => deleteMovement(id)));
            const count = results.filter(r => r?.success).length;
            return { success: count > 0, count };
          })();

      if (res.success) {
        const deletedCount = res.count ?? idsToDelete.length;
        logAuditEvent({
          action: 'BATCH_MOVEMENTS_DELETED',
          target: `${deletedCount} Movements`,
          details: `Admin permanently deleted ${deletedCount} movements in bulk.`,
          severity: 'danger'
        });
        setSelectedRowIds(new Set());
        setIsDeleteSelectedModalOpen(false);
        setDeleteSuccessMsg(
          `Successfully moved ${deletedCount} movement ${deletedCount === 1 ? 'record' : 'records'} to Recently Deleted.`
        );
        if (isRecentlyDeletedOpen && fetchDeletedMovements) {
          fetchDeletedMovements(activeLocationFilter);
        }
      } else {
        alert(res.error || 'Failed to delete selected movements.');
      }
    } finally {
      setIsDeletingSelected(false);
      batchDeleteLockRef.current = false;
    }
  };

  const handleToggleSelectAll = (e) => {
    const nextVal = e.target.checked;
    setIsSelectAll(nextVal);
    if (nextVal) {
      setSelectedStatuses(ALL_STATUS_IDS);
    } else {
      setSelectedStatuses([]);
    }
    setCurrentPage(1);
  };

  const handleToggleStatus = (statusId) => {
    if (statusId === 'RECENT_OUT' || statusId === 'PERMIT_PENDING') {
      const currentlyActive = statusId === 'RECENT_OUT' ? isRecentOutActive : isPermitPendingFilterActive;
      if (currentlyActive) {
        setIsSelectAll(true);
        setSelectedStatuses(ALL_STATUS_IDS);
      } else {
        setIsSelectAll(false);
        setSelectedStatuses([statusId]);
      }
      setCurrentPage(1);
      return;
    }

    let next;
    if (isSelectAll) {
      next = ALL_STATUS_IDS.filter(id => id !== statusId);
      setIsSelectAll(false);
    } else if (isRecentOutActive || isPermitPendingFilterActive) {
      next = [statusId];
      setIsSelectAll(false);
    } else if (selectedStatuses.includes(statusId)) {
      next = selectedStatuses.filter(id => id !== statusId);
      setIsSelectAll(false);
    } else {
      next = [...selectedStatuses.filter(id => id !== 'RECENT_OUT' && id !== 'PERMIT_PENDING'), statusId];
      if (next.length === ALL_STATUS_IDS.length) {
        setIsSelectAll(true);
      }
    }
    setSelectedStatuses(next);
    setCurrentPage(1);
  };

  // Handle Quick Force OUT (1-click exit, no confirmation popup)
  const handleQuickCheckout = useCallback(async (mov) => {
    if (checkingOutId) return;
    setCheckingOutId(mov.id);
    const nowIso = new Date().toISOString();

    try {
      const res = await updateMovement(mov.id, {
        exit_time: nowIso,
        status: 'OUT',
        is_active_inside: false
      });

      if (res.success) {
        logAuditEvent({
          action: 'QUICK_OUT_EXECUTED',
          target: mov.plate_number,
          details: `Admin performed quick checkout for movement ID ${mov.id}. Exit: ${format(new Date(nowIso), 'hh:mm a')}`,
          severity: 'success'
        });
        setDeleteSuccessMsg(`Vehicle ${mov.plate_number} checked OUT successfully.`);
      } else {
        alert(res.error || 'Failed to checkout vehicle.');
      }
    } finally {
      setCheckingOutId(null);
    }
  }, [checkingOutId, updateMovement]);

  // Handle Manual Entry
  const handleManualInSubmit = async (e) => {
    e.preventDefault();
    if (manualInLockRef.current) return;
    setManualInError(null);

    const norm = formatStrictLorryNumber(manualInForm.plateNumber);
    if (!isValidLorryNumber(norm)) {
      setManualInError('Strict format required: [State: TN/AP] [2 Digits] [1-2 Letters] [4 Digits] (e.g. TN 20 BV 4231 or AP 21 BV 1234).');
      return;
    }

    manualInLockRef.current = true;
    setIsSubmittingManualIn(true);
    const entryTime = manualInForm.entryTime
      ? (parseISTDateTimeLocalToISO(manualInForm.entryTime) || new Date().toISOString())
      : new Date().toISOString();

    try {
      const targetLoc = manualInForm.location || defaultManualLoc;
      const res = await recordEntry({
        plateNumber: norm,
        location: targetLoc,
        entryGate: targetLoc,
        wheelType: '12 Wheel',
        vehicleType: '12 Wheel',
        remarks: manualInForm.remarks.trim(),
        team: manualInForm.team,
        team_name: manualInForm.team,
        entryTime
      });

      if (res.success) {
        logAuditEvent({
          action: 'MANUAL_ENTRY_RECORDED',
          target: norm,
          details: `Admin recorded manual gate IN at ${targetLoc}. Team: ${manualInForm.team}, Remarks: ${manualInForm.remarks || 'None'}`
        });
        setIsManualInModalOpen(false);
        const resetTeam = resolveDefaultTeamForSite(orderedTeams, defaultManualLoc)?.name || (defaultManualLoc === 'Site B' ? 'Team 2' : (defaultManualLoc === 'Site C' ? 'Team 3' : (defaultManualLoc === 'Site D' ? 'Team 4' : 'Team 1')));
        setManualInForm({ plateNumber: '', team: resetTeam, location: defaultManualLoc, remarks: '', entryTime: '' });
        setDeleteSuccessMsg(`Manual IN entry recorded for ${norm} (${targetLoc}).`);
      } else {
        setManualInError(res.error || 'Failed to record entry.');
      }
    } finally {
      setIsSubmittingManualIn(false);
      manualInLockRef.current = false;
    }
  };

  // Handle Edit Submit
  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (editLockRef.current || !editingMovement) return;
    setEditError(null);

    const norm = formatStrictLorryNumber(editForm.plateNumber, editStateCode);
    if (!isValidLorryNumber(norm, activeStateCodes)) {
      setEditError(`Invalid plate format (e.g. ${editStateCode} 18 BT 8595).`);
      return;
    }

    editLockRef.current = true;
    setIsSavingEdit(true);

    const updates = {};
    const origPlate = formatStrictLorryNumber(editingMovement.plate_number || '');
    if (norm !== origPlate) {
      updates.plate_number = norm;
    }

    const origTeam = editingMovement.team_name || editingMovement.team || 'Team 1';
    if (editForm.team !== origTeam) {
      updates.team = editForm.team;
      updates.team_name = editForm.team;
    }

    if (editForm.location && editForm.location !== editForm.initialLocation) {
      updates.location = editForm.location;
      updates.entry_gate = editForm.location;
    }

    const trimmedRemarks = editForm.remarks.trim();
    const origRemarks = (editingMovement.remarks || editingMovement.entry_notes || '').trim();
    if (trimmedRemarks !== origRemarks) {
      updates.remarks = trimmedRemarks;
      updates.entry_notes = trimmedRemarks;
    }

    // Preserve original IN/OUT timestamps unless the Admin explicitly modified them
    if (editForm.entryTime && editForm.entryTime !== editForm.initialEntryTime) {
      const nextEntryIso = parseISTDateTimeLocalToISO(editForm.entryTime);
      if (nextEntryIso) updates.entry_time = nextEntryIso;
    }

    if (editForm.exitTime && editForm.exitTime !== editForm.initialExitTime) {
      const nextExitIso = parseISTDateTimeLocalToISO(editForm.exitTime);
      if (nextExitIso) {
        updates.exit_time = nextExitIso;
        updates.status = 'OUT';
        updates.is_active_inside = false;
      }
    }

    if (Object.keys(updates).length === 0) {
      setIsSavingEdit(false);
      editLockRef.current = false;
      setEditingMovement(null);
      return;
    }

    try {
      const res = await updateMovement(editingMovement.id, updates);
      if (res.success) {
        logAuditEvent({
          action: 'MOVEMENT_EDITED',
          target: norm,
          details: `Admin edited movement #${editingMovement.id}. Team: ${editForm.team}, Fields: ${Object.keys(updates).join(', ')}`
        });
        setEditingMovement(null);
        setDeleteSuccessMsg(`Movement record updated for ${norm}.`);
      } else {
        setEditError(res.error || 'Failed to update movement.');
      }
    } finally {
      setIsSavingEdit(false);
      editLockRef.current = false;
    }
  };

  // Handle Delete
  const handleDeleteConfirm = async () => {
    if (!deletingId || deleteLockRef.current) return;
    deleteLockRef.current = true;
    setIsDeletingSingle(true);
    setDeleteError(null);

    const mov = movementByIdMap.get(deletingId);
    const targetPlate = mov ? mov.plate_number : deletingId;

    try {
      const res = await deleteMovement(deletingId);
      if (res.success) {
        logAuditEvent({
          action: 'MOVEMENT_DELETED',
          target: targetPlate,
          details: `Admin permanently deleted movement record #${deletingId}.`,
          severity: 'danger'
        });
        setSelectedRowIds(prev => {
          if (!prev.has(deletingId)) return prev;
          const next = new Set(prev);
          next.delete(deletingId);
          return next;
        });
        setDeletingId(null);
        setDeleteSuccessMsg(`Movement record for ${targetPlate} moved to Recently Deleted.`);
        if (isRecentlyDeletedOpen && fetchDeletedMovements) {
          fetchDeletedMovements(activeLocationFilter);
        }
      } else {
        setDeleteError(res.error || 'Failed to delete record.');
      }
    } finally {
      setIsDeletingSingle(false);
      deleteLockRef.current = false;
    }
  };

  // Handle Clear Today's Data
  const handleClearTodayConfirm = async () => {
    if (clearDailyLockRef.current) return;
    clearDailyLockRef.current = true;
    setIsClearingDaily(true);
    try {
      const res = await clearDailyData();
      if (res.success) {
        logAuditEvent({
          action: 'CLEAR_TODAY_EXECUTED',
          target: `Today (${todayIST})`,
          details: `Admin cleared today's gate entries strictly after 12:00 AM IST. Yesterday and earlier historical records preserved.`,
          severity: 'warning'
        });
        setSelectedRowIds(new Set());
        setIsClearDailyModalOpen(false);
        setDeleteSuccessMsg(`Cleared ${res.count ?? 0} records from today (${todayIST}).`);
      } else {
        alert(res.error || 'Failed to clear daily data.');
      }
    } finally {
      setIsClearingDaily(false);
      clearDailyLockRef.current = false;
    }
  };

  // Handle Master Reset All
  const handleResetAllConfirm = async () => {
    if (resetAllLockRef.current) return;
    if (resetConfirmationText !== 'DELETE ALL') {
      alert('Confirmation phrase does not match. Please type DELETE ALL.');
      return;
    }
    resetAllLockRef.current = true;
    setIsResettingAll(true);
    try {
      const res = await resetAllRecords();
      if (res.success) {
        logAuditEvent({
          action: 'MASTER_RESET_EXECUTED',
          target: 'Database',
          details: 'Admin performed Master Reset. All movements wiped permanently.',
          severity: 'danger'
        });
        setSelectedRowIds(new Set());
        setIsResetAllModalOpen(false);
        setResetConfirmationText('');
        setDeleteSuccessMsg('All movement records wiped. Undo snapshot saved.');
      } else {
        alert(res.error || 'Failed to reset all records.');
      }
    } finally {
      setIsResettingAll(false);
      resetAllLockRef.current = false;
    }
  };

  // Handle Undo Restore of Cleared/Reset Data
  const handleUndoRestore = async () => {
    if (!restoreMovements || !undoSnapshot) return;
    setIsRestoringUndo(true);
    const count = undoSnapshot.count || (undoSnapshot.records ? undoSnapshot.records.length : 0);
    const actionLabel = undoSnapshot.action === 'CLEAR_TODAY' ? "Today's cleared data" : "Master Reset data";
    try {
      const res = await restoreMovements();
      if (res.success) {
        logAuditEvent({
          action: 'UNDO_RESTORE_EXECUTED',
          target: undoSnapshot.label || 'Movements Database',
          details: `Admin restored ${res.count || count} records using Undo recovery for ${actionLabel}.`,
          severity: 'info'
        });
        setUndoSuccessMsg(`✓ Successfully restored ${res.count || count} records! Data recovered.`);
        setTimeout(() => setUndoSuccessMsg(null), 8000);
      } else {
        alert(res.error || 'Failed to restore movements.');
      }
    } catch (err) {
      alert(`Error during restore: ${err.message}`);
    } finally {
      setIsRestoringUndo(false);
    }
  };

  return (
    <div className="space-y-5 animate-fadeIn">
      
      {/* ── TOP ACTION BAR ── */}
      <div className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
            <span>Gate Movements & Live Operations</span>
            <span className="text-xs font-mono font-bold bg-[#6555D9]/12 text-[#6555D9] dark:text-[#A599FF] px-2.5 py-0.5 rounded-full border border-[#6555D9]/25">
              {filteredMovements.length} Records
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isDeleteOnlyTempAdmin
              ? 'Delete vehicle records, edit Vehicle Number / Duty Team, and move Permit-Pending Site A–E vehicles to Site UNIQUE.'
              : 'Real-time movement monitoring, quick checkout, manual override, gate pass generation, and record management.'}
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          {/* Manual Entry Button */}
          {!isDeleteOnlyTempAdmin && (
            <button
              type="button"
              onClick={() => {
                const siteDefTeam = resolveDefaultTeamForSite(orderedTeams, defaultManualLoc)?.name || (defaultManualLoc === 'Site B' ? 'Team 2' : (defaultManualLoc === 'Site C' ? 'Team 3' : (defaultManualLoc === 'Site D' ? 'Team 4' : 'Team 1')));
                setManualInError(null);
                setManualInForm({ plateNumber: '', team: siteDefTeam, location: defaultManualLoc, remarks: '', entryTime: '' });
                setIsManualInModalOpen(true);
              }}
              className="flex items-center space-x-1.5 px-3 py-2 bg-[#F07835] hover:bg-[#DC6624] text-white rounded-xl font-bold text-xs shadow-sm shadow-[#F07835]/20 transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Manual IN</span>
            </button>
          )}

          {/* Delete Selected (All) Button */}
          {selectedRowIds.size > 0 && (
            <button
              type="button"
              onClick={() => setIsDeleteSelectedModalOpen(true)}
              className="flex items-center space-x-1.5 px-3 py-2 bg-[#E34B3F] hover:bg-[#C93B30] text-white rounded-xl font-bold text-xs shadow-sm transition cursor-pointer animate-in fade-in"
              title={`Delete all ${selectedRowIds.size} selected movements`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete All Selected ({selectedRowIds.size})</span>
            </button>
          )}

          {!isDeleteOnlyTempAdmin && (
            <>
              {/* Export CSV Button */}
              <button
                type="button"
                onClick={() => exportMovementsToCSV(selectedRowIds.size > 0 ? selectedMovements : filteredMovements)}
                className="flex items-center space-x-1.5 px-3 py-2 bg-[#3478E5]/10 hover:bg-[#3478E5]/20 text-[#235FC2] dark:text-[#7AB0FF] rounded-xl font-bold text-xs border border-[#3478E5]/30 transition cursor-pointer"
                title={selectedRowIds.size > 0 ? `Export ${selectedRowIds.size} selected records` : 'Export all filtered movements'}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{selectedRowIds.size > 0 ? `Export Selected (${selectedRowIds.size})` : 'Export CSV'}</span>
              </button>

              {/* Recently Deleted (Last 10) Toggle Button */}
              <button
                type="button"
                onClick={() => setIsRecentlyDeletedOpen(prev => !prev)}
                className={`flex items-center space-x-1.5 px-3 py-2 rounded-xl font-bold text-xs border transition cursor-pointer ${
                  isRecentlyDeletedOpen
                    ? 'bg-[#6555D9] text-white border-[#6555D9] shadow-sm'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#24324D]'
                }`}
                title="View & restore last 10 deleted movement records"
              >
                <History className="w-3.5 h-3.5" />
                <span>Recently Deleted</span>
                {deletedMovements.length > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                    isRecentlyDeletedOpen ? 'bg-black/20 text-white' : 'bg-[#E34B3F]/15 text-[#E34B3F] dark:text-[#FF786E]'
                  }`}>
                    {deletedMovements.length}
                  </span>
                )}
              </button>

              {/* Clear Today's Data Button */}
              <button
                type="button"
                onClick={() => setIsClearDailyModalOpen(true)}
                className="flex items-center space-x-1.5 px-3 py-2 bg-[#D7A52E]/12 hover:bg-[#D7A52E]/22 text-[#A87D16] dark:text-[#F4CB62] rounded-xl font-bold text-xs border border-[#D7A52E]/35 transition cursor-pointer"
                title="Clear only records created today after 12:00 AM IST"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#D7A52E]" />
                <span>Clear Today's Data</span>
              </button>

              {/* Reset All Button */}
              <button
                type="button"
                onClick={() => setIsResetAllModalOpen(true)}
                className="flex items-center space-x-1.5 px-3 py-2 bg-[#E34B3F]/12 hover:bg-[#E34B3F]/22 text-[#C93B30] dark:text-[#FF786E] rounded-xl font-bold text-xs border border-[#E34B3F]/35 transition cursor-pointer"
                title="Permanently delete all records in the database"
              >
                <Trash2 className="w-3.5 h-3.5 text-[#E34B3F]" />
                <span>Reset All</span>
              </button>

              {/* Undo Button (When undo snapshot is available) */}
              {undoSnapshot && undoSnapshot.records?.length > 0 && (
                <button
                  type="button"
                  onClick={handleUndoRestore}
                  disabled={isRestoringUndo}
                  className="flex items-center space-x-1.5 px-3 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl font-black text-xs shadow-md transition cursor-pointer ring-2 ring-emerald-400/50 animate-pulse"
                  title={`Undo and restore ${undoSnapshot.count} records`}
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${isRestoringUndo ? 'animate-spin' : ''}`} />
                  <span>{isRestoringUndo ? 'Restoring...' : `Undo (${undoSnapshot.count})`}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* ── UNDO RECOVERY BANNER (Active after Clear Today or Reset All) ── */}
      {undoSnapshot && undoSnapshot.records?.length > 0 && (
        <div className="bg-gradient-to-r from-amber-50 via-amber-100/50 to-amber-50 dark:from-amber-950/60 dark:via-amber-900/40 dark:to-amber-950/60 border-2 border-amber-400 dark:border-amber-600 rounded-2xl p-4 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5 stroke-[2.5]" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-xs font-black uppercase tracking-wider text-amber-900 dark:text-amber-200">
                  {undoSnapshot.action === 'CLEAR_TODAY' ? "Today's Data Was Cleared" : "Master Database Reset Was Executed"}
                </span>
                <span className="text-[10px] font-mono font-bold bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-200 px-2 py-0.5 rounded-full border border-amber-300 dark:border-amber-700">
                  {undoSnapshot.count} records saved in snapshot
                </span>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                Accidentally clicked? You can undo this action and recover all <strong>{undoSnapshot.count}</strong> records immediately.
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0 self-end sm:self-auto">
            <button
              type="button"
              onClick={handleUndoRestore}
              disabled={isRestoringUndo}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black shadow-md transition flex items-center space-x-1.5 cursor-pointer active:scale-95"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isRestoringUndo ? 'animate-spin' : ''}`} />
              <span>{isRestoringUndo ? 'Restoring...' : `Undo & Restore Data (${undoSnapshot.count})`}</span>
            </button>
            {dismissUndoSnapshot && (
              <button
                type="button"
                onClick={dismissUndoSnapshot}
                className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-amber-200/50 dark:hover:bg-amber-900/50 transition cursor-pointer"
                title="Dismiss undo banner"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── UNDO SUCCESS CONFIRMATION ── */}
      {undoSuccessMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 rounded-2xl p-3.5 shadow-sm flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200 font-bold animate-in fade-in">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{undoSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setUndoSuccessMsg(null)}
            className="p-1 text-emerald-600 hover:text-emerald-800 dark:hover:text-emerald-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ── DELETE SUCCESS CONFIRMATION ── */}
      {deleteSuccessMsg && (
        <div
          role="status"
          aria-live="polite"
          className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 rounded-2xl p-3.5 shadow-sm flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200 font-bold animate-in fade-in"
        >
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{deleteSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setDeleteSuccessMsg(null)}
            className="p-1 text-emerald-600 hover:text-emerald-800 dark:hover:text-emerald-100 cursor-pointer"
            title="Dismiss confirmation"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ── ADVANCED SEARCH & MULTI-FILTER TOOLBAR ── */}
      <div className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-4 shadow-xs space-y-3">
        
        {/* Row 1: Search & Date Presets */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 sm:max-w-xl">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6555D9]/70 dark:text-[#A599FF] pointer-events-none" />
            <input
              type="text"
              placeholder="Search by vehicle plate number, remarks, or load..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D] text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#6555D9]/40 focus:border-[#6555D9]"
            />
          </div>

          <div className="flex items-center space-x-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => { setDateFilterMode('ALL'); setCurrentPage(1); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                dateFilterMode === 'ALL'
                  ? 'bg-[#6555D9] text-white shadow-sm shadow-[#6555D9]/25'
                  : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#24324D]'
              }`}
            >
              All Dates
            </button>
            <button
              type="button"
              onClick={() => { setDateFilterMode('TODAY'); setCurrentPage(1); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                dateFilterMode === 'TODAY'
                  ? 'bg-[#6555D9] text-white shadow-sm shadow-[#6555D9]/25'
                  : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#24324D]'
              }`}
            >
              Today
            </button>
            <div className="flex items-center bg-slate-100 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D] rounded-xl px-2 py-1">
              <Calendar className="w-3.5 h-3.5 text-[#3478E5] mr-1" />
              <input
                type="date"
                value={customDate}
                onChange={(e) => {
                  setCustomDate(e.target.value);
                  setDateFilterMode('CUSTOM');
                  setCurrentPage(1);
                }}
                className="bg-transparent text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Row 2: Status Checkboxes with "Select All" & Team Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-100 dark:border-[#24324D] text-xs">
          {/* Status Checkbox Filter Group with "Select All" */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className="text-[10px] uppercase font-bold text-slate-400 mr-0.5 flex items-center space-x-1">
              <Filter className="w-3 h-3 text-[#6555D9]" />
              <span>Status Filter:</span>
            </span>

            {/* Select All Checkbox in Movement Filter Option */}
            <label className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg border font-bold text-[11px] cursor-pointer transition select-none ${
              isSelectAll
                ? 'bg-[#6555D9] text-white border-[#6555D9] font-black shadow-xs ring-2 ring-[#6555D9]/25'
                : 'bg-slate-100 dark:bg-[#1B2640] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#24324D] hover:border-[#6555D9]'
            }`}>
              <input
                type="checkbox"
                checked={isSelectAll}
                onChange={handleToggleSelectAll}
                className="w-3.5 h-3.5 rounded text-[#6555D9] border-slate-300 dark:border-[#24324D] focus:ring-[#6555D9] cursor-pointer accent-[#6555D9]"
              />
              <span>Select All</span>
            </label>

            {/* Individual Status Filter Checkboxes (plus dedicated Recent OUT mode) */}
            {STATUS_OPTIONS.map(s => {
              const isRecentPill = s.id === 'RECENT_OUT';
              const isPermitPendingPill = s.id === 'PERMIT_PENDING';
              const isExclusivePill = isRecentPill || isPermitPendingPill;
              const isChecked = isRecentPill
                ? isRecentOutActive
                : isPermitPendingPill
                ? isPermitPendingFilterActive
                : !isRecentOutActive && !isPermitPendingFilterActive && (isSelectAll || selectedStatuses.includes(s.id));
              const prismStatusStyles = {
                INSIDE: 'bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border-[#12A89A]/40 accent-[#12A89A]',
                PERMIT_PENDING: 'bg-[#6F4E37] text-white border-[#6F4E37] ring-2 ring-[#6F4E37]/25 accent-[#6F4E37]',
                COMPLETED: 'bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border-[#35A66F]/40 accent-[#35A66F]',
                RECENT_OUT: 'bg-[#3478E5] text-white border-[#3478E5] ring-2 ring-[#3478E5]/25 accent-[#3478E5]',
                MULTI: 'bg-[#E65372]/15 text-[#C23654] dark:text-[#FF85A0] border-[#E65372]/40 accent-[#E65372]',
                LONG_STAY: 'bg-[#E34B3F]/15 text-[#C93B30] dark:text-[#FF786E] border-[#E34B3F]/40 accent-[#E34B3F]'
              };
              return (
                <label
                  key={s.id}
                  className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg border font-bold text-[11px] cursor-pointer transition select-none ${
                    isChecked && (!isSelectAll || isExclusivePill)
                      ? prismStatusStyles[s.id] || 'bg-[#6555D9]/15 text-[#6555D9] border-[#6555D9]/40'
                      : isChecked && isSelectAll
                      ? 'bg-slate-100 dark:bg-[#1B2640] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#24324D] hover:border-[#6555D9]'
                      : 'bg-white dark:bg-[#0F172A] text-slate-400 dark:text-slate-500 border-slate-200 dark:border-[#24324D] hover:border-slate-300 opacity-75'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => handleToggleStatus(s.id)}
                    className={`w-3.5 h-3.5 rounded border-slate-300 dark:border-[#24324D] cursor-pointer ${
                      isRecentPill
                        ? 'text-[#3478E5] focus:ring-[#3478E5] accent-[#3478E5]'
                        : isPermitPendingPill
                        ? 'text-[#6F4E37] focus:ring-[#6F4E37] accent-[#6F4E37]'
                        : 'text-[#6555D9] focus:ring-[#6555D9] accent-[#6555D9]'
                    }`}
                  />
                  <span>{s.label}</span>
                </label>
              );
            })}
          </div>

          {/* Team Filter Dropdown */}
          <div className="flex items-center space-x-1.5">
            <span className="text-[10px] uppercase font-bold text-slate-400">Duty Team:</span>
            <CustomSelect
              value={teamFilter}
              onChange={(e) => { setTeamFilter(e.target.value); setCurrentPage(1); }}
              className="pl-2.5 pr-2 py-1 rounded-lg border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-xs font-bold text-slate-700 dark:text-slate-200"
              iconClassName="w-3.5 h-3.5 text-slate-400 dark:text-slate-400"
            >
              <option value="ALL">All Teams</option>
              {orderedTeams.map(t => (
                <option key={t.id} value={t.name}>{t.name}</option>
              ))}
            </CustomSelect>
          </div>
        </div>

      </div>

      {/* Selected Rows Bulk Action Banner with Delete All Option */}
      {selectedRowIds.size > 0 && (
        <div className="bg-[#6555D9]/10 dark:bg-[#6555D9]/18 border border-[#6555D9]/35 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs animate-in fade-in duration-150 shadow-xs">
          <div className="flex items-center space-x-2 flex-wrap">
            <CheckCircle2 className="w-4 h-4 text-[#6555D9] dark:text-[#A599FF] shrink-0" />
            <span className="font-bold text-slate-900 dark:text-white">
              {selectedRowIds.size} of {filteredMovements.length} movements selected
            </span>
            {selectedRowIds.size < filteredMovements.length && (
              <button
                type="button"
                onClick={handleSelectAllAcrossPages}
                className="ml-1 text-[#3478E5] dark:text-[#7AB0FF] hover:underline font-bold text-xs cursor-pointer"
              >
                (Select all {filteredMovements.length} across all pages)
              </button>
            )}
          </div>
          <div className="flex items-center space-x-2">
            {/* Delete All Option */}
            <button
              type="button"
              onClick={() => setIsDeleteSelectedModalOpen(true)}
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-[#E34B3F] hover:bg-[#C93B30] text-white rounded-lg font-bold text-xs shadow-xs transition cursor-pointer"
              title={`Delete all ${selectedRowIds.size} selected movements`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete All Selected ({selectedRowIds.size})</span>
            </button>

            {/* Export CSV Option */}
            <button
              type="button"
              onClick={() => exportMovementsToCSV(selectedMovements, `FleetGate_Selected_Movements_${selectedRowIds.size}`)}
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-[#3478E5] hover:bg-[#2968CC] text-white rounded-lg font-bold text-xs shadow-xs transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Selected ({selectedRowIds.size}) CSV</span>
            </button>

            {/* Deselect All */}
            <button
              type="button"
              onClick={() => setSelectedRowIds(new Set())}
              className="text-[#6555D9] dark:text-[#A599FF] hover:underline font-bold text-xs px-1 cursor-pointer"
            >
              Deselect All
            </button>
          </div>
        </div>
      )}

      {/* ── MOVEMENTS TABLE ── */}
      <div className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-gradient-to-r from-[#6555D9] to-[#3478E5] text-white font-bold uppercase text-[11px] tracking-wider">
              <tr>
                <th className="py-3 px-3 w-10 text-center">
                  <input
                    ref={selectAllCheckboxRef}
                    type="checkbox"
                    title="Select All visible rows"
                    checked={isAllRowsSelected}
                    onChange={handleToggleSelectAllRows}
                    className="w-4 h-4 rounded text-[#6555D9] border-white/40 focus:ring-white cursor-pointer accent-white"
                  />
                </th>
                <th className="py-3 px-2 w-12 text-center">S.No</th>
                <th className="py-3 px-4">Vehicle Plate</th>
                <th className="py-3 px-4">Duty Team</th>
                <th className="py-3 px-4">Trip #</th>
                <th className="py-3 px-4">IN Time</th>
                <th className="py-3 px-4">OUT Time</th>
                <th className="py-3 px-4">Dwell</th>
                <th className="py-3 px-4">Yard Status</th>
                <th className="py-3 px-4">Remarks</th>
                <th className="py-3 px-4 text-right">Admin Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#24324D]/70 font-medium">
              {paginatedMovements.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400 text-xs">
                    No movement records matching selected filters.
                  </td>
                </tr>
              ) : (
                paginatedMovements.map((mov, idx) => (
                  <MovementTableRow
                    key={mov.id}
                    mov={mov}
                    serialNumber={filteredMovements.length - ((currentPage - 1) * pageSize + idx)}
                    tripNumber={getMovementTripNumber ? getMovementTripNumber(mov) : undefined}
                    isRowSelected={selectedRowIds.has(mov.id)}
                    isDeleteOnlyTempAdmin={isDeleteOnlyTempAdmin}
                    teams={orderedTeams}
                    assignMovementTeam={assignMovementTeam}
                    isEditingTeamRow={editingTeamRowId === mov.id}
                    draftRowTeam={editingTeamRowId === mov.id ? draftRowTeam : ''}
                    isSavingTeam={savingTeamRowId === mov.id}
                    isCheckingOut={checkingOutId === mov.id}
                    onToggleRow={handleToggleRow}
                    onSelectVehicleHistory={onSelectVehicleHistory}
                    onStartEditTeam={handleStartEditTeam}
                    onDraftRowTeamChange={setDraftRowTeam}
                    onSaveTeamRow={handleSaveTeamRow}
                    onCancelEditTeam={handleCancelEditTeam}
                    onQuickCheckout={handleQuickCheckout}
                    onRequestRevertOut={handleRequestRevertOut}
                    onRequestRevokePermit={handleRequestRevokePermit}
                    onRequestMoveToUnique={handleRequestMoveToUnique}
                    onOpenGatePass={onOpenGatePass}
                    onStartEditMovement={handleStartEditMovement}
                    onStartTempAdminEdit={(mov) => setTempAdminEditMov(mov)}
                    onRequestDelete={handleRequestDelete}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Toolbar */}
        <div className="p-3.5 bg-slate-50 dark:bg-[#0F172A] border-t border-slate-200 dark:border-[#24324D] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div>
            Showing {(currentPage - 1) * pageSize + 1} to {Math.min(currentPage * pageSize, filteredMovements.length)} of {filteredMovements.length} records
          </div>

          <div className="flex items-center space-x-3 self-end sm:self-auto">
            <div className="flex items-center space-x-1.5">
              <span>Per page:</span>
              <CustomSelect
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
                className="pl-2.5 pr-2 py-1 rounded-lg border border-slate-200 dark:border-[#24324D] bg-white dark:bg-[#1B2640] text-slate-800 dark:text-slate-200 font-bold text-xs"
                iconClassName="w-3.5 h-3.5 text-slate-400 dark:text-slate-400"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </CustomSelect>
            </div>

            <div className="flex items-center space-x-1">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] hover:bg-slate-100 dark:hover:bg-[#1B2640] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono font-bold px-2.5 py-1 rounded-lg bg-[#6555D9]/15 text-[#6555D9] dark:text-[#A599FF]">
                {currentPage} / {totalPages}
              </span>
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] hover:bg-slate-100 dark:hover:bg-[#1B2640] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

      </div>

      {/* ── RECENTLY DELETED – LAST 10 RECORDS (ADMIN RECOVERY SECTION) ── */}
      {isRecentlyDeletedOpen && (
        <div className="bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900/60 rounded-2xl overflow-hidden shadow-xs animate-in fade-in">
          <div className="p-4 bg-indigo-50/70 dark:bg-indigo-950/30 border-b border-indigo-200/70 dark:border-indigo-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center space-x-2">
                <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Recently Deleted Records</span>
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                  {deletedMovements.length}
                </span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Recover accidentally deleted records with original identity, timestamps, site, duty team, and remarks preserved. Does not affect historical archives.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <div className="flex items-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-1 text-xs">
                <Calendar className="w-3.5 h-3.5 text-indigo-500 mr-1.5 shrink-0" />
                <input
                  type="date"
                  value={deletedEntryDateFilter}
                  onChange={(e) => setDeletedEntryDateFilter(e.target.value)}
                  className="bg-transparent font-semibold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                  title="Filter deleted records by original Entry Date (IST)"
                />
                {deletedEntryDateFilter && (
                  <button
                    type="button"
                    onClick={() => setDeletedEntryDateFilter('')}
                    className="ml-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    title="Clear Entry Date filter"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  fetchDeletedMovements?.(activeLocationFilter, {
                    limit: deletedEntryDateFilter ? 200 : 50,
                    entryDate: deletedEntryDateFilter || undefined
                  })
                }
                disabled={isLoadingDeleted}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer inline-flex items-center space-x-1"
              >
                <RotateCcw className={`w-3 h-3 ${isLoadingDeleted ? 'animate-spin' : ''}`} />
                <span>{isLoadingDeleted ? 'Refreshing...' : 'Refresh'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsRecentlyDeletedOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-white/60 dark:hover:bg-slate-800 transition cursor-pointer"
                title="Close Recently Deleted panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/95 dark:bg-slate-950/95 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-2.5 w-12 text-center">S.No</th>
                  <th className="py-3 px-3">Lorry Number</th>
                  <th className="py-3 px-3">Original IN</th>
                  <th className="py-3 px-3">Original OUT</th>
                  <th className="py-3 px-3">Site</th>
                  <th className="py-3 px-3">Duty Team</th>
                  <th className="py-3 px-3">Remarks</th>
                  <th className="py-3 px-3">Deleted At</th>
                  <th className="py-3 px-3">Deleted By</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#24324D]/70 font-medium">
                {isLoadingDeleted && deletedMovements.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-400 text-xs">
                      Loading recently deleted movement records...
                    </td>
                  </tr>
                ) : deletedMovements.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-400 text-xs">
                      No recently deleted movement records found{activeLocationFilter !== 'ALL' ? ` for ${activeLocationFilter}` : ''}.
                    </td>
                  </tr>
                ) : (
                  deletedMovements.map((rec, idx) => (
                    <tr key={rec.original_id || rec.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                      <td className="py-3 px-2.5 text-center font-mono font-bold text-slate-500 dark:text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {rec.plate_number}
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap font-mono">
                        {rec.entry_time ? format(new Date(rec.entry_time), 'dd MMM, hh:mm a') : '-'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap font-mono">
                        {rec.exit_time ? (
                          <span className="text-slate-600 dark:text-slate-300">{format(new Date(rec.exit_time), 'dd MMM, hh:mm a')}</span>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400 font-bold">Open IN / Pending</span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                          {rec.location || 'Site A'}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {rec.team_name || rec.team || 'Team 1'}
                      </td>
                      <td className="py-3 px-3 text-slate-500 max-w-[180px] truncate">
                        {rec.remarks || '-'}
                      </td>
                      <td className="py-3 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap font-mono">
                        {rec.deleted_at ? format(new Date(rec.deleted_at), 'dd MMM, hh:mm a') : '-'}
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300 max-w-[160px] truncate">
                        {rec.deleted_by || rec.deleted_by_email || 'Admin'}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setRestoreDeletedError(null);
                              setRestoringDeletedRecord(rec);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black transition cursor-pointer inline-flex items-center space-x-1"
                            title="Restore record back into database"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPurgeDeletedError(null);
                              setPurgingDeletedRecord(rec);
                            }}
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition cursor-pointer"
                            title="Permanently Delete (Cannot be recovered)"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── MANUAL IN MODAL ── */}
      {isManualInModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-black flex items-center space-x-2">
                <Plus className="w-4 h-4 text-emerald-500" />
                <span>Admin Manual Gate IN Entry</span>
              </h3>
              <button onClick={() => setIsManualInModalOpen(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            {manualInError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-900 text-xs font-bold text-rose-700 dark:text-rose-300">
                {manualInError}
              </div>
            )}

            <form onSubmit={handleManualInSubmit} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Vehicle Plate Number
                </label>
                <input
                  type="text"
                  placeholder="e.g. TN 20 BV 4231 or AP 21 BV 1234"
                  value={manualInForm.plateNumber}
                  onChange={(e) =>
                    applyCursorSafePlateInput(e, (val) =>
                      setManualInForm(prev => ({ ...prev, plateNumber: val }))
                    , normalizeStrictPlateTyping)
                  }
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Duty Team Assignment
                  </label>
                  <CustomSelect
                    value={manualInForm.team}
                    onChange={(e) => setManualInForm({ ...manualInForm, team: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                  >
                    {orderedTeams.filter(t => t.is_active).map(t => (
                      <option key={t.id} value={t.name}>{t.name} ({t.members || 'Active'})</option>
                    ))}
                  </CustomSelect>
                </div>

                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Gate Location
                  </label>
                  <CustomSelect
                    value={manualInForm.location || defaultManualLoc}
                    onChange={(e) => {
                      const nextLoc = e.target.value;
                      const nextTeam = resolveDefaultTeamForSite(orderedTeams, nextLoc)?.name || (nextLoc === 'Site B' ? 'Team 2' : (nextLoc === 'Site C' ? 'Team 3' : (nextLoc === 'Site D' ? 'Team 4' : 'Team 1')));
                      setManualInForm({ ...manualInForm, location: nextLoc, team: nextTeam });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                  >
                    {(siteLocations && siteLocations.length > 0 ? siteLocations : ALL_SITES).map(loc => (
                      <option key={loc} value={loc}>{loc}</option>
                    ))}
                  </CustomSelect>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Custom Entry Date & Time (Optional - defaults to Now)
                </label>
                <input
                  type="datetime-local"
                  value={manualInForm.entryTime}
                  onChange={(e) => setManualInForm({ ...manualInForm, entryTime: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Remarks / Load Purpose
                </label>
                <input
                  type="text"
                  placeholder="e.g. Unloading sand / Material transit"
                  value={manualInForm.remarks}
                  onChange={(e) => setManualInForm({ ...manualInForm, remarks: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsManualInModalOpen(false)}
                  disabled={isSubmittingManualIn}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingManualIn}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-400 disabled:cursor-not-allowed text-white font-black rounded-xl transition cursor-pointer flex items-center space-x-1.5"
                >
                  {isSubmittingManualIn ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Recording...</span>
                    </>
                  ) : (
                    <span>Record Entry</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── EDIT MOVEMENT MODAL ── */}
      {editingMovement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-black flex items-center space-x-2">
                <Edit3 className="w-4 h-4 text-amber-500" />
                <span>Edit Movement Record</span>
              </h3>
              <button onClick={() => setEditingMovement(null)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-900 text-xs font-bold text-rose-700 dark:text-rose-300">
                {editError}
              </div>
            )}

            <form onSubmit={handleEditSubmit} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Vehicle Plate</label>
                <div className={`flex items-stretch rounded-xl border-2 overflow-hidden bg-white dark:bg-slate-800 ${
                  isValidLorryNumber(formatStrictLorryNumber(editForm.plateNumber, editStateCode), activeStateCodes)
                    ? 'border-emerald-500'
                    : 'border-slate-300 dark:border-slate-700 focus-within:border-[#6555D9]'
                }`}>
                  <div className="relative flex items-center gap-1 bg-slate-100 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-700 px-3 shrink-0 cursor-pointer select-none">
                    <span className="text-xs font-mono font-black text-[#6555D9] dark:text-[#A599FF]">{editStateCode}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-[#6555D9] pointer-events-none" />
                    <select
                      value={editStateCode}
                      onChange={(e) => {
                        const st = e.target.value;
                        setEditStateCode(st);
                        setEditForm(prev => ({ ...prev, plateNumber: replaceStateInPlate(prev.plateNumber || '', st) }));
                      }}
                      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                      aria-label="Admin Edit State Code"
                    >
                      {activeStates.map(s => (
                        <option key={s.code} value={s.code}>{s.code} - {s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="relative flex-1 min-w-0 flex items-center">
                    <input
                      type="text"
                      value={editForm.plateNumber}
                      onChange={(e) =>
                        applyCursorSafePlateInput(e, (val) => {
                          const m = val.match(/^([A-Z]{2})(?:\s|$)/);
                          if (m && m[1] !== editStateCode && activeStates.some(s => s.code === m[1])) {
                            setEditStateCode(m[1]);
                          }
                          setEditForm(prev => ({ ...prev, plateNumber: val }));
                        }, (txt) => normalizeStrictPlateTyping(txt, { defaultState: editStateCode }))
                      }
                      onBlur={() => {
                        const clean = formatStrictLorryNumber(editForm.plateNumber, editStateCode);
                        if (isValidLorryNumber(clean, activeStateCodes)) {
                          setEditForm(prev => ({ ...prev, plateNumber: clean }));
                        }
                      }}
                      placeholder={`${editStateCode} 18 BT 8595`}
                      className="w-full min-w-0 bg-transparent pl-3 pr-9 py-2.5 font-mono font-bold text-sm focus:outline-none"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setIsEditQrOpen(true)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-[#6555D9] cursor-pointer"
                      title="Scan Vehicle QR Code"
                      aria-label="Scan Vehicle QR Code in Admin Edit"
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#6555D9]" />
                    <span>Destination Site</span>
                  </label>
                  <CustomSelect
                    value={editForm.location}
                    onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  >
                    {siteLocations.map(loc => (
                      <option key={loc} value={loc}>
                        {loc === 'UNIQUE' || loc === 'Site UNIQUE' ? 'UNIQUE (Priority Authorization)' : loc}
                      </option>
                    ))}
                  </CustomSelect>
                </div>

                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Duty Team</label>
                  <CustomSelect
                    value={editForm.team}
                    onChange={(e) => setEditForm({ ...editForm, team: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                  >
                    {!orderedTeams.some(t => t.name === editForm.team) && (
                      <option value={editForm.team}>{editForm.team}</option>
                    )}
                    {orderedTeams.map(t => (
                      <option key={t.id} value={t.name} disabled={t.is_active === false && t.name !== editForm.team}>
                        {t.name}{t.is_active === false && t.name !== editForm.team ? ' (Disabled)' : ''}
                      </option>
                    ))}
                  </CustomSelect>
                </div>
              </div>
              {editForm.location !== editForm.initialLocation && (
                <p className="text-[11px] font-semibold text-[#6F4E37] dark:text-[#DEC2AC]">
                  {editForm.location === 'UNIQUE' || editForm.location === 'Site UNIQUE'
                    ? 'Switching to UNIQUE assigns Priority Authorization on the same Movement ID (preserving timestamps).'
                    : `Updating site to ${editForm.location} on the same Movement ID without creating duplicate records or altering timestamps.`}
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">IN Time</label>
                  <input
                    type="datetime-local"
                    value={editForm.entryTime}
                    onChange={(e) => setEditForm({ ...editForm, entryTime: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium text-[11px]"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">OUT Time</label>
                  <input
                    type="datetime-local"
                    value={editForm.exitTime}
                    onChange={(e) => setEditForm({ ...editForm, exitTime: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium text-[11px]"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Remarks</label>
                <input
                  type="text"
                  value={editForm.remarks}
                  onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingMovement(null)}
                  disabled={isSavingEdit}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-amber-300 disabled:cursor-not-allowed text-slate-950 font-black rounded-xl transition cursor-pointer flex items-center space-x-1.5"
                >
                  {isSavingEdit ? (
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

      {/* ── TEMP ADMIN LORRY NUMBER, DUTY TEAM & SITE EDIT MODAL ── */}
      <VehicleTeamEditModal
        movement={tempAdminEditMov}
        isOpen={Boolean(tempAdminEditMov)}
        onClose={() => setTempAdminEditMov(null)}
        title="Edit Lorry, Team & Site (Temp Admin)"
        subtitle="Correct Lorry Number, Duty Team, or Site (timestamps & Movement ID preserved)."
        onSaved={(updatedMov, meta) => {
          if (updatedMov) {
            const hasWarning = Array.isArray(meta?.warnings) && meta.warnings.length > 0;
            logAuditEvent({
              action: 'VEHICLE_TEAM_SITE_EDITED',
              target: updatedMov.plate_number,
              details: `Temp Admin edited movement #${updatedMov.id} (${updatedMov.location || 'Site A'} · ${updatedMov.team_name || updatedMov.team || 'Team 1'})`
            });
            setDeleteSuccessMsg(
              hasWarning
                ? `Updated ${updatedMov.plate_number} — ${meta.warnings[0]}`
                : `Updated ${updatedMov.plate_number} · ${updatedMov.location || 'Site A'} · ${updatedMov.team_name || updatedMov.team || 'Team 1'} (timestamps preserved).`
            );
          }
        }}
      />

      {isEditQrOpen && (
        <Suspense fallback={null}>
          <VehicleQrScannerModal
            isOpen={isEditQrOpen}
            onClose={() => setIsEditQrOpen(false)}
            onVehicleDetected={(plate) => {
              const clean = formatLorryNumber(plate) || String(plate || '').toUpperCase().trim();
              if (!clean) return;
              const st = extractStateFromPlate(clean, editStateCode);
              if (st && activeStates.some(s => s.code === st)) setEditStateCode(st);
              setEditForm(prev => ({ ...prev, plateNumber: clean }));
            }}
          />
        </Suspense>
      )}

      {/* ── BATCH DELETE ALL SELECTED CONFIRMATION MODAL ── */}
      {isDeleteSelectedModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto mb-4">
              {isDeletingSelected ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <Trash2 className="w-6 h-6" />
              )}
            </div>
            <h3 className="text-base font-black text-center">
              Delete All {selectedRowIds.size} Selected Movements?
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2 leading-relaxed">
              This action will permanently delete <strong className="text-rose-600 dark:text-rose-400 font-bold">{selectedRowIds.size} selected movement records</strong> from the database. This operation cannot be undone.
            </p>

            <div className="mt-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5 max-h-36 overflow-y-auto">
              <div className="font-bold text-slate-700 dark:text-slate-300">Selected Lorries Preview:</div>
              <div className="flex flex-wrap gap-1">
                {Array.from(selectedRowIds).slice(0, 15).map(id => {
                  const mov = movementByIdMap.get(id);
                  return (
                    <span key={id} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold">
                      {mov ? mov.plate_number : id}
                    </span>
                  );
                })}
                {selectedRowIds.size > 15 && (
                  <span className="text-[10px] text-slate-500 self-center font-bold">
                    +{selectedRowIds.size - 15} more
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                onClick={() => setIsDeleteSelectedModalOpen(false)}
                disabled={isDeletingSelected}
                className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBatchDeleteConfirm}
                disabled={isDeletingSelected}
                className="flex-1 py-2 bg-rose-600 hover:bg-rose-500 disabled:bg-rose-400 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-center space-x-1.5"
              >
                {isDeletingSelected ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirm Delete All ({selectedRowIds.size})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DELETE CONFIRMATION MODAL ── */}
      {deletingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto mb-4">
              {isDeletingSingle ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <Trash2 className="w-6 h-6" />
              )}
            </div>
            <h3 className="text-base font-black text-center">
              {isDeletingSingle ? 'Deleting Movement Record...' : 'Delete Movement Record?'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2">
              {isDeletingSingle
                ? 'Removing transit record permanently from the cloud database...'
                : 'This will permanently remove this gate transit record from the database.'}
            </p>
            {deleteError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300 text-center">
                {deleteError}
              </div>
            )}
            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                onClick={() => {
                  setDeletingId(null);
                  setDeleteError(null);
                }}
                disabled={isDeletingSingle}
                className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirm}
                disabled={isDeletingSingle}
                className="flex-1 py-2 bg-rose-600 hover:bg-rose-500 disabled:bg-rose-400 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-center space-x-1.5"
              >
                {isDeletingSingle ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CLEAR TODAY'S DATA CONFIRMATION MODAL ── */}
      {isClearDailyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center mx-auto mb-4">
              {isClearingDaily ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <RotateCcw className="w-6 h-6" />
              )}
            </div>
            <h3 className="text-base font-black text-center">Clear Today's Data Only?</h3>
            <div className="mt-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              <div className="font-bold">Strict 12:00 AM IST Rule Active:</div>
              <p>
                This action deletes <strong>only records created after 12:00 AM IST today ({todayIST})</strong>.
              </p>
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                ✓ Yesterday and all prior historical days are completely preserved.
              </p>
              <p className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold pt-1 border-t border-amber-200 dark:border-amber-800 flex items-center space-x-1">
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>Safety Guard: A recovery snapshot is saved so you can Undo and restore data immediately.</span>
              </p>
            </div>
            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                disabled={isClearingDaily}
                onClick={() => setIsClearDailyModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isClearingDaily}
                onClick={handleClearTodayConfirm}
                className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-amber-300 text-slate-950 rounded-xl text-xs font-black transition shadow-sm cursor-pointer inline-flex items-center justify-center space-x-1.5"
              >
                {isClearingDaily ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Clearing...</span>
                  </>
                ) : (
                  <span>Confirm Clear Today</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── RESET ALL RECORDS MODAL ── */}
      {isResetAllModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950 text-rose-600 flex items-center justify-center mx-auto mb-4">
              {isResettingAll ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <AlertTriangle className="w-6 h-6" />
              )}
            </div>
            <h3 className="text-base font-black text-center text-rose-600">MASTER DATABASE RESET</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2">
              CAUTION: This will wipe all movement records across all time.
            </p>
            <div className="mt-2.5 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-[11px] text-emerald-800 dark:text-emerald-300 font-semibold flex items-center space-x-1.5">
              <RotateCcw className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Safety Guard Active: A complete database recovery snapshot will be saved. You can click Undo to restore all data if needed.</span>
            </div>

            <div className="mt-4">
              <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1 text-center">
                Type <span className="font-mono text-rose-600">DELETE ALL</span> to confirm:
              </label>
              <input
                type="text"
                placeholder="DELETE ALL"
                value={resetConfirmationText}
                onChange={(e) => setResetConfirmationText(e.target.value)}
                disabled={isResettingAll}
                className="w-full px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-900 bg-white dark:bg-slate-800 font-mono font-black text-center text-rose-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                disabled={isResettingAll}
                onClick={() => { setIsResetAllModalOpen(false); setResetConfirmationText(''); }}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleResetAllConfirm}
                disabled={isResettingAll || resetConfirmationText !== 'DELETE ALL'}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white rounded-xl text-xs font-black transition shadow-sm cursor-pointer inline-flex items-center justify-center space-x-1.5"
              >
                {isResettingAll ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Wiping...</span>
                  </>
                ) : (
                  <span>Permanently Wipe All</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── REVOKE OUT CONFIRMATION MODAL (ADMIN ONLY) ── */}
      {revertingMovement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center mx-auto mb-3">
              {isRevertingOut ? <Loader2 className="w-6 h-6 animate-spin" /> : <RotateCcw className="w-6 h-6" />}
            </div>
            <h3 className="text-base font-black text-center">Revoke Completed OUT Record?</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2 leading-relaxed">
              This will mark <strong className="font-mono text-slate-900 dark:text-white">{revertingMovement.plate_number}</strong> as{' '}
              <strong className="text-emerald-600 dark:text-emerald-400">Currently Inside Yard / Pending OUT</strong> again using its original movement entry without creating a duplicate IN record. Original OUT details stay preserved in Audit Trail.
            </p>

            <div className="mt-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Vehicle Plate:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{revertingMovement.plate_number}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Site & Duty Team:</span>
                <span className="font-bold">{revertingMovement.location || 'Site A'} • {revertingMovement.team_name || revertingMovement.team || 'Team 1'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Original IN Time:</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                  {revertingMovement.entry_time ? format(new Date(revertingMovement.entry_time), 'dd MMM yyyy, hh:mm a') : '-'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Completed OUT Time:</span>
                <span className="font-mono text-sky-600 dark:text-sky-400 font-semibold">
                  {revertingMovement.exit_time ? format(new Date(revertingMovement.exit_time), 'dd MMM yyyy, hh:mm a') : '-'}
                </span>
              </div>
            </div>

            <div className="mt-3">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                Audit Reason (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Accidental OUT click by operator"
                value={revertReason}
                onChange={(e) => setRevertReason(e.target.value)}
                disabled={isRevertingOut}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            {revertError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                {revertError}
              </div>
            )}

            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                onClick={() => { setRevertingMovement(null); setRevertError(null); setRevertReason(''); }}
                disabled={isRevertingOut}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRevertOut}
                disabled={isRevertingOut}
                className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-xl text-xs font-black transition cursor-pointer inline-flex items-center justify-center space-x-1.5"
              >
                {isRevertingOut ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Reverting OUT...</span>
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

      {/* ── REVOKE PERMIT VERIFICATION CONFIRMATION MODAL (ADMIN ONLY) ── */}
      {revokingPermitMovement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto mb-3">
              {isRevokingPermit ? <Loader2 className="w-6 h-6 animate-spin" /> : <ShieldOff className="w-6 h-6" />}
            </div>
            <h3 className="text-base font-black text-center">Revoke Permit Verification?</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2 leading-relaxed">
              This will return <strong className="font-mono text-slate-900 dark:text-white">{revokingPermitMovement.plate_number}</strong> to{' '}
              <strong className="text-amber-600 dark:text-amber-400">Permit Pending State</strong>. Operations Staff OUT will be blocked until Permit Team verifies it again. Original verification details remain preserved in audit history.
            </p>

            <div className="mt-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Movement ID:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{String(revokingPermitMovement.id || '').slice(0, 14)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Site &amp; Duty Team:</span>
                <span className="font-bold">{revokingPermitMovement.location || 'Site A'} • {revokingPermitMovement.team_name || revokingPermitMovement.team || 'Team 1'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Verified By:</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {revokingPermitMovement.permit_verified_by || 'Permit Team'}
                </span>
              </div>
              {revokingPermitMovement.permit_verified_at && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Verified At:</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {formatMovementISTDisplay(revokingPermitMovement.permit_verified_at)}
                  </span>
                </div>
              )}
            </div>

            <div className="mt-3">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                Revocation Reason <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Incorrect vehicle / re-check permit documents"
                value={revokePermitReason}
                onChange={(e) => {
                  setRevokePermitReason(e.target.value);
                  if (revokePermitError) setRevokePermitError(null);
                }}
                disabled={isRevokingPermit}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/40"
              />
            </div>

            {revokePermitError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                {revokePermitError}
              </div>
            )}

            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                onClick={() => { setRevokingPermitMovement(null); setRevokePermitError(null); setRevokePermitReason(''); }}
                disabled={isRevokingPermit}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRevokePermit}
                disabled={isRevokingPermit || !revokePermitReason.trim()}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl text-xs font-black transition cursor-pointer inline-flex items-center justify-center space-x-1.5"
              >
                {isRevokingPermit ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Revoking...</span>
                  </>
                ) : (
                  <>
                    <ShieldOff className="w-3.5 h-3.5" />
                    <span>Confirm Revoke</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MOVE PERMIT-PENDING VEHICLE TO UNIQUE MODAL (ADMIN & TEMP ADMIN) ── */}
      {movingToUniqueMovement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-[#6F4E37]/40 dark:border-[#9B7256]/50 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-[#6F4E37] text-white flex items-center justify-center mx-auto mb-3 shadow-sm">
              {isMovingToUnique ? <Loader2 className="w-6 h-6 animate-spin" /> : <ArrowRightLeft className="w-6 h-6" />}
            </div>
            <h3 className="text-base font-black text-center">Move Vehicle to Site UNIQUE?</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2 leading-relaxed">
              This will move <strong className="font-mono text-slate-900 dark:text-white">{movingToUniqueMovement.plate_number}</strong> from{' '}
              <strong className="text-slate-800 dark:text-slate-200">{movingToUniqueMovement.location || 'Site A'}</strong> (Permit Pending) to{' '}
              <strong className="text-[#6F4E37] dark:text-[#DEC2AC]">UNIQUE (Priority Authorization)</strong> on the same Movement ID, preserving original timestamps, vehicle details, and audit history.
            </p>

            <div className="mt-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Movement ID:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{String(movingToUniqueMovement.id || '').slice(0, 14)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Original Site &amp; Permit:</span>
                <span className="font-bold text-amber-600 dark:text-amber-400">
                  {movingToUniqueMovement.location || 'Site A'} • Permit Pending
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Duty Team:</span>
                <span className="font-bold">{movingToUniqueMovement.team_name || movingToUniqueMovement.team || 'Team 1'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Original IN Time:</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                  {movingToUniqueMovement.entry_time ? formatMovementISTDisplay(movingToUniqueMovement.entry_time) : '-'}
                </span>
              </div>
              {movingToUniqueMovement.exit_time && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Original OUT Time:</span>
                  <span className="font-mono text-sky-600 dark:text-sky-400 font-semibold">
                    {formatMovementISTDisplay(movingToUniqueMovement.exit_time)}
                  </span>
                </div>
              )}
            </div>

            <div className="mt-3">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                Reason for Move to UNIQUE <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Vehicle arrived at gate without Site A permit clearance"
                value={moveUniqueReason}
                onChange={(e) => {
                  setMoveUniqueReason(e.target.value);
                  if (moveUniqueError) setMoveUniqueError(null);
                }}
                disabled={isMovingToUnique}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-[#6F4E37]/40"
              />
            </div>

            {moveUniqueError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                {moveUniqueError}
              </div>
            )}

            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                onClick={() => { setMovingToUniqueMovement(null); setMoveUniqueError(null); setMoveUniqueReason(''); }}
                disabled={isMovingToUnique}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmMoveToUnique}
                disabled={isMovingToUnique || !moveUniqueReason.trim()}
                className="flex-1 py-2.5 bg-[#6F4E37] hover:bg-[#5A3F2C] disabled:opacity-50 text-white rounded-xl text-xs font-black transition cursor-pointer inline-flex items-center justify-center space-x-1.5"
              >
                {isMovingToUnique ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Moving...</span>
                  </>
                ) : (
                  <>
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Confirm Move to UNIQUE</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── RESTORE RECENTLY DELETED CONFIRMATION MODAL ── */}
      {restoringDeletedRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 flex items-center justify-center mx-auto mb-3">
              {isRestoringDeleted ? <Loader2 className="w-6 h-6 animate-spin" /> : <RotateCcw className="w-6 h-6" />}
            </div>
            <h3 className="text-base font-black text-center">Restore Deleted Movement?</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2 leading-relaxed">
              This will restore <strong className="font-mono text-slate-900 dark:text-white">{restoringDeletedRecord.plate_number}</strong> with its original IN/OUT timestamps, site, duty team, and remarks back into the active database.
            </p>

            <div className="mt-4 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Original IN:</span>
                <span className="font-mono font-semibold">{restoringDeletedRecord.entry_time ? format(new Date(restoringDeletedRecord.entry_time), 'dd MMM yyyy, hh:mm a') : '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Original OUT:</span>
                <span className="font-mono font-semibold">
                  {restoringDeletedRecord.exit_time ? format(new Date(restoringDeletedRecord.exit_time), 'dd MMM yyyy, hh:mm a') : 'Open IN (Inside Yard)'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Site & Duty Team:</span>
                <span className="font-bold">{restoringDeletedRecord.location || 'Site A'} • {restoringDeletedRecord.team_name || restoringDeletedRecord.team || 'Team 1'}</span>
              </div>
            </div>

            {restoreDeletedError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                {restoreDeletedError}
              </div>
            )}

            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                onClick={() => { setRestoringDeletedRecord(null); setRestoreDeletedError(null); }}
                disabled={isRestoringDeleted}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRestoreDeleted}
                disabled={isRestoringDeleted}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-black transition cursor-pointer inline-flex items-center justify-center space-x-1.5"
              >
                {isRestoringDeleted ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Restoring...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Confirm Restore</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── PERMANENT DELETE ARCHIVED RECORD CONFIRMATION MODAL ── */}
      {purgingDeletedRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto mb-3">
              {isPurgingDeleted ? <Loader2 className="w-6 h-6 animate-spin" /> : <Trash2 className="w-6 h-6" />}
            </div>
            <h3 className="text-base font-black text-center text-rose-600">Permanently Purge Archived Record?</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2 leading-relaxed">
              Removing <strong className="font-mono text-slate-900 dark:text-white">{purgingDeletedRecord.plate_number}</strong> from Recently Deleted is irreversible and{' '}
              <strong className="text-rose-600 dark:text-rose-400">cannot be recovered through the application</strong>. An audit entry will be preserved.
            </p>

            {purgeDeletedError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                {purgeDeletedError}
              </div>
            )}

            <div className="flex items-center space-x-2 mt-5">
              <button
                type="button"
                onClick={() => { setPurgingDeletedRecord(null); setPurgeDeletedError(null); }}
                disabled={isPurgingDeleted}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPurgeDeleted}
                disabled={isPurgingDeleted}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl text-xs font-black transition cursor-pointer inline-flex items-center justify-center space-x-1.5"
              >
                {isPurgingDeleted ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Purging...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Forever</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
