import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatAuditActionLabel } from '../shared/audit';
import { formatMoney, formatShortDate, formatTimestamp } from '../shared/splitMath';
import type {
  AuditLogRecord,
  ExpenseParticipantRecord,
  ExpenseRecord,
  TripComputedSummary,
} from '../shared/types';

function pdfMoney(minor: number, currency: TripComputedSummary['trip']['currency']): string {
  // jsPDF built-in Helvetica lacks the ₹ glyph; render INR cleanly as "Rs."
  if (currency === 'INR') {
    const formatted = formatMoney(minor, 'INR');
    return formatted.replace(/₹/g, 'Rs. ');
  }
  return formatMoney(minor, currency);
}

/**
 * Generates and downloads a crisp WhatsApp-shareable itemized TripSplit PDF summary.
 */
export function exportTripSummaryPdf(params: {
  summary: TripComputedSummary;
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  auditLogs: AuditLogRecord[];
}): void {
  const { summary, expenses, participants, auditLogs } = params;
  const { trip, memberSummaries, suggestedTransfers } = summary;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;

  // Header band
  doc.setFillColor(22, 24, 29);
  doc.rect(0, 0, pageWidth, 88, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('TripSplit', margin, 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.text(`${trip.name}`, margin, 60);

  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  const codeText = trip.viewerCode ? `Code: ${trip.viewerCode}` : `ID: ${trip.id}`;
  doc.text(codeText, pageWidth - margin, 42, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Generated ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`,
    pageWidth - margin,
    60,
    { align: 'right' }
  );

  // KPI summary row
  const kpiY = 112;
  const kpis = [
    { label: 'Total Spend', value: pdfMoney(summary.totalSpendMinor, trip.currency) },
    { label: 'Settled', value: pdfMoney(summary.totalSettledMinor, trip.currency) },
    { label: 'Pending', value: pdfMoney(summary.totalPendingMinor, trip.currency) },
    { label: 'Per Person Avg', value: pdfMoney(summary.perPersonAverageMinor, trip.currency) },
  ];
  const cardW = (pageWidth - margin * 2 - 24) / 4;
  kpis.forEach((kpi, idx) => {
    const x = margin + idx * (cardW + 8);
    doc.setFillColor(245, 245, 247);
    doc.roundedRect(x, kpiY, cardW, 50, 8, 8, 'F');
    doc.setTextColor(103, 109, 123);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(kpi.label, x + 10, kpiY + 18);
    doc.setTextColor(17, 19, 21);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(kpi.value, x + 10, kpiY + 37);
  });

  // Member balances & payment status table
  let currentY = 188;
  doc.setTextColor(17, 19, 21);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Member Balances & Payment Status', margin, currentY);

  autoTable(doc, {
    startY: currentY + 10,
    margin: { left: margin, right: margin },
    head: [['Member', 'Paid Upfront', 'Selective Share', 'Settled Net', 'Remaining Balance', 'Status']],
    body: memberSummaries.map((m) => [
      m.member.name,
      pdfMoney(m.paidUpfrontMinor, trip.currency),
      pdfMoney(m.billShareMinor, trip.currency),
      pdfMoney(m.settledOutMinor - m.settledInMinor, trip.currency),
      pdfMoney(m.netBalanceMinor, trip.currency),
      m.status === 'gets_back' ? 'Gets Back' : m.status === 'owes' ? 'Owes' : 'Settled',
    ]),
    styles: { fontSize: 9, cellPadding: 6 },
    headStyles: { fillColor: [22, 24, 29], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 249, 250] },
  });

  currentY = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 100;

  // Suggested minimum transfers
  currentY += 24;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Suggested Minimum Transfers', margin, currentY);

  autoTable(doc, {
    startY: currentY + 10,
    margin: { left: margin, right: margin },
    head: [['From', 'To', 'Amount']],
    body:
      suggestedTransfers.length > 0
        ? suggestedTransfers.map((t) => [
            t.fromMemberName,
            t.toMemberName,
            pdfMoney(t.amountMinor, trip.currency),
          ])
        : [['All members are settled up!', '—', pdfMoney(0, trip.currency)]],
    styles: { fontSize: 9, cellPadding: 6 },
    headStyles: { fillColor: [21, 128, 61], textColor: [255, 255, 255] },
  });

  currentY = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 80;

  // Itemized selective expenses breakdown
  currentY += 24;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Itemized Selective Expenses', margin, currentY);

  const memberById = new Map(memberSummaries.map((m) => [m.member.id, m.member.name]));
  const partByExp = new Map<string, ExpenseParticipantRecord[]>();
  for (const p of participants) {
    const list = partByExp.get(p.expenseId) ?? [];
    list.push(p);
    partByExp.set(p.expenseId, list);
  }

  autoTable(doc, {
    startY: currentY + 10,
    margin: { left: margin, right: margin },
    head: [['Date', 'Expense', 'Category', 'Paid By', 'Selected Shares', 'Total']],
    body: expenses.map((exp) => {
      const paidBy = exp.payers
        .map((p) => `${memberById.get(p.memberId) ?? '?'} (${pdfMoney(p.amountMinor, trip.currency)})`)
        .join(', ');
      const involved = (partByExp.get(exp.id) ?? [])
        .filter((p) => p.isSelected && p.shareAmountMinor > 0)
        .map((p) => `${memberById.get(p.memberId) ?? '?'}: ${pdfMoney(p.shareAmountMinor, trip.currency)}`)
        .join(', ');
      return [
        formatShortDate(exp.date),
        exp.title,
        exp.category,
        paidBy || '—',
        involved || '—',
        pdfMoney(exp.totalAmountMinor, trip.currency),
      ];
    }),
    styles: { fontSize: 8.5, cellPadding: 5, valign: 'top' },
    headStyles: { fillColor: [22, 24, 29], textColor: [255, 255, 255] },
    columnStyles: {
      3: { cellWidth: 105 },
      4: { cellWidth: 155 },
    },
  });

  currentY = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 100;

  // Recent audit log
  if (auditLogs.length > 0) {
    if (currentY > 680) {
      doc.addPage();
      currentY = 48;
    } else {
      currentY += 24;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('Audit Trail (Latest 10 Events)', margin, currentY);

    autoTable(doc, {
      startY: currentY + 8,
      margin: { left: margin, right: margin },
      head: [['Time', 'Action', 'Details']],
      body: auditLogs.slice(0, 10).map((log) => [
        formatTimestamp(log.timestamp),
        formatAuditActionLabel(log.actionType),
        log.summary.replace(/₹/g, 'Rs. '),
      ]),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [103, 109, 123], textColor: [255, 255, 255] },
    });
  }

  const slug = (trip.viewerCode || trip.name.replace(/[^a-zA-Z0-9]+/g, '-')).toLowerCase();
  doc.save(`tripsplit-${slug}.pdf`);
}

export function buildWhatsAppSummaryText(summary: TripComputedSummary): string {
  const { trip, memberSummaries, suggestedTransfers } = summary;
  const code = trip.viewerCode || trip.id;
  const lines: string[] = [
    `TripSplit · ${trip.name} (${code})`,
    `Total: ${formatMoney(summary.totalSpendMinor, trip.currency)} (${formatMoney(summary.perPersonAverageMinor, trip.currency)}/person avg)`,
    `Settled: ${formatMoney(summary.totalSettledMinor, trip.currency)} · Pending: ${formatMoney(summary.totalPendingMinor, trip.currency)}`,
    '',
    'Transfers to Settle:',
  ];

  if (suggestedTransfers.length === 0) {
    lines.push('• All members are settled up!');
  } else {
    for (const t of suggestedTransfers) {
      lines.push(`• ${t.fromMemberName} → ${t.toMemberName}: ${formatMoney(t.amountMinor, trip.currency)}`);
    }
  }

  lines.push('', 'Member Shares:');
  for (const m of memberSummaries) {
    const statusText =
      m.status === 'gets_back'
        ? `gets back ${formatMoney(m.netBalanceMinor, trip.currency)}`
        : m.status === 'owes'
          ? `owes ${formatMoney(Math.abs(m.netBalanceMinor), trip.currency)}`
          : 'settled';
    lines.push(`• ${m.member.name}: share ${formatMoney(m.billShareMinor, trip.currency)} (${statusText})`);
  }

  return lines.join('\n');
}
