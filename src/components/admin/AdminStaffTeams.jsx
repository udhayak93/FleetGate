// src/components/admin/AdminStaffTeams.jsx
import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLorryData } from '../../context/LorryDataContext';
import { logAuditEvent } from '../../utils/auditLogger';
import { CustomSelect } from '../common/CustomSelect';
import { sortTeamsInOrder } from '../../utils/teamOrder';
import { 
  Users, 
  UserCheck, 
  Plus, 
  Edit3, 
  Trash2, 
  Check, 
  CheckCircle2,
  X, 
  Shield, 
  ShieldOff,
  ShieldCheck,
  Key, 
  Mail, 
  AlertTriangle,
  ToggleLeft,
  ToggleRight,
  ChevronDown,
  Loader2,
  Clock,
  MapPin,
  ShieldAlert,
  LogOut
} from 'lucide-react';

function PermitAccessControlCard({ isPermanentAdmin, onStatusChange }) {
  const { permitAccessEnabled = true, permitAccessMeta = null, togglePermitAccess } = useLorryData();
  const [isToggling, setIsToggling] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState(null);

  const handleToggle = async () => {
    if (!isPermanentAdmin || !togglePermitAccess || isToggling) return;
    const nextState = !permitAccessEnabled;
    setErrorMsg(null);
    setIsToggling(true);
    try {
      const res = await togglePermitAccess(
        nextState,
        nextState ? 'Re-enabled Permit Verification by Administrator' : 'Paused Permit Verification by Administrator'
      );
      if (res?.success) {
        onStatusChange?.(
          nextState
            ? 'Permit Verification access ENABLED for Permit Team across Sites A–E.'
            : 'Permit Verification access DISABLED for Permit Team (UNIQUE remains on Priority Authorization).'
        );
      } else {
        setErrorMsg(res?.error || 'Failed to update Permit Access control.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Error updating Permit Access setting.');
    } finally {
      setIsToggling(false);
    }
  };

  return (
    <div className={`rounded-2xl border p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
      permitAccessEnabled
        ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300/80 dark:border-emerald-800/60'
        : 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300/80 dark:border-rose-800/70'
    }`}>
      <div className="flex items-start space-x-3">
        <div className={`p-2.5 rounded-xl border shrink-0 ${
          permitAccessEnabled
            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
        }`}>
          {permitAccessEnabled ? <ShieldCheck className="w-5 h-5" /> : <ShieldOff className="w-5 h-5" />}
        </div>
        <div className="space-y-0.5 text-xs">
          <div className="flex items-center flex-wrap gap-2">
            <span className="font-black text-slate-900 dark:text-white uppercase tracking-wider">
              Permit Team Verification Control
            </span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
              permitAccessEnabled
                ? 'bg-emerald-600 text-white'
                : 'bg-rose-600 text-white'
            }`}>
              {permitAccessEnabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>
          <p className="text-slate-600 dark:text-slate-300 font-medium">
            {permitAccessEnabled
              ? 'Permit Team members can verify Site A–E pending arrivals and correct plates. UNIQUE always uses Priority Authorization.'
              : 'Permit Team verification actions are locked across Sites A–E until restored. UNIQUE Priority Authorization stays active.'}
          </p>
          {permitAccessMeta?.updated_by_name && (
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Last updated by {permitAccessMeta.updated_by_name}
              {permitAccessMeta.updated_at ? ` · ${new Date(permitAccessMeta.updated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}` : ''}
            </p>
          )}
          {errorMsg && (
            <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400 mt-1">{errorMsg}</p>
          )}
        </div>
      </div>

      {isPermanentAdmin && (
        <button
          type="button"
          onClick={handleToggle}
          disabled={isToggling}
          className={`shrink-0 px-4 py-2 rounded-xl font-black text-xs shadow-sm transition cursor-pointer inline-flex items-center justify-center space-x-1.5 disabled:opacity-50 ${
            permitAccessEnabled
              ? 'bg-rose-600 hover:bg-rose-500 text-white'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
          }`}
        >
          {isToggling ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Updating...</span>
            </>
          ) : permitAccessEnabled ? (
            <>
              <ShieldOff className="w-3.5 h-3.5" />
              <span>Disable Permit Access</span>
            </>
          ) : (
            <>
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Restore Permit Access</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

export const AdminStaffTeams = ({
  teams = [],
  siteLocations = ['Site A', 'Site B', 'Site C', 'Site D', 'Site E'],
  addTeam,
  updateTeam,
  deleteTeam,
  toggleTeamStatus
}) => {
  const {
    profile,
    isPermanentAdmin,
    isTemporaryAdmin,
    allStaff,
    addStaff,
    updateStaff,
    deleteStaff,
    createTempAdmin,
    deactivateTempAdmin,
    logoutAllSessions
  } = useAuth();
  const [subTab, setSubTab] = useState('TEAMS'); // 'TEAMS' | 'STAFF'
  const [isLoggingOutAll, setIsLoggingOutAll] = useState(false);

  // Loading, Lock & Confirmation Feedback
  const [isSavingTeam, setIsSavingTeam] = useState(false);
  const [isSavingStaff, setIsSavingStaff] = useState(false);
  const [deletingTeamId, setDeletingTeamId] = useState(null);
  const [deletingStaffId, setDeletingStaffId] = useState(null);
  const [actionSuccessMsg, setActionSuccessMsg] = useState(null);
  const teamLockRef = useRef(false);
  const staffLockRef = useRef(false);

  useEffect(() => {
    if (!actionSuccessMsg) return;
    const t = setTimeout(() => setActionSuccessMsg(null), 4000);
    return () => clearTimeout(t);
  }, [actionSuccessMsg]);

  // Team Modals
  const [isAddTeamModalOpen, setIsAddTeamModalOpen] = useState(false);
  const [editingTeam, setEditingTeam] = useState(null);
  const [teamForm, setTeamForm] = useState({ name: '', members: '', is_active: true });
  const [teamError, setTeamError] = useState(null);

  // Staff Modals
  const [isAddStaffModalOpen, setIsAddStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState(null);
  const [staffForm, setStaffForm] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'staff',
    can_verify_permit: false,
    is_active: true,
    all_sites: true,
    allowed_sites: []
  });
  const [staffError, setStaffError] = useState(null);

  // Permanent Delete-Only Admin Modal State
  const [isTempAdminModalOpen, setIsTempAdminModalOpen] = useState(false);
  const [tempAdminForm, setTempAdminForm] = useState({
    full_name: 'Delete-Only Admin',
    email: 'temp.admin@fleetgate.com'
  });
  const [tempAdminError, setTempAdminError] = useState(null);
  const [isSavingTempAdmin, setIsSavingTempAdmin] = useState(false);
  const [deactivatingTempId, setDeactivatingTempId] = useState(null);

  // ── TEAM ACTIONS ──
  const handleOpenAddTeam = () => {
    setEditingTeam(null);
    setTeamForm({ name: `Team ${teams.length + 1}`, members: '', is_active: true });
    setTeamError(null);
    setIsAddTeamModalOpen(true);
  };

  const handleOpenEditTeam = (t) => {
    setEditingTeam(t);
    setTeamForm({ name: t.name, members: t.members || '', is_active: t.is_active });
    setTeamError(null);
    setIsAddTeamModalOpen(true);
  };

  const handleSaveTeam = async (e) => {
    e.preventDefault();
    if (teamLockRef.current) return;
    setTeamError(null);

    if (!teamForm.name.trim()) {
      setTeamError('Team name is required');
      return;
    }

    teamLockRef.current = true;
    setIsSavingTeam(true);

    try {
      let res;
      if (editingTeam) {
        res = await updateTeam(editingTeam.id, {
          name: teamForm.name.trim(),
          members: teamForm.members.trim(),
          is_active: teamForm.is_active
        });
        if (res.success) {
          logAuditEvent({
            action: 'DUTY_TEAM_UPDATED',
            target: teamForm.name,
            details: `Duty team ${teamForm.name} updated. Assigned: ${teamForm.members || 'None'}, Active: ${teamForm.is_active}`
          });
          setActionSuccessMsg(`Duty team ${teamForm.name.trim()} updated.`);
        }
      } else {
        res = await addTeam({
          name: teamForm.name.trim(),
          members: teamForm.members.trim(),
          is_active: teamForm.is_active
        });
        if (res.success) {
          logAuditEvent({
            action: 'DUTY_TEAM_CREATED',
            target: teamForm.name,
            details: `Duty team ${teamForm.name} created. Assigned: ${teamForm.members || 'None'}`
          });
          setActionSuccessMsg(`Duty team ${teamForm.name.trim()} added.`);
        }
      }

      if (res.success) {
        setIsAddTeamModalOpen(false);
      } else {
        setTeamError(res.error || 'Failed to save team');
      }
    } finally {
      setIsSavingTeam(false);
      teamLockRef.current = false;
    }
  };

  const handleToggleTeam = async (t) => {
    const res = await toggleTeamStatus(t.id);
    if (res.success) {
      logAuditEvent({
        action: 'DUTY_TEAM_STATUS_TOGGLED',
        target: t.name,
        details: `Duty team status changed to ${!t.is_active ? 'ACTIVE' : 'DISABLED'}`
      });
    }
  };

  const handleDeleteTeam = async (t) => {
    if (deletingTeamId) return;
    if (!confirm(`Permanently delete ${t.name}?`)) return;
    setDeletingTeamId(t.id);
    try {
      const res = await deleteTeam(t.id);
      if (res.success) {
        logAuditEvent({
          action: 'DUTY_TEAM_DELETED',
          target: t.name,
          details: `Duty team ${t.name} deleted by Admin.`,
          severity: 'warning'
        });
        setActionSuccessMsg(`Duty team ${t.name} deleted.`);
      }
    } finally {
      setDeletingTeamId(null);
    }
  };

  // ── STAFF ACTIONS ──
  const handleOpenAddStaff = () => {
    setEditingStaff(null);
    setStaffForm({
      full_name: '',
      email: '',
      password: '',
      role: 'staff',
      can_verify_permit: false,
      is_active: true,
      all_sites: true,
      allowed_sites: []
    });
    setStaffError(null);
    setIsAddStaffModalOpen(true);
  };

  const handleOpenEditStaff = (s) => {
    const existingSites = Array.isArray(s.allowed_sites) && s.allowed_sites.length > 0
      ? s.allowed_sites
      : (s.assigned_site ? [s.assigned_site] : []);
    setEditingStaff(s);
    setStaffForm({
      full_name: s.full_name || '',
      email: s.email || '',
      password: '',
      role: s.role || 'staff',
      can_verify_permit: Boolean(s.can_verify_permit),
      is_active: s.is_active !== false,
      all_sites: existingSites.length === 0,
      allowed_sites: existingSites
    });
    setStaffError(null);
    setIsAddStaffModalOpen(true);
  };

  const handleToggleSiteSelection = (site) => {
    setStaffForm(prev => {
      const exists = prev.allowed_sites.includes(site);
      const next = exists
        ? prev.allowed_sites.filter(item => item !== site)
        : [...prev.allowed_sites, site];
      return {
        ...prev,
        all_sites: next.length === 0,
        allowed_sites: next
      };
    });
  };

  const handleSaveStaff = async (e) => {
    e.preventDefault();
    if (staffLockRef.current) return;
    setStaffError(null);

    if (!staffForm.full_name.trim() || !staffForm.email.trim()) {
      setStaffError('Full name and email are required.');
      return;
    }
    if (staffForm.role !== 'admin' && !staffForm.all_sites && staffForm.allowed_sites.length === 0) {
      setStaffError('Please select at least one permitted site or choose All Sites.');
      return;
    }

    const resolvedAllowedSites =
      staffForm.role === 'admin' || staffForm.all_sites
        ? null
        : staffForm.allowed_sites;

    staffLockRef.current = true;
    setIsSavingStaff(true);

    try {
      let res;
      if (editingStaff) {
        res = await updateStaff(editingStaff.id, {
          full_name: staffForm.full_name.trim(),
          email: staffForm.email.trim(),
          role: staffForm.role,
          can_verify_permit: staffForm.role === 'staff' ? Boolean(staffForm.can_verify_permit) : (staffForm.role === 'permit' || staffForm.role === 'admin'),
          is_active: staffForm.is_active,
          allowed_sites: resolvedAllowedSites,
          ...(staffForm.password ? { password: staffForm.password } : {})
        });
        if (res.success) {
          logAuditEvent({
            action: 'STAFF_ACCOUNT_UPDATED',
            target: staffForm.full_name,
            details: `Account ${staffForm.full_name} (${staffForm.role}) updated. Sites: ${resolvedAllowedSites ? resolvedAllowedSites.join(', ') : 'All Sites'}.`
          });
          setActionSuccessMsg(`Account ${staffForm.full_name.trim()} updated.`);
        }
      } else {
        const defaultPwd = staffForm.role === 'permit' ? 'permit@123' : (staffForm.role === 'staff' ? 'Staff@123' : 'User@123');
        res = await addStaff({
          full_name: staffForm.full_name.trim(),
          email: staffForm.email.trim(),
          password: staffForm.password || defaultPwd,
          role: staffForm.role,
          can_verify_permit: staffForm.role === 'staff' ? Boolean(staffForm.can_verify_permit) : (staffForm.role === 'permit' || staffForm.role === 'admin'),
          is_active: staffForm.is_active,
          allowed_sites: resolvedAllowedSites
        });
        if (res.success) {
          logAuditEvent({
            action: 'STAFF_ACCOUNT_CREATED',
            target: staffForm.full_name,
            details: `Account ${staffForm.full_name} (${staffForm.email}) created as ${staffForm.role}. Sites: ${resolvedAllowedSites ? resolvedAllowedSites.join(', ') : 'All Sites'}.`
          });
          setActionSuccessMsg(`Account ${staffForm.full_name.trim()} added.`);
        }
      }

      if (res.success) {
        setIsAddStaffModalOpen(false);
      } else {
        setStaffError(res.error || 'Failed to save staff member');
      }
    } finally {
      setIsSavingStaff(false);
      staffLockRef.current = false;
    }
  };

  const handleCreateTempAdmin = async (e) => {
    e.preventDefault();
    if (isSavingTempAdmin) return;
    setTempAdminError(null);
    if (!tempAdminForm.email.trim()) {
      setTempAdminError('Email address is required.');
      return;
    }
    setIsSavingTempAdmin(true);
    try {
      const res = await createTempAdmin({
        full_name: tempAdminForm.full_name.trim() || 'Delete-Only Admin',
        email: tempAdminForm.email.trim()
      });
      if (res.success) {
        setIsTempAdminModalOpen(false);
        setActionSuccessMsg(`Permanent Delete-Only Admin (${tempAdminForm.email.trim()}) created with password admin@123.`);
      } else {
        setTempAdminError(res.error || 'Failed to create Admin account.');
      }
    } finally {
      setIsSavingTempAdmin(false);
    }
  };

  const handleDeactivateTempAdmin = async (s) => {
    if (deactivatingTempId) return;
    if (!confirm(`Deactivate Admin ${s.full_name} (${s.email})?`)) return;
    setDeactivatingTempId(s.id);
    try {
      const res = await deactivateTempAdmin(s.id);
      if (res.success) {
        setActionSuccessMsg(`Admin ${s.email} deactivated.`);
      } else if (res.error) {
        alert(res.error);
      }
    } finally {
      setDeactivatingTempId(null);
    }
  };

  const handleReactivateTempAdmin = async (s) => {
    if (deactivatingTempId) return;
    setDeactivatingTempId(s.id);
    try {
      const res = await updateStaff(s.id, { is_active: true });
      if (res.success) {
        setActionSuccessMsg(`Admin ${s.email} reactivated.`);
      } else if (res.error) {
        alert(res.error);
      }
    } finally {
      setDeactivatingTempId(null);
    }
  };

  const handleDeleteStaff = async (s) => {
    if (deletingStaffId) return;
    if (!confirm(`Delete user account ${s.full_name}?`)) return;
    setDeletingStaffId(s.id);
    try {
      const res = await deleteStaff(s.id);
      if (res.success) {
        logAuditEvent({
          action: 'STAFF_ACCOUNT_DELETED',
          target: s.full_name,
          details: `Staff account ${s.full_name} deleted by Admin.`,
          severity: 'danger'
        });
        setActionSuccessMsg(`Staff account ${s.full_name} deleted.`);
      } else if (res.error) {
        alert(res.error);
      }
    } finally {
      setDeletingStaffId(null);
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      
      {/* ── TOP HEADER & SUB-TABS ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
            <Users className="w-5 h-5 text-amber-500" />
            <span>Personnel & Duty Teams Management</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Configure gate shift teams (Team 1 – Team 4) and administer staff security credentials.
          </p>
        </div>

        <div className="flex items-center space-x-2 self-start sm:self-auto">
          {/* Sub Tab Switcher */}
          <div className="flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <button
              onClick={() => setSubTab('TEAMS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subTab === 'TEAMS'
                  ? 'bg-amber-500 text-slate-950 font-black shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Duty Teams ({teams.length})
            </button>
            <button
              onClick={() => setSubTab('STAFF')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subTab === 'STAFF'
                  ? 'bg-amber-500 text-slate-950 font-black shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Staff Accounts ({(allStaff || []).length})
            </button>
          </div>

          {subTab === 'TEAMS' ? (
            <button
              onClick={handleOpenAddTeam}
              className="flex items-center space-x-1.5 px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs shadow-md transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 stroke-[3]" />
              <span>Add Team</span>
            </button>
          ) : (
            <div className="flex items-center space-x-2">
              {isPermanentAdmin && (
                <button
                  type="button"
                  disabled={isLoggingOutAll}
                  onClick={async () => {
                    if (!confirm('Force logout all active sessions across Executive, Admin, Operations Staff, Permit Team, and User screens?')) return;
                    setIsLoggingOutAll(true);
                    try {
                      const res = await logoutAllSessions('Administrator triggered Logout All Devices');
                      if (!res.success && res.error) alert(res.error);
                    } finally {
                      setIsLoggingOutAll(false);
                    }
                  }}
                  className="flex items-center space-x-1.5 px-3 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl font-black text-xs shadow-md transition cursor-pointer"
                  title="Sign out all active users across every device and browser"
                >
                  <LogOut className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>{isLoggingOutAll ? 'Logging Out...' : 'Logout All Devices'}</span>
                </button>
              )}
              {isPermanentAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setTempAdminError(null);
                    setIsTempAdminModalOpen(true);
                  }}
                  className="flex items-center space-x-1.5 px-3 py-2 bg-[#6555D9] hover:bg-[#5243C2] text-white rounded-xl font-black text-xs shadow-md transition cursor-pointer"
                  title="Create permanent Delete-Only Admin with password admin@123"
                >
                  <Shield className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Delete-Only Admin</span>
                </button>
              )}
              <button
                onClick={handleOpenAddStaff}
                className="flex items-center space-x-1.5 px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs shadow-md transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                <span>Add Account</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {actionSuccessMsg && (
        <div
          role="status"
          aria-live="polite"
          className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 rounded-2xl p-3.5 shadow-sm flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200 font-bold animate-in fade-in"
        >
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{actionSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccessMsg(null)}
            className="p-1 text-emerald-600 hover:text-emerald-800 dark:hover:text-emerald-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ── SUB-TAB 1: DUTY TEAMS ROSTER ── */}
      {subTab === 'TEAMS' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="text-[10px] font-bold uppercase text-slate-400">Total Configured Teams</div>
              <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1">{teams.length}</div>
              <div className="text-[10px] text-slate-500 mt-0.5">Defined shift rosters</div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Active & Selectable</div>
              <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                {teams.filter(t => t.is_active).length}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Available in gate entry</div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="text-[10px] font-bold uppercase text-slate-400">Disabled / Future</div>
              <div className="text-2xl font-black font-mono text-slate-400 mt-1">
                {teams.filter(t => !t.is_active).length}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Reserved until activated</div>
            </div>
          </div>

          {/* Teams Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-slate-100/95 dark:bg-slate-950/95 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Team Identifier</th>
                    <th className="py-3 px-4">Assigned Staff Members</th>
                    <th className="py-3 px-4">Status & Gate Availability</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                  {sortTeamsInOrder(teams).map(t => (
                    <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                      <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-white">
                        <span className="font-mono text-amber-600 dark:text-amber-400">{t.name}</span>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                        {t.members || <span className="text-slate-400 italic">No staff assigned</span>}
                      </td>
                      <td className="py-3.5 px-4">
                        <button
                          onClick={() => handleToggleTeam(t)}
                          className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-xs font-bold transition cursor-pointer ${
                            t.is_active
                              ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-300'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full ${t.is_active ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                          <span>{t.is_active ? 'Enabled (Active)' : 'Disabled (Inactive)'}</span>
                        </button>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end space-x-1.5">
                          <button
                            onClick={() => handleOpenEditTeam(t)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition cursor-pointer"
                            title="Edit Team"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteTeam(t)}
                            disabled={deletingTeamId === t.id}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition cursor-pointer"
                            title="Delete Team"
                          >
                            {deletingTeamId === t.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── SUB-TAB 2: STAFF USER ACCOUNTS ── */}
      {subTab === 'STAFF' && (
        <div className="space-y-4">
          <PermitAccessControlCard isPermanentAdmin={isPermanentAdmin} onStatusChange={setActionSuccessMsg} />
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-slate-100/95 dark:bg-slate-950/95 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Full Name</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">System Role</th>
                    <th className="py-3 px-4">Permitted Sites</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                  {(allStaff || []).map(s => {
                    const isTemp = Boolean(s.is_temporary_admin);
                    const isSelf = profile?.id && s.id === profile.id;
                    const isProtectedForTempActor = isTemporaryAdmin && (s.role === 'admin' || isTemp || isSelf);
                    const sitesLabel = s.role === 'admin'
                      ? 'All Sites (Admin)'
                      : (Array.isArray(s.allowed_sites) && s.allowed_sites.length > 0
                          ? s.allowed_sites.join(', ')
                          : (s.assigned_site || 'All Sites'));
                    return (
                    <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                      <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-white">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{s.full_name}</span>
                          {isTemp && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-[#6555D9]/15 text-[#6555D9] dark:text-[#A599FF] border border-[#6555D9]/30">
                              Permanent · Delete Only
                            </span>
                          )}
                          {isSelf && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700">
                              You
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 font-mono text-xs">
                        {s.email}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-black uppercase ${
                          s.role === 'admin'
                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300'
                            : s.role === 'permit'
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300'
                            : s.role === 'user'
                            ? 'bg-[#28A6C5]/15 text-[#1A849E] dark:text-[#63D2EE] border border-[#28A6C5]/35'
                            : 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 border border-blue-300'
                        }`}>
                          {s.role === 'user' ? 'USER (Read-Only)' : s.role === 'permit' ? 'PERMIT TEAM' : s.role}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 font-semibold">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]">
                          <MapPin className="w-3 h-3 text-[#6555D9]" />
                          <span>{sitesLabel}</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          s.is_active !== false
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}>
                          {s.is_active !== false ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end space-x-1.5">
                          {isTemp && isPermanentAdmin && s.is_active !== false && (
                            <button
                              type="button"
                              onClick={() => handleDeactivateTempAdmin(s)}
                              disabled={deactivatingTempId === s.id}
                              className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                              title="Manually Deactivate Admin"
                            >
                              {deactivatingTempId === s.id ? 'Deactivating...' : 'Deactivate'}
                            </button>
                          )}
                          {isTemp && isPermanentAdmin && s.is_active === false && (
                            <button
                              type="button"
                              onClick={() => handleReactivateTempAdmin(s)}
                              disabled={deactivatingTempId === s.id}
                              className="px-2 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                              title="Manually Reactivate Admin"
                            >
                              {deactivatingTempId === s.id ? 'Activating...' : 'Activate'}
                            </button>
                          )}
                          {(!isTemp || isPermanentAdmin) && !isProtectedForTempActor && (
                            <button
                              onClick={() => handleOpenEditStaff(s)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition cursor-pointer"
                              title="Edit Account & Site Permissions"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!isProtectedForTempActor && s.email !== 'staff@gmail.com' && s.email !== 'admin@gmail.com' && (!isTemp || isPermanentAdmin) && (
                            <button
                              onClick={() => handleDeleteStaff(s)}
                              disabled={deletingStaffId === s.id}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition cursor-pointer"
                              title="Delete Account"
                            >
                              {deletingStaffId === s.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── ADD / EDIT TEAM MODAL ── */}
      {isAddTeamModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-black">
                {editingTeam ? 'Edit Duty Team' : 'Add New Duty Team'}
              </h3>
              <button onClick={() => setIsAddTeamModalOpen(false)} className="p-1 rounded-lg text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            {teamError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 text-xs font-bold text-rose-700">
                {teamError}
              </div>
            )}

            <form onSubmit={handleSaveTeam} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Team Name</label>
                <input
                  type="text"
                  placeholder="e.g. Team 3"
                  value={teamForm.name}
                  onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Assigned Personnel / Members
                </label>
                <input
                  type="text"
                  placeholder="e.g. Saravanan & Muthuraj"
                  value={teamForm.members}
                  onChange={(e) => setTeamForm({ ...teamForm, members: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="flex items-center space-x-2 pt-2">
                <input
                  type="checkbox"
                  id="teamActive"
                  checked={teamForm.is_active}
                  onChange={(e) => setTeamForm({ ...teamForm, is_active: e.target.checked })}
                  className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
                />
                <label htmlFor="teamActive" className="font-bold text-slate-700 dark:text-slate-300">
                  Enable team for gate entry selection
                </label>
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAddTeamModalOpen(false)}
                  disabled={isSavingTeam}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingTeam}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-amber-300 disabled:cursor-not-allowed text-slate-950 font-black rounded-xl cursor-pointer inline-flex items-center space-x-1.5"
                >
                  {isSavingTeam ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Team</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── ADD / EDIT STAFF MODAL ── */}
      {isAddStaffModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-black">
                {editingStaff ? 'Edit Staff Account' : 'Add New Staff Member'}
              </h3>
              <button onClick={() => setIsAddStaffModalOpen(false)} className="p-1 rounded-lg text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            {staffError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 text-xs font-bold text-rose-700">
                {staffError}
              </div>
            )}

            <form onSubmit={handleSaveStaff} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Full Name</label>
                <input
                  type="text"
                  placeholder="e.g. S. Saravanan"
                  value={staffForm.full_name}
                  onChange={(e) => setStaffForm({ ...staffForm, full_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Email Address</label>
                <input
                  type="email"
                  placeholder="staff@fleetgate.com"
                  value={staffForm.email}
                  onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Password {editingStaff ? '(Leave blank to keep existing)' : staffForm.role === 'permit' ? '(Default: permit@123 if blank)' : ''}
                </label>
                <input
                  type="password"
                  placeholder={staffForm.role === 'permit' && !editingStaff ? 'permit@123' : '••••••••'}
                  value={staffForm.password}
                  onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Role</label>
                  <CustomSelect
                    value={staffForm.role}
                    onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  >
                    <option value="user">Read-Only User</option>
                    <option value="staff">Operations Staff (IN &amp; OUT)</option>
                    <option value="permit">Permit Team (Section 2 Only)</option>
                    {isPermanentAdmin && <option value="admin">System Admin</option>}
                  </CustomSelect>
                </div>

                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Status</label>
                  <CustomSelect
                    value={staffForm.is_active ? 'true' : 'false'}
                    onChange={(e) => setStaffForm({ ...staffForm, is_active: e.target.value === 'true' })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  >
                    <option value="true">Active</option>
                    <option value="false">Deactivated</option>
                  </CustomSelect>
                </div>
              </div>

              {staffForm.role !== 'admin' && (
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 dark:text-slate-300">
                      Permitted Site Access
                    </label>
                    <label className="inline-flex items-center space-x-1.5 text-[11px] font-bold text-[#6555D9] dark:text-[#A599FF] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={staffForm.all_sites}
                        onChange={(e) =>
                          setStaffForm(prev => ({
                            ...prev,
                            all_sites: e.target.checked,
                            allowed_sites: e.target.checked ? [] : (prev.allowed_sites.length > 0 ? prev.allowed_sites : [siteLocations[0] || 'Site A'])
                          }))
                        }
                        className="w-3.5 h-3.5 rounded accent-[#6555D9]"
                      />
                      <span>All Sites</span>
                    </label>
                  </div>
                  {!staffForm.all_sites && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {siteLocations.map(site => {
                        const checked = staffForm.allowed_sites.includes(site);
                        return (
                          <label
                            key={site}
                            className={`inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition ${
                              checked
                                ? 'bg-[#6555D9]/15 border-[#6555D9] text-[#6555D9] dark:text-[#A599FF]'
                                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleSiteSelection(site)}
                              className="w-3.5 h-3.5 rounded accent-[#6555D9]"
                            />
                            <span>{site}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAddStaffModalOpen(false)}
                  disabled={isSavingStaff}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingStaff}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-amber-300 disabled:cursor-not-allowed text-slate-950 font-black rounded-xl cursor-pointer inline-flex items-center space-x-1.5"
                >
                  {isSavingStaff ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Account</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── CREATE PERMANENT DELETE-ONLY ADMIN MODAL (Full Admin Only) ── */}
      {isTempAdminModalOpen && isPermanentAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-black flex items-center space-x-2">
                <Shield className="w-4 h-4 text-[#6555D9]" />
                <span>Create Delete-Only Admin</span>
              </h3>
              <button onClick={() => setIsTempAdminModalOpen(false)} className="p-1 rounded-lg text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-3 p-3 rounded-2xl bg-[#6555D9]/10 border border-[#6555D9]/30 text-xs space-y-1">
              <p className="font-bold text-[#5243C2] dark:text-[#A599FF]">
                Permanent Vehicle Delete-Only access (active until manually revoked)
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Fixed password: <code className="font-mono font-black px-1.5 py-0.5 rounded bg-white dark:bg-slate-800">admin@123</code> (no expiration). Blocks Staff/Users, Teams, Settings, Edits &amp; Reset All.
              </p>
            </div>

            {tempAdminError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 text-xs font-bold text-rose-700">
                {tempAdminError}
              </div>
            )}

            <form onSubmit={handleCreateTempAdmin} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Display Name</label>
                <input
                  type="text"
                  value={tempAdminForm.full_name}
                  onChange={(e) => setTempAdminForm({ ...tempAdminForm, full_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Login Email</label>
                <input
                  type="email"
                  value={tempAdminForm.email}
                  onChange={(e) => setTempAdminForm({ ...tempAdminForm, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  required
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsTempAdminModalOpen(false)}
                  disabled={isSavingTempAdmin}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingTempAdmin}
                  className="px-4 py-2 bg-[#6555D9] hover:bg-[#5243C2] disabled:opacity-50 text-white font-black rounded-xl cursor-pointer inline-flex items-center space-x-1.5"
                >
                  {isSavingTempAdmin ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Creating...</span>
                    </>
                  ) : (
                    <span>Create Admin Account</span>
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
