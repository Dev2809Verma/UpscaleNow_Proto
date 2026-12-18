import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CorsBlockedError,
  disposeActiveWorker,
  getCachedUpscale,
  runSwin2srUpscale,
  SWIN2SR_PRESETS,
} from '../utils/aiUpscaler';
import {
  ColorProfile,
  ExportFormat,
  ImageItem,
  ScaleFactor,
  UpscaleProgressMeta,
  UpscaleStatus,
  ViewMode,
} from '../types';
import {
  buildOutputFilename,
  estimateFileSize,
  exportUpscaledImage,
  formatScaleMultiplier,
  getFormatHint,
  getScaleNumeric,
} from '../utils/imageExport';
import { BrandMark } from './BrandMark';

interface ComparisonWorkspaceProps {
  image: ImageItem;
  scale: ScaleFactor;
  onScaleChange: (scale: ScaleFactor) => void;
  onNewImage: () => void;
}

const FORMAT_OPTIONS: ExportFormat[] = ['PNG', 'JPG', 'WebP'];

export function ComparisonWorkspace({
  image,
  scale,
  onScaleChange,
  onNewImage,
}: ComparisonWorkspaceProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('slider');
  const [isZoomed, setIsZoomed] = useState(false);
  const [zoomOrigin, setZoomOrigin] = useState({ x: 50, y: 50 });
  const [splitPct, setSplitPct] = useState(50);
  const [format, setFormat] = useState<ExportFormat>('PNG');
  const [quality, setQuality] = useState(92);
  const [colorProfile, setColorProfile] = useState<ColorProfile>('sRGB');
  const [preserveExif, setPreserveExif] = useState(true);
  const [outputFilename, setOutputFilename] = useState(() =>
    buildOutputFilename(image.fileName, scale, 'PNG')
  );
  const [isExporting, setIsExporting] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);
  const [imgError, setImgError] = useState(false);

  // AI upscaling state
  const [upscaleStatus, setUpscaleStatus] = useState<UpscaleStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [progressMeta, setProgressMeta] = useState<UpscaleProgressMeta>({});
  const [upscaledSrc, setUpscaledSrc] = useState<string | null>(null);
  const [actualOutSize, setActualOutSize] = useState<{ width: number; height: number } | null>(null);
  const [aiErrorMessage, setAiErrorMessage] = useState<string | null>(null);
  const [runCounter, setRunCounter] = useState(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const feedbackTimerRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const isProcessing = upscaleStatus === 'downloading-model' || upscaleStatus === 'upscaling';
  const hasRealAiOutput = upscaleStatus === 'complete' && Boolean(upscaledSrc);

  useEffect(() => {
    setOutputFilename(buildOutputFilename(image.fileName, scale, format));
  }, [image.fileName, scale, format]);

  useEffect(() => {
    setImgError(false);
    setSplitPct(50);
    setZoomOrigin({ x: 50, y: 50 });
    setFeedback(null);
  }, [image.id]);

  // Terminate active Swin2SR worker and abort any pending run on unmount
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      disposeActiveWorker();
    };
  }, []);

  // Automatically run Swin2SR upscaling when image or scale changes (or retry is requested)
  useEffect(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const cached = getCachedUpscale(image.id, scale);
    if (cached) {
      setUpscaledSrc(cached.url);
      setActualOutSize({ width: cached.width, height: cached.height });
      setProgress(100);
      setProgressMeta({ device: cached.device });
      setAiErrorMessage(null);
      setUpscaleStatus('complete');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setUpscaledSrc(null);
    setActualOutSize(null);
    setAiErrorMessage(null);
    setProgress(0);
    setProgressMeta({});
    setUpscaleStatus('downloading-model');

    runSwin2srUpscale(image, scale, {
      signal: controller.signal,
      onPhase: (phase, pct, meta) => {
        if (controller.signal.aborted) return;
        setUpscaleStatus(phase);
        setProgress(pct);
        if (meta) {
          setProgressMeta(meta);
        }
      },
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        setUpscaledSrc(result.upscaledSrc);
        setActualOutSize({ width: result.outputWidth, height: result.outputHeight });
        setProgress(100);
        setProgressMeta({ device: result.device });
        setUpscaleStatus('complete');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          setUpscaleStatus('canceled');
          return;
        }
        if (err instanceof CorsBlockedError) {
          setUpscaleStatus('cors-fallback');
          return;
        }
        setAiErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to run Swin2SR upscaling in this browser.'
        );
        setUpscaleStatus('error');
      });

    return () => {
      controller.abort();
    };
  }, [image, scale, runCounter]);

  const handleCancelUpscale = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setUpscaleStatus('canceled');
  }, []);

  const handleRetryUpscale = useCallback(() => {
    setRunCounter((c) => c + 1);
  }, []);

  const mult = getScaleNumeric(scale);
  const outWidth = actualOutSize?.width ?? image.width * mult;
  const outHeight = actualOutSize?.height ?? image.height * mult;
  const scaleLabel = formatScaleMultiplier(scale);
  const estimatedSize = estimateFileSize(image.width, image.height, scale, format, quality);
  const formatHint = getFormatHint(format);
  const ctaText = `Download ${scaleLabel} ${format}`;

  const updateSplitFromClientX = (clientX: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width === 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(5, Math.min(95, pct)));
  };

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (isDraggingRef.current) {
        updateSplitFromClientX(e.clientX);
      }
    };
    const handlePointerUp = () => {
      isDraggingRef.current = false;
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isZoomed || isDraggingRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    setZoomOrigin({ x, y });
  };

  const handleDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSplitPct((prev) => Math.max(5, prev - 5));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSplitPct((prev) => Math.min(95, prev + 5));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSplitPct(5);
    } else if (e.key === 'End') {
      e.preventDefault();
      setSplitPct(95);
    }
  };

  const handleDownload = async () => {
    if (isExporting || isProcessing) return;
    setIsExporting(true);
    setFeedback(null);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }

    const result = await exportUpscaledImage(image, {
      scale,
      format,
      quality,
      colorProfile,
      outputFilename,
      preserveExif,
      upscaledSrc,
    });

    setIsExporting(false);
    setFeedback({ text: result.message, isError: !result.success });
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
    }, 3600);
  };

  const imageZoomStyle: React.CSSProperties = {
    transform: isZoomed ? 'scale(1.65)' : 'scale(1)',
    transformOrigin: `${zoomOrigin.x}% ${zoomOrigin.y}%`,
  };

  const afterSrc = upscaledSrc || image.src;
  const beforeBlurClass = hasRealAiOutput ? '' : 'blur-[1.2px] contrast-95';

  const statusMeta = (() => {
    switch (upscaleStatus) {
      case 'downloading-model':
      case 'upscaling':
        return {
          dotClass: 'bg-warning',
          aria: 'Swin2SR upscaling in progress',
          badgeText: upscaleStatus === 'downloading-model' ? 'Loading model' : 'Enhancing',
          badgeClass: 'bg-light-secondary-container text-light-on-secondary-container border border-warning/40',
        };
      case 'complete':
        return {
          dotClass: 'bg-success',
          aria: 'AI upscale complete',
          badgeText: 'AI Enhanced',
          badgeClass: 'bg-success text-on-success',
        };
      case 'cors-fallback':
        return {
          dotClass: 'bg-warning',
          aria: 'Standard preview mode',
          badgeText: 'Preview only',
          badgeClass: 'bg-light-secondary-container text-light-on-secondary-container border border-warning/40',
        };
      case 'canceled':
        return {
          dotClass: 'bg-light-outline',
          aria: 'AI upscale canceled',
          badgeText: 'Canceled',
          badgeClass: 'bg-light-surface-container text-light-on-surface-variant border border-light-outline-variant',
        };
      case 'error':
        return {
          dotClass: 'bg-light-error',
          aria: 'AI upscale error',
          badgeText: 'Error',
          badgeClass: 'bg-light-error-container text-light-on-error-container',
        };
      default:
        return {
          dotClass: 'bg-light-outline',
          aria: 'Ready',
          badgeText: 'Ready',
          badgeClass: 'bg-light-surface-container text-light-on-surface-variant',
        };
    }
  })();

  const renderFallbackFrame = (label: string) => (
    <div className="w-full h-full flex flex-col items-center justify-center bg-light-surface-container-low text-light-on-surface-variant p-gutter-lg text-center gap-gutter-xs">
      <span className="material-symbols-outlined text-headline-lg text-light-outline" aria-hidden="true">
        image
      </span>
      <span className="font-label text-label-md text-light-on-surface">{label}</span>
      <span className="font-mono text-mono-sm text-light-on-surface-variant">{image.fileName}</span>
    </div>
  );

  const progressLabel = (() => {
    if (upscaleStatus === 'downloading-model') {
      return `Downloading Swin2SR ${scaleLabel} model…`;
    }
    const total = progressMeta.totalTiles ?? 0;
    const completed = progressMeta.completedTiles ?? 0;
    if (total > 1) {
      const current = Math.min(total, completed + 1);
      return completed >= total
        ? 'Blending final image…'
        : `Enhancing tile ${current} of ${total}…`;
    }
    return `Enhancing with Swin2SR (${scaleLabel})…`;
  })();

  const isIndeterminateDownload = upscaleStatus === 'downloading-model' && progress === 0;

  const progressOverlay = isProcessing && (
    <div
      role="status"
      aria-live="polite"
      className="absolute inset-0 z-30 bg-light-surface-container-lowest/80 backdrop-blur-[3px] flex items-center justify-center p-gutter-lg"
    >
      <div className="w-full max-w-sm bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-gutter-lg flex flex-col gap-gutter-md shadow-sm">
        <div className="flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div
              aria-hidden="true"
              className="w-4 h-4 rounded-full border-2 border-light-outline-variant border-t-light-primary animate-spin shrink-0"
            />
            <span className="font-label text-label-md text-light-on-surface truncate">
              {progressLabel}
            </span>
          </div>
          <span className="font-mono text-mono-sm text-light-primary tabular-nums shrink-0">
            {isIndeterminateDownload ? '…' : `${progress}%`}
          </span>
        </div>

        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={isIndeterminateDownload ? undefined : progress}
          className="w-full h-2 rounded-full bg-light-surface-container overflow-hidden"
        >
          {isIndeterminateDownload ? (
            <div className="w-1/3 h-full rounded-full bg-light-primary animate-pulse" />
          ) : (
            <div
              className="h-full w-full rounded-full bg-light-primary origin-left transition-transform duration-state-change ease-state-change"
              style={{ transform: `scaleX(${Math.max(0.02, progress / 100)})` }}
            />
          )}
        </div>

        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="font-body text-body-md text-light-on-surface-variant tabular-nums">
            {outWidth} × {outHeight} px target
          </span>
          <button
            type="button"
            onClick={handleCancelUpscale}
            className="px-gutter-md py-gutter-xs rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-light-surface">
      {/* Focused Editor Top Bar */}
      <header className="w-full border-b border-light-outline-variant bg-light-surface-container-lowest">
        <div className="max-w-[1440px] mx-auto px-page-margin h-16 flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-md min-w-0">
            <button
              type="button"
              onClick={onNewImage}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs min-h-[40px] rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold shrink-0 whitespace-nowrap cursor-pointer"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                arrow_back
              </span>
              <span>New image</span>
            </button>

            <div className="hidden sm:flex items-center pl-gutter-sm border-l border-light-outline-variant">
              <BrandMark />
            </div>
          </div>

          {/* Active File Pill */}
          <div className="hidden md:flex items-center gap-gutter-sm px-gutter-md py-gutter-xs rounded-full bg-light-surface-container-low border border-light-outline-variant min-w-0 max-w-xs lg:max-w-md">
            <span
              role="status"
              aria-label={statusMeta.aria}
              className={`inline-block w-2 h-2 rounded-full shrink-0 ${statusMeta.dotClass}`}
            />
            <span className="font-mono text-mono-sm text-light-on-surface truncate">
              {image.fileName}
            </span>
          </div>

          <div className="flex items-center gap-gutter-sm shrink-0">
            <button
              type="button"
              onClick={handleDownload}
              disabled={isExporting || isProcessing}
              className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[40px] rounded bg-light-primary text-light-on-primary font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-light-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold focus-visible:ring-offset-2 active:scale-[0.99] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                download
              </span>
              <span>{isExporting ? 'Preparing…' : ctaText}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-page-margin py-gutter-lg grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left/Center Comparison Stage (8 cols) */}
        <section aria-label="Before and after comparison" className="lg:col-span-8 flex flex-col gap-gutter-md">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-gutter-md flex flex-col gap-gutter-md">
            {/* Slider Comparison Mode */}
            {viewMode === 'slider' ? (
              <div
                ref={stageRef}
                onPointerDown={(e) => {
                  if (isProcessing) return;
                  const target = e.target as HTMLElement;
                  if (!target.closest('[role="slider"]')) {
                    updateSplitFromClientX(e.clientX);
                  }
                }}
                onPointerMove={handleStagePointerMove}
                className={`relative w-full aspect-[4/3] rounded-md overflow-hidden checker-bg select-none border border-light-outline-variant ${
                  isZoomed && !isProcessing ? 'cursor-crosshair' : ''
                }`}
              >
                {imgError ? (
                  renderFallbackFrame('Image preview unavailable')
                ) : (
                  <>
                    {/* After (AI upscaled result) */}
                    <img
                      src={afterSrc}
                      alt={`${scaleLabel} upscaled result`}
                      referrerPolicy="no-referrer"
                      onError={() => setImgError(true)}
                      style={imageZoomStyle}
                      draggable={false}
                      className="absolute inset-0 w-full h-full object-contain transition-transform duration-surface-enter"
                    />

                    {/* Before (Original clipped left layer) */}
                    <div
                      className="absolute inset-0 overflow-hidden"
                      style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                    >
                      <img
                        src={image.src}
                        alt="Original low-resolution image"
                        referrerPolicy="no-referrer"
                        onError={() => setImgError(true)}
                        style={imageZoomStyle}
                        draggable={false}
                        className={`w-full h-full object-contain transition-transform duration-surface-enter ${beforeBlurClass}`}
                      />
                    </div>
                  </>
                )}

                {progressOverlay}

                {/* Corner Labels */}
                <div className="pointer-events-none absolute top-3 left-3 z-10">
                  <span className="inline-flex items-center px-gutter-sm py-gutter-xs rounded-full bg-light-inverse-surface/90 text-light-inverse-on-surface font-label text-label-sm">
                    Original ·{' '}
                    <span className="ml-1 font-mono tabular-nums">
                      {image.width}×{image.height}
                    </span>
                  </span>
                </div>
                <div className="pointer-events-none absolute top-3 right-3 z-10">
                  <span
                    role="status"
                    className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm border border-brand-gold/40 tabular-nums"
                  >
                    <span>
                      {hasRealAiOutput ? `${scaleLabel} AI Upscaled` : `${scaleLabel} Preview`} ·{' '}
                      {outWidth}×{outHeight}
                    </span>
                  </span>
                </div>

                {/* Draggable Divider Handle */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Comparison split slider"
                  aria-valuemin={5}
                  aria-valuemax={95}
                  aria-valuenow={Math.round(splitPct)}
                  onPointerDown={(e) => {
                    if (isProcessing) return;
                    isDraggingRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onKeyDown={handleDividerKeyDown}
                  style={{ left: `${splitPct}%` }}
                  className="absolute inset-y-0 z-20 w-0.5 bg-light-surface-container-lowest cursor-ew-resize focus-visible:outline-none touch-none"
                >
                  <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-light-primary text-light-on-primary border-2 border-brand-gold flex items-center justify-center shadow-md">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      drag_indicator
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              /* Side-by-Side Comparison Mode */
              <div className="relative grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                <div
                  onPointerMove={handleStagePointerMove}
                  className={`relative aspect-[4/3] rounded-md overflow-hidden border border-light-outline-variant checker-bg ${
                    isZoomed && !isProcessing ? 'cursor-crosshair' : ''
                  }`}
                >
                  {imgError ? (
                    renderFallbackFrame('Original image')
                  ) : (
                    <img
                      src={image.src}
                      alt="Original image"
                      referrerPolicy="no-referrer"
                      onError={() => setImgError(true)}
                      style={imageZoomStyle}
                      className={`w-full h-full object-contain transition-transform duration-surface-enter ${beforeBlurClass}`}
                    />
                  )}
                  <span className="absolute top-3 left-3 px-gutter-sm py-gutter-xs rounded-full bg-light-inverse-surface/90 text-light-inverse-on-surface font-label text-label-sm">
                    Original
                  </span>
                </div>
                <div
                  onPointerMove={handleStagePointerMove}
                  className={`relative aspect-[4/3] rounded-md overflow-hidden border border-light-outline-variant checker-bg ${
                    isZoomed && !isProcessing ? 'cursor-crosshair' : ''
                  }`}
                >
                  {imgError ? (
                    renderFallbackFrame('Upscaled image')
                  ) : (
                    <img
                      src={afterSrc}
                      alt="Upscaled image"
                      referrerPolicy="no-referrer"
                      onError={() => setImgError(true)}
                      style={imageZoomStyle}
                      className="w-full h-full object-contain transition-transform duration-surface-enter"
                    />
                  )}
                  <span className="absolute top-3 left-3 px-gutter-sm py-gutter-xs rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm">
                    {hasRealAiOutput ? `${scaleLabel} AI Upscaled` : `${scaleLabel} Preview`}
                  </span>
                </div>

                {progressOverlay}
              </div>
            )}

            {/* Inline Status Notices */}
            {image.wasResized && image.originalWidth && image.originalHeight && (
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low border border-light-outline-variant text-body-md text-light-on-surface-variant">
                <span className="font-mono text-mono-sm tabular-nums">
                  Resized from {image.originalWidth}×{image.originalHeight} to {image.width}×
                  {image.height} px for safe browser AI upscaling.
                </span>
              </div>
            )}

            {upscaleStatus === 'cors-fallback' && (
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm rounded-md bg-light-secondary-container/70 border border-brand-gold/40 text-light-on-secondary-container">
                <span className="font-body text-body-md">
                  Remote sample blocked AI pixel access. Showing standard preview — upload a local image for full AI upscaling.
                </span>
                <button
                  type="button"
                  onClick={onNewImage}
                  className="font-label text-label-md underline underline-offset-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold rounded-sm"
                >
                  Upload local image
                </button>
              </div>
            )}

            {upscaleStatus === 'canceled' && (
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low border border-light-outline-variant text-light-on-surface">
                <span className="font-body text-body-md">AI upscaling canceled.</span>
                <button
                  type="button"
                  onClick={handleRetryUpscale}
                  className="font-label text-label-md text-light-primary underline underline-offset-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold rounded-sm"
                >
                  Retry AI upscale
                </button>
              </div>
            )}

            {upscaleStatus === 'error' && (
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm rounded-md bg-light-error-container border border-light-error/30 text-light-on-error-container">
                <span className="font-body text-body-md">
                  {aiErrorMessage || 'Could not complete AI upscaling.'}
                </span>
                <button
                  type="button"
                  onClick={handleRetryUpscale}
                  className="font-label text-label-md underline underline-offset-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold rounded-sm"
                >
                  Retry AI upscale
                </button>
              </div>
            )}

            {/* Stage Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-xs">
              <div
                role="tablist"
                aria-label="Comparison view mode"
                className="inline-flex p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant gap-gutter-xs"
              >
                <button
                  role="tab"
                  type="button"
                  aria-selected={viewMode === 'slider'}
                  tabIndex={viewMode === 'slider' ? 0 : -1}
                  onClick={() => setViewMode('slider')}
                  className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm font-label text-label-md transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold whitespace-nowrap cursor-pointer ${
                    viewMode === 'slider'
                      ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                      : 'text-light-on-surface-variant hover:text-light-on-surface border border-transparent'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    compare
                  </span>
                  <span>Slider</span>
                </button>
                <button
                  role="tab"
                  type="button"
                  aria-selected={viewMode === 'split'}
                  tabIndex={viewMode === 'split' ? 0 : -1}
                  onClick={() => setViewMode('split')}
                  className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm font-label text-label-md transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold whitespace-nowrap cursor-pointer ${
                    viewMode === 'split'
                      ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                      : 'text-light-on-surface-variant hover:text-light-on-surface border border-transparent'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    view_column
                  </span>
                  <span>Side-by-side</span>
                </button>
              </div>

              {/* Zoom Controls */}
              <div className="flex items-center gap-gutter-sm">
                <span className="font-label text-label-md text-light-on-surface-variant">
                  Inspect:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsZoomed(false);
                    setZoomOrigin({ x: 50, y: 50 });
                  }}
                  aria-pressed={!isZoomed}
                  className={`px-gutter-md py-gutter-xs rounded font-mono text-mono-sm transition-colors duration-state-change whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold ${
                    !isZoomed
                      ? 'bg-light-primary text-light-on-primary'
                      : 'bg-light-surface-container-low border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container'
                  }`}
                >
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => setIsZoomed(true)}
                  aria-pressed={isZoomed}
                  className={`px-gutter-md py-gutter-xs rounded font-mono text-mono-sm transition-colors duration-state-change whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold ${
                    isZoomed
                      ? 'bg-light-primary text-light-on-primary'
                      : 'bg-light-surface-container-low border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container'
                  }`}
                >
                  100%
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Right Inspector Rail (4 cols) */}
        <aside aria-label="Upscale controls" className="lg:col-span-4 flex flex-col gap-gutter-md">
          {/* Scale Preset Card */}
          <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-title text-title-md text-light-on-surface">Upscale factor</h2>
              <span
                role="status"
                className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${statusMeta.badgeClass}`}
              >
                <span>{statusMeta.badgeText}</span>
              </span>
            </header>

            <div className="grid grid-cols-2 gap-gutter-sm">
              {(['2x', '4x'] as const).map((presetScale) => {
                const preset = SWIN2SR_PRESETS[presetScale];
                const active = scale === presetScale;
                const factor = presetScale === '2x' ? 2 : 4;
                return (
                  <button
                    key={presetScale}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onScaleChange(presetScale)}
                    className={`text-left p-gutter-md rounded-md transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold flex flex-col gap-gutter-xs cursor-pointer ${
                      active
                        ? 'border-2 border-light-primary bg-light-primary-container/30'
                        : 'border border-light-outline-variant bg-light-surface-container-low hover:border-light-primary'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full gap-gutter-xs">
                      <span
                        className={`font-headline text-title-lg ${
                          active ? 'text-light-primary' : 'text-light-on-surface'
                        }`}
                      >
                        {presetScale === '2x' ? '2×' : '4×'}
                      </span>
                      <span
                        className={`font-label text-label-sm whitespace-nowrap ${
                          active ? 'text-light-secondary' : 'text-light-on-surface-variant'
                        }`}
                      >
                        {preset.title}
                      </span>
                    </div>
                    <span className="font-label text-label-sm text-light-on-surface-variant leading-tight">
                      {preset.modelName}
                    </span>
                    <span
                      className={`font-mono text-mono-sm tabular-nums ${
                        active ? 'text-light-primary' : 'text-light-on-surface-variant'
                      }`}
                    >
                      {image.width * factor} × {image.height * factor}
                    </span>
                  </button>
                );
              })}
            </div>

            <p className="font-body text-label-sm text-light-on-surface-variant pt-gutter-xs border-t border-light-outline-variant">
              {SWIN2SR_PRESETS[scale].description}
            </p>
          </article>

          {/* Resolution Details Readout Card */}
          <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex flex-col gap-gutter-xs">
              <h2 className="font-title text-title-md text-light-on-surface">
                Resolution details
              </h2>
            </header>

            <div className="bg-light-surface-container-low rounded-md p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between">
                <span className="font-body text-body-md text-light-on-surface-variant">
                  Original
                </span>
                <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
                  {image.width} × {image.height} px
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-body text-body-md text-light-on-surface-variant">
                  Upscaled
                </span>
                <span className="font-mono text-mono-md text-light-primary tabular-nums">
                  {outWidth} × {outHeight} px
                </span>
              </div>
              <div className="pt-gutter-xs border-t border-light-outline-variant flex items-center justify-between">
                <span className="font-body text-body-md text-light-on-surface-variant">
                  Est. file size
                </span>
                <span className="font-mono text-mono-sm text-light-secondary tabular-nums">
                  {estimatedSize} {format}
                </span>
              </div>
            </div>
          </article>

          {/* Download & Export Options Card */}
          <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-title text-title-md text-light-on-surface">
                Download &amp; export
              </h2>
              <span className="font-label text-label-sm text-light-on-surface-variant">
                {formatHint}
              </span>
            </header>

            {/* Format Tabs */}
            <div
              role="tablist"
              aria-label="Export file format"
              className="grid grid-cols-3 p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant gap-gutter-xs"
            >
              {FORMAT_OPTIONS.map((option) => {
                const active = format === option;
                return (
                  <button
                    key={option}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setFormat(option)}
                    className={`py-gutter-xs rounded-sm font-label text-label-md transition-colors duration-state-change cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold ${
                      active
                        ? 'bg-light-primary text-light-on-primary'
                        : 'text-light-on-surface-variant hover:text-light-on-surface'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>

            {/* Quality Slider (shown for JPG / WebP) */}
            {format !== 'PNG' && (
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="qualityRange"
                    className="font-label text-label-md text-light-on-surface"
                  >
                    Compression quality
                  </label>
                  <span className="font-mono text-mono-sm text-light-primary tabular-nums">
                    {quality}%
                  </span>
                </div>
                <input
                  id="qualityRange"
                  type="range"
                  min={60}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-light-primary cursor-pointer"
                />
              </div>
            )}

            {/* Color Profile & Filename */}
            <div className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <label
                  htmlFor="colorProfileSelect"
                  className="font-body text-body-md text-light-on-surface-variant"
                >
                  Color profile
                </label>
                <select
                  id="colorProfileSelect"
                  value={colorProfile}
                  onChange={(e) => setColorProfile(e.target.value as ColorProfile)}
                  className="rounded border border-light-outline-variant bg-light-surface-container-low px-gutter-sm py-gutter-xs font-mono text-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-brand-gold"
                >
                  <option value="sRGB">sRGB (Web)</option>
                  <option value="Display P3">Display P3</option>
                </select>
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="exportFilenameInput"
                  className="font-label text-label-sm text-light-on-surface-variant"
                >
                  Output filename
                </label>
                <input
                  id="exportFilenameInput"
                  type="text"
                  value={outputFilename}
                  onChange={(e) => setOutputFilename(e.target.value)}
                  className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-gutter-sm py-gutter-xs font-mono text-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-brand-gold"
                />
              </div>

              <label className="flex items-center gap-gutter-sm cursor-pointer pt-gutter-xs">
                <input
                  type="checkbox"
                  checked={preserveExif}
                  onChange={(e) => setPreserveExif(e.target.checked)}
                  className="rounded-sm border-light-outline-variant text-light-primary accent-light-primary focus:ring-brand-gold"
                />
                <span className="font-body text-body-md text-light-on-surface">
                  Preserve EXIF &amp; camera metadata
                </span>
              </label>
            </div>

            <footer className="pt-gutter-xs flex flex-col gap-gutter-sm">
              <button
                type="button"
                onClick={handleDownload}
                disabled={isExporting || isProcessing}
                className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[48px] rounded bg-light-primary text-light-on-primary font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-light-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold focus-visible:ring-offset-2 active:scale-[0.99] disabled:opacity-60 cursor-pointer"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  download
                </span>
                <span>{isExporting ? 'Preparing…' : ctaText}</span>
              </button>
              {feedback && (
                <p
                  role="status"
                  className={`font-label text-label-sm text-center ${
                    feedback.isError ? 'text-light-error' : 'text-success'
                  }`}
                >
                  {feedback.text}
                </p>
              )}
            </footer>
          </article>
        </aside>
      </main>
    </div>
  );
}
