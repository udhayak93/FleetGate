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
  TrendingUp,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Calendar
} from 'lucide-react';

const NAV_GROUPS = [
  {
    groupLabel: 'Operations',
    items: [
      { id: 'overview', label: 'Overview', breadcrumb: 'Fleet Operations / Executive Overview', title: 'Admin Executive Dashboard', icon: LayoutDashboard, color: '#6555D9' },
      { id: 'movements', label: 'Movements', breadcrumb: 'Fleet Operations / Gate Movements', title: 'Gate Movements & Yard Control', icon: Truck, color: '#12A89A', showInsideCount: true },
      { id: 'vehicles', label: 'Vehicle Registry', breadcrumb: 'Fleet Operations / Vehicle Registry', title: 'Centralised Vehicle Registry', icon: Database, color: '#3478E5' },
      { id: 'reports', label: 'Reports & Export', breadcrumb: 'Analytics / Reports & Exports', title: 'Reports, Analytics & Export', icon: FileSpreadsheet, color: '#E65372' }
    ]
  },
  {
    groupLabel: 'Administration',
    items: [
      { id: 'states', label: 'Vehicle States', breadcrumb: 'Administration / Vehicle States', title: 'Vehicle States & Jurisdictions', icon: MapPin, color: '#28A6C5' },
      { id: 'trip_tiers', label: 'Trip Tiers', breadcrumb: 'Administration / Trip Tiers', title: 'Trip Tiers & Frequency Config', icon: TrendingUp, color: '#B44BC2' },
      { id: 'staff_teams', label: 'Staff & Teams', breadcrumb: 'Administration / Staff & Teams', title: 'Staff & Duty Teams', icon: Users, color: '#F07835' },
      { id: 'audit', label: 'Audit Trail', breadcrumb: 'Administration / Audit Trail', title: 'Security Audit Trail & Logs', icon: ShieldCheck, color: '#D7A52E' }
    ]
  }
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap(g => g.items);

export const AdminSidebar = React.memo(({
  activeTab,
  setActiveTab,
  activeInsideCount = 0,
  isCollapsed = false,
  onToggleCollapse,
  isMobileOpen = false,
  onCloseMobile,
  isDeleteOnlyTempAdmin = false
}) => {
  const { profile, logout } = useAuth();
  const visibleGroups = isDeleteOnlyTempAdmin
    ? [{
        groupLabel: 'Delete Vehicles Only',
        items: ALL_NAV_ITEMS.filter(i => i.id === 'movements')
      }]
    : NAV_GROUPS;

  const renderNavList = (compact = false) => (
    <div className="space-y-5">
      {visibleGroups.map((group, gIdx) => (
        <div key={group.groupLabel} className={gIdx > 0 ? 'pt-4 border-t border-slate-200/80 dark:border-[#24324D]' : ''}>
          {!compact && (
            <div className="px-3 mb-2 text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
              {group.groupLabel}
            </div>
          )}
          <div className="space-y-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-gsap-btn
                  onClick={() => {
                    setActiveTab(item.id);
                    onCloseMobile?.();
                  }}
                  title={compact ? item.label : undefined}
                  style={
                    isActive
                      ? {
                          backgroundColor: `${item.color}1C`,
                          color: item.color,
                          borderLeft: `3px solid ${item.color}`
                        }
                      : undefined
                  }
                  className={`w-full flex items-center ${compact ? 'justify-center px-2' : 'justify-between px-3'} py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'font-black shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-[#1B2640]'
                  }`}
                >
                  <span className={`flex items-center ${compact ? 'justify-center' : 'space-x-2.5'} min-w-0`}>
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: item.color,
                        boxShadow: isActive ? `0 0 8px ${item.color}` : 'none'
                      }}
                    />
                    <Icon className="w-4 h-4 shrink-0" style={isActive ? { color: item.color } : undefined} />
                    {!compact && <span className="truncate">{item.label}</span>}
                  </span>
                  {!compact && item.showInsideCount && activeInsideCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-black bg-[#12A89A] text-white">
                      {activeInsideCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex flex-col justify-between sticky top-0 h-screen bg-white dark:bg-[#0F172A] border-r border-slate-200/90 dark:border-[#24324D] transition-all duration-200 shrink-0 z-30 ${
          isCollapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        <div className="p-4 space-y-5 overflow-y-auto">
          <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'} gap-2`}>
            {!isCollapsed && (
              <div className="flex items-center space-x-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#6555D9] to-[#3478E5] flex items-center justify-center text-white shadow-md shadow-[#6555D9]/25 shrink-0">
                  <TipperTruckIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-black tracking-tight text-slate-900 dark:text-slate-100 truncate">
                    FLEET<span className="text-[#6555D9] dark:text-[#A599FF]">GATE</span>
                  </div>
                  <div className="text-[10px] font-bold text-slate-400 dark:text-slate-400 truncate">
                    Prism Enterprise Console
                  </div>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-500 dark:text-slate-300 hover:text-[#6555D9] dark:hover:text-[#A599FF] transition cursor-pointer"
              title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            >
              {isCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>

          {renderNavList(isCollapsed)}
        </div>

        <div className="p-3 m-3 rounded-2xl bg-[#F5F6FA] dark:bg-[#131C31] border border-slate-200/80 dark:border-[#24324D]">
          <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'} gap-2`}>
            {!isCollapsed && (
              <div className="flex items-center space-x-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#6555D9] to-[#B44BC2] text-white font-black text-xs flex items-center justify-center shrink-0">
                  {(profile?.full_name || 'A').charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {profile?.full_name || 'System Admin'}
                  </div>
                  <div className="text-[10px] font-semibold text-[#12A89A] truncate">
                    {isDeleteOnlyTempAdmin ? '● 7d Temp (Delete Only)' : '● Admin Access'}
                  </div>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={logout}
              className="p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-[#E34B3F] hover:bg-[#E34B3F]/10 transition cursor-pointer shrink-0"
              title="Sign Out of Admin Console"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs" onClick={onCloseMobile} />
          <aside className="relative w-72 max-w-[85vw] h-full bg-white dark:bg-[#0F172A] border-r border-slate-200 dark:border-[#24324D] flex flex-col justify-between p-4 z-10 overflow-y-auto shadow-2xl">
            <div className="space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#24324D]">
                <div className="flex items-center space-x-2.5">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#6555D9] to-[#3478E5] flex items-center justify-center text-white">
                    <TipperTruckIcon className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-black text-slate-900 dark:text-white">
                      FLEET<span className="text-[#6555D9] dark:text-[#A599FF]">GATE</span>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold">Admin Console</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onCloseMobile}
                  className="p-1.5 rounded-xl bg-slate-100 dark:bg-[#1B2640] text-slate-500 dark:text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderNavList(false)}
            </div>

            <div className="pt-4 mt-4 border-t border-slate-200 dark:border-[#24324D] flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{profile?.full_name || 'System Admin'}</div>
                <div className="text-[10px] font-mono text-[#6555D9] dark:text-[#A599FF] truncate">{profile?.email || 'admin@fleetgate.com'}</div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="px-3 py-1.5 rounded-xl bg-[#E34B3F]/10 text-[#E34B3F] text-xs font-bold"
              >
                Logout
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
});

export const AdminHeader = React.memo(({
  activeTab,
  setActiveTab,
  onOpenStaffView,
  movements = [],
  locationFilter = 'ALL',
  siteLocations = ['Site A', 'Site B', 'Site C'],
  onLocationFilterChange,
  onOpenMobileDrawer,
  isDeleteOnlyTempAdmin = false
}) => {
  const { profile, logout } = useAuth();
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);
  const alertsRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (alertsRef.current && !alertsRef.current.contains(e.target)) {
        setIsAlertsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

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
  const currentMeta = ALL_NAV_ITEMS.find(i => i.id === activeTab) || ALL_NAV_ITEMS[0];
  const todayDisplayIST = React.useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      }).format(new Date());
    } catch {
      return '';
    }
  }, []);

  return (
    <header className={`sticky top-0 z-30 backdrop-blur-md transition-colors ${
      locationFilter === 'Site A'
        ? 'bg-[#FFEBF0]/95 dark:bg-[#2A0A16]/95 border-b-2 border-[#AB274F]/60 dark:border-[#AB274F]/55'
        : locationFilter === 'Site B'
        ? 'bg-[#FAF0FF]/95 dark:bg-[#220E30]/95 border-b-2 border-[#B44BC2]/60 dark:border-[#B44BC2]/50'
        : locationFilter === 'Site C'
        ? 'bg-[#E6FBF1]/95 dark:bg-[#09291E]/95 border-b-2 border-[#059669]/60 dark:border-[#10B981]/50'
        : 'bg-[#EBF3FF]/95 dark:bg-[#0C1C3A]/95 border-b-2 border-[#2563EB]/60 dark:border-[#3B82F6]/50'
    }`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between min-h-16 py-2.5 gap-3">
          {/* Left: Mobile Menu Button + Breadcrumb & Page Title */}
          <div className="flex items-center space-x-3 min-w-0">
            {onOpenMobileDrawer && (
              <button
                type="button"
                onClick={onOpenMobileDrawer}
                className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-700 dark:text-slate-200 cursor-pointer"
                aria-label="Open Navigation Menu"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                {currentMeta.breadcrumb}
              </div>
              <div className="flex items-center space-x-2">
                <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-slate-100 truncate">
                  {currentMeta.title}
                </h1>
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider text-white border shadow-xs ${
                  locationFilter === 'Site A'
                    ? 'bg-[#AB274F] border-[#8A1C3E]'
                    : locationFilter === 'Site B'
                    ? 'bg-[#B44BC2] border-[#9636A3]'
                    : locationFilter === 'Site C'
                    ? 'bg-[#059669] border-[#047857]'
                    : 'bg-[#2563EB] border-[#1D4ED8]'
                }`}>
                  {locationFilter === 'ALL' ? 'All Sites' : locationFilter}
                </span>
                {activeInsideCount > 0 && (
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#12A89A]/15 text-[#0C857A] dark:text-[#4AD8CA] border border-[#12A89A]/30">
                    {activeInsideCount} Inside
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* IST Date Pill */}
            {todayDisplayIST && (
              <span className="hidden xl:inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-bold bg-[#28A6C5]/10 text-[#1B849E] dark:text-[#5ED3F0] border border-[#28A6C5]/30">
                <Calendar className="w-3.5 h-3.5" />
                <span>{todayDisplayIST} · IST</span>
              </span>
            )}

            {/* Zero-refetch Location Filter (All Sites | Site A | Site B) */}
            {onLocationFilterChange && (
              <div
                role="group"
                aria-label="Filter Admin Console by Location"
                className="inline-flex items-center p-0.5 rounded-xl bg-[#F5F6FA] dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D]"
              >
                {[
                  { id: 'ALL', label: 'All Sites' },
                  ...(siteLocations && siteLocations.length > 0 ? siteLocations : ['Site A', 'Site B', 'Site C']).map(loc => ({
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
                          ? opt.id === 'Site A'
                            ? 'bg-[#AB274F] text-white shadow-xs font-black'
                            : opt.id === 'Site B'
                            ? 'bg-[#B44BC2] text-white shadow-xs font-black'
                            : opt.id === 'Site C'
                            ? 'bg-[#059669] text-white shadow-xs font-black'
                            : 'bg-[#2563EB] text-white shadow-xs font-black'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* View Staff Screen Switcher */}
            {!isDeleteOnlyTempAdmin && (
              <button
                type="button"
                onClick={onOpenStaffView}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-[#F07835]/10 hover:bg-[#F07835]/20 text-[#D15B1B] dark:text-[#FF9B62] border border-[#F07835]/30 transition cursor-pointer"
                title="Open Staff Entry Screen (Testing mode)"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden md:inline">View Staff Screen</span>
                <span className="md:hidden">Staff</span>
              </button>
            )}

            {/* Operational Alerts Bell */}
            <div className="relative" ref={alertsRef}>
              <button
                type="button"
                onClick={() => setIsAlertsOpen(!isAlertsOpen)}
                className={`relative p-2 rounded-xl border transition cursor-pointer ${
                  activeAlertsCount > 0
                    ? 'border-[#E34B3F]/40 bg-[#E34B3F]/10 text-[#C83428] dark:text-[#FF7B70]'
                    : 'border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#24324D]'
                }`}
                title="Operational Alerts"
              >
                <Bell className="w-4 h-4" />
                {activeAlertsCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#E34B3F] text-white text-[9px] font-black flex items-center justify-center animate-pulse">
                    {activeAlertsCount}
                  </span>
                )}
              </button>

              {isAlertsOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl shadow-2xl z-50 overflow-hidden animate-fadeIn">
                  <div className="p-3 bg-[#F5F6FA] dark:bg-[#1B2640] border-b border-slate-200 dark:border-[#24324D] flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <AlertTriangle className="w-4 h-4 text-[#E34B3F]" />
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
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
                        <CheckCircle2 className="w-6 h-6 text-[#35A66F]" />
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
                            className="p-2.5 rounded-xl border border-[#E34B3F]/30 bg-[#E34B3F]/10 flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="text-xs font-mono font-black text-[#C83428] dark:text-[#FF7B70]">
                                {m.plate_number}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center space-x-1 mt-0.5">
                                <Clock className="w-3 h-3 text-[#E34B3F]" />
                                <span>Inside for {hours} hrs (Long Stay)</span>
                              </div>
                            </div>
                            <button
                              onClick={() => {
                                setIsAlertsOpen(false);
                                setActiveTab('movements');
                              }}
                              className="text-[10px] font-bold px-2.5 py-1 bg-[#E34B3F] text-white rounded-lg hover:opacity-90 transition cursor-pointer"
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

            <ThemeToggle />

            <div className="hidden sm:flex items-center space-x-2 pl-2 border-l border-slate-200 dark:border-[#24324D]">
              <div className="hidden xl:block text-right">
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight">
                  {profile?.full_name || 'System Admin'}
                </div>
                <div className="text-[10px] font-mono text-[#6555D9] dark:text-[#A599FF]">
                  {profile?.email || 'admin@fleetgate.com'}
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-[#E34B3F] hover:bg-[#E34B3F]/10 border border-slate-200 dark:border-[#24324D] transition cursor-pointer"
                title="Sign Out of Admin Console"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Tablet/Mobile Quick Tab Strip */}
        <nav className="flex lg:hidden items-center space-x-1 overflow-x-auto scrollbar-none py-1.5 border-t border-slate-100 dark:border-[#24324D]">
          {(isDeleteOnlyTempAdmin ? ALL_NAV_ITEMS.filter(i => i.id === 'movements') : ALL_NAV_ITEMS).map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                style={isActive ? { backgroundColor: item.color, color: '#FFFFFF' } : undefined}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'shadow-xs font-black'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2640]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
                {item.showInsideCount && activeInsideCount > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                    isActive ? 'bg-black/25 text-white' : 'bg-[#12A89A]/15 text-[#12A89A]'
                  }`}>
                    {activeInsideCount}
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
