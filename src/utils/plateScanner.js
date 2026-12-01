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
 * Measures luminance edge sharpness of a canvas frame in <2ms so blurry motion frames
 * can be skipped before running heavy OCR.
 */
export function measureCanvasSharpness(sourceCanvas) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (!w || !h) return 0;

  // Downsample tiny preview for fast gradient calculation
  const sampleW = Math.min(240, w);
  const sampleH = Math.max(1, Math.round((h / w) * sampleW));
  const c = document.createElement('canvas');
  c.width = sampleW;
  c.height = sampleH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(sourceCanvas, 0, 0, sampleW, sampleH);
  const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

  let gradSum = 0;
  let count = 0;
  for (let y = 1; y < sampleH - 1; y += 2) {
    for (let x = 1; x < sampleW - 1; x += 2) {
      const idx = (y * sampleW + x) * 4;
      const idxR = idx + 4;
      const idxD = idx + sampleW * 4;
      const lum = 0.35 * data[idx] + 0.55 * data[idx + 1] + 0.10 * data[idx + 2];
      const lumR = 0.35 * data[idxR] + 0.55 * data[idxR + 1] + 0.10 * data[idxR + 2];
      const lumD = 0.35 * data[idxD] + 0.55 * data[idxD + 1] + 0.10 * data[idxD + 2];
      gradSum += Math.abs(lum - lumR) + Math.abs(lum - lumD);
      count++;
    }
  }
  return count > 0 ? gradSum / count : 0;
}

/**
 * Generates preprocessed high-contrast canvases (percentile contrast + sharpening,
 * plus integral-image local adaptive thresholding) to boost OCR accuracy on yellow/white
 * Indian commercial plates under uneven gate lighting.
 */
function createPreprocessedCanvases(sourceCanvas) {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;

  // Target width 640-960px balances character clarity and real-time mobile speed
  const targetW = Math.min(960, Math.max(640, srcW));
  const scale = targetW / srcW;
  const targetH = Math.max(1, Math.round(srcH * scale));

  // 1. Sharpened Percentile-Stretched Grayscale Canvas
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
  const rawGray = new Uint8Array(len);
  const hist = new Int32Array(256);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    // R+G weighted luminance preserves brightness on yellow commercial & white plates
    const lum = Math.min(255, Math.max(0, Math.round(0.35 * data[i] + 0.55 * data[i + 1] + 0.10 * data[i + 2])));
    rawGray[p] = lum;
    hist[lum]++;
  }

  // 2nd to 98th percentile stretch avoids glare/shadow outlier collapse
  const lowCut = Math.floor(len * 0.02);
  const highCut = Math.floor(len * 0.98);
  let cumulative = 0;
  let minVal = 0;
  let maxVal = 255;
  for (let t = 0; t < 256; t++) {
    cumulative += hist[t];
    if (cumulative <= lowCut) minVal = t;
    if (cumulative <= highCut) maxVal = t;
  }
  const range = Math.max(16, maxVal - minVal);

  const stretched = new Uint8Array(len);
  for (let p = 0; p < len; p++) {
    stretched[p] = Math.min(255, Math.max(0, Math.round(((rawGray[p] - minVal) / range) * 255)));
  }

  // Fast 3x3 unsharp-mask sharpening on luminance
  const sharp = new Uint8Array(len);
  sharp.set(stretched);
  for (let y = 1; y < targetH - 1; y++) {
    const row = y * targetW;
    for (let x = 1; x < targetW - 1; x++) {
      const p = row + x;
      const center = stretched[p];
      const neighbors = (
        stretched[p - 1] +
        stretched[p + 1] +
        stretched[p - targetW] +
        stretched[p + targetW]
      ) * 0.25;
      sharp[p] = Math.min(255, Math.max(0, Math.round(center + (center - neighbors) * 0.85)));
    }
  }

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const v = sharp[p];
    data[i] = data[i + 1] = data[i + 2] = v;
  }
  gCtx.putImageData(imgData, 0, 0);

  // 2. Integral-Image Local Adaptive Binarized Canvas (handles shadows, glare & dark bumpers)
  const binCanvas = document.createElement('canvas');
  binCanvas.width = targetW;
  binCanvas.height = targetH;
  const bCtx = binCanvas.getContext('2d', { willReadFrequently: true });
  const binData = bCtx.createImageData(targetW, targetH);
  const bOut = binData.data;

  // Build 2D prefix sum (Float64Array to avoid 32-bit overflow)
  const integral = new Float64Array(len);
  for (let y = 0; y < targetH; y++) {
    let rowSum = 0;
    const rowOffset = y * targetW;
    for (let x = 0; x < targetW; x++) {
      rowSum += sharp[rowOffset + x];
      integral[rowOffset + x] = y > 0 ? integral[rowOffset - targetW + x] + rowSum : rowSum;
    }
  }

  const radius = Math.max(12, Math.min(28, Math.round(targetH / 8)));
  const bias = 0.86; // Dark characters must be at least 14% darker than local neighborhood

  for (let y = 0; y < targetH; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(targetH - 1, y + radius);
    const rowOffset = y * targetW;
    for (let x = 0; x < targetW; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(targetW - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);

      let sum = integral[y2 * targetW + x2];
      if (y1 > 0) sum -= integral[(y1 - 1) * targetW + x2];
      if (x1 > 0) sum -= integral[y2 * targetW + (x1 - 1)];
      if (y1 > 0 && x1 > 0) sum += integral[(y1 - 1) * targetW + (x1 - 1)];

      const localMean = sum / count;
      const p = rowOffset + x;
      const v = sharp[p] < localMean * bias ? 0 : 255;
      const outIdx = p * 4;
      bOut[outIdx] = bOut[outIdx + 1] = bOut[outIdx + 2] = v;
      bOut[outIdx + 3] = 255;
    }
  }
  bCtx.putImageData(binData, 0, 0);

  return [grayCanvas, binCanvas];
}

