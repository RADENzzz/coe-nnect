import { useEffect, useState } from 'react';
import clsx from 'clsx';

import { useReducedMotion } from '../../hooks/use-motion-enabled';
import Icon from './Icon';

export interface ProgressWordsProps {
  words: readonly string[];
  active: boolean;
  className?: string;
  intervalMs?: number;
}

function currentWord(
  words: readonly string[],
  active: boolean,
  reduced: boolean,
  index: number,
): string {
  if (!active || reduced) return words[0];
  return words[index % words.length];
}

/** Phrases for the long timetable operations that show progress while they run. */
export const PROGRESS_WORDS = {
  generation: ['Reading prospectus…', 'Checking constraints…', 'Placing classes…', 'Reviewing rooms…', 'Almost there…'],
  checking: ['Checking conflicts…', 'Verifying rooms…', 'Reviewing faculty…', 'Comparing schedules…'],
  saving: ['Saving draft…', 'Recording entries…', 'Updating schedule…'],
  applying: ['Applying selection…', 'Updating timetable…', 'Checking conflicts…', 'Finalizing…'],
  plotting: ['Plotting class…', 'Checking conflicts…', 'Updating timetable…', 'Finalizing…'],
} as const;

/**
 * A spinner with one rotating status phrase. Rotation follows the OS
 * reduced-motion preference alone — not the opt-in text animation setting —
 * so long operations stay honest without hijacking the user's motion choices.
 */
export function ProgressWords({
  words,
  active,
  className,
  intervalMs = 2200,
}: ProgressWordsProps) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const count = words.length;

  useEffect(() => {
    if (!active || reduced || count < 2) {
      setIndex(0);
      return;
    }
    const id = window.setInterval(() => {
      setIndex((current) => (current + 1) % count);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [active, reduced, count, intervalMs]);

  const displayed = currentWord(words, active, reduced, index);

  return (
    <span
      className={clsx('inline-flex items-center gap-2', className)}
      aria-live="polite"
      aria-busy={active}
    >
      <Icon
        name="progress_activity"
        className={clsx('shrink-0', !reduced && 'animate-spin')}
      />
      <span>{displayed}</span>
    </span>
  );
}
