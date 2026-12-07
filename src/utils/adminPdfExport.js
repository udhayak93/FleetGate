// src/utils/adminPdfExport.js
// Executive A4 Landscape PDF generator for Admin Gate Operations & Analytics

export async function generateAdminCustomReportPDF({
  title = 'GATE OPERATIONS & VEHICLE MOVEMENT REPORT',
  subtitle = 'Intelligent Gate Logistics & Fleet Transit Control',
  dateRangeStr = 'Today',
  stats = {},
  movements = []
}) {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Top Corporate Banner (Slate-900 with Amber/Emerald accents)
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 28, 'F');

  doc.setFillColor(245, 158, 11); // amber-500
  doc.rect(0, 28, pageWidth, 2, 'F');

  // App Logo & Brand Title
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('FLEET GATE', 14, 13);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(251, 191, 36); // amber-400
  doc.text('ADMIN CONSOLE — INTELLIGENT GATE LOGISTICS', 14, 21);

  // Report Title & Date Range (Right-Aligned)
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(title, pageWidth - 14, 12, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225); // slate-300
  const siteCounts = movements.reduce((acc, m) => {
    const loc = m?.location || 'Site A';
    acc[loc] = (acc[loc] || 0) + 1;
    return acc;
  }, {});
  const siteBreakdownText = Object.keys(siteCounts).length > 0
    ? `  |  ${Object.entries(siteCounts).map(([s, c]) => `${s}: ${c}`).join(' · ')}`
    : '';
  doc.text(`Period: ${dateRangeStr}${siteBreakdownText}  |  Generated: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`, pageWidth - 14, 19, { align: 'right' });

  // ── Executive KPI Summary Cards ──
  const startY = 35;
  const cardWidth = (pageWidth - 28 - (7 * 3)) / 8; // 8 metrics
  const cardHeight = 16;

  const kpis = [
    { label: 'TOTAL VEHICLES', val: String(stats.totalRegisteredVehicles || stats.uniqueVehicles || 0), col: [16, 185, 129] },
    { label: 'TOTAL TRIPS', val: String(stats.totalTrips || movements.length || 0), col: [59, 130, 246] },
    { label: 'IN ENTRIES', val: String(stats.inEntries || 0), col: [14, 165, 233] },
    { label: 'OUT ENTRIES', val: String(stats.outEntries || 0), col: [99, 102, 241] },
    { label: 'INSIDE NOW', val: String(stats.insideNow || 0), col: [239, 68, 68] },
    { label: 'PENDING OUT', val: String(stats.pendingOut || 0), col: [245, 158, 11] },
    { label: '2+ TRIPS', val: String(stats.multiTripVehicles || 0), col: [168, 85, 247] },
    { label: 'COMPLETED', val: String(stats.completedVisits || 0), col: [16, 185, 129] }
  ];

  kpis.forEach((kpi, idx) => {
    const x = 14 + idx * (cardWidth + 3);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, startY, cardWidth, cardHeight, 1.5, 1.5, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, startY, cardWidth, cardHeight, 1.5, 1.5, 'S');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.5);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + cardWidth / 2, startY + 5, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(kpi.col[0], kpi.col[1], kpi.col[2]);
    doc.text(kpi.val, x + cardWidth / 2, startY + 12.5, { align: 'center' });
  });

  // Table Body
  const tableData = movements.map((mov, idx) => {
    const tripNum = mov.trip_number || mov.visit_number || idx + 1;
    const plate = mov.plate_number || 'N/A';
    const team = mov.team_name || mov.team || 'Team 1';
    const inTime = mov.entry_time ? new Date(mov.entry_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : '-';
    const outTime = mov.exit_time ? new Date(mov.exit_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : 'Pending';
    
    let duration = '-';
    if (mov.entry_time) {
      const start = new Date(mov.entry_time).getTime();
      const end = mov.exit_time ? new Date(mov.exit_time).getTime() : Date.now();
      const diffM = Math.floor((end - start) / (1000 * 60));
      duration = `${Math.floor(diffM / 60)}h ${diffM % 60}m`;
    }

    const status = mov.status === 'OUT' || mov.exit_time ? 'COMPLETED' : 'INSIDE';
    const remarks = mov.remarks || mov.entry_notes || '-';

    return [
      `#${tripNum}`,
      plate,
      team,
      inTime,
      outTime,
      duration,
      status,
      remarks.length > 25 ? remarks.slice(0, 25) + '...' : remarks
    ];
  });

  autoTable(doc, {
    startY: startY + cardHeight + 4,
    head: [['Trip', 'Vehicle Plate', 'Duty Team', 'IN Time', 'OUT Time', 'Duration', 'Status', 'Remarks']],
    body: tableData,
    margin: { left: 14, right: 14 },
    theme: 'grid',
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
      halign: 'left',
      cellPadding: 2.5
    },
    styles: {
      fontSize: 7.5,
      textColor: [30, 41, 59],
      cellPadding: 2,
      font: 'helvetica'
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles: {
      0: { cellWidth: 14, fontStyle: 'bold' },
      1: { cellWidth: 32, fontStyle: 'bold' },
      2: { cellWidth: 28 },
      3: { cellWidth: 26 },
      4: { cellWidth: 26 },
      5: { cellWidth: 24 },
      6: { cellWidth: 26, fontStyle: 'bold' },
      7: { cellWidth: 'auto' }
    },
    didDrawPage: (data) => {
      // Footer
      doc.setFontSize(7);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(148, 163, 184);
      doc.text(
        `FleetGate Gate Management System | Confidential Official Gate Pass Record | Page ${doc.internal.getNumberOfPages()}`,
        14,
        pageHeight - 6
      );
      doc.text('Certified Gate Security Record', pageWidth - 14, pageHeight - 6, { align: 'right' });
    }
  });

  doc.save(`FleetGate_AdminReport_${new Date().toISOString().slice(0, 10)}.pdf`);
}
