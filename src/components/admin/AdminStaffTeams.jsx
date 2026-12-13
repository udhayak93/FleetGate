// src/components/admin/AdminStaffTeams.jsx
import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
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
  Key, 
  Mail, 
  AlertTriangle,
  ToggleLeft,
  ToggleRight,
  ChevronDown,
  Loader2
} from 'lucide-react';

export const AdminStaffTeams = ({
  teams = [],
  addTeam,
  updateTeam,
  deleteTeam,
  toggleTeamStatus
}) => {
  const { allStaff, addStaff, updateStaff, deleteStaff } = useAuth();
  const [subTab, setSubTab] = useState('TEAMS'); // 'TEAMS' | 'STAFF'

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
    is_active: true
  });
  const [staffError, setStaffError] = useState(null);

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
    setStaffForm({ full_name: '', email: '', password: '', role: 'staff', is_active: true });
    setStaffError(null);
    setIsAddStaffModalOpen(true);
  };

  const handleOpenEditStaff = (s) => {
    setEditingStaff(s);
    setStaffForm({
      full_name: s.full_name || '',
      email: s.email || '',
      password: '',
      role: s.role || 'staff',
      is_active: s.is_active !== false
    });
    setStaffError(null);
    setIsAddStaffModalOpen(true);
  };

  const handleSaveStaff = async (e) => {
    e.preventDefault();
    if (staffLockRef.current) return;
    setStaffError(null);

    if (!staffForm.full_name.trim() || !staffForm.email.trim()) {
      setStaffError('Full name and email are required.');
      return;
    }

    staffLockRef.current = true;
    setIsSavingStaff(true);

    try {
      let res;
      if (editingStaff) {
        res = await updateStaff(editingStaff.id, {
          full_name: staffForm.full_name.trim(),
          email: staffForm.email.trim(),
          role: staffForm.role,
          is_active: staffForm.is_active,
          ...(staffForm.password ? { password: staffForm.password } : {})
        });
        if (res.success) {
          logAuditEvent({
            action: 'STAFF_ACCOUNT_UPDATED',
            target: staffForm.full_name,
            details: `Staff member ${staffForm.full_name} (${staffForm.role}) updated.`
          });
          setActionSuccessMsg(`Staff account ${staffForm.full_name.trim()} updated.`);
        }
      } else {
        res = await addStaff({
          full_name: staffForm.full_name.trim(),
          email: staffForm.email.trim(),
          password: staffForm.password || 'password123',
          role: staffForm.role,
          is_active: staffForm.is_active
        });
        if (res.success) {
          logAuditEvent({
            action: 'STAFF_ACCOUNT_CREATED',
            target: staffForm.full_name,
            details: `Staff member ${staffForm.full_name} (${staffForm.email}) created as ${staffForm.role}.`
          });
          setActionSuccessMsg(`Staff account ${staffForm.full_name.trim()} added.`);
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
            <button
              onClick={handleOpenAddStaff}
              className="flex items-center space-x-1.5 px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs shadow-md transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 stroke-[3]" />
              <span>Add Staff</span>
            </button>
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
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-slate-100/95 dark:bg-slate-950/95 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Full Name</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">System Role</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                  {(allStaff || []).map(s => (
                    <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                      <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-white">
                        {s.full_name}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 font-mono text-xs">
                        {s.email}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-black uppercase ${
                          s.role === 'admin'
                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300'
                            : s.role === 'user'
                            ? 'bg-[#28A6C5]/15 text-[#1A849E] dark:text-[#63D2EE] border border-[#28A6C5]/35'
                            : 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 border border-blue-300'
                        }`}>
                          {s.role}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          s.is_active !== false
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}>
                          {s.is_active !== false ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end space-x-1.5">
                          <button
                            onClick={() => handleOpenEditStaff(s)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition cursor-pointer"
                            title="Edit Staff"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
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
                  Password {editingStaff ? '(Leave blank to keep existing)' : ''}
                </label>
                <input
                  type="password"
                  placeholder="••••••••"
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
                    <option value="staff">Gate Staff</option>
                    <option value="admin">System Admin</option>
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
                    <option value="false">Suspended</option>
                  </CustomSelect>
                </div>
              </div>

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
                    <span>Save Staff Member</span>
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
