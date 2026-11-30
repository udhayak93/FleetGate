// src/components/admin/AdminDashboard.jsx
import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLorryData } from '../../context/LorryDataContext';
import { AdminHeader } from './AdminHeader';
import { AdminOverview } from './AdminOverview';
import { AdminMovements } from './AdminMovements';
import { AdminVehicleRegistry } from './AdminVehicleRegistry';
import { AdminReports } from './AdminReports';
import { AdminStaffTeams } from './AdminStaffTeams';
import { AdminStates } from './AdminStates';
import { AdminTripTiers } from './AdminTripTiers';
import { AdminAuditLogs } from './AdminAuditLogs';
import { AdminGatePassModal } from './AdminGatePassModal';
import { AdminVehicleHistoryDrawer } from './AdminVehicleHistoryDrawer';

export const AdminDashboard = ({ onOpenStaffView }) => {
  const { profile } = useAuth();
  const {
    movements,
    teams,
    states,
    stats,
    isLoading,
    recordEntry,
    recordExit,
    updateMovement,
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

  // Active Navigation Tab: 'overview' | 'movements' | 'vehicles' | 'reports' | 'staff_teams' | 'audit'
  const [activeTab, setActiveTab] = useState('overview');

  // Modal / Drawer Selection States
  const [selectedGatePassMovement, setSelectedGatePassMovement] = useState(null);
  const [selectedVehicleHistoryPlate, setSelectedVehicleHistoryPlate] = useState(null);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col font-sans transition-colors">
      
      {/* ── TOP CORPORATE NAVIGATION HEADER ── */}
      <AdminHeader
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenStaffView={onOpenStaffView}
        movements={movements}
        onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
      />

      {/* ── MAIN TABBED WORKSPACE ── */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">
        
        {/* TAB 1: EXECUTIVE OVERVIEW & ANALYTICS */}
        {activeTab === 'overview' && (
          <AdminOverview
            movements={movements}
            teams={teams}
            onNavigateToMovements={() => setActiveTab('movements')}
            onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
          />
        )}

        {/* TAB 2: GATE MOVEMENTS & LIVE YARD OPERATIONS */}
        {activeTab === 'movements' && (
          <AdminMovements
            movements={movements}
            teams={teams}
            recordEntry={recordEntry}
            recordExit={recordExit}
            updateMovement={updateMovement}
            deleteMovement={deleteMovement}
            deleteMultipleMovements={deleteMultipleMovements}
            clearDailyData={clearDailyData}
            resetAllRecords={resetAllRecords}
            undoSnapshot={undoSnapshot}
            restoreMovements={restoreMovements}
            dismissUndoSnapshot={dismissUndoSnapshot}
            onOpenGatePass={(mov) => setSelectedGatePassMovement(mov)}
            onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
          />
        )}

        {/* TAB 3: CENTRALISED VEHICLE REGISTRY */}
        {activeTab === 'vehicles' && (
          <AdminVehicleRegistry
            movements={movements}
            onSelectVehicleHistory={(plate) => setSelectedVehicleHistoryPlate(plate)}
          />
        )}

        {/* TAB 4: REPORTS, ANALYTICS & EXPORTS */}
        {activeTab === 'reports' && (
          <AdminReports
            movements={movements}
            teams={teams}
          />
        )}

        {/* TAB 5: VEHICLE STATES & TRANSIT JURISDICTIONS */}
        {activeTab === 'states' && (
          <AdminStates
            states={states}
            movements={movements}
            addState={addState}
            updateState={updateState}
            deleteState={deleteState}
            setDefaultState={setDefaultState}
            toggleStateStatus={toggleStateStatus}
          />
        )}

        {/* TAB 6: TRIP TIERS & FREQUENCY CONFIGURATION */}
        {activeTab === 'trip_tiers' && (
          <AdminTripTiers
            tripTiers={tripTiers}
            addTripTier={addTripTier}
            deleteTripTier={deleteTripTier}
            resetTripTiers={resetTripTiers}
            movements={movements}
          />
        )}

        {/* TAB 7: STAFF & DUTY TEAMS MANAGEMENT */}
        {activeTab === 'staff_teams' && (
          <AdminStaffTeams
            teams={teams}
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

      </main>

      {/* ── MODAL 1: OFFICIAL GATE PASS & RECEIPT ── */}
      {selectedGatePassMovement && (
        <AdminGatePassModal
          movement={selectedGatePassMovement}
          onClose={() => setSelectedGatePassMovement(null)}
        />
      )}

      {/* ── DRAWER 2: VEHICLE LIFETIME HISTORY ── */}
      {selectedVehicleHistoryPlate && (
        <AdminVehicleHistoryDrawer
          plateNumber={selectedVehicleHistoryPlate}
          movements={movements}
          onClose={() => setSelectedVehicleHistoryPlate(null)}
          onOpenGatePass={(mov) => setSelectedGatePassMovement(mov)}
        />
      )}

      {/* Footer */}
      <footer className="py-4 text-center text-xs text-slate-400 dark:text-slate-600 border-t border-slate-200 dark:border-slate-800">
        FLEETGATE Enterprise Management System &bull; Admin Console v2.5 &bull; Authenticated Access
      </footer>

    </div>
  );
};
