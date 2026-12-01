// src/utils/plateScanner.js
// Client-side Indian Lorry Number Plate OCR / ANPR engine with canvas preprocessing
// and positional character correction. Tesseract.js is lazy-loaded only when scanning.

const INDIAN_STATE_CODES = new Set([
  'TN', 'AP', 'KA', 'KL', 'MH', 'TS', 'DL', 'GJ', 'RJ', 'UP',
  'MP', 'WB', 'HR', 'PB', 'OR', 'OD', 'BR', 'JH', 'CG', 'UK',
  'HP', 'JK', 'AS', 'GA', 'PY', 'CH', 'AN', 'AR', 'DD', 'DN',
  'LA', 'LD', 'ML', 'MN', 'MZ', 'NL', 'SK', 'TR', 'BH'
]);

const DIGIT_FIX_MAP = {
  '0': '0', 'O': '0', 'D': '0', 'Q': '0', 'U': '0',
  '1': '1', 'I': '1', 'L': '1', 'J': '1',
  '2': '2', 'Z': '2',
  '3': '3',
  '4': '4', 'A': '4',
  '5': '5', 'S': '5',
  '6': '6', 'G': '6',
  '7': '7', 'T': '7',
  '8': '8', 'B': '8',
  '9': '9', 'P': '9', 'R': '9'
};

const LETTER_FIX_MAP = {
  '0': 'O', '1': 'I', '2': 'Z', '3': 'B', '4': 'A',
  '5': 'S', '6': 'G', '7': 'T', '8': 'B', '9': 'P'
};

function fixAsLetter(ch) {
  if (/[A-Z]/.test(ch)) return { char: ch, cost: 0 };
  if (LETTER_FIX_MAP[ch]) return { char: LETTER_FIX_MAP[ch], cost: 1 };
  return null;
}

function fixAsDigit(ch) {
  if (/[0-9]/.test(ch)) return { char: ch, cost: 0 };
  if (DIGIT_FIX_MAP[ch]) return { char: DIGIT_FIX_MAP[ch], cost: 1 };
  return null;
}

/**
 * Parses noisy OCR output and extracts the best matching Indian vehicle number plate.
 * Supports single-line ("TN 20 BV 4231"), compact ("TN20BV4231"), HSRP ("IND TN 20 BV 4231"),
 * and 2-line lorry plates ("TN 20\nBV 4231").
 *
 * @param {string} rawText
 * @param {string[]} configuredStates - Active states configured in FleetGate (e.g. ['TN', 'AP'])
 * @returns {{ plate: string, state: string, rto: string, series: string, number: string, confidenceScore: number } | null}
 */
