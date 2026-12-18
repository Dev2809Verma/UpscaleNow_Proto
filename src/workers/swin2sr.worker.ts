import {
  env,
  type ImageToImagePipeline,
  pipeline,
  type ProgressInfo,
  RawImage,
} from '@huggingface/transformers';
import type { ScaleFactor } from '../types';

env.allowLocalModels = false;

const MODEL_IDS: Record<ScaleFactor, string> = {
  '2x': 'Xenova/swin2SR-classical-sr-x2-64',
  '4x': 'Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr',
};

const SINGLE_PASS_LIMIT = 160;
const TILE_SIZE = 128;
const TILE_OVERLAP = 16;

type ComputeDevice = 'webgpu' | 'wasm';

interface StartRequest {
  type: 'upscale';
  requestId: number;
  scale: ScaleFactor;
  buffer: ArrayBuffer;
  width: number;
  height: number;
}

type WorkerResponse =
  | {
      type: 'download-progress';
      requestId: number;
      progress: number;
      file?: string;
      device: ComputeDevice;
    }
  | {
      type: 'tile-progress';
      requestId: number;
      progress: number;
      completed: number;
      total: number;
      device: ComputeDevice;
    }
  | {
      type: 'complete';
      requestId: number;
      buffer: ArrayBuffer;
      width: number;
      height: number;
      device: ComputeDevice;
    }
  | {
      type: 'error';
      requestId: number;
      message: string;
    };

let activePipeline: ImageToImagePipeline | null = null;
let activeScale: ScaleFactor | null = null;
let activeDevice: ComputeDevice = 'wasm';

interface WorkerGlobalPost {
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
}

function post(message: WorkerResponse, transfer: Transferable[] = []): void {
  (self as unknown as WorkerGlobalPost).postMessage(message, transfer);
}

async function detectPreferredDevice(): Promise<ComputeDevice> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (nav?.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    // Fall back to CPU WASM execution
  }
  return 'wasm';
}

async function disposeCurrentPipeline(): Promise<void> {
  if (!activePipeline) return;
  const instance = activePipeline;
  activePipeline = null;
  activeScale = null;
  try {
    await instance.dispose();
  } catch {
    // Ignore disposal errors when tearing down a previous model session
  }
}

async function createSwin2srPipeline(
  modelId: string,
  device: ComputeDevice,
  requestId: number
): Promise<ImageToImagePipeline> {
  const fileProgress = new Map<string, { loaded: number; total: number }>();

  const emitDownloadProgress = (file?: string) => {
    let loadedSum = 0;
    let totalSum = 0;
    for (const entry of fileProgress.values()) {
      loadedSum += entry.loaded;
      totalSum += entry.total;
    }
    const pct = totalSum > 0 ? Math.max(0, Math.min(100, Math.round((loadedSum / totalSum) * 100))) : 0;
    post({
      type: 'download-progress',
      requestId,
      progress: pct,
      file,
      device,
    });
  };

  const progressCallback = (info: ProgressInfo) => {
    if (info.status === 'initiate' && 'file' in info && typeof info.file === 'string') {
      if (!fileProgress.has(info.file)) {
        fileProgress.set(info.file, { loaded: 0, total: 0 });
      }
      return;
    }

    if (
      info.status === 'progress' &&
      'file' in info &&
      typeof info.file === 'string' &&
      'loaded' in info &&
      'total' in info &&
      typeof info.loaded === 'number' &&
      typeof info.total === 'number'
    ) {
      fileProgress.set(info.file, {
        loaded: info.loaded,
        total: info.total,
      });
      emitDownloadProgress(info.file);
      return;
    }

    if (info.status === 'done' && 'file' in info && typeof info.file === 'string') {
      const prev = fileProgress.get(info.file);
      if (prev && prev.total > 0) {
        fileProgress.set(info.file, { loaded: prev.total, total: prev.total });
        emitDownloadProgress(info.file);
      }
      return;
    }

    if (info.status === 'progress_total' && 'progress' in info && typeof info.progress === 'number') {
      const pct = Math.max(0, Math.min(100, Math.round(info.progress)));
      post({
        type: 'download-progress',
        requestId,
        progress: pct,
        device,
      });
    }
  };

  const loaded = await pipeline('image-to-image', modelId, {
    device,
    progress_callback: progressCallback,
  });
  return loaded as unknown as ImageToImagePipeline;
}

