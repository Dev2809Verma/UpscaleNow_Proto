import { useRef, useState } from 'react';
import { SAMPLES } from '../data/samples';
import { ImageItem, ScaleFactor } from '../types';
import { readUploadedImage } from '../utils/imageExport';
import { BrandMark } from './BrandMark';

interface UploadLandingProps {
  selectedScale: ScaleFactor;
  activeImageId: string;
  onScaleChange: (scale: ScaleFactor) => void;
  onSelectImage: (image: ImageItem) => void;
  onBackToCompare: () => void;
}

export function UploadLanding({
  selectedScale,
  activeImageId,
  onScaleChange,
  onSelectImage,
  onBackToCompare,
}: UploadLandingProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [failedSampleIds, setFailedSampleIds] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setIsReading(true);
    try {
      const imageItem = await readUploadedImage(file);
      onSelectImage(imageItem);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load this image file.');
    } finally {
      setIsReading(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    void handleFile(file);
  };

  return (
    <div className="min-h-screen flex flex-col bg-light-surface">
      {/* Top Bar */}
      <header className="w-full border-b border-light-outline-variant bg-light-surface-container-lowest">
        <div className="max-w-[1440px] mx-auto px-page-margin h-16 flex items-center justify-between gap-gutter-md">
          <BrandMark />

          <button
            type="button"
            onClick={onBackToCompare}
            className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs min-h-[40px] rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-lg transition-colors duration-state-change hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Return to studio</span>
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              arrow_forward
            </span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1120px] mx-auto px-page-margin py-section flex flex-col gap-section">
        {/* Hero & Upload Card */}
        <section className="flex flex-col gap-gutter-lg items-center text-center">
          <div className="flex flex-col gap-gutter-sm max-w-2xl">
            <h1 className="font-display text-display-lg-mobile md:text-display-lg text-light-primary [text-wrap:balance]">
              Crisper images at 2× or 4× resolution
            </h1>
            <p className="font-body text-body-lg text-light-on-surface-variant">
              Upload a PNG, JPG, or WebP file to inspect side-by-side improvements and export in your preferred format.
            </p>
          </div>

          <div className="w-full max-w-3xl bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-gutter-lg flex flex-col gap-gutter-lg">
            {/* Initial Scale Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <span className="font-title text-title-md text-light-on-surface">
                Target upscale factor
              </span>
              <div
                role="tablist"
                aria-label="Target upscale factor"
                className="inline-flex p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant gap-gutter-xs"
              >
                <button
                  role="tab"
                  type="button"
                  aria-selected={selectedScale === '2x'}
                  onClick={() => onScaleChange('2x')}
                  className={`px-gutter-md py-gutter-xs rounded-sm font-label text-label-md transition-colors duration-state-change whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold ${
                    selectedScale === '2x'
                      ? 'bg-light-primary text-light-on-primary'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  2× Standard
                </button>
                <button
                  role="tab"
                  type="button"
                  aria-selected={selectedScale === '4x'}
                  onClick={() => onScaleChange('4x')}
                  className={`px-gutter-md py-gutter-xs rounded-sm font-label text-label-md transition-colors duration-state-change whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold ${
                    selectedScale === '4x'
                      ? 'bg-light-primary text-light-on-primary'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  4× Real-World
                </button>
              </div>
            </div>

            {/* Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-md border-2 border-dashed p-gutter-xl flex flex-col items-center justify-center gap-gutter-md transition-colors duration-state-change cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold ${
                isDragging
                  ? 'border-light-primary bg-light-primary-container/25'
                  : 'border-light-outline-variant bg-light-surface-container-low/60 hover:border-light-primary hover:bg-light-surface-container-low'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  void handleFile(file);
                  e.target.value = '';
                }}
              />
              <div className="w-12 h-12 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  upload
                </span>
              </div>
              <div className="flex flex-col gap-gutter-xs">
                <p className="font-title text-title-md text-light-on-surface">
                  {isReading ? 'Reading image…' : 'Drop an image here or browse files'}
                </p>
                <p className="font-body text-body-md text-light-on-surface-variant">
                  Supports PNG, JPG, and WebP · Images over 512 px are resized safely · Processed locally with Swin2SR
                </p>
              </div>
              <span className="inline-flex items-center justify-center px-gutter-lg py-gutter-sm min-h-[40px] rounded bg-light-primary text-light-on-primary font-label text-label-lg">
                Choose image
              </span>
            </div>

            {error && (
              <p role="alert" className="font-label text-label-sm text-light-error text-center">
                {error}
              </p>
            )}
          </div>
        </section>

        {/* Sample Gallery */}
        <section aria-label="Sample images" className="flex flex-col gap-gutter-md">
          <div className="flex items-baseline justify-between gap-gutter-md border-b border-light-outline-variant pb-gutter-sm">
            <h2 className="font-title text-title-lg text-light-on-surface">
              Or try a studio sample
            </h2>
            <span className="font-body text-body-md text-light-on-surface-variant">
              Opens directly at {selectedScale === '2x' ? '2×' : '4×'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg">
            {SAMPLES.map((sample) => {
              const isActive = sample.id === activeImageId;
              return (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => onSelectImage(sample)}
                  className={`group text-left bg-light-surface-container-lowest rounded-lg overflow-hidden transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold cursor-pointer ${
                    isActive
                      ? 'border-2 border-light-primary'
                      : 'border border-light-outline-variant hover:border-light-primary'
                  }`}
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-light-surface-container-low">
                    {failedSampleIds[sample.id] ? (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-gutter-xs text-light-on-surface-variant">
                        <span
                          className="material-symbols-outlined text-headline-lg text-light-outline"
                          aria-hidden="true"
                        >
                          image
                        </span>
                        <span className="font-mono text-mono-sm">{sample.category}</span>
                      </div>
                    ) : (
                      <img
                        src={sample.src}
                        alt={sample.label}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedSampleIds((prev) => ({ ...prev, [sample.id]: true }))
                        }
                        className="w-full h-full object-cover transition-transform duration-surface-enter group-hover:scale-[1.03]"
                      />
                    )}
                  </div>
                  <div className="p-gutter-md flex flex-col gap-gutter-xs">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <span className="font-title text-title-md text-light-on-surface">
                        {sample.label}
                      </span>
                      {isActive && (
                        <span className="font-label text-label-sm text-light-secondary">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      {sample.category} · {sample.width}×{sample.height} px
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
