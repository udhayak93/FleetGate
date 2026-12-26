// src/components/staff/StaffEntryScreen.jsx
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLorryData } from '../../context/LorryDataContext';
import { resolveDefaultTeamForSite } from '../../utils/teamOrder';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { ThemeToggle } from '../common/ThemeToggle';
import { CustomSelect } from '../common/CustomSelect';
import { formatStrictLorryNumber, isValidLorryNumber, normalizeVehicleTyping, applyCursorSafePlateInput } from '../../utils/vehicleFormatter';
import { 
  ArrowDownLeft, 
  ArrowUpRight, 
  Clock, 
  CheckCircle2, 
  AlertCircle, 
  Search, 
  LogOut, 
  User, 
  Users, 
  Calendar, 
  Phone, 
  FileText, 
  RotateCcw, 
  ChevronRight, 
  Truck,
  Check,
  X,
  ChevronDown
} from 'lucide-react';
import { format } from 'date-fns';

export const StaffEntryScreen = () => {
  const { profile, logout } = useAuth();
  const { 
    movements = [], 
    teams = [], 
    activeLocation = 'Site A',
    recordEntry, 
    recordExit, 
    checkLorryInsideStatus,
    refreshData 
  } = useLorryData();

  // Active Entry Tab: 'IN' | 'OUT'
  const [activeEntryTab, setActiveEntryTab] = useState('IN');

  // Form State: Vehicle IN
  const [inPlateNumber, setInPlateNumber] = useState('');
  const [vehicleType, setVehicleType] = useState('12 Wheel Tipper');
  const [wheelType, setWheelType] = useState('12 Wheel');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [inError, setInError] = useState(null);
  const [inSuccessMsg, setInSuccessMsg] = useState(null);
  const [isSubmittingIn, setIsSubmittingIn] = useState(false);
  const inLockRef = useRef(false);
  const outLockRef = useRef(false);

  // Form State: Vehicle OUT
  const [outSearchQuery, setOutSearchQuery] = useState('');
  const [selectedInsideLorry, setSelectedInsideLorry] = useState(null);
  const [outRemarks, setOutRemarks] = useState('');
  const [outError, setOutError] = useState(null);
  const [outSuccessMsg, setOutSuccessMsg] = useState(null);
  const [isSubmittingOut, setIsSubmittingOut] = useState(false);

  // Activity Table State
  const [tableSearchQuery, setTableSearchQuery] = useState('');
  const [tableStatusFilter, setTableStatusFilter] = useState('ALL'); // 'ALL' | 'INSIDE' | 'OUTSIDE' | 'MULTI'

  // Live IST Clock
  const [currentTime, setCurrentTime] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Set default team (Site A -> Team 1, Site B -> Team 2)
  useEffect(() => {
    const defTeam = resolveDefaultTeamForSite(teams, activeLocation);
    if (defTeam?.id && !selectedTeamId) {
      setSelectedTeamId(defTeam.id);
    }
  }, [teams, activeLocation, selectedTeamId]);

  // Today IST String
  const todayIST = useMemo(() => {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }, []);

  const getMovementISTDate = (m) => {
    const time = m.entry_time || m.created_at;
    if (!time) return '';
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date(time));
    } catch {
      return '';
    }
  };

  // Filter Today's movements
  const todayMovements = useMemo(() => {
    return movements.filter(m => getMovementISTDate(m) === todayIST);
  }, [movements, todayIST]);

  // Vehicles currently inside
  const insideVehicles = useMemo(() => {
    return movements.filter(m => m.is_active_inside && m.status === 'IN');
  }, [movements]);

  // Today's Metrics
  const todayStats = useMemo(() => {
    let inCount = 0;
    let outCount = 0;
    let completedCount = 0;
    const plateCounts = {};

    todayMovements.forEach(m => {
      if (m.entry_time) inCount++;
      if (m.exit_time || m.status === 'OUT') outCount++;
      if (m.entry_time && (m.exit_time || m.status === 'OUT')) completedCount++;
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (p) plateCounts[p] = (plateCounts[p] || 0) + 1;
    });

    const multiTripCount = Object.values(plateCounts).filter(c => c >= 2).length;

    return {
      inCount,
      outCount,
      insideCount: insideVehicles.length,
      completedCount,
      multiTripCount
    };
  }, [todayMovements, insideVehicles]);

  // Filtered inside vehicles for OUT tab
  const filteredInsideVehicles = useMemo(() => {
    if (!outSearchQuery.trim()) return insideVehicles;
    const q = outSearchQuery.toUpperCase().replace(/\s+/g, '');
    return insideVehicles.filter(m => {
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      const d = (m.driver_name || '').toUpperCase();
      return p.includes(q) || d.includes(q);
    });
  }, [insideVehicles, outSearchQuery]);

  // Filtered Table Movements
  const filteredTableMovements = useMemo(() => {
    let list = todayMovements;

    if (tableStatusFilter === 'INSIDE') {
      list = list.filter(m => m.is_active_inside && m.status === 'IN');
    } else if (tableStatusFilter === 'OUTSIDE') {
      list = list.filter(m => m.status === 'OUT' || Boolean(m.exit_time));
    } else if (tableStatusFilter === 'MULTI') {
      const plateCounts = {};
      todayMovements.forEach(m => {
        const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        if (p) plateCounts[p] = (plateCounts[p] || 0) + 1;
      });
      list = list.filter(m => {
        const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        return (plateCounts[p] || 0) >= 2;
      });
    }

    if (tableSearchQuery.trim()) {
      const q = tableSearchQuery.toUpperCase().replace(/\s+/g, '');
      list = list.filter(m => {
        const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        const r = (m.remarks || '').toUpperCase();
        const d = (m.driver_name || '').toUpperCase();
        return p.includes(q) || r.includes(q) || d.includes(q);
      });
    }

    return [...list].sort((a, b) => new Date(b.entry_time || 0) - new Date(a.entry_time || 0));
  }, [todayMovements, tableStatusFilter, tableSearchQuery]);

  // Handle Vehicle IN Submit
  const handleInSubmit = async (e) => {
    e.preventDefault();
    if (inLockRef.current || isSubmittingIn) return;
    setInError(null);
    setInSuccessMsg(null);

    const norm = formatStrictLorryNumber(inPlateNumber);
    if (!isValidLorryNumber(norm)) {
      setInError('Strict format required: TN [2 Digits] [1-2 Letters] [4 Digits] (e.g. TN 20 BV 4231).');
      return;
    }

    // Check duplicate globally across all sites
    const insideCheck = checkLorryInsideStatus(norm);
    if (insideCheck.isInside) {
      const existingSite = insideCheck.existingSite || 'another site';
      setInError(`Vehicle ${norm} is ALREADY inside ${existingSite}. Must record OUT at ${existingSite} before entering again.`);
      return;
    }

    const activeTeam = teams.find(t => t.id === selectedTeamId) || teams[0];

    inLockRef.current = true;
    setIsSubmittingIn(true);
    try {
      const res = await recordEntry({
        plateNumber: norm,
        location: activeLocation,
        entryGate: activeLocation,
        vehicleType,
        wheelType,
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        remarks: remarks.trim(),
        team: activeTeam ? activeTeam.name : 'Team 1',
        team_name: activeTeam ? activeTeam.name : 'Team 1',
        team_id: activeTeam?.id || selectedTeamId,
        entryTime: new Date().toISOString()
      });

      if (res.success) {
        setInSuccessMsg(`✓ Vehicle ${norm} registered IN successfully!`);
        setInPlateNumber('');
        setRemarks('');
        setDriverName('');
        setDriverPhone('');
      } else {
        setInError(res.error || 'Failed to record entry.');
      }
    } finally {
      inLockRef.current = false;
      setIsSubmittingIn(false);
    }
  };

  // Handle Vehicle OUT Submit
  const handleOutSubmit = async (e) => {
    e.preventDefault();
    if (outLockRef.current || isSubmittingOut) return;
    setOutError(null);
    setOutSuccessMsg(null);

    if (!selectedInsideLorry) {
      setOutError('Please select a vehicle currently inside the yard.');
      return;
    }

    outLockRef.current = true;
    setIsSubmittingOut(true);
    try {
      const res = await recordExit({
        movementId: selectedInsideLorry.id,
        plateNumber: selectedInsideLorry.plate_number,
        location: activeLocation,
        exitGate: activeLocation,
        exitTime: new Date().toISOString(),
        exitRemarks: outRemarks.trim()
      });

      if (res.success) {
        setOutSuccessMsg(`✓ Vehicle ${selectedInsideLorry.plate_number} cleared OUT successfully!`);
        setSelectedInsideLorry(null);
        setOutRemarks('');
      } else {
        setOutError(res.error || 'Failed to record exit.');
      }
    } finally {
      outLockRef.current = false;
      setIsSubmittingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col font-sans transition-colors">
      
      {/* ── TOP HEADER ── */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-16 gap-3">
            
            {/* Brand Logo & Title */}
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-emerald-600 flex items-center justify-center text-slate-950 shadow-md shadow-emerald-500/20">
                <TipperTruckIcon className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <span className="text-base font-black tracking-tight text-slate-900 dark:text-white">
                    FLEET<span className="text-emerald-500">GATE</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                    Gate Staff Workspace
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium hidden sm:block">
                  Vehicle IN/OUT Gate Operations & Real-Time Logging
                </p>
              </div>
            </div>

            {/* Right: Date, Staff Profile, Theme & Logout */}
            <div className="flex items-center space-x-3">
              
              {/* Live Time Badge */}
              <div className="hidden md:flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                <Clock className="w-3.5 h-3.5 text-emerald-500" />
                <span>{currentTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}</span>
                <span className="text-slate-400 font-sans font-normal text-[10px]">IST</span>
              </div>

              {/* Theme Toggle */}
              <ThemeToggle />

              {/* Staff Profile & Logout */}
              <div className="flex items-center space-x-2 pl-2 border-l border-slate-200 dark:border-slate-800">
                <div className="text-right hidden sm:block">
                  <div className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                    {profile?.full_name || 'Gate Security Staff'}
                  </div>
                  <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                    Gate Security Staff &bull; Active
                  </div>
                </div>

                <button
                  type="button"
                  onClick={logout}
                  className="flex items-center space-x-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold transition cursor-pointer"
                  title="Sign Out of Gate Workspace"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>

            </div>

          </div>
        </div>
      </header>

      {/* ── MAIN CONTENT WORKSPACE ── */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6">
        
        {/* Welcome Banner & Operation Selector */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <h1 className="text-lg font-black text-slate-900 dark:text-white">
                Welcome, {profile?.full_name || 'Gate Staff'}
              </h1>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Select an action card below to log vehicle arrivals (IN) or dispatch exits (OUT).
            </p>
          </div>

          {/* Action Tabs: IN vs OUT */}
          <div className="flex p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => { setActiveEntryTab('IN'); setInError(null); setInSuccessMsg(null); }}
              className={`flex items-center space-x-2 px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition cursor-pointer ${
                activeEntryTab === 'IN'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4 stroke-[3]" />
              <span>Vehicle IN Entry</span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveEntryTab('OUT'); setOutError(null); setOutSuccessMsg(null); }}
              className={`flex items-center space-x-2 px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition cursor-pointer relative ${
                activeEntryTab === 'OUT'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ArrowUpRight className="w-4 h-4 stroke-[3]" />
              <span>Vehicle OUT Entry</span>
              {insideVehicles.length > 0 && (
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                  activeEntryTab === 'OUT' ? 'bg-white text-blue-700' : 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                }`}>
                  {insideVehicles.length} Inside
                </span>
              )}
            </button>
          </div>
        </div>

        {/* ── SECTION 2: ENTRY FORMS (IN / OUT) ── */}
        {activeEntryTab === 'IN' ? (
          /* ================= VEHICLE IN ACTION CARD ================= */
          <div className="bg-white dark:bg-slate-900 border-2 border-emerald-500/30 rounded-3xl p-6 shadow-sm animate-fadeIn space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-black">
                  <ArrowDownLeft className="w-5 h-5 stroke-[2.5]" />
                </div>
                <div>
                  <h2 className="text-base font-black text-slate-900 dark:text-white">
                    Record Vehicle IN Entry
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Verify lorry plate and driver details before granting gate transit access.
                  </p>
                </div>
              </div>

              <div className="text-xs text-right hidden sm:block">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Logging Officer</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">{profile?.full_name || 'Gate Staff'}</span>
              </div>
            </div>

            {/* Feedback Banners */}
            {inError && (
              <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center space-x-2 animate-shake">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                <span>{inError}</span>
              </div>
            )}

            {inSuccessMsg && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center space-x-2 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                <span>{inSuccessMsg}</span>
              </div>
            )}

            <form onSubmit={handleInSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                
                {/* 1. Vehicle Registration Number */}
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300 block uppercase text-[11px] tracking-wider">
                    Vehicle Plate Number <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. TN 20 BV 4231"
                    value={inPlateNumber}
                    onChange={(e) => applyCursorSafePlateInput(e, setInPlateNumber, normalizeVehicleTyping)}
                    onBlur={() => {
                      const formatted = formatStrictLorryNumber(inPlateNumber);
                      if (isValidLorryNumber(formatted)) setInPlateNumber(formatted);
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 font-mono font-black text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  />
                  <span className="text-[10px] text-slate-400 block">Strict TN State format (e.g. TN 20 BV 4231)</span>
                </div>

                {/* 2. Wheel Type & Vehicle Type */}
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300 block uppercase text-[11px] tracking-wider">
                    Wheel & Vehicle Classification
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <CustomSelect
                      value={wheelType}
                      onChange={(e) => setWheelType(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200"
                      iconClassName="w-3.5 h-3.5 text-slate-400 dark:text-slate-500"
                    >
                      <option value="12 Wheel">12 Wheel</option>
                      <option value="10 Wheel">10 Wheel</option>
                      <option value="14 Wheel">14 Wheel</option>
                      <option value="16 Wheel">16 Wheel</option>
                      <option value="6 Wheel">6 Wheel</option>
                    </CustomSelect>

                    <CustomSelect
                      value={vehicleType}
                      onChange={(e) => setVehicleType(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200"
                      iconClassName="w-3.5 h-3.5 text-slate-400 dark:text-slate-500"
                    >
                      <option value="12 Wheel Tipper">12 Wheel Tipper</option>
                      <option value="10 Wheel Tipper">10 Wheel Tipper</option>
                      <option value="Heavy Trailer">Heavy Trailer</option>
                      <option value="Container Carrier">Container Carrier</option>
                      <option value="General Carrier">General Carrier</option>
                    </CustomSelect>
                  </div>
                </div>

                {/* 3. Duty Team Dropdown */}
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300 block uppercase text-[11px] tracking-wider">
                    Shift Duty Team
                  </label>
                  <CustomSelect
                    value={selectedTeamId}
                    onChange={(e) => setSelectedTeamId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200"
                  >
                    {teams.filter(t => t.is_active).map(t => (
                      <option key={t.id} value={t.id}>
                        {t.name} &bull; {t.members || 'Active Shift'}
                      </option>
                    ))}
                  </CustomSelect>
                  <span className="text-[10px] text-slate-400 block">Assigned inspection team for this transit</span>
                </div>

              </div>

              {/* Row 2: Driver Details & Remarks */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300 block uppercase text-[11px] tracking-wider">
                    Driver Name (Optional)
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="e.g. S. Ramanathan"
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300 block uppercase text-[11px] tracking-wider">
                    Driver Mobile # (Optional)
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="+91 98401 23456"
                      value={driverPhone}
                      onChange={(e) => setDriverPhone(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300 block uppercase text-[11px] tracking-wider">
                    Transit Remarks / Material Purpose
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Unloading sand / Loading gravel"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
                  />
                </div>
              </div>

              {/* Submit Button Row */}
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 flex items-center space-x-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Entry timestamp and staff credentials will be recorded automatically.</span>
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingIn}
                  className="px-6 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-black text-xs uppercase tracking-wider shadow-md shadow-emerald-600/30 transition cursor-pointer flex items-center space-x-2 disabled:opacity-50"
                >
                  <ArrowDownLeft className="w-4 h-4 stroke-[3]" />
                  <span>{isSubmittingIn ? 'Submitting IN...' : 'SUBMIT VEHICLE IN'}</span>
                </button>
              </div>
            </form>
          </div>
        ) : (
          /* ================= VEHICLE OUT ACTION CARD ================= */
          <div className="bg-white dark:bg-slate-900 border-2 border-blue-500/30 rounded-3xl p-6 shadow-sm animate-fadeIn space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center font-black">
                  <ArrowUpRight className="w-5 h-5 stroke-[2.5]" />
                </div>
                <div>
                  <h2 className="text-base font-black text-slate-900 dark:text-white">
                    Record Vehicle OUT Exit
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Select a lorry currently inside to clear exit inspection and complete the transit visit.
                  </p>
                </div>
              </div>

              <div className="text-xs text-right">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Vehicles in Yard</span>
                <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{insideVehicles.length} Inside</span>
              </div>
            </div>

            {/* Feedback Banners */}
            {outError && (
              <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center space-x-2 animate-shake">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                <span>{outError}</span>
              </div>
            )}

            {outSuccessMsg && (
              <div className="p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center space-x-2 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-500" />
                <span>{outSuccessMsg}</span>
              </div>
            )}

            {/* Inside Vehicle Selector / Search */}
            <div className="space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="font-bold text-slate-700 dark:text-slate-300 uppercase text-[11px] tracking-wider">
                  Select Vehicle Currently Inside:
                </label>
                <div className="relative w-full sm:w-80">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Quick search plate or driver..."
                    value={outSearchQuery}
                    onChange={(e) => setOutSearchQuery(e.target.value)}
                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-medium"
                  />
                </div>
              </div>

              {/* Inside Vehicles Cards Grid */}
              {insideVehicles.length === 0 ? (
                <div className="py-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl text-slate-400 text-xs">
                  No vehicles are currently inside the yard. All entered lorries have cleared OUT.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto p-1">
                  {filteredInsideVehicles.map(m => {
                    const isSelected = selectedInsideLorry?.id === m.id;
                    const inTime = m.entry_time ? format(new Date(m.entry_time), 'hh:mm a') : '-';
                    const startMs = m.entry_time ? new Date(m.entry_time).getTime() : Date.now();
                    const dwellMins = Math.floor((Date.now() - startMs) / (1000 * 60));
                    const dwellStr = `${Math.floor(dwellMins / 60)}h ${dwellMins % 60}m`;

                    return (
                      <div
                        key={m.id}
                        onClick={() => setSelectedInsideLorry(m)}
                        className={`p-3 rounded-2xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 ring-2 ring-blue-500/30'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-blue-300'
                        }`}
                      >
                        <div>
                          <div className="font-mono font-black text-sm text-slate-900 dark:text-white">
                            {m.plate_number}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5 flex items-center space-x-1.5">
                            <span>IN: {inTime}</span>
                            <span>&bull;</span>
                            <span className="font-bold text-amber-600 dark:text-amber-400">{dwellStr} inside</span>
                          </div>
                        </div>

                        <div className={`w-5 h-5 rounded-full flex items-center justify-center ${
                          isSelected ? 'bg-blue-600 text-white' : 'border border-slate-300 dark:border-slate-600'
                        }`}>
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Selected Vehicle Exit Details */}
              {selectedInsideLorry && (
                <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 space-y-3 mt-3 animate-fadeIn">
                  <div className="flex items-center justify-between text-xs">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Selected for Departure</span>
                      <span className="font-mono font-black text-base text-blue-700 dark:text-blue-300">
                        {selectedInsideLorry.plate_number}
                      </span>
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Trip Number</span>
                      <span className="font-bold text-blue-600 dark:text-blue-400 font-mono">
                        Trip {selectedInsideLorry.trip_number || selectedInsideLorry.visit_number || 1}
                      </span>
                    </div>
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Exit Remarks / Gate Clearance Notes
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Empty exit / Checked and cleared"
                      value={outRemarks}
                      onChange={(e) => setOutRemarks(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-xs font-medium"
                    />
                  </div>

                  <div className="flex items-center justify-end space-x-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setSelectedInsideLorry(null)}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-white"
                    >
                      Cancel Selection
                    </button>

                    <button
                      type="button"
                      onClick={handleOutSubmit}
                      disabled={isSubmittingOut}
                      className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-xs uppercase tracking-wider shadow-md transition cursor-pointer flex items-center space-x-1.5"
                    >
                      <ArrowUpRight className="w-4 h-4 stroke-[3]" />
                      <span>{isSubmittingOut ? 'Clearing OUT...' : 'SUBMIT VEHICLE OUT'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── SECTION 3: TODAY'S VEHICLE ACTIVITY ── */}
        <div className="space-y-4">
          
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] uppercase font-bold text-slate-400">Today's IN Entries</span>
                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-500" />
              </div>
              <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400">
                {todayStats.inCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Lorry arrivals today</div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] uppercase font-bold text-slate-400">Today's OUT Entries</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-blue-500" />
              </div>
              <div className="text-2xl font-black font-mono text-blue-600 dark:text-blue-400">
                {todayStats.outCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Departures cleared</div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] uppercase font-bold text-slate-400">Currently Inside</span>
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              </div>
              <div className="text-2xl font-black font-mono text-amber-600 dark:text-amber-400">
                {todayStats.insideCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">In yard right now</div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] uppercase font-bold text-slate-400">Completed Visits</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-teal-500" />
              </div>
              <div className="text-2xl font-black font-mono text-teal-600 dark:text-teal-400">
                {todayStats.completedCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Round trips closed</div>
            </div>
          </div>

          {/* Activity Table Container */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-xs">
            
            {/* Table Header Controls */}
            <div className="p-4 bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-center space-x-2">
                <h3 className="font-black text-slate-900 dark:text-white uppercase tracking-wider text-xs">
                  Today's Vehicle Activity Log ({filteredTableMovements.length})
                </h3>
                <span className="text-[10px] font-mono text-slate-400">({todayIST})</span>
              </div>

              {/* Status Filter Tabs & Search */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex p-0.5 rounded-xl bg-slate-200/80 dark:bg-slate-700/80">
                  {[
                    { id: 'ALL', label: 'All' },
                    { id: 'INSIDE', label: 'Inside' },
                    { id: 'OUTSIDE', label: 'Outside' },
                    { id: 'MULTI', label: '2+ Trips' }
                  ].map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTableStatusFilter(tab.id)}
                      className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition cursor-pointer ${
                        tableStatusFilter === tab.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Search plate..."
                    value={tableSearchQuery}
                    onChange={(e) => setTableSearchQuery(e.target.value)}
                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium"
                  />
                </div>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100/80 dark:bg-slate-950/80 text-slate-600 dark:text-slate-400 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Vehicle Number</th>
                    <th className="py-3 px-4">Type / Wheel</th>
                    <th className="py-3 px-4">Driver / Contact</th>
                    <th className="py-3 px-4">Entry Time</th>
                    <th className="py-3 px-4">Exit Time</th>
                    <th className="py-3 px-4">Current Status</th>
                    <th className="py-3 px-4">Duty Team</th>
                    <th className="py-3 px-4">Staff Name</th>
                    <th className="py-3 px-4">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                  {filteredTableMovements.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-400 text-xs">
                        No vehicle movements recorded today matching the selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredTableMovements.map((mov, idx) => {
                      const inTime = mov.entry_time ? format(new Date(mov.entry_time), 'hh:mm a') : '-';
                      const outTime = mov.exit_time ? format(new Date(mov.exit_time), 'hh:mm a') : 'Pending';
                      const isInside = mov.is_active_inside && mov.status === 'IN';
                      const staffName = mov.staff_name || mov.created_by || 'Gate Staff';

                      return (
                        <tr key={mov.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                          
                          {/* Plate */}
                          <td className="py-3 px-4 font-mono font-black text-slate-900 dark:text-white whitespace-nowrap">
                            {mov.plate_number}
                          </td>

                          {/* Type */}
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                              {mov.wheel_type || mov.vehicle_type || '12 Wheel'}
                            </span>
                          </td>

                          {/* Driver */}
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {mov.driver_name ? (
                              <div>
                                <span className="font-semibold text-slate-800 dark:text-slate-200">{mov.driver_name}</span>
                                {mov.driver_phone && <span className="text-[10px] text-slate-400 block">{mov.driver_phone}</span>}
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>

                          {/* IN */}
                          <td className="py-3 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {inTime}
                          </td>

                          {/* OUT */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            {mov.exit_time ? (
                              <span className="text-slate-700 dark:text-slate-300">{outTime}</span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400 font-bold">Pending OUT</span>
                            )}
                          </td>

                          {/* Status */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            {isInside ? (
                              <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 animate-pulse">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                <span>INSIDE</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-300">
                                <span>OUTSIDE</span>
                              </span>
                            )}
                          </td>

                          {/* Duty Team */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className="text-slate-700 dark:text-slate-300 font-semibold">
                              {mov.team_name || mov.team || 'Team 1'}
                            </span>
                          </td>

                          {/* Staff Name */}
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {staffName}
                          </td>

                          {/* Remarks */}
                          <td className="py-3 px-4 text-slate-500 max-w-xs truncate">
                            {mov.remarks || mov.entry_notes || '-'}
                          </td>

                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

          </div>

        </div>

      </main>

      {/* Footer */}
      <footer className="py-4 text-center text-xs text-slate-400 dark:text-slate-600 border-t border-slate-200 dark:border-slate-800">
        FLEETGATE Gate Operations &bull; Staff Console &bull; Shift Security Terminal
      </footer>

    </div>
  );
};
