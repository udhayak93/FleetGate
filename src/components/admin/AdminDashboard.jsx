// src/components/admin/AdminDashboard.jsx
import React, { useState, useMemo, useRef, Suspense, lazy } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLorryData } from '../../context/LorryDataContext';
import { AdminHeader, AdminSidebar } from './AdminHeader';
import { AdminOverview } from './AdminOverview';
import { useDashboardMotion, useViewTransition } from '../../utils/gsapMotion';
import { ALL_SITES, getSitePageBgClass } from '../../utils/siteTheme';

// Code-split tabs and heavy drawers for lightning-fast initial load
const AdminMovements = lazy(() => import('./AdminMovements').then(m => ({ default: m.AdminMovements })));
const AdminVehicleRegistry = lazy(() => import('./AdminVehicleRegistry').then(m => ({ default: m.AdminVehicleRegistry })));
const AdminReports = lazy(() => import('./AdminReports').then(m => ({ default: m.AdminReports })));
const AdminStaffTeams = lazy(() => import('./AdminStaffTeams').then(m => ({ default: m.AdminStaffTeams })));
const AdminStates = lazy(() => import('./AdminStates').then(m => ({ default: m.AdminStates })));
const AdminTripTiers = lazy(() => import('./AdminTripTiers').then(m => ({ default: m.AdminTripTiers })));
const AdminAuditLogs = lazy(() => import('./AdminAuditLogs').then(m => ({ default: m.AdminAuditLogs })));
const AdminGatePassModal = lazy(() => import('./AdminGatePassModal').then(m => ({ default: m.AdminGatePassModal })));
const AdminVehicleHistoryDrawer = lazy(() => import('./AdminVehicleHistoryDrawer').then(m => ({ default: m.AdminVehicleHistoryDrawer })));

const TabLoadingFallback = () => (
  <div className="py-20 flex flex-col items-center justify-center space-y-3">
    <div className="w-8 h-8 rounded-xl bg-blue-500/20 border border-blue-500/30 flex items-center justify-center animate-pulse">
      <span className="w-2.5 h-2.5 bg-blue-500 rounded-full" />
    </div>
    <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Loading module...</span>
  </div>
);

