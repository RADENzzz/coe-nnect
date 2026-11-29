import { useEffect, useState } from 'react';
import type { GifPosition } from '../../../lib/system-status-presentation';

interface SystemStatusGifProps {
  url: string | null;
  title: string;
  position: GifPosition;
  compact?: boolean;
  outside?: boolean;
  fullWidth?: boolean;
  rimClassName?: string;
}

/**
 * Shared status GIF renderer for the login banner and the Dev Tools preview.
 * A failed image is hidden without disturbing the notice layout.
 */
export default function SystemStatusGif({
  url,
  title,
  position,
  compact = false,
  outside = false,
  fullWidth = false,
  rimClassName = 'text-blue-500',
}: SystemStatusGifProps) {
  const [gifFailed, setGifFailed] = useState(false);

  useEffect(() => {
    setGifFailed(false);
  }, [url]);

  if (!url || gifFailed) return null;

  const side = position === 'left' || position === 'right';
  const sizing = outside
    ? compact
      ? 'max-h-40 lg:w-40 xl:w-48'
      : 'max-h-[65vh] lg:w-72 xl:w-96'
    : fullWidth
      ? compact
        ? 'w-full max-h-[min(8rem,20dvh)]'
        : 'w-full max-h-[min(14rem,25dvh)]'
      : side
        ? compact
          ? 'max-h-20 max-w-full lg:w-20 lg:shrink-0'
          : 'max-h-32 max-w-full lg:w-28 lg:shrink-0 xl:w-36'
        : compact
          ? 'mx-auto max-h-24 w-auto max-w-full'
          : 'mx-auto max-h-44 w-auto max-w-full';

  const image = (
    <img
      src={url}
      alt={`Status animation: ${title}`}
      onError={() => setGifFailed(true)}
      className={`block object-contain ${fullWidth ? '' : 'rounded-lg'} ${sizing}`}
    />
  );

  if (!outside) return image;

  return (
    <span
      className={`status-gif-rim inline-block rounded-lg ${rimClassName}`}
    >
      {image}
    </span>
  );
}
