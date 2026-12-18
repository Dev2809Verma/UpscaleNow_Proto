import type { ImageItem, ScaleFactor, UpscaleProgressMeta } from '../types';

export interface Swin2srPresetInfo {
  scale: ScaleFactor;
  title: string;
  modelName: string;
  description: string;
}

export const SWIN2SR_PRESETS: Record<ScaleFactor, Swin2srPresetInfo> = {
  '2x': {
    scale: '2x',
    title: 'Standard',
    modelName: 'Swin2SR Classical',
    description: 'Clean 2× enlargement for crisp, low-noise originals.',
  },
  '4x': {
    scale: '4x',
    title: 'Real-World',
    modelName: 'Swin2SR BSRGAN · Deblur',
    description: 'Restores blur, noise, and compression artifacts at 4×.',
  },
};

export function getPresetInfo(scale: ScaleFactor): Swin2srPresetInfo {
  return SWIN2SR_PRESETS[scale];
}

export class CorsBlockedError extends Error {
  constructor(message = 'Remote sample blocked cross-origin pixel access.') {
    super(message);
    this.name = 'CorsBlockedError';
  }
}

export type UpscalePhase = 'downloading-model' | 'upscaling';

export interface RunSwin2srUpscaleOptions {
  signal: AbortSignal;
  onPhase: (phase: UpscalePhase, progress: number, meta?: UpscaleProgressMeta) => void;
}

export interface RunSwin2srUpscaleResult {
  upscaledSrc: string;
  outputWidth: number;
  outputHeight: number;
  fromCache: boolean;
  device: 'webgpu' | 'wasm';
}

type WorkerResponseMessage =
  | {
      type: 'download-progress';
      requestId: number;
      progress: number;
      file?: string;
      device: 'webgpu' | 'wasm';
    }
  | {
      type: 'tile-progress';
      requestId: number;
      progress: number;
      completed: number;
      total: number;
      device: 'webgpu' | 'wasm';
    }
  | {
      type: 'complete';
      requestId: number;
      buffer: ArrayBuffer;
      width: number;
      height: number;
      device: 'webgpu' | 'wasm';
    }
  | {
      type: 'error';
      requestId: number;
      message: string;
    };

const resultCache = new Map<
  string,
  { url: string; width: number; height: number; device: 'webgpu' | 'wasm' }
>();

let activeWorker: Worker | null = null;
let activeRequestId = 0;

function makeCacheKey(imageId: string, scale: ScaleFactor): string {
  return `${imageId}:${scale}`;
}

export function getCachedUpscale(
  imageId: string,
  scale: ScaleFactor
): { url: string; width: number; height: number; device: 'webgpu' | 'wasm' } | null {
  return resultCache.get(makeCacheKey(imageId, scale)) ?? null;
}

export function clearImageCacheExcept(activeImageId: string): void {
  for (const [key, entry] of resultCache.entries()) {
    if (!key.startsWith(`${activeImageId}:`)) {
      if (entry.url.startsWith('blob:')) {
        URL.revokeObjectURL(entry.url);
      }
      resultCache.delete(key);
    }
  }
}

export function clearAllUpscaleCache(): void {
  for (const entry of resultCache.values()) {
    if (entry.url.startsWith('blob:')) {
      URL.revokeObjectURL(entry.url);
    }
  }
  resultCache.clear();
}

export function disposeActiveWorker(): void {
  if (activeWorker) {
    activeWorker.terminate();
    activeWorker = null;
  }
}

function getOrCreateWorker(): Worker {
  if (!activeWorker) {
    activeWorker = new Worker(new URL('../workers/swin2sr.worker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return activeWorker;
}

function extractCorsVerifiedImageData(image: ImageItem): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!image.isUploaded) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      const width = img.naturalWidth || image.width;
      const height = img.naturalHeight || image.height;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable for image preparation.'));
        return;
      }

      try {
        ctx.drawImage(img, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        resolve(imageData);
      } catch {
        reject(new CorsBlockedError());
      }
    };

    img.onerror = () => {
      if (!image.isUploaded) {
        reject(new CorsBlockedError());
      } else {
        reject(new Error('Could not decode image for AI upscaling.'));
      }
    };

    img.src = image.src;
  });
}

