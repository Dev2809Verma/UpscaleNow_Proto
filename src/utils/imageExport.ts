import { ExportFormat, ExportOptions, ImageItem, ScaleFactor } from '../types';

export const MAX_UPLOAD_DIMENSION = 512;

export function buildOutputFilename(
  originalName: string,
  scale: ScaleFactor,
  format: ExportFormat
): string {
  const baseName = originalName.replace(/\.[^.]+$/, '') || 'upscaled_image';
  return `${baseName}_${scale}.${format.toLowerCase()}`;
}

export function formatScaleMultiplier(scale: ScaleFactor): string {
  return scale === '2x' ? '2×' : '4×';
}

export function getScaleNumeric(scale: ScaleFactor): number {
  return scale === '2x' ? 2 : 4;
}

export function getFormatHint(format: ExportFormat): string {
  if (format === 'PNG') return 'Lossless';
  if (format === 'JPG') return 'Compact';
  return 'Web-ready';
}

export function estimateFileSize(
  width: number,
  height: number,
  scale: ScaleFactor,
  format: ExportFormat,
  quality: number
): string {
  const basePixels = 800 * 600;
  const pixelRatio = Math.max(0.15, (width * height) / basePixels);
  const qualityFactor = (quality || 92) / 100;

  if (format === 'PNG') {
    const mb = (scale === '2x' ? 1.9 : 4.2) * pixelRatio;
    if (mb < 1) return `${Math.round(mb * 1024)} KB`;
    return `${mb.toFixed(1)} MB`;
  }

  if (format === 'JPG') {
    if (scale === '2x') {
      const kb = Math.round(680 * qualityFactor * pixelRatio);
      return kb >= 1000 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
    }
    const mb = 1.5 * qualityFactor * pixelRatio;
    return mb < 1 ? `${Math.round(mb * 1024)} KB` : `${mb.toFixed(1)} MB`;
  }

  if (scale === '2x') {
    const kb = Math.round(490 * qualityFactor * pixelRatio);
    return kb >= 1000 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
  }
  const mb = 1.1 * qualityFactor * pixelRatio;
  return mb < 1 ? `${Math.round(mb * 1024)} KB` : `${mb.toFixed(1)} MB`;
}

function getMimeType(format: ExportFormat): string {
  if (format === 'JPG') return 'image/jpeg';
  if (format === 'WebP') return 'image/webp';
  return 'image/png';
}

function loadImage(
  src: string,
  crossOrigin?: 'anonymous' | 'use-credentials'
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = src;
  });
}

function triggerAnchorDownload(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export interface ExportResult {
  success: boolean;
  message: string;
}

export async function exportUpscaledImage(
  image: ImageItem,
  options: ExportOptions
): Promise<ExportResult> {
  const safeFilename = options.outputFilename.trim()
    ? options.outputFilename.trim()
    : buildOutputFilename(image.fileName, options.scale, options.format);

  // Export the pure Swin2SR output directly when available
  const sourceUrl = options.upscaledSrc || image.src;
  const isLocalSource =
    Boolean(options.upscaledSrc) ||
    image.isUploaded ||
    sourceUrl.startsWith('blob:') ||
    sourceUrl.startsWith('data:');

  try {
    const loaded = await loadImage(sourceUrl, isLocalSource ? undefined : 'anonymous');

    const canvas = document.createElement('canvas');
    canvas.width = loaded.naturalWidth || image.width * getScaleNumeric(options.scale);
    canvas.height = loaded.naturalHeight || image.height * getScaleNumeric(options.scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas unavailable');
    }

    ctx.drawImage(loaded, 0, 0, canvas.width, canvas.height);

    const mime = getMimeType(options.format);
    const qualityArg = options.format === 'PNG' ? undefined : options.quality / 100;

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), mime, qualityArg)
    );

    if (!blob) {
      throw new Error('Encoding failed');
    }

    const blobUrl = URL.createObjectURL(blob);
    triggerAnchorDownload(blobUrl, safeFilename);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

    return {
      success: true,
      message: options.upscaledSrc
        ? `Swin2SR ${options.format} exported.`
        : 'Image downloaded.',
    };
  } catch {
    try {
      const response = await fetch(image.src);
      if (!response.ok) throw new Error('Fetch failed');
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      triggerAnchorDownload(blobUrl, safeFilename);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      return {
        success: true,
        message: 'Sample image downloaded (upload a local file for AI export).',
      };
    } catch {
      return {
        success: false,
        message: 'Browser blocked exporting this remote sample. Upload a local image for AI export.',
      };
    }
  }
}

export function readUploadedImage(file: File): Promise<ImageItem> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose a PNG, JPG, or WebP image.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const img = new Image();
      img.onload = () => {
        const origW = img.naturalWidth || 1024;
        const origH = img.naturalHeight || 768;
        const maxEdge = Math.max(origW, origH);

        if (maxEdge > MAX_UPLOAD_DIMENSION) {
          const ratio = MAX_UPLOAD_DIMENSION / maxEdge;
          const targetW = Math.max(1, Math.round(origW * ratio));
          const targetH = Math.max(1, Math.round(origH * ratio));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, targetW, targetH);
            const resizedDataUrl = canvas.toDataURL('image/png');
            resolve({
              id: `upload-${Date.now()}`,
              src: resizedDataUrl,
              fileName: file.name,
              width: targetW,
              height: targetH,
              isUploaded: true,
              wasResized: true,
              originalWidth: origW,
              originalHeight: origH,
            });
            return;
          }
        }

        resolve({
          id: `upload-${Date.now()}`,
          src: dataUrl,
          fileName: file.name,
          width: origW,
          height: origH,
          isUploaded: true,
          wasResized: false,
        });
      };
      img.onerror = () => reject(new Error('Could not decode the selected image.'));
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
