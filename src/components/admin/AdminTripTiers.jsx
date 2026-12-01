// src/components/admin/AdminTripTiers.jsx
import React, { useState, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { logAuditEvent } from '../../utils/auditLogger';
import { getTripColorConfig, getTripOrdinal } from '../../utils/vehicleFormatter';
import { 
  TrendingUp, 
  Plus, 
  Trash2, 
  RotateCcw, 
  ShieldCheck, 
  CheckCircle2, 
  AlertTriangle, 
  X, 
  Truck, 
  Sparkles, 
  Info,
  Calendar,
  Layers
} from 'lucide-react';

export const AdminTripTiers = ({
  tripTiers = [],
  addTripTier,
  deleteTripTier,
  resetTripTiers,
  movements = []
}) => {
  const { profile } = useAuth();

  // Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [nextTierNumber, setNextTierNumber] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [formError, setFormError] = useState(null);
  const [formSuccess, setFormSuccess] = useState(null);

  // Compute today's date string YYYY-MM-DD
  const todayDateStr = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  // Compute vehicle statistics per trip tier for today
  const tierStats = useMemo(() => {
    // Group movements by plate_number for today to determine highest completed or active trip
    const lorryMaxTripsToday = {};
    let maxRecordedTripToday = 0;

    (movements || []).forEach(m => {
      const dt = m.entry_time ? m.entry_time.slice(0, 10) : '';
      if (dt === todayDateStr && m.plate_number) {
        const plate = m.plate_number.trim().toUpperCase();
        const trip = parseInt(m.trip_number || 1, 10);
        if (!lorryMaxTripsToday[plate] || trip > lorryMaxTripsToday[plate]) {
          lorryMaxTripsToday[plate] = trip;
        }
        if (trip > maxRecordedTripToday) {
          maxRecordedTripToday = trip;
        }
      }
    });

    // Count distinct lorries per tier (highest trip reached today)
    const counts = {};
    Object.values(lorryMaxTripsToday).forEach(tripNum => {
      counts[tripNum] = (counts[tripNum] || 0) + 1;
    });

    const totalActiveLorriesToday = Object.keys(lorryMaxTripsToday).length;

    return {
      counts,
      maxRecordedTripToday,
      totalActiveLorriesToday
    };
  }, [movements, todayDateStr]);

  // Suggested next tier number
  const calculatedNextTier = useMemo(() => {
    const existingNums = tripTiers.map(t => t.tier);
    const maxTier = existingNums.length > 0 ? Math.max(...existingNums) : 0;
    return maxTier + 1;
  }, [tripTiers]);

  const handleOpenAddModal = (suggestedNum = null) => {
    const num = suggestedNum || calculatedNextTier;
    setNextTierNumber(num);
    setCustomLabel(`${num}${getTripOrdinal(num)} Trip`);
    setFormError(null);
    setFormSuccess(null);
    setIsAddModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsAddModalOpen(false);
    setFormError(null);
    setFormSuccess(null);
  };

  const handleCreateTier = (e) => {
    e.preventDefault();
    setFormError(null);

    const num = parseInt(nextTierNumber, 10);
    if (isNaN(num) || num < 1) {
      setFormError('Trip tier must be a positive number (e.g. 6, 7, 8).');
      return;
    }

    if (tripTiers.some(t => t.tier === num)) {
      setFormError(`Trip Tier ${num} (${num}${getTripOrdinal(num)} Trip) already exists.`);
      return;
    }

    const label = customLabel.trim() || `${num}${getTripOrdinal(num)} Trip`;

    try {
      addTripTier(num, label);

      logAuditEvent({
        action: 'ADD_TRIP_TIER',
        entity: 'TRIP_TIER',
        entityId: `tier_${num}`,
        details: {
          tier: num,
          label,
          createdBy: profile?.email || 'admin'
        }
      });

      setFormSuccess(`Successfully added ${label}!`);
      setTimeout(() => {
        handleCloseModal();
      }, 700);
    } catch (err) {
      setFormError(err.message || 'Failed to add trip tier.');
    }
  };

  const handleDelete = (tier) => {
    if (tripTiers.length <= 1) {
      alert('At least one trip category must remain.');
      return;
    }

    if (window.confirm(`Are you sure you want to remove ${tier.label}? It will be hidden from Daily Reports & Audit immediately.`)) {
      try {
        deleteTripTier(tier.tier);

        logAuditEvent({
          action: 'DELETE_TRIP_TIER',
          entity: 'TRIP_TIER',
          entityId: `tier_${tier.tier}`,
          details: {
            tier: tier.tier,
            label: tier.label,
            deletedBy: profile?.email || 'admin'
          }
        });
      } catch (err) {
        alert(err.message || 'Failed to delete trip tier.');
      }
    }
  };

  const handleResetToStandard = () => {
    if (window.confirm('Reset all trip tiers to the default 1st through 5th trips?')) {
      try {
        resetTripTiers();

        logAuditEvent({
          action: 'RESET_TRIP_TIERS',
          entity: 'TRIP_TIER',
          entityId: 'reset_default',
          details: {
            resetBy: profile?.email || 'admin'
          }
        });
      } catch (err) {
        alert(err.message || 'Failed to reset trip tiers.');
      }
    }
  };

  const standardTiers = tripTiers.filter(t => t.tier <= 5);
  const customTiers = tripTiers.filter(t => t.tier > 5);
  const isCustomConfig =
    tripTiers.length !== 5 ||
    ![1, 2, 3, 4, 5].every((n, i) => tripTiers[i]?.tier === n);

  return (
    <div className="space-y-6">
      
      {/* ── HEADER BANNER ── */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-3">
              <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20">
                <TrendingUp className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                  Trip Tier Management
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium">
                  Configure trip categories shown in Daily Reports & Audit (default 1st–5th trips). Administrators can add new trip categories (6th, 7th, 8th, etc.) or remove existing ones on demand.
                </p>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
            {isCustomConfig && (
              <button
                type="button"
                onClick={handleResetToStandard}
                className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition-colors shadow-sm"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to 1–5</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleOpenAddModal()}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-slate-950 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 shadow-md shadow-amber-500/20 active:scale-95 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Add Trip Category</span>
            </button>
          </div>
        </div>

        {/* ── KPI HIGHLIGHTS ── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-slate-100 dark:border-slate-800/80">
          
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-blue-500" />
              Total Configured
            </span>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-1">
              {tripTiers.length} <span className="text-xs font-normal text-slate-400">Tiers</span>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Active report categories</p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Default Tiers
            </span>
            <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
              {standardTiers.length} <span className="text-xs font-normal text-slate-400">(1st – 5th)</span>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Default baseline trips</p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-purple-500" />
              Extra Admin Tiers
            </span>
            <div className="text-xl font-black text-purple-600 dark:text-purple-400 mt-1">
              {customTiers.length} <span className="text-xs font-normal text-slate-400">Extra</span>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              {customTiers.length > 0 ? customTiers.map(t => `${t.tier}${getTripOrdinal(t.tier)}`).join(', ') : 'None added yet'}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-amber-500" />
              Peak Trip Today
            </span>
            <div className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
              {tierStats.maxRecordedTripToday > 0 ? `${tierStats.maxRecordedTripToday}${getTripOrdinal(tierStats.maxRecordedTripToday)} Trip` : 'No Trips'}
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              {tierStats.totalActiveLorriesToday} distinct lorries today
            </p>
          </div>

        </div>
      </div>

      {/* ── QUICK PRESETS BAR (Add 6th, 7th, 8th, etc.) ── */}
      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].some(n => !tripTiers.some(t => t.tier === n)) && (
        <div className="p-4 rounded-xl bg-amber-500/5 border border-amber-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center space-x-2 text-xs font-medium text-amber-800 dark:text-amber-300">
            <Sparkles className="w-4 h-4 text-amber-500 flex-shrink-0" />
            <span>Need more trip categories in Daily Reports & Audit? Quick add:</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
              .filter(n => !tripTiers.some(t => t.tier === n))
              .slice(0, 5)
              .map(n => (
                <button
                  key={n}
                  type="button"
                  onClick={() => handleOpenAddModal(n)}
                  className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 transition-colors cursor-pointer"
                >
                  + Add {n}{getTripOrdinal(n)} Trip
                </button>
              ))}
          </div>
        </div>
      )}

      {/* ── TIERS GRID ── */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm transition-colors space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-500" />
            Configured Trip Tiers ({tripTiers.length})
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Live counts reflect today's distinct vehicles
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {tripTiers.map((tier) => {
            const colorCfg = getTripColorConfig(tier.tier);
            const countToday = tierStats.counts[tier.tier] || 0;
            const isDefaultTier = tier.tier <= 5;

            return (
              <div
                key={tier.tier}
                className="relative rounded-2xl p-4 border transition-all duration-200 hover:shadow-md flex flex-col justify-between space-y-3 bg-slate-50/50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700/80"
              >
                {/* Header Badge & Action */}
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-2">
                    <span className={`inline-flex items-center px-3 py-1 rounded-xl text-xs font-black border ${colorCfg.badge}`}>
                      {tier.label}
                    </span>
                    {isDefaultTier ? (
                      <span className="text-[10px] font-semibold text-slate-400 bg-slate-100 dark:bg-slate-700/50 px-2 py-0.5 rounded-md flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 text-emerald-500" />
                        Default
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 bg-purple-500/10 border border-purple-500/20 px-2 py-0.5 rounded-md">
                        Custom
                      </span>
                    )}
                  </div>

                  {tripTiers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDelete(tier)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                      title={`Remove ${tier.label}`}
                      aria-label={`Remove ${tier.label}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Body Details */}
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Tier Level:
                    </span>
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Milestone {tier.tier}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between pt-1 border-t border-slate-200/60 dark:border-slate-700/50">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Truck className="w-3.5 h-3.5 text-slate-400" />
                      Today's Lorries:
                    </span>
                    <span className={`text-sm font-black ${countToday > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                      {countToday} {countToday === 1 ? 'vehicle' : 'vehicles'}
                    </span>
                  </div>
                </div>

                {/* Footer description */}
                <div className="pt-2 text-[11px] text-slate-400 dark:text-slate-500 border-t border-slate-200/40 dark:border-slate-800">
                  {tier.tier === 1 && 'First entry & gate pass processing'}
                  {tier.tier === 2 && 'Second gate visit & turnaround'}
                  {tier.tier === 3 && 'Third roundtrip transit visit'}
                  {tier.tier === 4 && 'Fourth roundtrip transit visit'}
                  {tier.tier === 5 && 'High-frequency 5th roundtrip visit'}
                  {tier.tier === 6 && 'High-volume 6th roundtrip visit'}
                  {tier.tier === 7 && 'High-volume 7th roundtrip visit'}
                  {tier.tier >= 8 && `Extended extra tier #${tier.tier}`}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── MODAL: ADD EXTRA TRIP TIER ── */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-7 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-6">
            
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 rounded-2xl bg-amber-500/10 text-amber-500 border border-amber-500/20">
                  <TrendingUp className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white">
                    Add Extra Trip Tier
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Define an additional visit classification milestone
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Error / Success Notifications */}
            {formError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                <span>{formError}</span>
              </div>
            )}
            {formSuccess && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-semibold flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                <span>{formSuccess}</span>
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleCreateTier} className="space-y-4">
              
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  Trip Number (Tier Milestone)
                </label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  required
                  value={nextTierNumber}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNextTierNumber(val);
                    const n = parseInt(val, 10);
                    if (!isNaN(n) && n > 0) {
                      setCustomLabel(`${n}${getTripOrdinal(n)} Trip`);
                    }
                  }}
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="e.g. 6"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Enter any unused trip number (e.g. 6 for 6th Trip, 7 for 7th Trip, 8 for 8th Trip).
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  Display Label
                </label>
                <input
                  type="text"
                  required
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-semibold text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="e.g. 8th Trip"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Label displayed on Staff dashboard filter cards and executive reports.
                </p>
              </div>

              {/* Preview */}
              {nextTierNumber && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Card Preview</span>
                  <div className="flex items-center space-x-2 pt-1">
                    <span className={`inline-flex items-center px-3 py-1 rounded-xl text-xs font-black border ${getTripColorConfig(parseInt(nextTierNumber, 10) || 8).badge}`}>
                      {customLabel || `${nextTierNumber}th Trip`}
                    </span>
                    <span className="text-xs text-slate-500">
                      → Will filter lorries on their {nextTierNumber}{getTripOrdinal(parseInt(nextTierNumber, 10) || 8)} trip
                    </span>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 shadow-md shadow-amber-500/20 active:scale-95 transition-all"
                >
                  Add Trip Tier
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

    </div>
  );
};
