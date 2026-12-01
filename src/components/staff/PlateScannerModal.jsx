// src/components/staff/PlateScannerModal.jsx
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera, X, Zap, ZapOff, RefreshCw, CheckCircle2, AlertTriangle, Loader2, Radio
} from 'lucide-react';
import { scanPlateFromCanvas, measureCanvasSharpness } from '../../utils/plateScanner';

const REQUIRED_CONSENSUS_HITS = 2;
const RECENT_FRAME_WINDOW = 5;
const LIVE_SCAN_INTERVAL_MS = 220;
const MIN_FRAME_SHARPNESS = 3.0;

export const PlateScannerModal = ({
  isOpen,
  onClose,
  onPlateDetected,
  configuredStates = ['TN', 'AP']
}) => {
  const videoRef = useRef(null);
  const guideRef = useRef(null);
  const streamRef = useRef(null);
  const cropCanvasRef = useRef(null);
  const skippedBlurCountRef = useRef(0);

  // Keep latest callbacks/props in refs so camera/live loop never restarts on parent re-renders
  const onPlateDetectedRef = useRef(onPlateDetected);
  const onCloseRef = useRef(onClose);
  const configuredStatesRef = useRef(configuredStates);
  useEffect(() => {
    onPlateDetectedRef.current = onPlateDetected;
    onCloseRef.current = onClose;
    configuredStatesRef.current = configuredStates;
  }, [onPlateDetected, onClose, configuredStates]);

  // Live continuous loop control refs
  const liveActiveRef = useRef(false);
  const loopTimerRef = useRef(null);
  const ocrBusyRef = useRef(false);
  const recentDetectionsRef = useRef([]); // Array of { plate, match, ts }
  const lockedRef = useRef(false);

  const [cameraState, setCameraState] = useState('starting'); // 'starting' | 'ready' | 'error'
  const [cameraError, setCameraError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [isLiveScanning, setIsLiveScanning] = useState(false);
  const [engineStatusText, setEngineStatusText] = useState('');
  const [liveCandidate, setLiveCandidate] = useState(null); // { plate, hits, match }
  const [lockedPlate, setLockedPlate] = useState(null);

  const stopLiveLoop = useCallback(() => {
    liveActiveRef.current = false;
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    setIsLiveScanning(false);
  }, []);

  const stopCamera = useCallback(() => {
    stopLiveLoop();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        try {
          track.stop();
        } catch (_) {}
      });
      streamRef.current = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, [stopLiveLoop]);

  const confirmAndFillPlate = useCallback((plate, match = null) => {
    if (!plate || lockedRef.current) return;
    lockedRef.current = true;
    stopLiveLoop();
    setLockedPlate(plate);

    // Subtle haptic feedback on Android mobile devices
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(60);
      } catch (_) {}
    }

    // Brief visual confirmation before filling input & closing modal
    setTimeout(() => {
      onPlateDetectedRef.current?.(plate, match);
      stopCamera();
      onCloseRef.current?.();
    }, 240);
  }, [stopCamera, stopLiveLoop]);

  const startCamera = useCallback(async () => {
    stopCamera();
    lockedRef.current = false;
    recentDetectionsRef.current = [];
    skippedBlurCountRef.current = 0;
    setLockedPlate(null);
    setLiveCandidate(null);
    setCameraState('starting');
    setCameraError('');
    setEngineStatusText('');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setCameraError('Live camera access is not supported in this browser.');
      return;
    }

    try {
      const constraints = {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        try {
          const capabilities = videoTrack.getCapabilities ? videoTrack.getCapabilities() : {};
          if (capabilities.torch) {
            setTorchSupported(true);
          }
          if (capabilities.focusMode && capabilities.focusMode.includes('continuous')) {
            await videoTrack.applyConstraints({
              advanced: [{ focusMode: 'continuous' }]
            }).catch(() => {});
          }
        } catch (_) {}
      }

      setCameraState('ready');
    } catch (err) {
      console.warn('[PlateScanner] Camera init warning:', err);
      setCameraState('error');
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setCameraError('Camera permission denied. Please allow rear camera access in browser settings and retry.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setCameraError('No rear camera detected on this device.');
      } else {
        setCameraError('Could not start live rear camera stream. Tap Retry Camera.');
      }
    }
  }, [stopCamera]);

  useEffect(() => {
    if (isOpen) {
      startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [isOpen, startCamera, stopCamera]);

  const handleOcrProgress = useCallback((m) => {
    if (m.status === 'loading tesseract core' || m.status === 'initializing tesseract') {
      setEngineStatusText('Preparing live ANPR engine...');
    } else if (m.status === 'loading language traineddata') {
      const pct = m.progress ? ` ${Math.round(m.progress * 100)}%` : '';
      setEngineStatusText(`Loading OCR model${pct}...`);
    } else if (m.status === 'recognizing text') {
      setEngineStatusText('');
    }
  }, []);

  // Capture current video aiming ROI onto reusable canvas
  const captureAimedFrameCanvas = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;

    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;

    if (guideRef.current) {
      const vRect = video.getBoundingClientRect();
      const gRect = guideRef.current.getBoundingClientRect();
      if (vRect.width > 0 && vRect.height > 0 && gRect.width > 0 && gRect.height > 0) {
        const scale = Math.max(vRect.width / vw, vRect.height / vh);
        const renderedW = vw * scale;
        const renderedH = vh * scale;
        const offsetX = (renderedW - vRect.width) / 2;
        const offsetY = (renderedH - vRect.height) / 2;

        const relX = gRect.left - vRect.left;
        const relY = gRect.top - vRect.top;

        const padW = gRect.width * 0.12;
        const padH = gRect.height * 0.18;

        sx = Math.max(0, Math.floor((relX - padW + offsetX) / scale));
        sy = Math.max(0, Math.floor((relY - padH + offsetY) / scale));
        sw = Math.min(vw - sx, Math.ceil((gRect.width + padW * 2) / scale));
        sh = Math.min(vh - sy, Math.ceil((gRect.height + padH * 2) / scale));
      }
    }

    if (!cropCanvasRef.current) {
      cropCanvasRef.current = document.createElement('canvas');
    }
    const cropCanvas = cropCanvasRef.current;
    cropCanvas.width = Math.max(1, sw);
    cropCanvas.height = Math.max(1, sh);
    cropCanvas.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);

    return cropCanvas;
  }, []);

  // Continuous live ANPR frame-scanning loop
  const runLiveDetectionLoop = useCallback(async () => {
    if (!liveActiveRef.current || lockedRef.current) return;

    if (ocrBusyRef.current) {
      loopTimerRef.current = setTimeout(runLiveDetectionLoop, 180);
      return;
    }

    const frameCanvas = captureAimedFrameCanvas();
    if (!frameCanvas) {
      loopTimerRef.current = setTimeout(runLiveDetectionLoop, 150);
      return;
    }

    // Skip severely motion-blurred or blank frames in <2ms before running OCR
    const sharpness = measureCanvasSharpness(frameCanvas);
    if (sharpness < MIN_FRAME_SHARPNESS && skippedBlurCountRef.current < 5) {
      skippedBlurCountRef.current += 1;
      loopTimerRef.current = setTimeout(runLiveDetectionLoop, 120);
      return;
    }
    skippedBlurCountRef.current = 0;

    ocrBusyRef.current = true;
    try {
      const result = await scanPlateFromCanvas(
        frameCanvas,
        configuredStatesRef.current,
        handleOcrProgress
      );

      setEngineStatusText('');

      if (!liveActiveRef.current || lockedRef.current) return;

      if (result?.detectedPlate) {
        const now = Date.now();
        // Keep a sliding window of recent frames (within last 6 seconds)
        const updatedWindow = [
          ...recentDetectionsRef.current.filter(d => now - d.ts < 6000),
          {
            plate: result.detectedPlate,
            match: result.match,
            conf: result.ocrConfidence || 0,
            ts: now
          }
        ].slice(-RECENT_FRAME_WINDOW);

        recentDetectionsRef.current = updatedWindow;

        // Count occurrences of this plate across recent frames
        const matchingHits = updatedWindow.filter(d => d.plate === result.detectedPlate);
        const hits = matchingHits.length;
        setLiveCandidate({
          plate: result.detectedPlate,
          hits,
          match: result.match
        });

        // Reliable detection: confirmed across >= 2 frames with acceptable OCR quality
        const hasCleanRead = matchingHits.some(h => (h.match?.fixCost ?? 9) <= 1 || h.conf >= 40);
        if (hits >= REQUIRED_CONSENSUS_HITS && hasCleanRead) {
          confirmAndFillPlate(result.detectedPlate, result.match);
          return;
        }
      }
    } catch (err) {
      console.warn('[PlateScanner] Live frame OCR notice:', err?.message || err);
    } finally {
      ocrBusyRef.current = false;
    }

    if (liveActiveRef.current && !lockedRef.current) {
      loopTimerRef.current = setTimeout(runLiveDetectionLoop, LIVE_SCAN_INTERVAL_MS);
    }
  }, [captureAimedFrameCanvas, confirmAndFillPlate, handleOcrProgress]);

  // Automatically start continuous live detection when rear camera becomes ready
  useEffect(() => {
    if (isOpen && cameraState === 'ready' && !lockedPlate) {
      liveActiveRef.current = true;
      setIsLiveScanning(true);
      loopTimerRef.current = setTimeout(runLiveDetectionLoop, 200);
    } else {
      stopLiveLoop();
    }

    return () => {
      stopLiveLoop();
    };
  }, [isOpen, cameraState, lockedPlate, runLiveDetectionLoop, stopLiveLoop]);

  const toggleTorch = async () => {
    if (!streamRef.current) return;
    const [track] = streamRef.current.getVideoTracks();
    if (!track) return;
    const nextState = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextState }]
      });
      setTorchOn(nextState);
    } catch (_) {
      setTorchSupported(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-sm animate-fadeIn">
      <style>{`
        @keyframes fleetgateLaserSweep {
          0% { top: 10%; opacity: 0.45; }
          50% { top: 86%; opacity: 1; }
          100% { top: 10%; opacity: 0.45; }
        }
        .fleetgate-laser-line {
          animation: fleetgateLaserSweep 1.7s ease-in-out infinite;
        }
      `}</style>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl text-slate-900 dark:text-white flex flex-col">

        {/* Modal Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
          <div className="flex items-center space-x-2.5">
            <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Camera className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-black tracking-tight flex items-center space-x-2">
                <span>Live ANPR Plate Scanner</span>
                {isLiveScanning && !lockedPlate && (
                  <span className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                    <Radio className="w-2.5 h-2.5 animate-pulse" />
                    <span>LIVE</span>
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Point rear camera at plate &bull; Auto-detects continuously
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-1.5">
            {torchSupported && cameraState === 'ready' && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`p-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  torchOn
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
                title={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
              >
                {torchOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="p-2 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-white transition cursor-pointer"
              aria-label="Close scanner"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Camera Viewfinder / Preview Area */}
        <div className="relative bg-slate-950 aspect-[4/3] w-full overflow-hidden flex items-center justify-center">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover ${cameraState === 'ready' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Live Plate Aiming Guide Overlay */}
          {cameraState === 'ready' && (
            <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-between p-3.5">
              {/* Top Live Status Pill */}
              <div className="flex items-center justify-center">
                <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-slate-950/75 border border-white/10 text-[11px] font-semibold text-white shadow-sm">
                  {lockedPlate ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-300 font-mono font-bold">Locked: {lockedPlate}</span>
                    </>
                  ) : engineStatusText ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin text-emerald-400" />
                      <span>{engineStatusText}</span>
                    </>
                  ) : liveCandidate ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                      <span>
                        Detected <strong className="font-mono text-emerald-300">{liveCandidate.plate}</strong> &bull; Verifying ({liveCandidate.hits}/{REQUIRED_CONSENSUS_HITS})...
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span>Scanning live rear camera...</span>
                    </>
                  )}
                </span>
              </div>

              {/* Center Target Frame */}
              <div
                ref={guideRef}
                className={`w-[86%] max-w-[340px] aspect-[3/1] rounded-2xl border-2 transition-colors duration-150 shadow-[0_0_0_9999px_rgba(2,6,23,0.48)] relative flex items-center justify-center overflow-hidden ${
                  lockedPlate
                    ? 'border-emerald-400 bg-emerald-500/20'
                    : liveCandidate
                    ? 'border-amber-400'
                    : 'border-emerald-400/90'
                }`}
              >
                {/* Corner Brackets */}
                <span className="absolute top-0 left-0 w-4 h-4 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                <span className="absolute top-0 right-0 w-4 h-4 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                <span className="absolute bottom-0 left-0 w-4 h-4 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                <span className="absolute bottom-0 right-0 w-4 h-4 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />

                {/* Animated Laser Scan Sweep Line */}
                {isLiveScanning && !lockedPlate && (
                  <div className="fleetgate-laser-line absolute inset-x-2 h-[2px] bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_10px_2px_rgba(52,211,153,0.85)]" />
                )}

                {lockedPlate && (
                  <span className="text-sm font-mono font-black text-white bg-emerald-600 px-3 py-1 rounded-xl shadow-md">
                    ✓ {lockedPlate}
                  </span>
                )}
              </div>

              {/* Bottom Guidance */}
              <p className="text-[11px] font-semibold text-white/90 bg-slate-950/70 px-3 py-1 rounded-full">
                Align lorry number plate inside the frame
              </p>
            </div>
          )}

          {/* Starting / Error State */}
          {cameraState === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
              <span className="text-xs font-semibold">Starting rear camera & live ANPR...</span>
            </div>
          )}

          {cameraState === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-300 leading-relaxed max-w-xs">
                {cameraError}
              </p>
              <button
                type="button"
                onClick={startCamera}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 border border-slate-700 flex items-center space-x-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Camera</span>
              </button>
            </div>
          )}
        </div>

        {/* Live Candidate Quick-Confirm Bar (lets Staff accept a single-frame detection immediately if desired) */}
        {liveCandidate && !lockedPlate && (
          <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/50 border-t border-emerald-200 dark:border-emerald-800/70 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center space-x-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-emerald-900 dark:text-emerald-200 truncate">
                Detected: <strong className="font-mono font-black">{liveCandidate.plate}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => confirmAndFillPlate(liveCandidate.plate, liveCandidate.match)}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shrink-0 cursor-pointer transition active:scale-95"
            >
              Confirm Now
            </button>
          </div>
        )}

        {/* Modal Footer Controls */}
        <div className="p-4 space-y-2 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Auto-fills Lorry Number after reliable multi-frame detection.
            </p>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs cursor-pointer transition shrink-0"
            >
              Cancel
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