async function getPipelineForScale(
  scale: ScaleFactor,
  requestId: number
): Promise<{ instance: ImageToImagePipeline; device: ComputeDevice }> {
  if (activePipeline && activeScale === scale) {
    return { instance: activePipeline, device: activeDevice };
  }

  await disposeCurrentPipeline();

  const modelId = MODEL_IDS[scale];
  const preferredDevice = await detectPreferredDevice();

  try {
    const instance = await createSwin2srPipeline(modelId, preferredDevice, requestId);
    activePipeline = instance;
    activeScale = scale;
    activeDevice = preferredDevice;
    return { instance, device: preferredDevice };
  } catch (err) {
    if (preferredDevice === 'webgpu') {
      // Gracefully fall back to CPU/WASM when WebGPU lacks required shader support
      const instance = await createSwin2srPipeline(modelId, 'wasm', requestId);
      activePipeline = instance;
      activeScale = scale;
      activeDevice = 'wasm';
      return { instance, device: 'wasm' };
    }
    throw err;
  }
}

function computeTileStarts(length: number, tileSize: number, overlap: number): number[] {
  if (length <= tileSize) return [0];
  const stride = Math.max(1, tileSize - overlap);
  const starts: number[] = [];
  let pos = 0;
  while (pos + tileSize < length) {
    starts.push(pos);
    pos += stride;
  }
  const last = length - tileSize;
  if (starts[starts.length - 1] !== last) {
    starts.push(last);
  }
  return starts;
}

function extractRgbTile(
  rgba: Uint8ClampedArray,
  fullWidth: number,
  startX: number,
  startY: number,
  tileWidth: number,
  tileHeight: number
): Uint8Array {
  const rgb = new Uint8Array(tileWidth * tileHeight * 3);
  for (let y = 0; y < tileHeight; y++) {
    const srcRow = (startY + y) * fullWidth;
    const dstRow = y * tileWidth;
    for (let x = 0; x < tileWidth; x++) {
      const si = (srcRow + startX + x) * 4;
      const di = (dstRow + x) * 3;
      rgb[di] = rgba[si];
      rgb[di + 1] = rgba[si + 1];
      rgb[di + 2] = rgba[si + 2];
    }
  }
  return rgb;
}

function hasTransparency(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 255) return true;
  }
  return false;
}

function sampleAlphaBilinear(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  outX: number,
  outY: number,
  outW: number,
  outH: number
): number {
  const sx = ((outX + 0.5) * srcW) / outW - 0.5;
  const sy = ((outY + 0.5) * srcH) / outH - 0.5;
  const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
  const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
  const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
  const fx = Math.max(0, Math.min(1, sx - x0));
  const fy = Math.max(0, Math.min(1, sy - y0));

  const a00 = rgba[(y0 * srcW + x0) * 4 + 3];
  const a10 = rgba[(y0 * srcW + x1) * 4 + 3];
  const a01 = rgba[(y1 * srcW + x0) * 4 + 3];
  const a11 = rgba[(y1 * srcW + x1) * 4 + 3];

  const top = a00 + (a10 - a00) * fx;
  const bottom = a01 + (a11 - a01) * fx;
  return Math.round(top + (bottom - top) * fy);
}

function edgeFeatherWeight(
  coord: number,
  length: number,
  featherStart: number,
  featherEnd: number
): number {
  let w = 1;
  if (featherStart > 0 && coord < featherStart) {
    w = Math.min(w, (coord + 0.5) / featherStart);
  }
  if (featherEnd > 0 && coord >= length - featherEnd) {
    w = Math.min(w, (length - coord - 0.5) / featherEnd);
  }
  return Math.max(0.01, w);
}

