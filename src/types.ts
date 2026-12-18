export type ScaleFactor = '2x' | '4x';

export type ExportFormat = 'PNG' | 'JPG' | 'WebP';

export type ColorProfile = 'sRGB' | 'Display P3';

export type ViewMode = 'slider' | 'split';

export type SampleKey = 'portrait' | 'architecture' | 'product';

export type AppScreen = 'compare' | 'upload';

export type UpscaleStatus =
  | 'idle'
  | 'downloading-model'
  | 'upscaling'
  | 'complete'
  | 'cors-fallback'
  | 'canceled'
  | 'error';

export interface UpscaleProgressMeta {
  completedTiles?: number;
  totalTiles?: number;
  file?: string;
  device?: 'webgpu' | 'wasm';
}

export interface ImageItem {
  id: string;
  key?: SampleKey;
  src: string;
  fileName: string;
  width: number;
  height: number;
  isUploaded: boolean;
  wasResized?: boolean;
  originalWidth?: number;
  originalHeight?: number;
}

export interface ExportOptions {
  scale: ScaleFactor;
  format: ExportFormat;
  quality: number;
  colorProfile: ColorProfile;
  outputFilename: string;
  preserveExif: boolean;
  upscaledSrc?: string | null;
}
