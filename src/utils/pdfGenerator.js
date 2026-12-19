import { formatISTDateTime, formatISTDisplayDate, formatISTTime, getISTDateString } from './reportCalculator';

async function loadPdfModules() {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);
  return { jsPDF, autoTable };
}

/**
 * Generate and download a professional A4 Daily Report PDF
 */
export async function generateDailyReportPDF(dailyReport) {
  const { jsPDF, autoTable } = await loadPdfModules();
  const {
    date,
    displayDate,
    totalUniqueVehicles,
    totalTrips,
    totalIn,
    totalOut,
    pendingOut,
    multiTripVehiclesCount,
    insideNowCount,
    siteTotals,
    tripCategories,
    individualRecords,
    rawMovements
  } = dailyReport;

  const computedSiteTotals = siteTotals && Object.keys(siteTotals).length > 0
    ? siteTotals
    : (rawMovements || []).reduce((acc, m) => {
        const loc = m?.location || 'Site A';
        acc[loc] = (acc[loc] || 0) + 1;
        return acc;
      }, {});
  const siteSummaryLabel = Object.keys(computedSiteTotals).length > 0
    ? `${Object.entries(computedSiteTotals).map(([s, c]) => `${s}: ${c}`).join('  |  ')}  (All Sites: ${totalTrips})`
    : `All Sites: ${totalTrips}`;

  // A4 Landscape: 297mm x 210mm
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // ── Top Header Banner (Corporate Slate with Emerald Accent) ──
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Emerald Accent Stripe
  doc.setFillColor(16, 185, 129); // emerald-500
  doc.rect(0, 28, pageWidth, 2, 'F');

  // App Logo & Brand Title
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('FLEET GATE', 14, 13);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(52, 211, 153); // emerald-400
  doc.text('INTELLIGENT GATE LOGISTICS · DAILY AUDIT REPORT', 14, 20);

  // Right-aligned Metadata (Date & Generation Time in IST)
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(`REPORT DATE: ${displayDate || date}`, pageWidth - 14, 13, { align: 'right' });

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225); // slate-300
  const genTimestamp = formatISTDateTime(new Date());
  doc.text(`Generated (IST): ${genTimestamp}  |  ${siteSummaryLabel}`, pageWidth - 14, 20, { align: 'right' });

  // ── Section 1: Executive KPI Metrics (5 Cards in 1 Row) ──
  const kpiY = 35;
  const cardWidth = (pageWidth - 28 - (4 * 4)) / 5; // 5 cards with 4mm gap
  const cardHeight = 16;

  const kpis = [
    { label: 'TOTAL VEHICLES', value: `${totalUniqueVehicles}`, color: [15, 23, 42], textCol: [30, 41, 59] },
    { label: 'TOTAL TRIPS', value: `${totalTrips}`, color: [245, 158, 11], textCol: [180, 83, 9] },
    { label: 'TOTAL IN ENTRIES', value: `${totalIn}`, color: [16, 185, 129], textCol: [4, 120, 87] },
    { label: 'TOTAL OUT ENTRIES', value: `${totalOut}`, color: [14, 165, 233], textCol: [3, 105, 161] },
    { label: 'PENDING OUT', value: `${pendingOut}`, color: pendingOut > 0 ? [244, 63, 94] : [100, 116, 139], textCol: pendingOut > 0 ? [190, 18, 60] : [71, 85, 105] }
  ];

  kpis.forEach((kpi, idx) => {
    const x = 14 + idx * (cardWidth + 4);
    // Card background
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, kpiY, cardWidth, cardHeight, 2, 2, 'FD');

    // Colored top line accent
    doc.setFillColor(kpi.color[0], kpi.color[1], kpi.color[2]);
    doc.rect(x + 2, kpiY, cardWidth - 4, 1, 'F');

    // Label
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + cardWidth / 2, kpiY + 5.5, { align: 'center' });

    // Value
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(kpi.textCol[0], kpi.textCol[1], kpi.textCol[2]);
    doc.text(kpi.value, x + cardWidth / 2, kpiY + 12.5, { align: 'center' });
  });

  // ── Section 2: Trip-Wise Vehicle Count Category Table (Configured Tiers) ──
  const categoryY = kpiY + cardHeight + 4;

  const pct = (val) => totalUniqueVehicles > 0 ? `${Math.round((val / totalUniqueVehicles) * 100)}%` : '0%';

  const maxT = tripCategories?.maxTier || 5;
  const tiersToRender = Array.isArray(tripCategories?.configuredTiers) && tripCategories.configuredTiers.length > 0
    ? tripCategories.configuredTiers
    : Array.from({ length: maxT }, (_, idx) => {
        const n = idx + 1;
        const ord = n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? 'rd' : `${n}th`;
        return { tier: n, label: `${n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`} Trip` };
      });
  const categoryTableData = [];

  tiersToRender.forEach((tierObj) => {
    const t = tierObj.tier;
    const count = (tripCategories?.tierCounts?.[t] ?? (
      t === 1 ? tripCategories?.trips1 :
      t === 2 ? tripCategories?.trips2 :
      t === 3 ? tripCategories?.trips3 :
      t === 4 ? tripCategories?.trips4 :
      t === 5 ? tripCategories?.trips5 :
      t === 6 ? tripCategories?.trips6 :
      t === 7 ? tripCategories?.trips7 : 0
    )) || 0;
    const desc = t === 1 ? 'Vehicles that completed exactly 1 trip today' :
                 t === 2 ? 'Vehicles that completed exactly 2 trips today' :
                 t === 3 ? 'Vehicles that completed exactly 3 trips today' :
                 t === 4 ? 'Vehicles that completed exactly 4 trips today' :
                 t === 5 ? 'Vehicles that completed exactly 5 trips today' :
                 `Vehicles that completed exactly ${t} trips today`;
    categoryTableData.push([
      tierObj.label || `${t}th Trip`,
      `${count} vehicles`,
      pct(count),
      desc
    ]);
  });

  if (tripCategories?.trips8Plus > 0) {
    categoryTableData.push([
      `${maxT + 1}+ Trips (Other)`,
      `${tripCategories.trips8Plus} vehicles`,
      pct(tripCategories.trips8Plus),
      `Vehicles with trip counts outside configured categories`
    ]);
  }

  autoTable(doc, {
    startY: categoryY,
    head: [['Trip Category (Distinct Count)', 'Vehicle Count', '% of Fleet', 'Category Description']],
    body: categoryTableData,
    theme: 'grid',
    margin: { left: 14, right: 14 },
    tableWidth: pageWidth - 28,
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: 7.5,
      fontStyle: 'bold',
      halign: 'left',
      cellPadding: 1.5
    },
    bodyStyles: {
      fontSize: 7,
      textColor: [30, 41, 59],
      cellPadding: 1.2
    },
    columnStyles: {
      0: { cellWidth: 55, fontStyle: 'bold' },
      1: { cellWidth: 35, fontStyle: 'bold', halign: 'center' },
      2: { cellWidth: 25, halign: 'center' },
      3: { fontStyle: 'normal', textColor: [100, 116, 139] }
    },
    didParseCell: (data) => {
      // Apply distinct colors to category rows
      if (data.section === 'body' && data.column.index === 0) {
        const tierColors = [
          [37, 99, 235],  // 1st Blue
          [16, 185, 129], // 2nd Emerald
          [147, 51, 234], // 3rd Purple
          [249, 115, 22], // 4th Orange
          [20, 184, 166], // 5th Teal
          [6, 182, 212],  // 6th Cyan
          [99, 102, 241], // 7th Indigo
          [244, 63, 94],  // 8th Rose
          [245, 158, 11], // 9th Amber
          [217, 70, 239]  // 10th Fuchsia
        ];
        const clr = tierColors[data.row.index % tierColors.length];
        if (clr) data.cell.styles.textColor = clr;
      }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  // ── Section 3: Clean & Simplified Lorry Movement Records for Selected Date ──
  const ledgerY = doc.lastAutoTable.finalY + 4;

  const formatCleanTime = (isoStr, baseDateStr) => {
    if (!isoStr) return '-';
    try {
      const itemDate = getISTDateString(isoStr);
      const timePart = formatISTTime(isoStr);
      if (baseDateStr && itemDate !== baseDateStr) {
        return `${formatISTDisplayDate(itemDate)}, ${timePart}`;
      }
      return timePart;
    } catch {
      return String(isoStr);
    }
  };

  // Use individualRecords if available, else derive from rawMovements
  const recordsToExport = (individualRecords && individualRecords.length > 0)
    ? individualRecords
    : (rawMovements || []).map((m, idx) => ({
        index: idx + 1,
        plate_number: m.plate_number || m.vehicle_number || '-',
        trip_number: m.trip_number || m.visit_number || 1,
        trip_label: `Trip ${m.trip_number || m.visit_number || 1}`,
        entry_time: m.entry_time || m.in_time || m.created_at,
        exit_time: m.exit_time || m.out_time,
        status: (m.exit_time || m.out_time) && !m.is_active_inside ? 'Completed' : 'Inside',
        remarks: m.remarks || m.entry_notes || m.location || m.gate || m.exit_remarks || '-'
      }));

  const ledgerRows = recordsToExport.map((r, i) => [
    `${i + 1}`,
    r.plate_number,
    r.trip_label || `Trip ${r.trip_number || 1}`,
    formatCleanTime(r.entry_time, date),
    r.exit_time ? formatCleanTime(r.exit_time, date) : 'Pending OUT',
    r.status,
    r.remarks || '-'
  ]);

  autoTable(doc, {
    startY: ledgerY,
    head: [['#', 'Lorry Number', 'Trip Count', 'IN Time', 'OUT Time', 'Status', 'Remarks']],
    body: ledgerRows.length > 0 ? ledgerRows : [['-', 'No Records Found For Selected Date', '-', '-', '-', '-', '-']],
    foot: [['', `TOTAL VEHICLES: ${totalUniqueVehicles}`, '', '', '', '', `TOTAL MOVEMENTS: ${totalTrips}`]],
    theme: 'striped',
    margin: { left: 14, right: 14, bottom: 15 },
    tableWidth: pageWidth - 28,
    headStyles: {
      fillColor: [16, 185, 129], // emerald-600
      textColor: [255, 255, 255],
      fontSize: 8,
      fontStyle: 'bold',
      halign: 'left',
      cellPadding: 2
    },
    bodyStyles: {
      fontSize: 7.5,
      textColor: [15, 23, 42],
      cellPadding: 1.8
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 8,
      cellPadding: 2
    },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center' },
      1: { cellWidth: 50, fontStyle: 'bold', textColor: [4, 120, 87] }, // emerald bold plate
      2: { cellWidth: 32, fontStyle: 'bold', halign: 'center' },
      3: { cellWidth: 45, halign: 'center', fontStyle: 'bold' },
      4: { cellWidth: 45, halign: 'center' },
      5: { cellWidth: 28, fontStyle: 'bold', halign: 'center' },
      6: { cellWidth: 57 }
    },
    didParseCell: (data) => {
      // Color code Trip numbers in column 2 (Trip Count)
      if (data.section === 'body' && data.column.index === 2) {
        const text = String(data.cell.raw || '');
        if (text.includes('1')) data.cell.styles.textColor = [37, 99, 235]; // Blue
        else if (text.includes('2')) data.cell.styles.textColor = [16, 185, 129]; // Green
        else if (text.includes('3')) data.cell.styles.textColor = [147, 51, 234]; // Purple
        else if (text.includes('4')) data.cell.styles.textColor = [249, 115, 22]; // Orange
        else data.cell.styles.textColor = [20, 184, 166]; // Teal
      }
      // Status column (column 5)
      if (data.section === 'body' && data.column.index === 5) {
        const text = String(data.cell.raw || '');
        if (text === 'Inside') {
          data.cell.styles.textColor = [225, 29, 72]; // Rose
        } else {
          data.cell.styles.textColor = [4, 120, 87]; // Emerald
        }
      }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    didDrawPage: (data) => {
      // Footer on every page
      const current = doc.internal.getCurrentPageInfo().pageNumber;
      const totalPages = doc.internal.getNumberOfPages();

      doc.setFontSize(6.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(148, 163, 184);
      doc.text(
        `FleetGate Official Gate Audit Report · Verified from MongoDB Atlas (IST) · Page ${current} of ${totalPages}`,
        14,
        pageHeight - 6
      );

      doc.setFont('helvetica', 'bold');
      doc.text(
        'Authorized Gate Supervisor Signature: _______________________',
        pageWidth - 14,
        pageHeight - 6,
        { align: 'right' }
      );
    }
  });

  // Save / Trigger Download
  const filename = `FLEET_GATE_Daily_Report_${date}.pdf`;
  doc.save(filename);
}

/**
 * Generate and download a professional A4 Weekly Report PDF
 */
export async function generateWeeklyReportPDF(weeklyReport) {
  const { jsPDF, autoTable } = await loadPdfModules();
  const {
    weekStart,
    weekEnd,
    displayStart,
    displayEnd,
    totalUniqueVehicles,
    totalTrips,
    siteTotals,
    site_counts,
    dailyBreakdown,
    tripCategories,
    vehicleSummaries
  } = weeklyReport;

  const mergedSiteTotals = siteTotals || site_counts || {};
  const weeklySiteLabel = Object.keys(mergedSiteTotals).length > 0
    ? `  |  ${Object.entries(mergedSiteTotals).map(([s, c]) => `${s}: ${c}`).join(' · ')} (All: ${totalTrips})`
    : '';

  // A4 Landscape
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // ── Top Header Banner ──
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Amber Accent Stripe for Weekly Reports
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
  const dayCount = Array.isArray(dailyBreakdown) && dailyBreakdown.length > 0 ? dailyBreakdown.length : 6;
  doc.text(`INTELLIGENT GATE LOGISTICS · ${dayCount}-DAY CONSOLIDATED REPORT`, 14, 20);

  // Right-aligned Metadata (Week Range)
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(`WEEK: ${displayStart} – ${displayEnd}`, pageWidth - 14, 13, { align: 'right' });

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225);
  const genTimestamp = formatISTDateTime(new Date());
  doc.text(`Generated (IST): ${genTimestamp}${weeklySiteLabel}`, pageWidth - 14, 20, { align: 'right' });

  // ── Section 1: Executive KPI Metrics ──
  const kpiY = 35;
  const cardWidth = (pageWidth - 28 - (3 * 4)) / 4;
  const cardHeight = 16;

  const avgTripsPerDay = totalTrips > 0 ? (totalTrips / dayCount).toFixed(1) : '0';
  const avgVehiclesPerDay = dailyBreakdown.length > 0 
    ? (dailyBreakdown.reduce((sum, d) => sum + d.uniqueVehicles, 0) / dayCount).toFixed(1) 
    : '0';

  const kpis = [
    { label: 'TOTAL UNIQUE VEHICLES (WEEK)', value: `${totalUniqueVehicles}`, textCol: [30, 41, 59] },
    { label: 'TOTAL MOVEMENTS / TRIPS', value: `${totalTrips}`, textCol: [180, 83, 9] },
    { label: 'DAILY AVERAGE TRIPS', value: `${avgTripsPerDay} trips/day`, textCol: [4, 120, 87] },
    { label: 'DAILY AVERAGE ACTIVE LORRIES', value: `${avgVehiclesPerDay} lorries/day`, textCol: [3, 105, 161] }
  ];

  kpis.forEach((kpi, idx) => {
    const x = 14 + idx * (cardWidth + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, kpiY, cardWidth, cardHeight, 2, 2, 'FD');

    doc.setFillColor(245, 158, 11);
    doc.rect(x + 2, kpiY, cardWidth - 4, 1, 'F');

    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x + cardWidth / 2, kpiY + 5.5, { align: 'center' });

    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(kpi.textCol[0], kpi.textCol[1], kpi.textCol[2]);
    doc.text(kpi.value, x + cardWidth / 2, kpiY + 12.5, { align: 'center' });
  });

  // ── Section 2: 7-Day Daily Breakdown Table ──
  const dailyY = kpiY + cardHeight + 4;

  const dailyRows = (dailyBreakdown || []).map(d => [
    `${d.dayName}, ${d.displayDate}`,
    `${d.uniqueVehicles}`,
    `${d.totalTrips}`,
    `${d.totalIn}`,
    `${d.totalOut}`,
    `${d.pendingOut}`,
    `${d.tripCategories.trips1}`,
    `${d.tripCategories.trips2}`,
    `${d.tripCategories.trips3}`,
    `${d.tripCategories.trips4}`,
    `${d.tripCategories.trips5Plus}`
  ]);

  autoTable(doc, {
    startY: dailyY,
    head: [['Date (IST)', 'Vehicles', 'Total Trips', 'IN', 'OUT', 'Pending', '1st Trip', '2nd Trip', '3rd Trip', '4th Trip', '5th+ Trip']],
    body: dailyRows,
    theme: 'grid',
    margin: { left: 14, right: 14 },
    tableWidth: pageWidth - 28,
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: 7,
      fontStyle: 'bold',
      halign: 'center',
      cellPadding: 1.5
    },
    bodyStyles: {
      fontSize: 6.8,
      textColor: [30, 41, 59],
      halign: 'center',
      cellPadding: 1.2
    },
    columnStyles: {
      0: { cellWidth: 42, fontStyle: 'bold', halign: 'left' },
      1: { cellWidth: 22, fontStyle: 'bold' },
      2: { cellWidth: 24, fontStyle: 'bold', textColor: [180, 83, 9] }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  // ── Section 3: Vehicle-Wise Weekly Trip Summary Table ──
  const vehicleSummaryY = doc.lastAutoTable.finalY + 4;

  // Columns: #, Lorry Number, Day 1, Day 2, Day 3, Day 4, Day 5, Day 6, Day 7, Total Trips
  const dateKeys = dailyBreakdown.map(d => d.date);
  const dayHeaders = dailyBreakdown.map(d => `${d.dayName} (${d.date.slice(5)})`);

  const vehicleRows = (vehicleSummaries || []).map((v, i) => {
    const dayCounts = dateKeys.map(k => v.day_counts[k] ? `${v.day_counts[k]}` : '-');
    return [
      `${i + 1}`,
      v.plate_number,
      ...dayCounts,
      `${v.total_trips} ${v.total_trips === 1 ? 'Trip' : 'Trips'}`
    ];
  });

  const totalColIdx = 2 + dayHeaders.length;
  const emptyWeeklyRow = ['-', 'No Records', ...dayHeaders.map(() => '-'), '0'];

  autoTable(doc, {
    startY: vehicleSummaryY,
    head: [['#', 'Lorry Number', ...dayHeaders, 'Total Weekly Trips']],
    body: vehicleRows.length > 0 ? vehicleRows : [emptyWeeklyRow],
    theme: 'striped',
    margin: { left: 14, right: 14, bottom: 15 },
    tableWidth: pageWidth - 28,
    headStyles: {
      fillColor: [245, 158, 11], // amber-500
      textColor: [15, 23, 42],
      fontSize: 7,
      fontStyle: 'bold',
      halign: 'center',
      cellPadding: 1.6
    },
    bodyStyles: {
      fontSize: 6.8,
      textColor: [15, 23, 42],
      halign: 'center',
      cellPadding: 1.3
    },
    columnStyles: {
      0: { cellWidth: 8 },
      1: { cellWidth: 40, fontStyle: 'bold', halign: 'left', textColor: [4, 120, 87] },
      [totalColIdx]: { fontStyle: 'bold', halign: 'center', textColor: [180, 83, 9] }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    didDrawPage: (data) => {
      const current = doc.internal.getCurrentPageInfo().pageNumber;
      const totalPages = doc.internal.getNumberOfPages();

      doc.setFontSize(6.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(148, 163, 184);
      doc.text(
        `FleetGate Weekly Consolidated Report · Verified from MongoDB Atlas (IST) · Page ${current} of ${totalPages}`,
        14,
        pageHeight - 6
      );

      doc.setFont('helvetica', 'bold');
      doc.text(
        'Authorized Gate Supervisor Signature: _______________________',
        pageWidth - 14,
        pageHeight - 6,
        { align: 'right' }
      );
    }
  });

  // Save / Trigger Download
  const filename = `FLEET_GATE_Weekly_Report_${weekStart}_to_${weekEnd}.pdf`;
  doc.save(filename);
}

/**
 * Generate and download a corporate-style A4 Trip-Wise Vehicle Count PDF report.
 * Includes date range, site filter, executive summary, detailed S.No / Vehicle / Site / Trips table,
 * and Grand Total footer.
 */
export async function generateTripWiseVehiclePDF({
  rows = [],
  totalUniqueVehicles = 0,
  grandTotalTrips = 0,
  siteTotals = {},
  siteLabel = 'All Sites',
  dateRangeLabel = 'All Dates',
  startDate = '',
  endDate = ''
}) {
  const { jsPDF, autoTable } = await loadPdfModules();

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // ── Corporate Header Banner ──
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 30, 'F');

  doc.setFillColor(37, 99, 235); // royal blue accent
  doc.rect(0, 30, pageWidth, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('FLEET GATE', 14, 13);

  doc.setFontSize(8);
  doc.setTextColor(96, 165, 250);
  doc.text('TRIP-WISE VEHICLE COUNT AUDIT REPORT', 14, 20.5);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.text(`SITE: ${siteLabel.toUpperCase()}`, pageWidth - 14, 12.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(`Period: ${dateRangeLabel}`, pageWidth - 14, 18.5, { align: 'right' });
  doc.text(`Generated (IST): ${formatISTDateTime(new Date())}`, pageWidth - 14, 24, { align: 'right' });

  // ── Executive Summary Cards ──
  const summaryY = 37;
  const cardGap = 4;
  const cardW = (pageWidth - 28 - cardGap * 2) / 3;
  const cardH = 16;

  const siteEntries = Object.entries(siteTotals || {}).sort((a, b) => a[0].localeCompare(b[0]));
  const siteSummaryStr = siteEntries.length > 0
    ? siteEntries.map(([loc, cnt]) => `${loc}: ${cnt}`).join(' | ')
    : `${siteLabel}: ${grandTotalTrips}`;

  const summaryCards = [
    { label: 'UNIQUE VEHICLES', value: String(totalUniqueVehicles), col: [15, 23, 42], accent: [101, 85, 217] },
    { label: 'GRAND TOTAL TRIPS', value: String(grandTotalTrips), col: [37, 99, 235], accent: [37, 99, 235] },
    { label: 'SITE TRIP BREAKDOWN', value: siteSummaryStr, col: [4, 120, 87], accent: [16, 185, 129], isSmall: siteSummaryStr.length > 20 }
  ];

  summaryCards.forEach((card, idx) => {
    const x = 14 + idx * (cardW + cardGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, summaryY, cardW, cardH, 2, 2, 'FD');

    doc.setFillColor(card.accent[0], card.accent[1], card.accent[2]);
    doc.rect(x + 2, summaryY, cardW - 4, 1, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label, x + cardW / 2, summaryY + 5.5, { align: 'center' });

    doc.setFontSize(card.isSmall ? 8.5 : 12);
    doc.setTextColor(card.col[0], card.col[1], card.col[2]);
    doc.text(card.value, x + cardW / 2, summaryY + 12.2, { align: 'center' });
  });

  // ── Vehicle-Wise Trip Count Table ──
  const tableRows = (rows || []).map((r, i) => [
    String(r.sNo || i + 1),
    r.plateNumber || '-',
    r.siteDisplay || '-',
    String(r.totalTrips || 0)
  ]);

  if (tableRows.length === 0) {
    tableRows.push(['-', 'No vehicle IN records found for selected filters', '-', '0']);
  }

  autoTable(doc, {
    startY: summaryY + cardH + 6,
    head: [['S.No', 'Vehicle Number', 'Site', 'Total Trip Count']],
    body: tableRows,
    foot: [['', 'GRAND TOTAL', `${totalUniqueVehicles} Unique Vehicle${totalUniqueVehicles === 1 ? '' : 's'}`, String(grandTotalTrips)]],
    showFoot: 'lastPage',
    theme: 'grid',
    margin: { left: 14, right: 14, bottom: 16 },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      halign: 'center',
      cellPadding: 3
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [30, 41, 59],
      cellPadding: 2.5
    },
    footStyles: {
      fillColor: [239, 246, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 9,
      cellPadding: 3
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles: {
      0: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 64, halign: 'left', fontStyle: 'bold' },
      2: { cellWidth: 64, halign: 'center' },
      3: { cellWidth: 36, halign: 'center', fontStyle: 'bold', textColor: [37, 99, 235] }
    },
    didDrawPage: () => {
      const current = doc.internal.getCurrentPageInfo().pageNumber;
      const totalPages = doc.internal.getNumberOfPages();
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(148, 163, 184);
      doc.text(
        `FleetGate · Trip-Wise Vehicle Count Report · ${siteLabel} · Page ${current} of ${totalPages}`,
        14,
        pageHeight - 7
      );
      doc.text('Every IN entry counted once per visit', pageWidth - 14, pageHeight - 7, { align: 'right' });
    }
  });

  const safeSite = String(siteLabel || 'All_Sites').replace(/[^A-Za-z0-9_-]+/g, '_');
  const dateTag = startDate && endDate
    ? (startDate === endDate ? startDate : `${startDate}_to_${endDate}`)
    : (startDate || endDate || getISTDateString(new Date()));
  doc.save(`FleetGate_TripWise_Vehicle_Count_${safeSite}_${dateTag}.pdf`);
}
