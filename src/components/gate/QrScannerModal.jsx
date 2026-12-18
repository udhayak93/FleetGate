import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  QrCode, X, Camera, CheckCircle2, AlertTriangle, ArrowUpRight,
  Loader2, RefreshCw, Search, ShieldAlert, Truck
} from 'lucide-react';
import { extractTicketFromQrText } from '../../utils/qrTicketParser';
import { formatISTDisplayDate, formatISTTime, getISTDateString } from '../../utils/reportCalculator';

/**
 * Fast, Zero-Lag Mobile QR Receipt Scanner & Validated Gate OUT Modal.
 * - Dynamically imported on click so idle gate dashboards pay zero bundle/CPU cost.
 * - Uses native BarcodeDetector when available, falling back seamlessly to throttled jsQR canvas decoding (~10 fps).
 * - Immediately stops camera hardware tracks upon first valid decode or modal close.
 */
export const QrScannerModal = ({
  isOpen,
  onClose,
  onScanPopulateVehicle,
  lookupMovementByTicket,
  onRecordOut,
  activeLocation = 'Site A',
  locationScope = 'Site A',
  allowedSites = ['Site A', 'Site B', 'Site C'],
  isReadOnlyUser = false
}) => {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);
  const abortRef = useRef(null);
  const jsQrRef = useRef(null);
  const detectorRef = useRef(null);

  // Synchronous duplicate-frame and duplicate-request locks
  const scanLockedRef = useRef(false);
  const lastDecodedRef = useRef({ value: '', ts: 0 });
  const inFlightLookupRef = useRef(false);
  const isSubmittingOutRef = useRef(false);

  const [cameraState, setCameraState] = useState('initializing'); // initializing | scanning | stopped | error
  const [cameraError, setCameraError] = useState(null);
  const [manualTicket, setManualTicket] = useState('');
  const [lookupStatus, setLookupStatus] = useState('idle'); // idle | loading | found | error
  const [lookupError, setLookupError] = useState(null);
  const [ticketResult, setTicketResult] = useState(null);
  const [isRecordingOut, setIsRecordingOut] = useState(false);
  const [outNotice, setOutNotice] = useState(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      try {
        stream.getTracks().forEach((track) => {
          try { track.stop(); } catch (_) {}
        });
      } catch (_) {}
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch (_) {}
    }
    setCameraState((prev) => (prev === 'error' ? prev : 'stopped'));
  }, []);

  const performTicketLookup = useCallback(async (rawQrValue) => {
    const parsed = extractTicketFromQrText(rawQrValue);
    if (!parsed.ok) {
      setLookupStatus('error');
      setLookupError(parsed.error);
      setTicketResult(null);
      scanLockedRef.current = false;
      return;
    }

    if (inFlightLookupRef.current) return;
    inFlightLookupRef.current = true;
    setLookupStatus('loading');
    setLookupError(null);
    setOutNotice(null);

    if (abortRef.current) {
      try { abortRef.current.abort(); } catch (_) {}
    }
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await lookupMovementByTicket(parsed.ticketNumber, controller.signal);
      if (controller.signal.aborted) return;

      if (!res || !res.success || !res.movement) {
        setLookupStatus('error');
        setLookupError(res?.error || `No matching ticket found for "${parsed.ticketNumber}".`);
        setTicketResult(null);
        return;
      }

      const mov = res.movement;
      const ticketNo = res.ticketNumber || mov.ticket_number || parsed.ticketNumber;
      const isCompleted = Boolean(res.isCompleted || mov.exit_time || mov.out_time || mov.status === 'OUT' || mov.is_active_inside === false);

      setTicketResult({
        ticketNumber: ticketNo,
        movement: mov,
        isCompleted
      });
      setLookupStatus('found');
      setManualTicket(ticketNo);

      // Immediately populate Vehicle Number field in the gate entry form
      if (mov.plate_number && typeof onScanPopulateVehicle === 'function') {
        onScanPopulateVehicle(mov.plate_number);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setLookupStatus('error');
        setLookupError(err?.message || 'Unable to verify ticket from server.');
        setTicketResult(null);
      }
    } finally {
      inFlightLookupRef.current = false;
    }
  }, [lookupMovementByTicket, onScanPopulateVehicle]);

  const startCamera = useCallback(async () => {
    stopCamera();
    scanLockedRef.current = false;
    setCameraError(null);
    setCameraState('initializing');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setCameraError('Camera access requires HTTPS or a supported mobile/desktop browser. Enter Ticket Number below instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      });

      streamRef.current = stream;
      const videoEl = videoRef.current;
      if (!videoEl) {
        stopCamera();
        return;
      }

      videoEl.srcObject = stream;
      videoEl.setAttribute('playsinline', 'true');
      await videoEl.play().catch(() => {});

      setCameraState('scanning');

      // Prefer native hardware BarcodeDetector on Android/Chromium; lazy-load jsQR for iOS/Safari/Firefox
      if (typeof window !== 'undefined' && 'BarcodeDetector' in window && !detectorRef.current) {
        try {
          detectorRef.current = new window.BarcodeDetector({ formats: ['qr_code'] });
        } catch {
          detectorRef.current = null;
        }
      }

      if (!detectorRef.current && !jsQrRef.current) {
        const mod = await import('jsqr');
        jsQrRef.current = mod.default || mod;
      }

      let lastFrameTick = 0;
      const scanFrame = async (nowTick) => {
        if (!streamRef.current || scanLockedRef.current) return;

        // Throttle decode to ~100ms (~10 fps) to keep mobile CPU & battery usage near zero
        if (nowTick - lastFrameTick >= 100 && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          lastFrameTick = nowTick;
          let rawValue = '';

          try {
            if (detectorRef.current) {
              const codes = await detectorRef.current.detect(videoEl);
              if (Array.isArray(codes) && codes.length > 0 && codes[0]?.rawValue) {
                rawValue = String(codes[0].rawValue).trim();
              }
            } else if (jsQrRef.current) {
              if (!canvasRef.current) {
                canvasRef.current = document.createElement('canvas');
              }
              const canvas = canvasRef.current;
              const targetWidth = Math.min(480, videoEl.videoWidth);
              const scale = targetWidth / videoEl.videoWidth;
              const targetHeight = Math.max(1, Math.round(videoEl.videoHeight * scale));
              if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
                canvas.width = targetWidth;
                canvas.height = targetHeight;
              }
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
                const imgData = ctx.getImageData(0, 0, targetWidth, targetHeight);
                const decoded = jsQrRef.current(imgData.data, targetWidth, targetHeight, {
                  inversionAttempts: 'dontInvert'
                });
                if (decoded?.data) {
                  rawValue = String(decoded.data).trim();
                }
              }
            }
          } catch (_) {
            // Skip transient frame errors silently
          }

          if (rawValue) {
            const nowMs = Date.now();
            if (lastDecodedRef.current.value === rawValue && nowMs - lastDecodedRef.current.ts < 3000) {
              // Ignore duplicate frame of identical QR within 3s window
            } else {
              lastDecodedRef.current = { value: rawValue, ts: nowMs };
              scanLockedRef.current = true;
              // Stop camera hardware immediately after successful capture
              stopCamera();
              performTicketLookup(rawValue);
              return;
            }
          }
        }

        if (streamRef.current && !scanLockedRef.current) {
          rafRef.current = requestAnimationFrame(scanFrame);
        }
      };

      rafRef.current = requestAnimationFrame(scanFrame);
    } catch (err) {
      setCameraState('error');
      const errName = err?.name || '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setCameraError('Camera permission was denied. Allow camera access in browser settings or enter Ticket Number manually below.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setCameraError('No rear camera detected on this device. Enter Ticket Number manually below.');
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setCameraError('Camera is busy in another app. Close other camera apps or enter Ticket Number manually.');
      } else {
        setCameraError(err?.message || 'Unable to start camera. Enter Ticket Number manually below.');
      }
    }
  }, [performTicketLookup, stopCamera]);

  // Manage camera lifecycle strictly while modal is open
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      if (abortRef.current) {
        try { abortRef.current.abort(); } catch (_) {}
      }
      return undefined;
    }

    setTicketResult(null);
    setLookupStatus('idle');
    setLookupError(null);
    setOutNotice(null);
    setManualTicket('');
    lastDecodedRef.current = { value: '', ts: 0 };
    startCamera();

    const handleVisibility = () => {
      if (document.hidden) stopCamera();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stopCamera();
      if (abortRef.current) {
        try { abortRef.current.abort(); } catch (_) {}
      }
    };
  }, [isOpen, startCamera, stopCamera]);

  if (!isOpen) return null;

  const mov = ticketResult?.movement || null;
  const movSite = mov?.location || 'Site A';
  const entryTs = mov?.entry_time || mov?.in_time || mov?.created_at;
  const inDateStr = entryTs ? formatISTDisplayDate(getISTDateString(entryTs)) : '-';
  const inTimeStr = entryTs ? formatISTTime(entryTs) : '-';
  const isCompleted = Boolean(ticketResult?.isCompleted);
  const siteAllowed = Array.isArray(allowedSites) && allowedSites.includes(movSite);
  const sameSiteMismatch = Boolean(
    mov &&
    !isCompleted &&
    locationScope !== 'ALL' &&
    movSite !== activeLocation
  );
  const canRecordOutNow = Boolean(
    mov &&
    !isCompleted &&
    !isReadOnlyUser &&
    siteAllowed &&
    !sameSiteMismatch &&
    !isRecordingOut
  );

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (!manualTicket.trim()) return;
    scanLockedRef.current = true;
    stopCamera();
    performTicketLookup(manualTicket.trim());
  };

  const handleRescan = () => {
    setTicketResult(null);
    setLookupStatus('idle');
    setLookupError(null);
    setOutNotice(null);
    lastDecodedRef.current = { value: '', ts: 0 };
    startCamera();
  };

  const handleValidatedOut = async () => {
    if (!canRecordOutNow || isSubmittingOutRef.current) return;
    isSubmittingOutRef.current = true;
    setIsRecordingOut(true);
    setOutNotice(null);

    try {
      const targetLocation = locationScope === 'ALL' ? movSite : activeLocation;
      const res = await onRecordOut(mov, targetLocation);
      if (res?.success) {
        const updated = res.movement || {
          ...mov,
          status: 'OUT',
          is_active_inside: false,
          exit_time: new Date().toISOString()
        };
        setTicketResult({
          ticketNumber: ticketResult.ticketNumber,
          movement: updated,
          isCompleted: true
        });
        setOutNotice({ type: 'success', text: `Recorded OUT successfully for ${mov.plate_number} at ${movSite}.` });
      } else {
        setOutNotice({ type: 'error', text: res?.error || 'Could not record OUT for this ticket.' });
      }
    } catch (err) {
      setOutNotice({ type: 'error', text: err?.message || 'Unexpected error recording OUT.' });
    } finally {
      isSubmittingOutRef.current = false;
      setIsRecordingOut(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs">
      <div className="w-full max-w-md bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl shadow-2xl overflow-hidden text-slate-900 dark:text-white">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#24324D] flex items-center justify-between bg-slate-50 dark:bg-[#0F172A]">
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-lg bg-[#6555D9]/15 text-[#6555D9] dark:text-[#A599FF] flex items-center justify-center">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider leading-tight">
                Scan Entry QR Ticket
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Autofills Vehicle Number & verifies Ticket Status
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose?.();
            }}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] text-slate-500 hover:bg-slate-200/60 dark:hover:bg-[#1B2640] transition cursor-pointer"
            aria-label="Close QR Scanner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 max-h-[82vh] overflow-y-auto">
          {/* Camera Viewport (shown during initializing/scanning or camera error) */}
          {lookupStatus !== 'found' && (
            <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-800 aspect-[4/3] flex items-center justify-center">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`w-full h-full object-cover ${cameraState === 'scanning' ? 'opacity-100' : 'opacity-20'}`}
              />
              {cameraState === 'initializing' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-white text-xs space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin text-[#6555D9]" />
                  <span>Starting rear camera...</span>
                </div>
              )}
              {cameraState === 'scanning' && (
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                  <div className="w-48 h-48 border-2 border-emerald-400/90 rounded-2xl shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]" />
                  <span className="mt-3 px-2.5 py-1 rounded-full bg-slate-950/80 text-[11px] font-bold text-emerald-300">
                    Align receipt QR code inside frame
                  </span>
                </div>
              )}
              {cameraState === 'error' && (
                <div className="absolute inset-0 p-4 flex flex-col items-center justify-center text-center space-y-2.5 bg-slate-950/90">
                  <Camera className="w-8 h-8 text-amber-400" />
                  <p className="text-xs font-semibold text-slate-200 max-w-xs">{cameraError}</p>
                  <button
                    type="button"
                    onClick={startCamera}
                    className="px-3 py-1.5 rounded-lg bg-[#6555D9] hover:bg-[#5747C9] text-white text-xs font-bold inline-flex items-center space-x-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Camera</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Lookup Loading */}
          {lookupStatus === 'loading' && (
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] flex items-center justify-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin text-[#3478E5]" />
              <span>Verifying Ticket Number...</span>
            </div>
          )}

          {/* Invalid QR / Lookup Error */}
          {lookupStatus === 'error' && lookupError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700/60 text-xs text-rose-800 dark:text-rose-200 space-y-2">
              <div className="flex items-start space-x-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <span className="font-semibold">{lookupError}</span>
              </div>
              <button
                type="button"
                onClick={handleRescan}
                className="inline-flex items-center space-x-1 text-xs font-bold text-rose-700 dark:text-rose-300 underline cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Scan another QR code</span>
              </button>
            </div>
          )}

          {/* Verified Ticket Details Card */}
          {lookupStatus === 'found' && mov && (
            <div className="rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-50/80 dark:bg-[#0B1120] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-[#24324D]">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Ticket Number
                  </span>
                  <span className="font-mono text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                    {ticketResult.ticketNumber}
                  </span>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  isCompleted
                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                    : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                }`}>
                  {isCompleted ? 'Completed (OUT)' : 'Inside Yard'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2 rounded-lg bg-white dark:bg-[#131C31] border border-slate-200/80 dark:border-[#24324D]">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Vehicle Number</span>
                  <span className="font-mono font-black text-sm text-slate-900 dark:text-white flex items-center space-x-1 mt-0.5">
                    <Truck className="w-3.5 h-3.5 text-[#3478E5] shrink-0" />
                    <span>{mov.plate_number}</span>
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-white dark:bg-[#131C31] border border-slate-200/80 dark:border-[#24324D]">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Vehicle Type</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 mt-0.5 block">
                    {mov.wheel_type || mov.vehicle_type || '12 Wheel'}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-white dark:bg-[#131C31] border border-slate-200/80 dark:border-[#24324D]">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">IN Date & Time</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 block">
                    {inDateStr} · {inTimeStr}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-white dark:bg-[#131C31] border border-slate-200/80 dark:border-[#24324D]">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Site & Status</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 mt-0.5 block">
                    {movSite} · {isCompleted ? 'Exited' : 'Active IN'}
                  </span>
                </div>
              </div>

              {isCompleted && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/60 text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-start space-x-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    This ticket is already completed{mov.exit_time ? ` (${formatISTTime(mov.exit_time)} IST)` : ''}. Duplicate OUT is blocked.
                  </span>
                </div>
              )}

              {sameSiteMismatch && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700/60 text-[11px] font-semibold text-rose-800 dark:text-rose-200 flex items-start space-x-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
                  <span>
                    Same-Site OUT Protection: Vehicle entered <strong>{movSite}</strong>, while current gate view is <strong>{activeLocation}</strong>. Switch to {movSite} to record OUT.
                  </span>
                </div>
              )}

              {outNotice && (
                <div className={`p-2.5 rounded-lg text-xs font-bold border ${
                  outNotice.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200'
                }`}>
                  {outNotice.text}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                {!isCompleted && !isReadOnlyUser && (
                  <button
                    type="button"
                    disabled={!canRecordOutNow}
                    onClick={handleValidatedOut}
                    className={`flex-1 py-2.5 px-3 rounded-xl font-black text-xs uppercase tracking-wider inline-flex items-center justify-center space-x-1.5 shadow-sm transition ${
                      canRecordOutNow
                        ? 'bg-gradient-to-r from-[#3478E5] to-[#6555D9] hover:opacity-95 text-white cursor-pointer'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    {isRecordingOut ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Recording OUT...</span>
                      </>
                    ) : (
                      <>
                        <ArrowUpRight className="w-4 h-4" />
                        <span>Record OUT ({movSite})</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRescan}
                  className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-[#24324D] bg-white dark:bg-[#131C31] hover:bg-slate-100 dark:hover:bg-[#1B2640] text-xs font-bold inline-flex items-center space-x-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Scan Next</span>
                </button>
              </div>
            </div>
          )}

          {/* Fast Manual Ticket Fallback */}
          <form onSubmit={handleManualSubmit} className="pt-2 border-t border-slate-200 dark:border-[#24324D] flex items-center gap-2">
            <input
              type="text"
              value={manualTicket}
              onChange={(e) => setManualTicket(e.target.value)}
              placeholder="Or enter / paste Ticket Number..."
              className="flex-1 min-w-0 bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] rounded-xl px-3 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-[#6555D9]"
            />
            <button
              type="submit"
              disabled={!manualTicket.trim() || lookupStatus === 'loading'}
              className="px-3 py-2 rounded-xl bg-slate-900 dark:bg-[#1B2640] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center space-x-1 disabled:opacity-50 cursor-pointer shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Lookup</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
