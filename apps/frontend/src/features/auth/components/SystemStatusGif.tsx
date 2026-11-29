import { useEffect, useState } from 'react';
import type { GifPosition } from '../../../lib/system-status-presentation';

interface SystemStatusGifProps {
  url: string | null;
  title: string;
  position: GifPosition;
  compact?: boolean;
  outside?: boolean;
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
    : side
      ? compact
        ? 'max-h-20 max-w-full lg:w-20 lg:shrink-0'
        : 'max-h-32 max-w-full lg:w-28 lg:shrink-0 xl:w-36'
      : compact
        ? 'mx-auto max-h-24 w-auto max-w-full'
        : 'mx-auto max-h-44 w-auto max-w-full';

  return (
    <img
      src={url}
      alt={`Status animation: ${title}`}
      onError={() => setGifFailed(true)}
      className={`rounded-lg object-contain ${sizing}`}
    />
  );
}