export function extractIndianPlateFromOCR(rawText, configuredStates = ['TN', 'AP']) {
  if (!rawText || typeof rawText !== 'string') return null;

  const activeSet = new Set((configuredStates || []).map(s => String(s).toUpperCase()));
  const upper = rawText.toUpperCase();

  // Remove common noise tokens painted on Indian commercial lorries & HSRP stickers
  const cleanedTokensText = upper
    .replace(/\b(IND|1ND|INDIA|BHARAT|GOODS|CARRIER|PERMIT|NATIONAL|NP|TRP|TRUCK|LORRY)\b/g, ' ')
    .replace(/[^A-Z0-9\s]/g, ' ');

  // Build candidate strings: line-by-line, adjacent-line pairs, and full collapsed stream
  const lines = cleanedTokensText
    .split(/\r?\n/)
    .map(l => l.replace(/[^A-Z0-9]/g, ''))
    .filter(Boolean);

  const streams = [];
  const fullCompact = cleanedTokensText.replace(/[^A-Z0-9]/g, '');
  if (fullCompact) streams.push(fullCompact);

  // Strip leading 'IND' if fused without space (e.g. INDTN20BV4231)
  if (/^(IND|1ND|IHD)[A-Z0-9]{8,10}/.test(fullCompact)) {
    streams.push(fullCompact.slice(3));
  }

  for (let i = 0; i < lines.length; i++) {
    streams.push(lines[i]);
    if (i + 1 < lines.length) {
      streams.push(lines[i] + lines[i + 1]);
    }
  }

  // Also test raw upper compact in case noise stripping removed valid letters
  const rawCompact = upper.replace(/[^A-Z0-9]/g, '');
  if (rawCompact && rawCompact !== fullCompact) {
    streams.push(rawCompact);
  }

  let bestCandidate = null;

  const evaluateWindow = (win, seriesLen) => {
    // Structure: [State: 2][RTO: 2][Series: seriesLen][Number: 4]
    const s1 = fixAsLetter(win[0]);
    const s2 = fixAsLetter(win[1]);
    const r1 = fixAsDigit(win[2]);
    const r2 = fixAsDigit(win[3]);
    if (!s1 || !s2 || !r1 || !r2) return;

    const state = s1.char + s2.char;
    const isConfiguredState = activeSet.has(state);
    const isKnownIndianState = INDIAN_STATE_CODES.has(state);
    if (!isConfiguredState && !isKnownIndianState) return;

    let series = '';
    let seriesCost = 0;
    for (let k = 0; k < seriesLen; k++) {
      const fx = fixAsLetter(win[4 + k]);
      if (!fx) return;
      series += fx.char;
      seriesCost += fx.cost;
    }

    let num = '';
    let numCost = 0;
    for (let k = 0; k < 4; k++) {
      const fx = fixAsDigit(win[4 + seriesLen + k]);
      if (!fx) return;
      num += fx.char;
      numCost += fx.cost;
    }

    const totalFixCost = s1.cost + s2.cost + r1.cost + r2.cost + seriesCost + numCost;
    // Reject overly corrupted matches
    if (totalFixCost > 3) return;

    const rto = r1.char + r2.char;
    // Score: lower fix cost, configured state bonus, 2-letter series slightly favored if exact
    const score =
      (isConfiguredState ? 30 : 15) +
      (seriesLen === 2 ? 4 : 2) -
      totalFixCost * 8;

    if (!bestCandidate || score > bestCandidate.score) {
      bestCandidate = {
        plate: `${state} ${rto} ${series} ${num}`,
        state,
        rto,
        series,
        number: num,
        score,
        fixCost: totalFixCost
      };
    }
  };

  for (const stream of streams) {
    if (stream.length < 9) continue;
    for (let i = 0; i <= stream.length - 9; i++) {
      if (i <= stream.length - 10) {
        evaluateWindow(stream.slice(i, i + 10), 2);
      }
      evaluateWindow(stream.slice(i, i + 9), 1);
    }
  }

  return bestCandidate;
}

/**
 * Generates preprocessed high-contrast canvases to boost OCR accuracy on yellow/white Indian plates.
 */
