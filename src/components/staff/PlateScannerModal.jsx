// src/components/staff/PlateScannerModal.jsx
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera, X, Zap, ZapOff, RefreshCw, Upload, CheckCircle2, AlertTriangle, Loader2, Radio
} from 'lucide-react';
import { scanPlateFromCanvas, loadImageFileToCanvas } from '../../utils/plateScanner';

const REQUIRED_CONSENSUS_HITS = 2;
const RECENT_FRAME_WINDOW = 5;
const LIVE_SCAN_INTERVAL_MS = 280;

export const PlateScannerModal = ({
  isOpen,
  onClose,
  onPlateDetected,
  configuredStates = ['TN', 'AP']
}) => {
  const videoRef = useRef(null);
  const guideRef = useRef(null);
  const streamRef = useRef(null);
  const fileInputRef = useRef(null);
  const cropCanvasRef = useRef(null);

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
  const [isManualFileScanning, setIsManualFileScanning] = useState(false);
  const [engineStatusText, setEngineStatusText] = useState('');
  const [liveCandidate, setLiveCandidate] = useState(null); // { plate, hits, match }
  const [lockedPlate, setLockedPlate] = useState(null);
  const [scanFeedback, setScanFeedback] = useState(null); // { type: 'error' | 'partial', message, rawText, previewUrl }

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
    setLockedPlate(null);
    setLiveCandidate(null);
    setCameraState('starting');
    setCameraError('');
    setScanFeedback(null);
    setEngineStatusText('');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setCameraError('Live camera preview is not supported in this browser context. Use "Phone Camera / Photo" below.');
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
        setCameraError('Camera permission denied. Allow camera access or tap "Phone Camera / Photo" below.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setCameraError('No rear camera detected. You can upload or capture a plate photo below.');
      } else {
        setCameraError('Could not start live camera preview. Tap "Phone Camera / Photo" below.');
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
      loopTimerRef.current = setTimeout(runLiveDetectionLoop, 160);
      return;
    }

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
          { plate: result.detectedPlate, match: result.match, ts: now }
        ].slice(-RECENT_FRAME_WINDOW);

        recentDetectionsRef.current = updatedWindow;

        // Count occurrences of this plate across recent frames
        const hits = updatedWindow.filter(d => d.plate === result.detectedPlate).length;
        setLiveCandidate({
          plate: result.detectedPlate,
          hits,
          match: result.match
        });

        // Reliable detection: confirmed in >= 2 recent frames
        if (hits >= REQUIRED_CONSENSUS_HITS) {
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
    if (isOpen && cameraState === 'ready' && !scanFeedback?.previewUrl && !lockedPlate) {
      liveActiveRef.current = true;
      setIsLiveScanning(true);
      loopTimerRef.current = setTimeout(runLiveDetectionLoop, 250);
    } else {
      stopLiveLoop();
    }

    return () => {
      stopLiveLoop();
    };
  }, [isOpen, cameraState, scanFeedback?.previewUrl, lockedPlate, runLiveDetectionLoop, stopLiveLoop]);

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

  // Fallback photo upload / native Android camera handler
  const handlePhotoFileSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    stopLiveLoop();
    setIsManualFileScanning(true);
    setScanFeedback(null);

    try {
      // Wait briefly if a live frame is finishing in the shared worker
      while (ocrBusyRef.current) {
        await new Promise(r => setTimeout(r, 100));
      }
      ocrBusyRef.current = true;

      const fullCanvas = await loadImageFileToCanvas(file);
      const cw = fullCanvas.width;
      const ch = fullCanvas.height;
      const roiCanvas = document.createElement('canvas');
      const rx = Math.floor(cw * 0.08);
      const ry = Math.floor(ch * 0.25);
      const rw = Math.floor(cw * 0.84);
      const rh = Math.floor(ch * 0.50);
      roiCanvas.width = rw;
      roiCanvas.height = rh;
      roiCanvas.getContext('2d').drawImage(fullCanvas, rx, ry, rw, rh, 0, 0, rw, rh);

      let result = await scanPlateFromCanvas(roiCanvas, configuredStatesRef.current, handleOcrProgress);
      if (!result.detectedPlate) {
        result = await scanPlateFromCanvas(fullCanvas, configuredStatesRef.current, handleOcrProgress);
      }

      if (result.detectedPlate) {
        confirmAndFillPlate(result.detectedPlate, result.match);
        return;
      }

      const previewUrl = roiCanvas.toDataURL('image/jpeg', 0.85);
      setScanFeedback({
        type: 'partial',
        message: 'Could not read full Indian plate clearly from photo. Resume live scan or try another angle.',
        rawText: result.rawText || '',
        previewUrl
      });
    } catch (err) {
      setScanFeedback({
        type: 'error',
        message: err.message || 'Could not load image.',
        rawText: ''
      });
    } finally {
      ocrBusyRef.current = false;
      setIsManualFileScanning(false);
      setEngineStatusText('');
    }
  };

  const handleResumeLiveScan = () => {
    setScanFeedback(null);
    setLiveCandidate(null);
    recentDetectionsRef.current = [];
    lockedRef.current = false;
    setLockedPlate(null);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-sm animate-fadeIn">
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
          {cameraState === 'ready' && !scanFeedback?.previewUrl && (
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
                        Detected <strong className="font-mono text-emerald-300">{liveCandidate.plate}</strong> &bull; Verifying...
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span>Auto-scanning live video...</span>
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

                {/* Subtle Live Scan Sweep Line */}
                {isLiveScanning && !lockedPlate && (
                  <div className="absolute inset-x-3 h-0.5 bg-gradient-to-r from-transparent via-emerald-400/80 to-transparent animate-pulse" />
                )}

                {lockedPlate ? (
                  <span className="text-sm font-mono font-black text-white bg-emerald-600 px-3 py-1 rounded-xl shadow-md">
                    ✓ {lockedPlate}
                  </span>
                ) : (
                  <span className="text-[11px] font-mono font-bold text-emerald-200/80 bg-slate-950/50 px-2.5 py-0.5 rounded-full">
                    TN 20 BV 4231
                  </span>
                )}
              </div>

              {/* Bottom Guidance */}
              <p className="text-[11px] font-semibold text-white/90 bg-slate-950/70 px-3 py-1 rounded-full">
                Hold lorry number plate inside the box — no shutter tap needed
              </p>
            </div>
          )}

          {/* Captured Preview on Fallback Photo Retry */}
          {scanFeedback?.previewUrl && (
            <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-4 space-y-2">
              <img
                src={scanFeedback.previewUrl}
                alt="Uploaded number plate"
                className="max-h-40 rounded-xl border border-slate-700 object-contain"
              />
            </div>
          )}

          {/* Starting / Error State */}
          {cameraState === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
              <span className="text-xs font-semibold">Starting rear camera & live ANPR...</span>
            </div>
          )}

          {cameraState === 'error' && !scanFeedback?.previewUrl && (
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

          {/* Manual Photo Scanning Overlay */}
          {isManualFileScanning && (
            <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-[2px] flex flex-col items-center justify-center space-y-2.5 z-20">
              <Loader2 className="w-8 h-8 animate-spin text-emerald-400" />
              <span className="text-xs font-bold text-white tracking-wide">
                {engineStatusText || 'Scanning plate image...'}
              </span>
            </div>
          )}
        </div>

        {/* Live Candidate Quick-Confirm Bar (lets Staff accept a single-frame detection immediately if desired) */}
        {liveCandidate && !lockedPlate && !scanFeedback && (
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
              Use Now
            </button>
          </div>
        )}

        {/* Fallback Photo Error / Retry Banner */}
        {scanFeedback && (
          <div className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/60 border-t border-amber-200 dark:border-amber-800/80 text-xs space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="text-amber-800 dark:text-amber-300 font-medium">
                {scanFeedback.message}
              </div>
              <button
                type="button"
                onClick={handleResumeLiveScan}
                className="text-amber-700 dark:text-amber-300 font-bold underline shrink-0 cursor-pointer"
              >
                Resume Live
              </button>
            </div>
            {scanFeedback.rawText && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-amber-200/70 dark:border-amber-800/60">
                <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                  OCR read: "{scanFeedback.rawText}"
                </span>
                <button
                  type="button"
                  onClick={() => confirmAndFillPlate(scanFeedback.rawText, null)}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0 flex items-center space-x-1 cursor-pointer"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Use Text</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Modal Footer Controls */}
        <div className="p-4 space-y-2.5 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            {/* Native Mobile Camera / Photo Upload Fallback */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isManualFileScanning || Boolean(lockedPlate)}
              className="flex-1 py-2.5 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center justify-center space-x-1.5 cursor-pointer transition"
              title="Pick an image or use device camera app as fallback"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Phone Camera / Photo Fallback</span>
            </button>

            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs cursor-pointer transition"
            >
              Cancel
            </button>
          </div>

          <p className="text-[11px] text-center text-slate-400 dark:text-slate-500">
            Detected plate auto-fills Lorry Number for review before IN/OUT submit.
          </p>
        </div>

      </div>
    </div>
  );
};