async function runTiledUpscale(request: StartRequest): Promise<void> {
  const { requestId, scale, buffer, width, height } = request;
  const factor = scale === '2x' ? 2 : 4;
  const rgba = new Uint8ClampedArray(buffer);
  const preserveAlpha = hasTransparency(rgba);

  const { instance, device } = await getPipelineForScale(scale, requestId);

  const useSinglePass = width <= SINGLE_PASS_LIMIT && height <= SINGLE_PASS_LIMIT;
  const xStarts = useSinglePass ? [0] : computeTileStarts(width, TILE_SIZE, TILE_OVERLAP);
  const yStarts = useSinglePass ? [0] : computeTileStarts(height, TILE_SIZE, TILE_OVERLAP);
  const totalTiles = xStarts.length * yStarts.length;

  const outWidth = width * factor;
  const outHeight = height * factor;
  const accum = new Float32Array(outWidth * outHeight * 3);
  const weightSum = new Float32Array(outWidth * outHeight);

  post({
    type: 'tile-progress',
    requestId,
    progress: 0,
    completed: 0,
    total: totalTiles,
    device,
  });

  let completed = 0;

  for (const ty of yStarts) {
    const tileH = useSinglePass ? height : Math.min(TILE_SIZE, height - ty);
    const hasTopNeighbor = ty > 0;
    const hasBottomNeighbor = ty + tileH < height;
    const featherTop = hasTopNeighbor ? TILE_OVERLAP * factor : 0;
    const featherBottom = hasBottomNeighbor ? TILE_OVERLAP * factor : 0;

    for (const tx of xStarts) {
      const tileW = useSinglePass ? width : Math.min(TILE_SIZE, width - tx);
      const hasLeftNeighbor = tx > 0;
      const hasRightNeighbor = tx + tileW < width;
      const featherLeft = hasLeftNeighbor ? TILE_OVERLAP * factor : 0;
      const featherRight = hasRightNeighbor ? TILE_OVERLAP * factor : 0;

      const rgbTile = extractRgbTile(rgba, width, tx, ty, tileW, tileH);
      const inputImage = new RawImage(rgbTile, tileW, tileH, 3);
      const rawOutput = await instance(inputImage);
      const outputTile = Array.isArray(rawOutput) ? rawOutput[0] : rawOutput;

      const targetTileW = tileW * factor;
      const targetTileH = tileH * factor;
      const dstX0 = tx * factor;
      const dstY0 = ty * factor;
      const outData = outputTile.data;
      const outTileW = outputTile.width;
      const outTileH = outputTile.height;
      const outChannels = outputTile.channels;

      const copyW = Math.min(targetTileW, outTileW, outWidth - dstX0);
      const copyH = Math.min(targetTileH, outTileH, outHeight - dstY0);

      for (let y = 0; y < copyH; y++) {
        const wy = edgeFeatherWeight(y, targetTileH, featherTop, featherBottom);
        const srcRow = y * outTileW;
        const dstRow = (dstY0 + y) * outWidth;
        for (let x = 0; x < copyW; x++) {
          const wx = edgeFeatherWeight(x, targetTileW, featherLeft, featherRight);
          const weight = wx * wy;
          const si = (srcRow + x) * outChannels;
          const di = dstRow + dstX0 + x;
          const ai = di * 3;
          accum[ai] += outData[si] * weight;
          accum[ai + 1] += outData[si + (outChannels > 1 ? 1 : 0)] * weight;
          accum[ai + 2] += outData[si + (outChannels > 2 ? 2 : 0)] * weight;
          weightSum[di] += weight;
        }
      }

      completed += 1;
      post({
        type: 'tile-progress',
        requestId,
        progress: Math.round((completed / totalTiles) * 100),
        completed,
        total: totalTiles,
        device,
      });
    }
  }

  const finalRgba = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    const row = y * outWidth;
    for (let x = 0; x < outWidth; x++) {
      const idx = row + x;
      const ai = idx * 3;
      const oi = idx * 4;
      const w = weightSum[idx] || 1;
      finalRgba[oi] = Math.max(0, Math.min(255, Math.round(accum[ai] / w)));
      finalRgba[oi + 1] = Math.max(0, Math.min(255, Math.round(accum[ai + 1] / w)));
      finalRgba[oi + 2] = Math.max(0, Math.min(255, Math.round(accum[ai + 2] / w)));
      finalRgba[oi + 3] = preserveAlpha
        ? sampleAlphaBilinear(rgba, width, height, x, y, outWidth, outHeight)
        : 255;
    }
  }

  post(
    {
      type: 'complete',
      requestId,
      buffer: finalRgba.buffer,
      width: outWidth,
      height: outHeight,
      device,
    },
    [finalRgba.buffer]
  );
}

self.addEventListener('message', (event: MessageEvent<StartRequest>) => {
  const payload = event.data;
  if (!payload || payload.type !== 'upscale') return;

  runTiledUpscale(payload).catch((err) => {
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to run Swin2SR super-resolution in this browser.';
    post({
      type: 'error',
      requestId: payload.requestId,
      message,
    });
  });
});
