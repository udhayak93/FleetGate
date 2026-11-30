// src/components/admin/AdminVehicleRegistry.jsx
import React, { useState, useMemo, useEffect } from 'react';
import { format } from 'date-fns';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { 
  getRegisteredVehicles, 
  saveRegisteredVehicle, 
  deleteRegisteredVehicle 
} from '../../utils/vehicleRegistry';
import { logAuditEvent } from '../../utils/auditLogger';
import { formatStrictLorryNumber, isValidLorryNumber } from '../../utils/vehicleFormatter';
import { 
  Search, 
  Plus, 
  Edit3, 
  Trash2, 
  History, 
  Database, 
  Building, 
  Phone, 
  User, 
  X,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ChevronDown
} from 'lucide-react';

export const AdminVehicleRegistry = ({ 
  movements = [], 
  onSelectVehicleHistory 
}) => {
  const [registryVehicles, setRegistryVehicles] = useState(getRegisteredVehicles());
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'ACTIVE' | 'FLAGGED' | 'INSIDE'
  
  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState(null);
  const [formData, setFormData] = useState({
    plate_number: '',
    transporter: '',
    vehicle_type: '12-Wheeler',
    driver_name: '',
    driver_phone: '',
    status: 'ACTIVE',
    notes: ''
  });
  const [formError, setFormError] = useState(null);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 12;

  // Listen to registry updates
  useEffect(() => {
    const handleUpdate = () => {
      setRegistryVehicles(getRegisteredVehicles());
    };
    window.addEventListener('fleetgate_vehicles_updated', handleUpdate);
    return () => window.removeEventListener('fleetgate_vehicles_updated', handleUpdate);
  }, []);

  // Merge registry vehicles with all vehicles ever appearing in movements
  const consolidatedVehicles = useMemo(() => {
    const map = new Map();

    // 1. Load from saved registry
    registryVehicles.forEach(v => {
      const cleanPlate = v.plate_number.toUpperCase().replace(/\s+/g, '');
      map.set(cleanPlate, {
        plate_number: v.plate_number,
        transporter: v.transporter || 'General Fleet',
        vehicle_type: v.vehicle_type || '12-Wheeler',
        driver_name: v.driver_name || '',
        driver_phone: v.driver_phone || '',
        status: v.status || 'ACTIVE',
        notes: v.notes || '',
        registered_at: v.registered_at,
        isCustomRegistered: true,
        totalVisits: 0,
        isCurrentlyInside: false,
        lastSeen: null
      });
    });

    // 2. Accumulate movement stats for all vehicles
    movements.forEach(m => {
      const plate = (m.plate_number || '').trim().toUpperCase();
      const cleanPlate = plate.replace(/\s+/g, '');
      if (!cleanPlate) return;

      if (!map.has(cleanPlate)) {
        map.set(cleanPlate, {
          plate_number: plate,
          transporter: 'General Fleet',
          vehicle_type: m.wheel_type || m.vehicle_type || '12-Wheeler',
          driver_name: '',
          driver_phone: '',
          status: 'ACTIVE',
          notes: '',
          registered_at: m.created_at || m.entry_time,
          isCustomRegistered: false,
          totalVisits: 0,
          isCurrentlyInside: false,
          lastSeen: null
        });
      }

      const item = map.get(cleanPlate);
      item.totalVisits += 1;
      if (m.is_active_inside && m.status === 'IN') {
        item.isCurrentlyInside = true;
      }
      if (!item.lastSeen || new Date(m.entry_time) > new Date(item.lastSeen)) {
        item.lastSeen = m.entry_time;
      }
    });

    return Array.from(map.values());
  }, [registryVehicles, movements]);

  // Total unique registered vehicles count across all time
  const totalRegisteredCount = consolidatedVehicles.length;

  // Filtered vehicles
  const filteredVehicles = useMemo(() => {
    let list = consolidatedVehicles;

    if (searchQuery.trim()) {
      const q = searchQuery.toUpperCase().replace(/\s+/g, '');
      list = list.filter(v => {
        const p = v.plate_number.toUpperCase().replace(/\s+/g, '');
        const t = (v.transporter || '').toUpperCase();
        const d = (v.driver_name || '').toUpperCase();
        return p.includes(q) || t.includes(searchQuery.toUpperCase()) || d.includes(searchQuery.toUpperCase());
      });
    }

    if (statusFilter === 'INSIDE') {
      list = list.filter(v => v.isCurrentlyInside);
    } else if (statusFilter === 'ACTIVE') {
      list = list.filter(v => v.status === 'ACTIVE');
    } else if (statusFilter === 'FLAGGED') {
      list = list.filter(v => v.status === 'FLAGGED');
    }

    return list.sort((a, b) => b.totalVisits - a.totalVisits);
  }, [consolidatedVehicles, searchQuery, statusFilter]);

  // Pagination calculation
  const totalPages = Math.ceil(filteredVehicles.length / itemsPerPage) || 1;
  const paginatedVehicles = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredVehicles.slice(start, start + itemsPerPage);
  }, [filteredVehicles, currentPage, itemsPerPage]);

  const handleOpenAdd = () => {
    setEditingVehicle(null);
    setFormData({
      plate_number: '',
      transporter: '',
      vehicle_type: '12-Wheeler',
      driver_name: '',
      driver_phone: '',
      status: 'ACTIVE',
      notes: ''
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (v) => {
    setEditingVehicle(v);
    setFormData({
      plate_number: v.plate_number,
      transporter: v.transporter,
      vehicle_type: v.vehicle_type,
      driver_name: v.driver_name,
      driver_phone: v.driver_phone,
      status: v.status,
      notes: v.notes
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setFormError(null);

    const norm = formatStrictLorryNumber(formData.plate_number);
    if (!isValidLorryNumber(norm)) {
      setFormError('Please enter valid vehicle plate format (e.g. TN 20 BV 4231 or AP 21 BV 1234).');
      return;
    }

    const res = saveRegisteredVehicle({
      ...formData,
      plate_number: norm
    });

    if (res.success) {
      logAuditEvent({
        action: editingVehicle ? 'VEHICLE_UPDATED' : 'VEHICLE_REGISTERED',
        target: norm,
        details: `Vehicle registry updated. Transporter: ${formData.transporter || 'General'}, Status: ${formData.status}`
      });
      setIsModalOpen(false);
    } else {
      setFormError(res.error || 'Failed to save vehicle.');
    }
  };

  const handleDelete = (plate) => {
    if (confirm(`Remove vehicle ${plate} from registered database?`)) {
      deleteRegisteredVehicle(plate);
      logAuditEvent({
        action: 'VEHICLE_DELETED',
        target: plate,
        details: 'Vehicle registry record deleted by Admin.',
        severity: 'warning'
      });
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      
      {/* ── TOP HEADER & ACTIONS ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
            <Database className="w-5 h-5 text-amber-500" />
            <span>Centralised Vehicle Registry</span>
            <span className="text-xs font-mono font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-full border border-amber-300 dark:border-amber-800">
              {totalRegisteredCount} Total Vehicles
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Master database of all authorized transport lorries, transporters, and lifetime visits.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          className="flex items-center justify-center space-x-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs shadow-md transition self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>Register New Vehicle</span>
        </button>
      </div>

      {/* ── SEARCH & FILTER TOOLBAR ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search by plate number, transporter, or driver..."
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full pl-9 pr-4 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
          />
        </div>

        <div className="flex items-center space-x-1.5 self-start sm:self-auto">
          {[
            { id: 'ALL', label: 'All' },
            { id: 'INSIDE', label: 'In Yard' },
            { id: 'ACTIVE', label: 'Active' },
            { id: 'FLAGGED', label: 'Flagged' }
          ].map(f => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setStatusFilter(f.id);
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                statusFilter === f.id
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── VEHICLES GRID / TABLE ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-slate-100/95 dark:bg-slate-950/95 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4">Vehicle Plate</th>
                <th className="py-3 px-4">Transporter</th>
                <th className="py-3 px-4">Vehicle Type</th>
                <th className="py-3 px-4">Driver / Contact</th>
                <th className="py-3 px-4">Yard Status</th>
                <th className="py-3 px-4 text-center">Lifetime Trips</th>
                <th className="py-3 px-4">Last Seen</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
              {paginatedVehicles.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400 text-xs">
                    No vehicles found matching search criteria.
                  </td>
                </tr>
              ) : (
                paginatedVehicles.map(v => {
                  return (
                    <tr key={v.plate_number} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                      
                      {/* Plate */}
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectVehicleHistory(v.plate_number)}
                          className="hover:text-amber-500 hover:underline flex items-center space-x-1.5 cursor-pointer text-left"
                          title="Click to view full visit history"
                        >
                          <TipperTruckIcon className="w-4 h-4 text-slate-400" />
                          <span>{v.plate_number}</span>
                        </button>
                      </td>

                      {/* Transporter */}
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                        {v.transporter}
                      </td>

                      {/* Type */}
                      <td className="py-3.5 px-4">
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                          {v.vehicle_type}
                        </span>
                      </td>

                      {/* Driver */}
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                        {v.driver_name ? (
                          <div>
                            <div className="font-semibold text-slate-800 dark:text-slate-200">{v.driver_name}</div>
                            {v.driver_phone && <div className="text-[10px]">{v.driver_phone}</div>}
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        {v.isCurrentlyInside ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 animate-pulse">
                            ● In Yard
                          </span>
                        ) : v.status === 'FLAGGED' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-300">
                            Flagged
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            Outside
                          </span>
                        )}
                      </td>

                      {/* Total Visits */}
                      <td className="py-3.5 px-4 text-center font-mono font-bold text-amber-600 dark:text-amber-400">
                        {v.totalVisits}
                      </td>

                      {/* Last Seen */}
                      <td className="py-3.5 px-4 text-xs text-slate-500">
                        {v.lastSeen ? format(new Date(v.lastSeen), 'dd MMM yyyy, hh:mm a') : '-'}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end space-x-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectVehicleHistory(v.plate_number)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                            title="View Lifetime History"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(v)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition cursor-pointer"
                            title="Edit Vehicle"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {v.isCustomRegistered && (
                            <button
                              type="button"
                              onClick={() => handleDelete(v.plate_number)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                              title="Delete Record"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>

                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div className="p-3.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <div>
            Showing {(currentPage - 1) * itemsPerPage + 1} to {Math.min(currentPage * itemsPerPage, filteredVehicles.length)} of {filteredVehicles.length} vehicles
          </div>
          <div className="flex items-center space-x-1">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono font-bold px-2 text-slate-800 dark:text-slate-200">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ── ADD / EDIT VEHICLE MODAL ── */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-black flex items-center space-x-2">
                <Database className="w-4 h-4 text-amber-500" />
                <span>{editingVehicle ? 'Edit Registered Vehicle' : 'Register New Vehicle'}</span>
              </h3>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-900 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Vehicle Plate Number (Required)
                </label>
                <input
                  type="text"
                  placeholder="e.g. TN 20 BV 4231 or AP 21 BV 1234"
                  value={formData.plate_number}
                  onChange={(e) => setFormData({ ...formData, plate_number: e.target.value.toUpperCase() })}
                  disabled={Boolean(editingVehicle)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Transporter / Fleet Owner
                </label>
                <input
                  type="text"
                  placeholder="e.g. KPR Logistics"
                  value={formData.transporter}
                  onChange={(e) => setFormData({ ...formData, transporter: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Vehicle Type
                  </label>
                  <div className="relative">
                    <select
                      value={formData.vehicle_type}
                      onChange={(e) => setFormData({ ...formData, vehicle_type: e.target.value })}
                      className="w-full appearance-none pl-3 pr-8 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium cursor-pointer"
                    >
                      <option value="12-Wheeler">12-Wheeler</option>
                      <option value="10-Wheeler">10-Wheeler</option>
                      <option value="14-Wheeler">14-Wheeler</option>
                      <option value="16-Wheeler">16-Wheeler</option>
                      <option value="6-Wheeler">6-Wheeler</option>
                      <option value="Other">Other</option>
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>

                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Registry Status
                  </label>
                  <div className="relative">
                    <select
                      value={formData.status}
                      onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                      className="w-full appearance-none pl-3 pr-8 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium cursor-pointer"
                    >
                      <option value="ACTIVE">ACTIVE (Authorized)</option>
                      <option value="FLAGGED">FLAGGED (Review Required)</option>
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Default Driver Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. S. Raman"
                    value={formData.driver_name}
                    onChange={(e) => setFormData({ ...formData, driver_name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                  />
                </div>

                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Driver Phone #
                  </label>
                  <input
                    type="text"
                    placeholder="+91 98400 00000"
                    value={formData.driver_phone}
                    onChange={(e) => setFormData({ ...formData, driver_phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Notes / Operational Remarks
                </label>
                <textarea
                  rows={2}
                  placeholder="Special instructions or permits..."
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl transition"
                >
                  {editingVehicle ? 'Update Vehicle' : 'Register Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};
