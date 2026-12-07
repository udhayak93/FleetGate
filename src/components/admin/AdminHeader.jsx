// src/components/admin/AdminHeader.jsx
import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ThemeToggle } from '../common/ThemeToggle';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { 
  LayoutDashboard, 
  Truck, 
  Database, 
  FileSpreadsheet, 
  Users, 
  ShieldCheck, 
  Bell, 
  ExternalLink, 
  LogOut, 
  AlertTriangle,
  Clock,
  CheckCircle2,
  X,
  MapPin,
  TrendingUp
} from 'lucide-react';

export const AdminHeader = React.memo(({ 
  activeTab, 
  setActiveTab, 
  onOpenStaffView, 
  movements = [],
  onSelectVehicleHistory,
  locationFilter = 'ALL',
  siteLocations = ['Site A', 'Site B'],
  onLocationFilterChange
}) => {
  const { profile, logout } = useAuth();
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);
  const alertsRef = useRef(null);

  // Close alerts on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (alertsRef.current && !alertsRef.current.contains(e.target)) {
        setIsAlertsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Compute Active Alerts & inside count in a single O(N) memoized pass
  const { longStayLorries, activeInsideCount } = React.useMemo(() => {
    const now = Date.now();
    const fourHoursMs = 4 * 60 * 60 * 1000;
    const longStay = [];
    let insideCount = 0;
    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      if (!m?.is_active_inside) continue;
      insideCount++;
      if (m.status === 'IN' && m.entry_time) {
        const ms = typeof m.entry_time === 'number' ? m.entry_time : Date.parse(m.entry_time);
        if (!isNaN(ms) && now - ms >= fourHoursMs) {
          longStay.push(m);
        }
      }
    }
    return { longStayLorries: longStay, activeInsideCount: insideCount };
  }, [movements]);

  const activeAlertsCount = longStayLorries.length;

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'movements', label: 'Movements', icon: Truck, count: activeInsideCount },
    { id: 'vehicles', label: 'Vehicle Registry', icon: Database },
    { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
    { id: 'states', label: 'Vehicle States', icon: MapPin },
    { id: 'trip_tiers', label: 'Trip Tiers', icon: TrendingUp },
    { id: 'staff_teams', label: 'Staff & Teams', icon: Users },
    { id: 'audit', label: 'Audit Trail', icon: ShieldCheck }
  ];

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        
        {/* Top Tier: Brand, Actions & Profile */}
        <div className="flex flex-wrap items-center justify-between min-h-16 py-2 gap-2 sm:gap-3">
          
          {/* Brand Logo & Tag */}
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 flex items-center justify-center text-slate-950 shadow-md shadow-amber-500/20 ring-2 ring-amber-500/20">
              <TipperTruckIcon className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white">
                  FLEET<span className="text-amber-500">GATE</span>
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                  Admin Console
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium hidden sm:block">
                Intelligent Gate Logistics & Fleet Transit Control
              </p>
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex flex-wrap items-center gap-2 sm:space-x-3">
            
            {/* Zero-refetch Location Filter (All Sites | Site A | Site B) */}
            {onLocationFilterChange && (
              <div
                role="group"
                aria-label="Filter Admin Console by Location"
                className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                {[
                  { id: 'ALL', label: 'All Sites' },
                  ...(siteLocations && siteLocations.length > 0 ? siteLocations : ['Site A', 'Site B']).map(loc => ({
                    id: loc,
                    label: loc
                  }))
                ].map((opt) => {
                  const isActive = locationFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onLocationFilterChange(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-amber-500 text-slate-950 shadow-2xs font-black'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* View Staff Screen Switcher (Test / Operator Mode) */}
            <button
              type="button"
              onClick={onOpenStaffView}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
              title="Open Staff Entry Screen (Testing mode)"
            >
              <ExternalLink className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden md:inline">View Staff Screen</span>
              <span className="md:hidden">Staff</span>
            </button>

            {/* Notifications & Operational Alerts Bell */}
            <div className="relative" ref={alertsRef}>
              <button
                type="button"
                onClick={() => setIsAlertsOpen(!isAlertsOpen)}
                className={`relative p-2 rounded-xl border transition cursor-pointer ${
                  activeAlertsCount > 0
                    ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
                title="Operational Alerts"
              >
                <Bell className="w-4 h-4" />
                {activeAlertsCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center animate-pulse">
                    {activeAlertsCount}
                  </span>
                )}
              </button>

              {/* Alerts Dropdown Panel */}
              {isAlertsOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl z-50 overflow-hidden animate-fadeIn">
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-200">
                        Operational Alerts
                      </h4>
                    </div>
                    <button 
                      onClick={() => setIsAlertsOpen(false)}
                      className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="p-3 max-h-72 overflow-y-auto space-y-2">
                    {longStayLorries.length === 0 ? (
                      <div className="py-6 text-center text-slate-400 text-xs flex flex-col items-center space-y-1">
                        <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                        <span className="font-semibold text-slate-700 dark:text-slate-300">No Active Yard Alerts</span>
                        <span className="text-[11px]">All vehicles currently inside are within normal dwell time.</span>
                      </div>
                    ) : (
                      longStayLorries.map(m => {
                        const start = new Date(m.entry_time).getTime();
                        const hours = ((Date.now() - start) / (1000 * 60 * 60)).toFixed(1);
                        return (
                          <div 
                            key={m.id}
                            className="p-2.5 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/20 flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="text-xs font-mono font-black text-rose-700 dark:text-rose-400">
                                {m.plate_number}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center space-x-1 mt-0.5">
                                <Clock className="w-3 h-3 text-rose-500" />
                                <span>Inside for {hours} hrs (Long Stay)</span>
                              </div>
                            </div>
                            <button
                              onClick={() => {
                                setIsAlertsOpen(false);
                                setActiveTab('movements');
                              }}
                              className="text-[10px] font-bold px-2 py-1 bg-rose-600 text-white rounded-lg hover:bg-rose-500 transition"
                            >
                              Inspect
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Dark / Light Theme Toggle */}
            <ThemeToggle />

            {/* Admin User Badge & Logout */}
            <div className="flex items-center space-x-2 pl-2 border-l border-slate-200 dark:border-slate-800">
              <div className="hidden lg:block text-right">
                <div className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                  {profile?.full_name || 'System Admin'}
                </div>
                <div className="text-[10px] font-mono text-amber-600 dark:text-amber-400">
                  {profile?.email || 'admin@fleetgate.com'}
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                title="Sign Out of Admin Console"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>

          </div>
        </div>

        {/* Bottom Tier: Corporate Navigation Tab Bar */}
        <nav className="flex items-center space-x-1 overflow-x-auto scrollbar-none py-1 border-t border-slate-100 dark:border-slate-800/60">
          {navItems.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-slate-950 stroke-[2.5]' : ''}`} />
                <span>{item.label}</span>
                {item.count !== undefined && item.count > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                    isActive 
                      ? 'bg-slate-950 text-white' 
                      : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                  }`}>
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

      </div>
    </header>
  );
});