let cachedWorkerPromise = null;
let cachedPSM = null;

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
      cachedPSM = { SINGLE_BLOCK: PSM.SINGLE_BLOCK, SPARSE_TEXT: PSM.SPARSE_TEXT };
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
 * Runs multi-pass OCR (sharpened grayscale, then local adaptive binarized, then sparse text
 * fallback for 2-line / angled bumper plates) and returns confidence metadata.
 */
export async function scanPlateFromCanvas(sourceCanvas, configuredStates = ['TN', 'AP'], onProgress = null) {
  const worker = await getOcrWorker(onProgress);
  const [grayCanvas, binCanvas] = createPreprocessedCanvases(sourceCanvas);

  if (cachedPSM?.SINGLE_BLOCK) {
    await worker.setParameters({ tessedit_pageseg_mode: cachedPSM.SINGLE_BLOCK });
  }

  // Pass 1: Sharpened percentile-stretched grayscale
  const res1 = await worker.recognize(grayCanvas);
  const text1 = res1?.data?.text || '';
  const conf1 = typeof res1?.data?.confidence === 'number' ? res1.data.confidence : 0;
  const match1 = extractIndianPlateFromOCR(text1, configuredStates);
  if (match1 && match1.fixCost === 0 && conf1 >= 40) {
    return {
      detectedPlate: match1.plate,
      match: match1,
      ocrConfidence: conf1,
      rawText: text1.trim()
    };
  }

  // Pass 2: Local adaptive binarized image (handles shadows / yellow commercial plates / glare)
  const res2 = await worker.recognize(binCanvas);
  const text2 = res2?.data?.text || '';
  const conf2 = typeof res2?.data?.confidence === 'number' ? res2.data.confidence : 0;
  const match2 = extractIndianPlateFromOCR(text2, configuredStates);
  const matchCombined = extractIndianPlateFromOCR(`${text1}\n${text2}`, configuredStates);

  let match3 = null;
  let text3 = '';
  let conf3 = 0;

  // Pass 3: Sparse text mode fallback for angled or bumper-cluttered 2-line lorry plates
  if (!match1 && !match2 && !matchCombined && cachedPSM?.SPARSE_TEXT) {
    await worker.setParameters({ tessedit_pageseg_mode: cachedPSM.SPARSE_TEXT });
    const res3 = await worker.recognize(binCanvas);
    text3 = res3?.data?.text || '';
    conf3 = typeof res3?.data?.confidence === 'number' ? res3.data.confidence : 0;
    match3 = extractIndianPlateFromOCR(text3, configuredStates) ||
      extractIndianPlateFromOCR(`${text1}\n${text2}\n${text3}`, configuredStates);
    if (cachedPSM?.SINGLE_BLOCK) {
      await worker.setParameters({ tessedit_pageseg_mode: cachedPSM.SINGLE_BLOCK });
    }
  }

  const candidates = [
    match1 ? { m: match1, c: conf1 } : null,
    match2 ? { m: match2, c: conf2 } : null,
    matchCombined ? { m: matchCombined, c: Math.max(conf1, conf2) } : null,
    match3 ? { m: match3, c: conf3 } : null
  ].filter(Boolean);

  candidates.sort((a, b) => (b.m.score + b.c * 0.1) - (a.m.score + a.c * 0.1));
  const best = candidates[0] || null;

  return {
    detectedPlate: best ? best.m.plate : null,
    match: best ? best.m : null,
    ocrConfidence: best ? best.c : Math.max(conf1, conf2, conf3),
    rawText: (text1.trim() || text2.trim() || text3.trim())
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
