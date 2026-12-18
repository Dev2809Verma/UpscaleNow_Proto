import { useState } from 'react';
import { BRAND_LOGO_URL } from '../data/samples';

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = '' }: BrandMarkProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <div className={`flex items-center gap-gutter-sm shrink-0 ${className}`}>
      {!imgError ? (
        <img
          src={BRAND_LOGO_URL}
          alt="upscaleNOW logo"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-8 w-8 object-cover rounded-sm mix-blend-multiply shrink-0"
        />
      ) : (
        <div
          aria-hidden="true"
          className="h-8 w-8 rounded-sm bg-light-primary text-light-on-primary flex items-center justify-center font-display font-bold text-label-md shrink-0"
        >
          uN
        </div>
      )}
      <span className="font-display text-title-md text-light-primary whitespace-nowrap">
        upscale<span className="text-light-secondary">NOW</span>
      </span>
    </div>
  );
}