export const AdminDashboard = ({ onOpenStaffView, onOpenExecutiveDashboard, initialTab }) => {
  const { profile } = useAuth();
  const isDeleteOnlyTempAdmin = Boolean(profile?.is_temporary_admin);
  const {
    movements,
    weeklySummaries = [],
    historicalMovements = [],
    siteLocations = ALL_SITES,
    teams,
    states,
    isLoading,
    isSyncing,
    isInitialSyncPending,
    isHistoryLoading,
    historyProgress,
    recordEntry,
    recordExit,
    updateMovement,
    revertMovementOut,
    deletedMovements,
    isLoadingDeleted,
    fetchDeletedMovements,
    restoreDeletedRecord,
    permanentlyDeleteArchivedRecord,
    deleteMovement,
    deleteMultipleMovements,
    clearDailyData,
    resetAllRecords,
    undoSnapshot,
    restoreMovements,
    dismissUndoSnapshot,
    addTeam,
    updateTeam,
    deleteTeam,
    toggleTeamStatus,
    assignMovementTeam,
    addState,
    updateState,
    deleteState,
    setDefaultState,
    toggleStateStatus,
    tripTiers,
    addTripTier,
    deleteTripTier,
    resetTripTiers
  } = useLorryData();

  // Active Navigation Tab: Temp Admin (Delete Vehicles Only) opens directly on Gate Movements
  const [activeTab, setActiveTab] = useState(() => (isDeleteOnlyTempAdmin ? 'movements' : (initialTab || 'overview')));

  React.useEffect(() => {
    if (!isDeleteOnlyTempAdmin && initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, isDeleteOnlyTempAdmin]);
  const [movementsDateFilter, setMovementsDateFilter] = useState(null);
  const [movementsFilterPreset, setMovementsFilterPreset] = useState(null);
  const [locationFilter, setLocationFilter] = useState('ALL'); // 'ALL' | 'Site A' | 'Site B'
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  const activeInsideCount = useMemo(
    () => filteredLocationMovementsCount(movements, locationFilter),
    [movements, locationFilter]
  );

  function filteredLocationMovementsCount(list, loc) {
    let count = 0;
    for (let i = 0; i < (list || []).length; i++) {
      const m = list[i];
      if (!m?.is_active_inside) continue;
      if (loc !== 'ALL' && (m.location || 'Site A') !== loc) continue;
      count++;
    }
    return count;
  }

  // Pure in-memory filter for zero-latency switching across Site A, Site B, or All Sites
  const filteredLocationMovements = useMemo(() => {
    if (locationFilter === 'ALL') return movements;
    return movements.filter(m => (m.location || 'Site A') === locationFilter);
  }, [movements, locationFilter]);

  // Deduplicated live + archived movements for Admin Reports
  const filteredHistoricalMovements = useMemo(() => {
    const src = historicalMovements.length > 0 ? historicalMovements : movements;
    if (locationFilter === 'ALL') return src;
    return src.filter(m => (m.location || 'Site A') === locationFilter);
  }, [historicalMovements, movements, locationFilter]);

  // Modal / Drawer Selection States
  const [selectedGatePassMovement, setSelectedGatePassMovement] = useState(null);
  const [selectedVehicleHistoryPlate, setSelectedVehicleHistoryPlate] = useState(null);
  const tabContentRef = useRef(null);
  const dashboardRootRef = useRef(null);
  useDashboardMotion(dashboardRootRef, []);
  useViewTransition(tabContentRef, `${activeTab}_${locationFilter}`);

  return (
    <div ref={dashboardRootRef} className={`min-h-screen flex font-sans transition-colors ${getSitePageBgClass(locationFilter)}`}>

      {/* ── PRISM SPECTRUM COLLAPSIBLE SIDEBAR + MOBILE DRAWER ── */}
      <AdminSidebar
        activeTab={isDeleteOnlyTempAdmin ? 'movements' : activeTab}
        setActiveTab={(tab) => {
          if (isDeleteOnlyTempAdmin && tab !== 'movements') return;
          setActiveTab(tab);
        }}
        activeInsideCount={activeInsideCount}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(prev => !prev)}
        isMobileOpen={isMobileDrawerOpen}
        onCloseMobile={() => setIsMobileDrawerOpen(false)}
        isDeleteOnlyTempAdmin={isDeleteOnlyTempAdmin}
      />

      {/* ── RIGHT WORKSPACE COLUMN ── */}
      <div className="flex-1 flex flex-col min-w-0">

        {/* ── TOP HEADER ── */}
        <AdminHeader
          activeTab={isDeleteOnlyTempAdmin ? 'movements' : activeTab}
          setActiveTab={(tab) => {
            if (isDeleteOnlyTempAdmin && tab !== 'movements') return;
            setActiveTab(tab);
          }}
          onOpenStaffView={onOpenStaffView}
          onOpenExecutiveDashboard={onOpenExecutiveDashboard}
          movements={filteredLocationMovements}
          locationFilter={locationFilter}
          siteLocations={siteLocations}
          onLocationFilterChange={setLocationFilter}
          onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
          onOpenMobileDrawer={() => setIsMobileDrawerOpen(true)}
          isDeleteOnlyTempAdmin={isDeleteOnlyTempAdmin}
        />

        {/* ── MAIN TABBED WORKSPACE ── */}
        <main ref={tabContentRef} className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">
        <Suspense fallback={<TabLoadingFallback />}>
          {/* TAB 1: EXECUTIVE OVERVIEW & ANALYTICS */}
          {!isDeleteOnlyTempAdmin && activeTab === 'overview' && (
            <AdminOverview
              movements={filteredLocationMovements}
              historicalMovements={filteredHistoricalMovements}
              globalMovements={historicalMovements.length > 0 ? historicalMovements : movements}
              weeklySummaries={weeklySummaries}
              locationFilter={locationFilter}
              teams={teams}
              isHistoryLoading={isHistoryLoading}
              historyProgress={historyProgress}
              isInitialSyncPending={isInitialSyncPending}
              onNavigateToMovements={() => {
                setMovementsDateFilter(null);
                setActiveTab('movements');
              }}
              onSelectFilter={(filter) => {
                setMovementsFilterPreset({ filter, nonce: Date.now() });
              }}
              onSelectThroughputDate={(dateStr) => {
                setMovementsDateFilter({ date: dateStr, nonce: Date.now() });
                setActiveTab('movements');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
            />
          )}

          {/* TAB 2: GATE MOVEMENTS & LIVE YARD OPERATIONS */}
          {(isDeleteOnlyTempAdmin || activeTab === 'movements') && (
            <AdminMovements
              movements={filteredLocationMovements}
              teams={teams}
              activeLocationFilter={locationFilter}
              selectedDateFilter={movementsDateFilter}
              selectedStatusFilter={movementsFilterPreset}
              recordEntry={recordEntry}
              recordExit={recordExit}
              updateMovement={updateMovement}
              revertMovementOut={revertMovementOut}
              deletedMovements={deletedMovements}
              isLoadingDeleted={isLoadingDeleted}
              fetchDeletedMovements={fetchDeletedMovements}
              restoreDeletedRecord={restoreDeletedRecord}
              permanentlyDeleteArchivedRecord={permanentlyDeleteArchivedRecord}
              assignMovementTeam={assignMovementTeam}
              deleteMovement={deleteMovement}
              deleteMultipleMovements={deleteMultipleMovements}
              clearDailyData={clearDailyData}
              resetAllRecords={resetAllRecords}
              undoSnapshot={undoSnapshot}
              restoreMovements={restoreMovements}
              dismissUndoSnapshot={dismissUndoSnapshot}
              onOpenGatePass={(mov) => setSelectedGatePassMovement(mov)}
              onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
              isDeleteOnlyTempAdmin={isDeleteOnlyTempAdmin}
            />
          )}

          {/* TAB 3: CENTRALISED VEHICLE REGISTRY */}
          {!isDeleteOnlyTempAdmin && activeTab === 'vehicles' && (
            <AdminVehicleRegistry
              movements={filteredLocationMovements}
              onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
            />
          )}

          {/* TAB 4: REPORTS, ANALYTICS & EXPORTS */}
          {!isDeleteOnlyTempAdmin && activeTab === 'reports' && (
            <AdminReports
              movements={filteredHistoricalMovements}
              allHistoricalMovements={historicalMovements.length > 0 ? historicalMovements : movements}
              teams={teams}
              locationFilter={locationFilter}
              siteLocations={siteLocations}
              siteLabel={locationFilter === 'ALL' ? 'All Sites' : locationFilter}
            />
          )}

          {/* TAB 5: VEHICLE STATES & TRANSIT JURISDICTIONS */}
          {!isDeleteOnlyTempAdmin && activeTab === 'states' && (
            <AdminStates
              states={states}
              movements={filteredLocationMovements}
              addState={addState}
              updateState={updateState}
              deleteState={deleteState}
              setDefaultState={setDefaultState}
              toggleStateStatus={toggleStateStatus}
            />
          )}

          {/* TAB 6: TRIP TIERS & FREQUENCY CONFIGURATION */}
          {!isDeleteOnlyTempAdmin && activeTab === 'trip_tiers' && (
            <AdminTripTiers
              tripTiers={tripTiers}
              addTripTier={addTripTier}
              deleteTripTier={deleteTripTier}
              resetTripTiers={resetTripTiers}
              movements={filteredLocationMovements}
            />
          )}

          {/* TAB 7: STAFF & DUTY TEAMS MANAGEMENT */}
          {!isDeleteOnlyTempAdmin && activeTab === 'staff_teams' && (
            <AdminStaffTeams
              teams={teams}
              siteLocations={siteLocations}
              addTeam={addTeam}
              updateTeam={updateTeam}
              deleteTeam={deleteTeam}
              toggleTeamStatus={toggleTeamStatus}
            />
          )}

          {/* TAB 6: SECURITY AUDIT TRAIL & LOGS */}
          {activeTab === 'audit' && (
            <AdminAuditLogs />
          )}
        </Suspense>
      </main>

      {/* ── MODAL 1: OFFICIAL GATE PASS & RECEIPT ── */}
      {selectedGatePassMovement && (
        <Suspense fallback={null}>
          <AdminGatePassModal
            movement={selectedGatePassMovement}
            onClose={() => setSelectedGatePassMovement(null)}
          />
        </Suspense>
      )}

      {/* ── DRAWER 2: VEHICLE LIFETIME HISTORY ── */}
      {selectedVehicleHistoryPlate && (
        <Suspense fallback={null}>
          <AdminVehicleHistoryDrawer
            plateNumber={selectedVehicleHistoryPlate}
            movements={movements}
            onClose={() => setSelectedVehicleHistoryPlate(null)}
            onOpenGatePass={(mov) => setSelectedGatePassMovement(mov)}
          />
        </Suspense>
      )}

      {/* Footer */}
      <footer className="py-4 text-center text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-[#24324D]">
        FLEETGATE Enterprise Management System &bull; Prism Spectrum Console &bull; Authenticated Access
      </footer>

      </div>

    </div>
  );
};
