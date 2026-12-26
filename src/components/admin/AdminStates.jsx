// src/components/admin/AdminStates.jsx
import React, { useState, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { logAuditEvent } from '../../utils/auditLogger';
import { 
  MapPin, 
  Plus, 
  Trash2, 
  Star, 
  CheckCircle2, 
  AlertTriangle, 
  X, 
  ShieldCheck, 
  Truck,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Globe2,
  Info
} from 'lucide-react';

const POPULAR_PRESETS = [
  { code: 'KA', name: 'Karnataka', description: 'Southern Transit Corridor (Bengaluru/Mysuru)' },
  { code: 'KL', name: 'Kerala', description: 'Southwest Coastal Logistics & Port Transit' },
  { code: 'TS', name: 'Telangana', description: 'Hyderabad Express Route Logistics' },
  { code: 'MH', name: 'Maharashtra', description: 'Interstate Commercial Freight & Container Haulage' },
  { code: 'PY', name: 'Puducherry', description: 'Union Territory Coastal Feeder Corridor' },
  { code: 'OD', name: 'Odisha', description: 'Eastern Mineral & Industrial Freight' },
];

export const AdminStates = ({
  states = [],
  movements = [],
  addState,
  updateState,
  deleteState,
  setDefaultState,
  toggleStateStatus
}) => {
  const { profile } = useAuth();

  // Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    description: '',
    is_default: false,
    is_active: true
  });
  const [formError, setFormError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Compute lorry statistics per state
  const stateStats = useMemo(() => {
    const counts = {};
    const uniqueVehicles = {};

    (movements || []).forEach(m => {
      const plate = (m.plate_number || '').trim().toUpperCase();
      const code = plate.slice(0, 2);
      if (/^[A-Z]{2}$/.test(code)) {
        counts[code] = (counts[code] || 0) + 1;
        if (!uniqueVehicles[code]) uniqueVehicles[code] = new Set();
        uniqueVehicles[code].add(plate.replace(/\s+/g, ''));
      }
    });

    return { counts, uniqueVehicles };
  }, [movements]);

  // Filtered states list
  const filteredStates = useMemo(() => {
    if (!searchQuery.trim()) return states;
    const q = searchQuery.toLowerCase().trim();
    return states.filter(s => 
      s.code.toLowerCase().includes(q) || 
      (s.name && s.name.toLowerCase().includes(q)) ||
      (s.description && s.description.toLowerCase().includes(q))
    );
  }, [states, searchQuery]);

  // Handle open add modal
  const handleOpenAddModal = (preset = null) => {
    if (preset) {
      setForm({
        code: preset.code,
        name: preset.name,
        description: preset.description || '',
        is_default: false,
        is_active: true
      });
    } else {
      setForm({
        code: '',
        name: '',
        description: '',
        is_default: false,
        is_active: true
      });
    }
    setFormError(null);
    setIsAddModalOpen(true);
  };

  // Handle submit new state
  const handleSubmitAddState = (e) => {
    e.preventDefault();
    setFormError(null);

    const cleanCode = form.code.trim().toUpperCase();
    if (!cleanCode || cleanCode.length !== 2 || !/^[A-Z]{2}$/.test(cleanCode)) {
      setFormError('State code must be exactly 2 capital letters (e.g. KA, KL, TS).');
      return;
    }

    if (!form.name.trim()) {
      setFormError('Please enter full state name.');
      return;
    }

    if (states.some(s => s.code === cleanCode)) {
      setFormError(`State code "${cleanCode}" is already registered.`);
      return;
    }

    try {
      addState({
        code: cleanCode,
        name: form.name.trim(),
        description: form.description.trim(),
        is_default: form.is_default,
        is_active: form.is_active
      });

      logAuditEvent({
        action: 'STATE_ADDED',
        performedBy: profile?.full_name || 'Admin',
        userRole: 'admin',
        target: cleanCode,
        details: `Added new vehicle registration state ${cleanCode} (${form.name.trim()})`
      });

      setIsAddModalOpen(false);
    } catch (err) {
      setFormError(err.message || 'Failed to add state');
    }
  };

  // Handle Quick Add Preset
  const handleQuickAdd = (preset) => {
    if (states.some(s => s.code === preset.code)) return;
    try {
      addState({
        code: preset.code,
        name: preset.name,
        description: preset.description,
        is_default: false,
        is_active: true
      });

      logAuditEvent({
        action: 'STATE_QUICK_ADDED',
        performedBy: profile?.full_name || 'Admin',
        userRole: 'admin',
        target: preset.code,
        details: `Quick-added state preset ${preset.code} (${preset.name})`
      });
    } catch (err) {
      alert(err.message);
    }
  };

  // Handle Set Default
  const handleSetDefault = (code) => {
    setDefaultState(code);
    logAuditEvent({
      action: 'STATE_SET_DEFAULT',
      performedBy: profile?.full_name || 'Admin',
      userRole: 'admin',
      target: code,
      details: `Set ${code} as default registration state for gate entry.`
    });
  };

  // Handle Toggle Active
  const handleToggleActive = (code) => {
    try {
      toggleStateStatus(code);
      logAuditEvent({
        action: 'STATE_STATUS_TOGGLED',
        performedBy: profile?.full_name || 'Admin',
        userRole: 'admin',
        target: code,
        details: `Toggled active status for state ${code}.`
      });
    } catch (err) {
      alert(err.message);
    }
  };

  // Handle Delete State
  const handleDelete = (code) => {
    if (code === 'TN') {
      alert('Tamil Nadu (TN) is the primary base state and cannot be deleted.');
      return;
    }

    const stateObj = states.find(s => s.code === code);
    const trips = stateStats.counts[code] || 0;
    const msg = trips > 0 
      ? `State "${code}" (${stateObj?.name}) has ${trips} recorded lorry trips. Are you sure you want to remove it from allowed entry states?`
      : `Are you sure you want to delete state "${code}" (${stateObj?.name})?`;

    if (!confirm(msg)) return;

    try {
      deleteState(code);
      logAuditEvent({
        action: 'STATE_DELETED',
        performedBy: profile?.full_name || 'Admin',
        userRole: 'admin',
        target: code,
        details: `Deleted state ${code} from allowed registration list.`
      });
    } catch (err) {
      alert(err.message);
    }
  };

  const defaultState = states.find(s => s.is_default)?.code || 'TN';

  return (
    <div className="space-y-6 animate-fadeIn">

      {/* ── HEADER BANNER ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
                <span>Vehicle States & Transit Management</span>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-800">
                  {states.length} Registered
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Manage allowed vehicle registration states (TN default, AP, KA, KL, etc.). Selected default state autofills on gate entry; staff can switch using the state dropdown.
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleOpenAddModal()}
          className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs uppercase tracking-wider flex items-center space-x-2 shadow-md shadow-blue-600/20 transition cursor-pointer self-start md:self-auto shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add New State</span>
        </button>
      </div>

      {/* ── OPERATIONAL SUMMARY METRICS ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        
        {/* Metric 1: Total States */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Configured States</span>
            <Globe2 className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1">
            {states.length}
          </div>
          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1 font-bold">
            {states.filter(s => s.is_active).length} Active & Allowed
          </div>
        </div>

        {/* Metric 2: Primary Default State */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Default Entry State</span>
            <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
          </div>
          <div className="text-2xl font-black font-mono text-amber-600 dark:text-amber-400 mt-1">
            {defaultState}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 truncate">
            {states.find(s => s.code === defaultState)?.name || 'Tamil Nadu'}
          </div>
        </div>

        {/* Metric 3: Base TN Lorries */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>TN Lorries Recorded</span>
            <Truck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
            {stateStats.uniqueVehicles['TN']?.size || 0}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
            {stateStats.counts['TN'] || 0} total gate trips
          </div>
        </div>

        {/* Metric 4: AP & Interstate Lorries */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Interstate Lorries</span>
            <Sparkles className="w-4 h-4 text-purple-500" />
          </div>
          <div className="text-2xl font-black font-mono text-purple-600 dark:text-purple-400 mt-1">
            {Object.keys(stateStats.uniqueVehicles)
              .filter(k => k !== 'TN')
              .reduce((acc, k) => acc + (stateStats.uniqueVehicles[k]?.size || 0), 0)}
          </div>
          <div className="text-[10px] text-purple-600 dark:text-purple-400 mt-1 font-bold">
            AP & other transit fleets
          </div>
        </div>

      </div>

      {/* ── QUICK ADD POPULAR NEIGHBORING STATES BAR ── */}
      <div className="bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-slate-900 dark:to-slate-850 border border-blue-200 dark:border-blue-900/60 rounded-2xl p-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center space-x-2">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-white">Quick Add Popular Neighboring States:</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-1.5 hidden md:inline">1-click addition for instant gate support</span>
            </div>
          </div>
          
          <div className="flex items-center flex-wrap gap-1.5">
            {POPULAR_PRESETS.map(p => {
              const isAdded = states.some(s => s.code === p.code);
              return (
                <button
                  key={p.code}
                  type="button"
                  disabled={isAdded}
                  onClick={() => handleQuickAdd(p)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition flex items-center space-x-1 ${
                    isAdded
                      ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed opacity-60'
                      : 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-700 hover:bg-blue-600 hover:text-white cursor-pointer shadow-2xs'
                  }`}
                  title={isAdded ? `${p.code} already added` : `Add ${p.name} (${p.description})`}
                >
                  <span>{isAdded ? '✓' : '+'}</span>
                  <span>{p.code}</span>
                  <span className="font-sans font-normal text-[10px] hidden sm:inline">({p.name})</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── STATES DIRECTORY & SETTINGS TABLE ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        
        {/* Table Controls */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Registered Vehicle States Directory ({filteredStates.length})
          </div>

          <div className="w-full sm:w-80">
            <input
              type="text"
              placeholder="Search state name or code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>
        </div>

        {/* States Grid */}
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {filteredStates.map((st) => {
            const trips = stateStats.counts[st.code] || 0;
            const unique = stateStats.uniqueVehicles[st.code]?.size || 0;
            const isDef = st.is_default;
            const isAct = st.is_active;

            return (
              <div 
                key={st.code}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition"
              >
                {/* Left: Code, Name, Badges, Notes */}
                <div className="flex items-start space-x-3.5">
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center font-mono font-black text-lg border shrink-0 ${
                    isDef
                      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-700 ring-2 ring-amber-400/20'
                      : st.code === 'AP'
                      ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-300 dark:border-purple-700'
                      : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-300 dark:border-blue-700'
                  }`}>
                    {st.code}
                  </div>

                  <div>
                    <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                      <h4 className="text-base font-black text-slate-900 dark:text-white">
                        {st.name}
                      </h4>

                      {isDef && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 flex items-center space-x-1">
                          <Star className="w-3 h-3 fill-amber-500" />
                          <span>Default State</span>
                        </span>
                      )}

                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                        isAct 
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 border-slate-300 dark:border-slate-700'
                      }`}>
                        {isAct ? 'Active' : 'Disabled'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {st.description || 'Standard interstate transport jurisdiction.'}
                    </p>

                    <div className="flex items-center space-x-3 text-[11px] text-slate-400 mt-2">
                      <span className="font-mono">
                        <strong className="text-slate-700 dark:text-slate-200">{unique}</strong> unique lorries registered
                      </span>
                      <span>•</span>
                      <span className="font-mono">
                        <strong className="text-slate-700 dark:text-slate-200">{trips}</strong> total gate visits
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right: Actions */}
                <div className="flex items-center space-x-2 self-end sm:self-center shrink-0">
                  
                  {/* Set Default Button */}
                  {!isDef && (
                    <button
                      type="button"
                      onClick={() => handleSetDefault(st.code)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-amber-600 hover:border-amber-300 text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer shadow-2xs"
                      title="Set as Default Operating State"
                    >
                      <Star className="w-3.5 h-3.5" />
                      <span>Set Default</span>
                    </button>
                  )}

                  {/* Toggle Active Switch */}
                  <button
                    type="button"
                    onClick={() => handleToggleActive(st.code)}
                    disabled={isDef}
                    className={`p-1.5 rounded-xl border transition flex items-center space-x-1 text-xs font-bold ${
                      isDef 
                        ? 'opacity-50 cursor-not-allowed border-slate-200 dark:border-slate-800 text-slate-400' 
                        : isAct
                        ? 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer'
                    }`}
                    title={isDef ? 'Default state cannot be deactivated' : isAct ? 'Disable state' : 'Enable state'}
                  >
                    {isAct ? (
                      <ToggleRight className="w-5 h-5 text-emerald-500" />
                    ) : (
                      <ToggleLeft className="w-5 h-5 text-slate-400" />
                    )}
                  </button>

                  {/* Delete State (Protected for TN) */}
                  <button
                    type="button"
                    onClick={() => handleDelete(st.code)}
                    disabled={st.code === 'TN'}
                    className={`p-2 rounded-xl border transition ${
                      st.code === 'TN'
                        ? 'opacity-30 cursor-not-allowed border-slate-200 dark:border-slate-800 text-slate-400'
                        : 'border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shadow-2xs'
                    }`}
                    title={st.code === 'TN' ? 'Base Tamil Nadu state cannot be deleted' : `Delete ${st.code}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>

                </div>

              </div>
            );
          })}
        </div>

      </div>

      {/* ── ADD STATE MODAL ── */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative">
            
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center space-x-2">
                <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Add Vehicle State
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Register a new state prefix for lorry numbers (e.g. KA, KL, TS)
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="mt-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitAddState} className="mt-4 space-y-4">
              
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  State Code (2 Letters) *
                </label>
                <input
                  type="text"
                  required
                  maxLength={2}
                  placeholder="KA"
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-lg font-mono font-black uppercase text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">
                  Must be 2 uppercase characters (e.g. KA, KL, TS, MH)
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  Full State Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Karnataka"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  Description / Transit Corridor
                </label>
                <input
                  type="text"
                  placeholder="Interstate haulage / Port logistics"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="pt-2">
                <label className="flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.is_default}
                    onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
                    className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <span>Set as primary default operating state</span>
                </label>
              </div>

              <div className="flex items-center justify-end space-x-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold uppercase tracking-wider shadow-md shadow-blue-600/20 cursor-pointer"
                >
                  Register State
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

    </div>
  );
};
