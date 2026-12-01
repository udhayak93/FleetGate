// src/components/staff/PlateScannerModal.jsx
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera, X, Zap, ZapOff, RefreshCw, Upload, CheckCircle2, AlertTriangle, Loader2
} from 'lucide-react';
import { scanPlateFromCanvas, loadImageFileToCanvas } from '../../utils/plateScanner';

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

  const [cameraState, setCameraState] = useState('starting'); // 'starting' | 'ready' | 'error'
  const [cameraError, setCameraError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [scanFeedback, setScanFeedback] = useState(null); // { type: 'error' | 'partial', message, rawText, previewUrl }

  const stopCamera = useCallback(() => {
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
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraState('starting');
    setCameraError('');
    setScanFeedback(null);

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

  const handleOcrProgress = (m) => {
    if (m.status === 'loading tesseract core' || m.status === 'initializing tesseract') {
      setScanStatusText('Preparing ANPR engine...');
    } else if (m.status === 'loading language traineddata') {
      const pct = m.progress ? ` ${Math.round(m.progress * 100)}%` : '';
      setScanStatusText(`Loading OCR model${pct}...`);
    } else if (m.status === 'recognizing text') {
      const pct = m.progress ? ` ${Math.round(m.progress * 100)}%` : '';
      setScanStatusText(`Scanning plate${pct}...`);
    }
  };

  const processCanvasForPlate = async (canvas, fullFallbackCanvas = null) => {
    setIsScanning(true);
    setScanStatusText('Analyzing plate image...');
    setScanFeedback(null);

    try {
      let result = await scanPlateFromCanvas(canvas, configuredStates, handleOcrProgress);

      // If cropped ROI missed the plate (e.g. tilted/shifted plate in uploaded photo), try full frame
      if (!result.detectedPlate && fullFallbackCanvas) {
        setScanStatusText('Re-scanning full image...');
        const fallbackResult = await scanPlateFromCanvas(fullFallbackCanvas, configuredStates, handleOcrProgress);
        if (fallbackResult.detectedPlate || !result.rawText) {
          result = fallbackResult;
        }
      }

      if (result.detectedPlate) {
        onPlateDetected(result.detectedPlate, result.match);
        stopCamera();
        onClose();
        return;
      }

      const previewUrl = canvas.toDataURL('image/jpeg', 0.85);
      setScanFeedback({
        type: 'partial',
        message: 'Could not read full Indian plate clearly. Keep plate straight inside the frame and retry.',
        rawText: result.rawText || '',
        previewUrl
      });
    } catch (err) {
      console.error('[PlateScanner] OCR Error:', err);
      setScanFeedback({
        type: 'error',
        message: 'Scan failed: ' + (err.message || 'Unable to process image.'),
        rawText: ''
      });
    } finally {
      setIsScanning(false);
      setScanStatusText('');
    }
  };

  const handleCaptureFromVideo = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || isScanning) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;

    // Crop precisely to the aiming guide box (with 12% extra margin for 2-line plates)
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

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = Math.max(1, sw);
    cropCanvas.height = Math.max(1, sh);
    cropCanvas.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);

    // Full-frame fallback canvas in case plate extended slightly outside the guide
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = vw;
    fullCanvas.height = vh;
    fullCanvas.getContext('2d').drawImage(video, 0, 0, vw, vh);

    await processCanvasForPlate(cropCanvas, fullCanvas);
  };

  const handlePhotoFileSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const fullCanvas = await loadImageFileToCanvas(file);
      // Center-horizontal crop candidate (where plates usually sit in camera shot) + full canvas fallback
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

      await processCanvasForPlate(roiCanvas, fullCanvas);
    } catch (err) {
      setScanFeedback({
        type: 'error',
        message: err.message || 'Could not load image.',
        rawText: ''
      });
    }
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
              <h3 className="text-sm font-black tracking-tight">Scan Lorry Number Plate</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Indian ANPR OCR &bull; Rear Camera Auto-Fill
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

          {/* Plate Aiming Guide Overlay */}
          {cameraState === 'ready' && !scanFeedback?.previewUrl && (
            <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-4">
              <div
                ref={guideRef}
                className="w-[86%] max-w-[340px] aspect-[3/1] rounded-2xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.52)] relative flex items-center justify-center"
              >
                {/* Corner Brackets */}
                <span className="absolute -top-0.5 -left-0.5 w-4 h-4 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg" />
                <span className="absolute -top-0.5 -right-0.5 w-4 h-4 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg" />
                <span className="absolute -bottom-0.5 -left-0.5 w-4 h-4 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg" />
                <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 border-b-4 border-r-4 border-emerald-400 rounded-br-lg" />

                <span className="text-[11px] font-mono font-bold text-emerald-200 bg-slate-950/60 px-2.5 py-0.5 rounded-full">
                  TN 20 BV 4231
                </span>
              </div>
              <p className="mt-3 text-[11px] font-semibold text-white/90 bg-slate-950/70 px-3 py-1 rounded-full">
                Align number plate inside the box
              </p>
            </div>
          )}

          {/* Captured Preview on Partial/Retry */}
          {scanFeedback?.previewUrl && (
            <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-4 space-y-2">
              <img
                src={scanFeedback.previewUrl}
                alt="Captured number plate"
                className="max-h-40 rounded-xl border border-slate-700 object-contain"
              />
            </div>
          )}

          {/* Starting / Error State */}
          {cameraState === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
              <span className="text-xs font-semibold">Opening rear camera...</span>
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

          {/* Scanning Progress Overlay */}
          {isScanning && (
            <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-[2px] flex flex-col items-center justify-center space-y-2.5 z-20">
              <Loader2 className="w-8 h-8 animate-spin text-emerald-400" />
              <span className="text-xs font-bold text-white tracking-wide">
                {scanStatusText || 'Scanning plate...'}
              </span>
            </div>
          )}
        </div>

        {/* Scan Feedback Banner (if OCR needed retry) */}
        {scanFeedback && (
          <div className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/60 border-t border-amber-200 dark:border-amber-800/80 text-xs space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="text-amber-800 dark:text-amber-300 font-medium">
                {scanFeedback.message}
              </div>
              <button
                type="button"
                onClick={() => setScanFeedback(null)}
                className="text-amber-700 dark:text-amber-300 font-bold underline shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
            {scanFeedback.rawText && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-amber-200/70 dark:border-amber-800/60">
                <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                  OCR read: "{scanFeedback.rawText}"
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onPlateDetected(scanFeedback.rawText, null);
                    stopCamera();
                    onClose();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0 flex items-center space-x-1 cursor-pointer"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Use Text</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Modal Action Controls */}
        <div className="p-4 space-y-2.5 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            {cameraState === 'ready' && !scanFeedback?.previewUrl && (
              <button
                type="button"
                onClick={handleCaptureFromVideo}
                disabled={isScanning}
                className="flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black text-xs sm:text-sm uppercase tracking-wider shadow-lg shadow-emerald-600/25 flex items-center justify-center space-x-2 cursor-pointer active:scale-98 transition"
              >
                <Camera className="w-4 h-4" />
                <span>Capture & Scan Plate</span>
              </button>
            )}

            {/* Native Mobile Rear Camera / Photo Picker (100% Android Browser Fallback) */}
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
              disabled={isScanning}
              className={`${
                cameraState === 'ready' && !scanFeedback?.previewUrl
                  ? 'px-3.5 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                  : 'flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/25'
              } rounded-xl font-bold text-xs flex items-center justify-center space-x-1.5 cursor-pointer transition`}
              title="Open phone native camera or pick plate photo"
            >
              <Upload className="w-4 h-4" />
              <span>{cameraState === 'ready' && !scanFeedback?.previewUrl ? 'Photo' : 'Phone Camera / Photo'}</span>
            </button>
          </div>

          <p className="text-[11px] text-center text-slate-400 dark:text-slate-500">
            Detected number auto-fills the Lorry Number field for manual review before IN/OUT.
          </p>
        </div>

      </div>
    </div>
  );
};
