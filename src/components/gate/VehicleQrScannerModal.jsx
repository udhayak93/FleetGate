import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { QrCode, X, Camera, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { extractVehicleNumberFromQr } from '../../utils/qrVehicleParser';

function describeCameraError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was denied. Please allow camera access in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera device was detected on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera is currently in use by another app or tab. Close other camera apps and retry.';
  }
  if (name === 'SecurityError') {
    return 'Camera access requires a secure HTTPS connection.';
  }
  return err?.message || 'Unable to start the camera. Check camera permissions and try again.';
}

/**
 * Lightweight camera QR scanner modal strictly for filling the Vehicle Number input box.
 * - Stops hardware camera stream immediately after a valid scan or modal close.
 * - Never submits IN/OUT, creates records, or runs permit actions.
 */
export const VehicleQrScannerModal = ({ isOpen, onClose, onVehicleScanned }) => {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);
  const jsQrRef = useRef(null);
  const detectorRef = useRef(null);
  const scanLockedRef = useRef(false);

  const [cameraState, setCameraState] = useState('initializing'); // initializing | scanning | invalid | error
  const [errorMsg, setErrorMsg] = useState(null);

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
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    onClose?.();
  }, [stopCamera, onClose]);

  const startCamera = useCallback(async () => {
    stopCamera();
    scanLockedRef.current = false;
    setErrorMsg(null);
    setCameraState('initializing');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setErrorMsg('Camera access is not supported in this browser or requires HTTPS.');
      return;
    }

    let stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          }
        });
      } catch (constraintErr) {
        if (constraintErr?.name === 'OverconstrainedError' || constraintErr?.name === 'ConstraintNotSatisfiedError') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        } else {
          throw constraintErr;
        }
      }

      if (!stream) {
        setCameraState('error');
        setErrorMsg('Unable to acquire camera stream.');
        return;
      }

      streamRef.current = stream;
      const videoEl = videoRef.current;
      if (!videoEl) {
        stopCamera();
        return;
      }

      videoEl.srcObject = stream;
      videoEl.setAttribute('playsinline', 'true');
      await videoEl.play().catch(() => {});

      // Prefer native BarcodeDetector when available; lazy-load jsQR for Safari/Firefox/all devices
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

      setCameraState('scanning');

      let lastTick = 0;
      const tickScan = async (nowTick) => {
        if (!streamRef.current || scanLockedRef.current) return;

        if (nowTick - lastTick >= 100 && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          lastTick = nowTick;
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
                  inversionAttempts: 'attemptBoth'
                });
                if (decoded?.data) {
                  rawValue = String(decoded.data).trim();
                }
              }
            }
          } catch (_) {
            // Ignore transient decode frame errors
          }

          if (rawValue) {
            scanLockedRef.current = true;
            const parsed = extractVehicleNumberFromQr(rawValue);
            stopCamera();
            if (parsed.ok) {
              onVehicleScanned?.(parsed.plateNumber);
              onClose?.();
              return;
            }
            setCameraState('invalid');
            setErrorMsg(parsed.error || 'Scanned QR code does not contain a valid vehicle number.');
            return;
          }
        }

        if (streamRef.current && !scanLockedRef.current) {
          rafRef.current = requestAnimationFrame(tickScan);
        }
      };

      rafRef.current = requestAnimationFrame(tickScan);
    } catch (err) {
      stopCamera();
      setCameraState('error');
      setErrorMsg(describeCameraError(err));
    }
  }, [stopCamera, onVehicleScanned, onClose]);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return undefined;
    }

    startCamera();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      stopCamera();
    };
  }, [isOpen, startCamera, stopCamera, handleClose]);

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/75 dark:bg-[#0B1120]/85 backdrop-blur-sm animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-label="Scan Vehicle QR Code"
    >
      <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl max-w-md w-full p-5 space-y-4 shadow-2xl text-slate-900 dark:text-white">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#24324D]">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#6555D9]/15 border border-[#6555D9]/30 flex items-center justify-center text-[#6555D9] dark:text-[#A599FF]">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black">Scan Vehicle QR Code</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Fills the Vehicle Number field automatically
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-[#1B2640] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
            aria-label="Close QR scanner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-[#24324D] aspect-[4/3] flex items-center justify-center">
          <video
            ref={videoRef}
            muted
            playsInline
            className={`w-full h-full object-cover ${cameraState === 'scanning' ? 'opacity-100' : 'opacity-20'}`}
          />

          {cameraState === 'scanning' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-48 h-48 sm:w-52 sm:h-52 rounded-2xl border-2 border-[#6555D9] shadow-[0_0_0_9999px_rgba(2,6,23,0.42)]" />
            </div>
          )}

          {cameraState === 'initializing' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center space-y-2 text-slate-200 p-4 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-[#6555D9]" />
              <span className="text-xs font-bold">Opening camera...</span>
            </div>
          )}

          {(cameraState === 'error' || cameraState === 'invalid') && (
            <div className="absolute inset-0 flex flex-col items-center justify-center space-y-3 bg-slate-950/90 p-5 text-center">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <p className="text-xs font-semibold text-slate-200 leading-relaxed max-w-xs">
                {errorMsg}
              </p>
              <button
                type="button"
                onClick={startCamera}
                className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-xl bg-[#6555D9] hover:bg-[#5646CA] text-white text-xs font-black transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{cameraState === 'invalid' ? 'Scan Again' : 'Retry Camera'}</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center space-x-1.5">
            <Camera className="w-3.5 h-3.5 text-[#6555D9] dark:text-[#A599FF]" />
            <span>Point camera at vehicle QR code</span>
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