async function rgbaBufferToBlobUrl(
  buffer: ArrayBuffer,
  width: number,
  height: number
): Promise<string> {
  const clamped = new Uint8ClampedArray(buffer);
  const imageData = new ImageData(clamped, width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context unavailable to render upscaled result.');
  }
  ctx.putImageData(imageData, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((result) => resolve(result), 'image/png')
  );
  if (!blob) {
    throw new Error('Failed to encode Swin2SR output image.');
  }
  return URL.createObjectURL(blob);
}

export async function runSwin2srUpscale(
  image: ImageItem,
  scale: ScaleFactor,
  options: RunSwin2srUpscaleOptions
): Promise<RunSwin2srUpscaleResult> {
  const { signal, onPhase } = options;
  const cacheKey = makeCacheKey(image.id, scale);
  const cached = resultCache.get(cacheKey);
  if (cached) {
    return {
      upscaledSrc: cached.url,
      outputWidth: cached.width,
      outputHeight: cached.height,
      fromCache: true,
      device: cached.device,
    };
  }

  onPhase('downloading-model', 0);

  const imageData = await extractCorsVerifiedImageData(image);
  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // Copy RGBA buffer so it can be cleanly transferred to the Web Worker
  const transferBuffer = imageData.data.slice().buffer;
  const requestId = ++activeRequestId;
  const worker = getOrCreateWorker();

  const workerResult = await new Promise<{
    buffer: ArrayBuffer;
    width: number;
    height: number;
    device: 'webgpu' | 'wasm';
  }>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      signal.removeEventListener('abort', handleAbort);
    };

    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      // Immediately terminate worker on cancel so CPU-bound WASM stops right away
      disposeActiveWorker();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const handleError = (event: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      disposeActiveWorker();
      reject(new Error(event.message || 'Swin2SR worker crashed during execution.'));
    };

    const handleMessage = (event: MessageEvent<WorkerResponseMessage>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestId || settled) return;

      if (msg.type === 'download-progress') {
        onPhase('downloading-model', msg.progress, {
          file: msg.file,
          device: msg.device,
        });
        return;
      }

      if (msg.type === 'tile-progress') {
        onPhase('upscaling', msg.progress, {
          completedTiles: msg.completed,
          totalTiles: msg.total,
          device: msg.device,
        });
        return;
      }

      if (msg.type === 'complete') {
        settled = true;
        cleanup();
        resolve({
          buffer: msg.buffer,
          width: msg.width,
          height: msg.height,
          device: msg.device,
        });
        return;
      }

      if (msg.type === 'error') {
        settled = true;
        cleanup();
        reject(new Error(msg.message));
      }
    };

    signal.addEventListener('abort', handleAbort, { once: true });
    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    worker.postMessage(
      {
        type: 'upscale',
        requestId,
        scale,
        buffer: transferBuffer,
        width: imageData.width,
        height: imageData.height,
      },
      [transferBuffer]
    );
  });

  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const blobUrl = await rgbaBufferToBlobUrl(
    workerResult.buffer,
    workerResult.width,
    workerResult.height
  );

  if (signal.aborted) {
    URL.revokeObjectURL(blobUrl);
    throw new DOMException('Aborted', 'AbortError');
  }

  resultCache.set(cacheKey, {
    url: blobUrl,
    width: workerResult.width,
    height: workerResult.height,
    device: workerResult.device,
  });

  return {
    upscaledSrc: blobUrl,
    outputWidth: workerResult.width,
    outputHeight: workerResult.height,
    fromCache: false,
    device: workerResult.device,
  };
}
