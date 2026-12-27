import { formatLorryNumber } from './vehicleFormatter.js';

const STRICT_INDIAN_PLATE_RE = /^[A-Z]{2} \d{2} [A-Z]{1,2} \d{4}$/;
const INLINE_PLATE_RE = /\b([A-Z]{2})[\s-]?(\d{2})[\s-]?([A-Z]{1,2})[\s-]?(\d{4})\b/i;

function normalizePlateCandidate(rawCandidate) {
  if (!rawCandidate || typeof rawCandidate !== 'string') return '';
  const cleaned = rawCandidate.trim().replace(/^['"]+|['"]+$/g, '');
  if (!cleaned) return '';
  const compact = cleaned.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Must have exact Indian registration structure: 2 letters + 2 digits + 1-2 letters + 4 digits
  if (!/^[A-Z]{2}\d{2}[A-Z]{1,2}\d{4}$/.test(compact)) {
    return '';
  }
  const formatted = formatLorryNumber(compact);
  return STRICT_INDIAN_PLATE_RE.test(formatted) ? formatted : '';
}

function findInlinePlate(text) {
  if (!text || typeof text !== 'string') return '';
  const match = text.match(INLINE_PLATE_RE);
  if (!match) return '';
  return normalizePlateCandidate(`${match[1]}${match[2]}${match[3]}${match[4]}`);
}

/**
 * Extracts a vehicle registration number from scanned QR text.
 * Supports plain plates, JSON objects, key-value receipt lines, and URLs.
 * Never performs network requests, ticket lookups, or gate actions.
 */
export function extractVehicleNumberFromQr(rawInput) {
  const raw = String(rawInput ?? '').trim();
  if (!raw || raw.length > 512) {
    return { ok: false, error: 'Scanned QR code is empty or too long.' };
  }

  let candidate = '';

  // 1. JSON payload
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const fields = [
          parsed.vehicle_number,
          parsed.vehicleNumber,
          parsed.plate_number,
          parsed.plateNumber,
          parsed.plate,
          parsed.lorry_number,
          parsed.lorryNumber,
          parsed.vehicle_no,
          parsed.vehicleNo,
          parsed.reg_no,
          parsed.regNo,
          parsed.registration_number,
          parsed.registrationNumber,
          parsed.vehicle
        ];
        for (const field of fields) {
          if (typeof field === 'string' && field.trim()) {
            const norm = normalizePlateCandidate(field) || findInlinePlate(field);
            if (norm) {
              candidate = norm;
              break;
            }
          }
        }
        if (!candidate) {
          return { ok: false, error: 'QR JSON does not contain a valid vehicle number.' };
        }
      }
    } catch {
      return { ok: false, error: 'Unreadable JSON inside scanned QR code.' };
    }
  }

  // 2. URL payload (?plate=... / ?vehicle_number=... / /vehicle/TN20BV4231)
  if (!candidate && /^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const paramKeys = [
        'vehicle_number',
        'vehicleNumber',
        'plate_number',
        'plateNumber',
        'plate',
        'vehicle',
        'vehicle_no',
        'vehicleNo',
        'lorry',
        'lorry_number',
        'lorryNumber',
        'regNo',
        'reg_no'
      ];
      for (const key of paramKeys) {
        const val = url.searchParams.get(key);
        if (val) {
          const norm = normalizePlateCandidate(val) || findInlinePlate(val);
          if (norm) {
            candidate = norm;
            break;
          }
        }
      }
      if (!candidate) {
        const segMatch = url.pathname.match(/\/(?:vehicle|lorry|plate|reg)\/([A-Za-z0-9_-]{8,16})/i);
        if (segMatch) {
          candidate = normalizePlateCandidate(segMatch[1]);
        }
      }
      if (!candidate) {
        return { ok: false, error: 'Scanned QR URL does not contain a valid vehicle number.' };
      }
    } catch {
      return { ok: false, error: 'Invalid QR URL scanned.' };
    }
  }

  // 3. Key-value or multiline receipt text (e.g. "Vehicle No: TN 20 BV 4231")
  if (!candidate) {
    const kvMatch = raw.match(
      /(?:vehicle(?:\s*(?:no|number))?|lorry(?:\s*(?:no|number))?|plate(?:\s*(?:no|number))?|reg(?:istration)?(?:\s*(?:no|number))?)\s*[:=#-]\s*([A-Za-z0-9\s-]{6,20})/i
    );
    if (kvMatch) {
      candidate = normalizePlateCandidate(kvMatch[1]) || findInlinePlate(kvMatch[1]);
    }
  }

  // 4. Plain vehicle number or embedded plate in text
  if (!candidate) {
    candidate = normalizePlateCandidate(raw) || findInlinePlate(raw);
  }

  if (!candidate) {
    return {
      ok: false,
      error: 'Scanned QR code does not contain a valid vehicle number (e.g. TN 20 BV 4231).'
    };
  }

  return {
    ok: true,
    plateNumber: candidate,
    compact: candidate.replace(/\s+/g, ''),
    raw
  };
}
