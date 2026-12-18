// Lightweight client-side QR receipt parser & ticket lookup payload validator.
// Runs in O(1) without touching or scanning movement collections.

export function extractTicketFromQrText(rawInput) {
  const raw = String(rawInput ?? '').trim();
  if (!raw || raw.length > 512) {
    return { ok: false, error: 'Invalid or empty QR code.' };
  }

  let candidate = '';

  // 1. JSON payload: {"ticket_number": "...", "ticket": "...", "id": "..."}
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        candidate = String(
          parsed.ticket_number ||
          parsed.ticketNumber ||
          parsed.ticket_no ||
          parsed.ticketNo ||
          parsed.ticket ||
          parsed.receipt_no ||
          parsed.receiptNo ||
          parsed.pass_id ||
          parsed.passId ||
          parsed.id ||
          ''
        ).trim();
      }
    } catch {
      return { ok: false, error: 'Unreadable JSON inside scanned QR code.' };
    }
  }

  // 2. URL payload (?ticket=... or /ticket/...)
  if (!candidate && /^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      candidate = String(
        u.searchParams.get('ticket_number') ||
        u.searchParams.get('ticketNumber') ||
        u.searchParams.get('ticket') ||
        u.searchParams.get('ticketNo') ||
        u.searchParams.get('receipt') ||
        u.searchParams.get('passId') ||
        u.searchParams.get('id') ||
        ''
      ).trim();
      if (!candidate) {
        const segMatch = u.pathname.match(/\/(?:ticket|tickets|pass|movement|receipt)\/([A-Za-z0-9_-]{3,80})/i);
        if (segMatch) candidate = segMatch[1].trim();
      }
      if (!candidate) {
        return { ok: false, error: 'This QR URL does not contain a vehicle Ticket Number.' };
      }
    } catch {
      return { ok: false, error: 'Invalid QR URL scanned.' };
    }
  }

  // 3. Key-value receipt text (e.g. "Ticket No: FG-20261218-A-9F3C21")
  if (!candidate && (/[\r\n]/.test(raw) || /(?:ticket|receipt|pass)\s*(?:no|number|id)?\s*[:=#-]/i.test(raw))) {
    const lineMatch = raw.match(/(?:ticket(?:\s*(?:no|number|id))?|receipt(?:\s*(?:no|number|id))?|pass\s*id)\s*[:=#]\s*([A-Za-z0-9_./-]{3,80})/i);
    if (lineMatch) {
      candidate = lineMatch[1].trim();
    }
  }

  // 4. Plain single-line Ticket Number
  if (!candidate && !/[\r\n\s]{2,}/.test(raw)) {
    candidate = raw.trim();
  }

  candidate = candidate.replace(/^['"]+|['"]+$/g, '').trim();
  if (!candidate || candidate.length < 3 || !/[A-Za-z0-9]/.test(candidate)) {
    return { ok: false, error: 'Scanned QR code does not contain a valid Ticket Number.' };
  }

  return { ok: true, ticketNumber: candidate, raw };
}
