// src/components/admin/AdminAuditLogs.jsx
import React, { useState, useEffect, useMemo } from 'react';
import { format } from 'date-fns';
import { getAuditLogs, clearAuditLogs, logAuditEvent } from '../../utils/auditLogger';
import { apiFetch } from '../../utils/api';
import { exportAuditLogsToCSV } from '../../utils/csvExport';
import { CustomSelect } from '../common/CustomSelect';
import { 
  ShieldCheck, 
  Search, 
  Download, 
  Trash2, 
  Filter, 
  Clock, 
  User, 
  AlertTriangle, 
  CheckCircle2, 
  Info,
  ChevronLeft,
  ChevronRight,
  ChevronDown
} from 'lucide-react';

export const AdminAuditLogs = () => {
  const [localLogs, setLocalLogs] = useState(getAuditLogs);
  const [serverLogs, setServerLogs] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 20;

  // Fetch server-persisted security audit logs (OUT_REVERTED, deleted/restored records, etc.)
  useEffect(() => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    apiFetch('/api/audit-logs?limit=200', controller ? { signal: controller.signal } : {})
      .then(async (res) => {
        if (!res || !res.ok) return;
        const json = await res.json().catch(() => null);
        if (json?.success && Array.isArray(json.logs)) {
          setServerLogs(json.logs);
        }
      })
      .catch(() => {});
    return () => {
      if (controller) controller.abort();
    };
  }, []);

  // Listen to new audit logs in real time and refresh server logs too
  useEffect(() => {
    const handleNewLog = () => {
      setLocalLogs(getAuditLogs());
      apiFetch('/api/audit-logs?limit=200')
        .then(async (res) => {
          if (!res || !res.ok) return;
          const json = await res.json().catch(() => null);
          if (json?.success && Array.isArray(json.logs)) {
            setServerLogs(json.logs);
          }
        })
        .catch(() => {});
    };
    window.addEventListener('fleetgate_audit_logged', handleNewLog);
    return () => window.removeEventListener('fleetgate_audit_logged', handleNewLog);
  }, []);

  const logs = useMemo(() => {
    const seen = new Set();
    const merged = [];
    for (const item of [...serverLogs, ...localLogs]) {
      if (!item) continue;
      const key = item.id || `${item.action}:${item.target}:${item.timestamp}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    merged.sort((a, b) => Date.parse(b.timestamp || 0) - Date.parse(a.timestamp || 0));
    return merged;
  }, [serverLogs, localLogs]);

  // Filtered Logs
  const filteredLogs = useMemo(() => {
    let list = logs;

    if (actionFilter !== 'ALL') {
      list = list.filter(l => l.action === actionFilter);
    }

    if (severityFilter !== 'ALL') {
      list = list.filter(l => (l.severity || 'info') === severityFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(l => 
        (l.target || '').toLowerCase().includes(q) ||
        (l.details || '').toLowerCase().includes(q) ||
        (l.actor || '').toLowerCase().includes(q) ||
        (l.action || '').toLowerCase().includes(q)
      );
    }

    return list;
  }, [logs, actionFilter, severityFilter, searchQuery]);

  // Unique actions list for filter dropdown
  const uniqueActions = useMemo(() => {
    const set = new Set();
    logs.forEach(l => { if (l.action) set.add(l.action); });
    return Array.from(set);
  }, [logs]);

  // Pagination
  const totalPages = Math.ceil(filteredLogs.length / pageSize) || 1;
  const paginatedLogs = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredLogs.slice(start, start + pageSize);
  }, [filteredLogs, currentPage, pageSize]);

  const handleClearLogs = () => {
    if (confirm('Are you sure you want to clear all audit logs? This action will be recorded.')) {
      clearAuditLogs();
      logAuditEvent({
        action: 'AUDIT_LOGS_CLEARED',
        target: 'System Audit Store',
        details: 'Admin purged security audit trail history.',
        severity: 'danger'
      });
    }
  };

  const handleExportCSV = () => {
    exportAuditLogsToCSV(filteredLogs);
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      
      {/* ── TOP HEADER & ACTIONS ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
            <ShieldCheck className="w-5 h-5 text-amber-500" />
            <span>Audit Trail & Activity Monitoring</span>
            <span className="text-xs font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700">
              {logs.length} Total Events
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Immutable tracking of all gate check-ins, exits, admin overrides, staff changes, and system operations.
          </p>
        </div>

        <div className="flex items-center space-x-2 self-start sm:self-auto">
          <button
            onClick={handleExportCSV}
            className="flex items-center space-x-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-bold text-xs border border-slate-200 dark:border-slate-700 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Logs (CSV)</span>
          </button>

          <button
            onClick={handleClearLogs}
            className="flex items-center space-x-1.5 px-3 py-2 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 rounded-xl font-bold text-xs border border-rose-300 dark:border-rose-900 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
            <span>Clear Logs</span>
          </button>
        </div>
      </div>

      {/* ── SEARCH & FILTER TOOLBAR ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="relative flex-1 sm:max-w-xl">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            placeholder="Search by actor, action type, target plate, or details..."
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
            className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
          />
        </div>

        <div className="flex items-center space-x-2 self-start sm:self-auto">
          {/* Action Filter */}
          <CustomSelect
            value={actionFilter}
            onChange={(e) => { setActionFilter(e.target.value); setCurrentPage(1); }}
            className="pl-2.5 pr-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-300 text-xs"
            iconClassName="w-3.5 h-3.5 text-slate-400 dark:text-slate-500"
          >
            <option value="ALL">All Event Types</option>
            {uniqueActions.map(a => (
              <option key={a} value={a}>{a}</option>
            ))}
          </CustomSelect>

          {/* Severity Filter */}
          <CustomSelect
            value={severityFilter}
            onChange={(e) => { setSeverityFilter(e.target.value); setCurrentPage(1); }}
            className="pl-2.5 pr-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-300 text-xs"
            iconClassName="w-3.5 h-3.5 text-slate-400 dark:text-slate-500"
          >
            <option value="ALL">All Severities</option>
            <option value="info">Info</option>
            <option value="success">Success</option>
            <option value="warning">Warning</option>
            <option value="danger">Critical / Danger</option>
          </CustomSelect>
        </div>
      </div>

      {/* ── AUDIT LOGS TABLE ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-slate-100/95 dark:bg-slate-950/95 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4">Timestamp (IST)</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Event Type</th>
                <th className="py-3 px-4">Target Entity</th>
                <th className="py-3 px-4">Operational Details</th>
                <th className="py-3 px-4 text-center">Severity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
              {paginatedLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                    No audit records matching search criteria.
                  </td>
                </tr>
              ) : (
                paginatedLogs.map((log) => {
                  const dateFormatted = log.timestamp 
                    ? format(new Date(log.timestamp), 'dd MMM yyyy, hh:mm:ss a') 
                    : '-';

                  return (
                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {dateFormatted}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {log.actor}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-[11px] text-amber-600 dark:text-amber-400 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {log.target}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 max-w-md">
                        {log.details}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                          log.severity === 'danger'
                            ? 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-400 border border-rose-300'
                            : log.severity === 'warning'
                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-400 border border-amber-300'
                            : log.severity === 'success'
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-400 border border-emerald-300'
                            : 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-400 border border-blue-300'
                        }`}>
                          {log.severity || 'info'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Toolbar */}
        <div className="p-3.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <div>
            Showing {(currentPage - 1) * pageSize + 1} to {Math.min(currentPage * pageSize, filteredLogs.length)} of {filteredLogs.length} events
          </div>
          <div className="flex items-center space-x-1">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono font-bold px-2 text-slate-800 dark:text-slate-200">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

      </div>

    </div>
  );
};
