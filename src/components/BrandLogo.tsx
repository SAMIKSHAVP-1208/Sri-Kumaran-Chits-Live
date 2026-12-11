import { useState } from 'react';
import { DEFAULT_LOGO_PATH } from '../utils/formatters';

interface BrandLogoProps {
  src?: string;
  alt?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandLogoProps['size']>, string> = {
  sm: 'w-9 h-9',
  md: 'w-11 h-11',
  lg: 'w-14 h-14',
  xl: 'w-20 h-20',
  '2xl': 'w-28 h-28',
};

/**
 * Displays the official circular Sri Kumaran Chits emblem inside a strict circular mask
 * with transparent background and no white box, border, or distortion.
 */
export function BrandLogo({
  src = DEFAULT_LOGO_PATH,
  alt = 'Sri Kumaran Chits',
  size = 'md',
  className = '',
}: BrandLogoProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        aria-label={alt}
        className={`${SIZE_CLASSES[size]} rounded-full shrink-0 flex items-center justify-center bg-navy-900 text-gold-400 font-semibold tracking-tight select-none ${className}`}
      >
        SK
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_CLASSES[size]} rounded-full overflow-hidden aspect-square shrink-0 bg-transparent select-none ${className}`}
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover object-[50%_48.5%] scale-[1.03] block"
      />
    </div>
  );
}