function createPreprocessedCanvases(sourceCanvas) {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;

  // Target width ~1000px for optimal Tesseract character height
  const targetW = Math.min(1200, Math.max(800, srcW));
  const scale = targetW / srcW;
  const targetH = Math.round(srcH * scale);

  // 1. High-Contrast Grayscale Canvas (Best for clear white or bright yellow plates)
  const grayCanvas = document.createElement('canvas');
  grayCanvas.width = targetW;
  grayCanvas.height = targetH;
  const gCtx = grayCanvas.getContext('2d', { willReadFrequently: true });
  gCtx.imageSmoothingEnabled = true;
  gCtx.imageSmoothingQuality = 'high';
  gCtx.drawImage(sourceCanvas, 0, 0, targetW, targetH);

  const imgData = gCtx.getImageData(0, 0, targetW, targetH);
  const data = imgData.data;
  const len = targetW * targetH;
  const gray = new Uint8Array(len);

  let minVal = 255;
  let maxVal = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    // Standard luminance makes yellow plates bright & black lettering crisp dark
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    gray[p] = lum;
    if (lum < minVal) minVal = lum;
    if (lum > maxVal) maxVal = lum;
  }

  const range = Math.max(1, maxVal - minVal);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const stretched = Math.min(255, Math.max(0, Math.round(((gray[p] - minVal) / range) * 255)));
    data[i] = data[i + 1] = data[i + 2] = stretched;
    gray[p] = stretched;
  }
  gCtx.putImageData(imgData, 0, 0);

  // 2. Adaptive Binarized Canvas (Best for shadows, uneven sunlight, or dirty bumper plates)
  const binCanvas = document.createElement('canvas');
  binCanvas.width = targetW;
  binCanvas.height = targetH;
  const bCtx = binCanvas.getContext('2d', { willReadFrequently: true });
  const binData = bCtx.createImageData(targetW, targetH);
  const bOut = binData.data;

  // Compute global Otsu threshold on contrast-stretched grayscale
  const hist = new Int32Array(256);
  for (let p = 0; p < len; p++) hist[gray[p]]++;

  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let varMax = 0;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = len - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const varBetween = wB * wF * (mB - mF) * (mB - mF);
    if (varBetween > varMax) {
      varMax = varBetween;
      threshold = t;
    }
  }

  for (let i = 0, p = 0; i < bOut.length; i += 4, p++) {
    const v = gray[p] > threshold ? 255 : 0;
    bOut[i] = bOut[i + 1] = bOut[i + 2] = v;
    bOut[i + 3] = 255;
  }
  bCtx.putImageData(binData, 0, 0);

  return [grayCanvas, binCanvas];
}

let cachedWorkerPromise = null;

async function getOcrWorker(onProgress) {
  if (!cachedWorkerPromise) {
    cachedWorkerPromise = (async () => {
      const { createWorker, PSM } = await import('tesseract.js');
      const worker = await createWorker('eng', 1, {
        logger: (m) => {
          if (onProgress && m.status) {
            onProgress(m);
          }
        }
      });
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 \n',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK
      });
      return worker;
    })().catch((err) => {
      cachedWorkerPromise = null;
      throw err;
    });
  }
  return cachedWorkerPromise;
}

/**
 * Scans a canvas containing a lorry number plate and returns the detected Indian plate.
 * Runs multi-pass OCR (high-contrast grayscale first, falling back to Otsu binarized)
 * for fast and accurate ANPR on mobile browsers.
 */
export async function scanPlateFromCanvas(sourceCanvas, configuredStates = ['TN', 'AP'], onProgress = null) {
  const worker = await getOcrWorker(onProgress);
  const [grayCanvas, binCanvas] = createPreprocessedCanvases(sourceCanvas);

  // Pass 1: Contrast-stretched grayscale
  const res1 = await worker.recognize(grayCanvas);
  const text1 = res1?.data?.text || '';
  const match1 = extractIndianPlateFromOCR(text1, configuredStates);
  if (match1 && match1.fixCost === 0) {
    return {
      detectedPlate: match1.plate,
      match: match1,
      rawText: text1.trim()
    };
  }

  // Pass 2: Binarized thresholded image (handles shadows / yellow commercial plates)
  const res2 = await worker.recognize(binCanvas);
  const text2 = res2?.data?.text || '';
  const match2 = extractIndianPlateFromOCR(text2, configuredStates);

  // Also try combining text from both passes in case one read top line better and the other bottom line
  const matchCombined = extractIndianPlateFromOCR(`${text1}\n${text2}`, configuredStates);

  const candidates = [match1, match2, matchCombined].filter(Boolean);
  candidates.sort((a, b) => b.score - a.score);
  const winner = candidates[0] || null;

  return {
    detectedPlate: winner ? winner.plate : null,
    match: winner,
    rawText: (text1.trim() || text2.trim())
  };
}

/**
 * Loads an image File/Blob into a center-focused or full canvas for OCR scanning.
 */
export function loadImageFileToCanvas(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      // Limit max dimension to 1600px to keep mobile memory low
      const maxDim = 1600;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = url;
  });
}
