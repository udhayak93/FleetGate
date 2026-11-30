// src/utils/csvExport.js
// Export utilities for CSV files formatted for Microsoft Excel / Sheets

export const exportMovementsToCSV = (movements, filenamePrefix = 'FleetGate_Movements') => {
  if (!movements || movements.length === 0) {
    alert('No movement records available to export.');
    return;
  }

  const headers = [
    'Trip / Pass #',
    'Vehicle Plate Number',
    'Duty Team',
    'Entry Date & Time',
    'Exit Date & Time',
    'Duration Inside',
    'Status',
    'Remarks / Load',
    'Operator / Staff'
  ];

  const escapeCSV = (field) => {
    if (field === null || field === undefined) return '""';
    const stringified = String(field).replace(/"/g, '""');
    return `"${stringified}"`;
  };

  const rows = movements.map((mov, index) => {
    const entryDate = mov.entry_time ? new Date(mov.entry_time).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-';
    const exitDate = mov.exit_time ? new Date(mov.exit_time).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Still Inside';
    
    // Duration inside
    let duration = '-';
    if (mov.entry_time) {
      const start = new Date(mov.entry_time).getTime();
      const end = mov.exit_time ? new Date(mov.exit_time).getTime() : Date.now();
      const diffMinutes = Math.floor((end - start) / (1000 * 60));
      const hours = Math.floor(diffMinutes / 60);
      const mins = diffMinutes % 60;
      duration = `${hours}h ${mins}m`;
    }

    const tripNum = mov.trip_number || mov.visit_number || index + 1;
    const isOut = mov.status === 'OUT' || Boolean(mov.exit_time);
    let teamName = mov.team_name || mov.team || 'Team 1';
    if (isOut && (teamName === 'Team 1' || !mov.team)) {
      teamName = 'Trip Count Details';
    }
    const status = mov.status === 'OUT' || mov.exit_time ? 'COMPLETED (OUT)' : 'INSIDE (IN)';
    const remarks = mov.remarks || mov.entry_notes || '-';
    const operator = mov.created_by || 'Gate Security';

    return [
      escapeCSV(`TRIP-${tripNum}`),
      escapeCSV(mov.plate_number),
      escapeCSV(teamName),
      escapeCSV(entryDate),
      escapeCSV(exitDate),
      escapeCSV(duration),
      escapeCSV(status),
      escapeCSV(remarks),
      escapeCSV(operator)
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  
  const link = document.createElement('a');
  const nowStr = new Date().toISOString().slice(0, 10);
  link.setAttribute('href', url);
  link.setAttribute('download', `${filenamePrefix}_${nowStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const exportAuditLogsToCSV = (auditLogs, filenamePrefix = 'FleetGate_AuditLogs') => {
  if (!auditLogs || auditLogs.length === 0) {
    alert('No audit log records available to export.');
    return;
  }

  const headers = ['Timestamp (IST)', 'Actor / User', 'Action Type', 'Target Entity', 'Severity', 'Details'];

  const escapeCSV = (field) => {
    if (field === null || field === undefined) return '""';
    const stringified = String(field).replace(/"/g, '""');
    return `"${stringified}"`;
  };

  const rows = auditLogs.map(log => {
    const timeStr = log.timestamp ? new Date(log.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-';
    return [
      escapeCSV(timeStr),
      escapeCSV(log.actor),
      escapeCSV(log.action),
      escapeCSV(log.target),
      escapeCSV(log.severity || 'info'),
      escapeCSV(log.details)
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  const nowStr = new Date().toISOString().slice(0, 10);
  link.setAttribute('href', url);
  link.setAttribute('download', `${filenamePrefix}_${nowStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
