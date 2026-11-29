import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import Icon from '../../../components/ui/Icon';
import { Bbcode } from '../../../lib/bbcode';
import {
  SEVERITY_THEMES,
  TITLE_ANIMATION_CLASSES,
} from '../../../lib/system-status-presentation';
import { fetchSystemStatus } from '../../../api/system-status.api';
import SystemStatusGif from './SystemStatusGif';
import { lockBodyScroll } from '@/lib/body-scroll-lock';

const DISMISSED_KEY = 'coe-nnect:dismissed-status';
/** How long the popup stays un-closable before the close button appears. */
const CLOSE_DELAY_SECONDS = 5;

export default function SystemStatusBanner() {
  const { data, refetch } = useQuery({
    queryKey: ['system-status'],
    queryFn: fetchSystemStatus,
    retry: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 0,
  });

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refetch();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refetch]);

  const active =
    data?.enabled && data.title
      ? {
          severity: data.severity,
          title: data.title,
          message: data.message,
          gifUrl: data.gifUrl,
          titleAnimation: data.titleAnimation,
          gifPosition: data.gifPosition,
          updatedAt: data.updatedAt,
        }
      : null;

  // Flattened so the effects below can depend on plain primitives.
  const version = active?.updatedAt ?? null;
  const severity = active?.severity ?? 'info';
  const title = active?.title ?? '';
  const message = active?.message ?? '';
  const gifUrl = active?.gifUrl ?? null;
  const titleAnimation = active?.titleAnimation ?? 'none';
  const gifPosition = active?.gifPosition ?? 'top';

  const [dismissedVersion, setDismissedVersion] = useState<string | null>(
    () => {
      try {
        return sessionStorage.getItem(DISMISSED_KEY);
      } catch {
        return null;
      }
    },
  );

  useEffect(() => {
    if (!version) return;
    if (dismissedVersion && dismissedVersion !== version) {
      setDismissedVersion(null);
      try {
        sessionStorage.removeItem(DISMISSED_KEY);
      } catch {
        /* ignore */
      }
    }
  }, [version, dismissedVersion]);

  // Popup visibility + the 3 second "read before closing" countdown.
  const [open, setOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(CLOSE_DELAY_SECONDS);

  useEffect(() => {
    if (!version || dismissedVersion === version) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setSecondsLeft(CLOSE_DELAY_SECONDS);
  }, [version, dismissedVersion]);

  const locked = secondsLeft > 0;

  useEffect(() => {
    if (!open || secondsLeft <= 0) return;
    const t = window.setTimeout(
      () => setSecondsLeft((s) => Math.max(0, s - 1)),
      1000,
    );
    return () => window.clearTimeout(t);
  }, [open, secondsLeft]);

  const dismiss = useCallback(() => {
    if (!version) return;
    setDismissedVersion(version);
    try {
      sessionStorage.setItem(DISMISSED_KEY, version);
    } catch {
      /* ignore */
    }
  }, [version]);

  // Escape closes the popup — but only once the countdown has finished.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (!locked) dismiss();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, locked, dismiss]);

  // Lock background scrolling while the popup is open.
  useEffect(() => {
    if (!open) return;
    const release = lockBodyScroll();
    return release;
  }, [open]);

  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Move focus into the dialog when it opens.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => panelRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [open]);

  // Once the countdown ends, hand focus to the close button (unless the
  // user already moved focus somewhere else).
  useEffect(() => {
    if (!open || locked) return;
    const focused = document.activeElement;
    if (
      focused &&
      focused !== document.body &&
      focused !== panelRef.current &&
      focused !== closeButtonRef.current
    ) {
      return;
    }
    closeButtonRef.current?.focus();
  }, [open, locked]);

  if (!active || !open) return null;

  const theme = SEVERITY_THEMES[severity];

  const media = (
    <SystemStatusGif
      url={gifUrl}
      title={title}
      position={gifPosition}
      fullWidth
      rimClassName={theme.rim}
    />
  );

  const content = (
    <>
      <div className="flex items-start gap-3">
        <span
          className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${theme.icon}`}
        >
          {severity === 'critical' && (
            <span
              className="absolute inset-0 animate-ping-slow rounded-lg bg-red-400/50"
              aria-hidden="true"
            />
          )}
          <Icon
            name={theme.iconName}
            filled
            size={22}
            className="relative animate-icon-pop"
          />
        </span>

        <div
          className="min-w-0 flex-1 animate-reveal"
          style={{ animationDelay: '60ms' }}
        >
          <span
            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${theme.pill}`}
          >
            {severity}
          </span>
          <h2
            id="system-status-title"
            className={`mt-1.5 text-base font-bold leading-snug ${TITLE_ANIMATION_CLASSES[titleAnimation]} ${theme.title}`}
          >
            {title}
          </h2>
        </div>
      </div>

      {message && (
        <div
          id="system-status-message"
          className={`mt-3 max-h-[45vh] overflow-y-auto whitespace-pre-line text-sm leading-relaxed animate-reveal ${theme.body}`}
          style={{ animationDelay: '120ms' }}
        >
          <Bbcode text={message} linkClassName={theme.link} />
        </div>
      )}
    </>
  );

  let noticeBody: ReactNode;
  if (gifPosition === 'top') {
    noticeBody = (
      <>
        <div className="overflow-hidden border-b border-slate-100 bg-slate-50 [&:empty]:hidden">
          {media}
        </div>
        <div className="p-5 sm:p-6">{content}</div>
      </>
    );
  } else if (gifPosition === 'bottom') {
    noticeBody = (
      <>
        <div className="p-5 sm:p-6">{content}</div>
        <div className="overflow-hidden border-t border-slate-100 bg-slate-50 [&:empty]:hidden">
          {media}
        </div>
      </>
    );
  } else if (gifPosition === 'left' || gifPosition === 'right') {
    noticeBody = (
      <>
        <div className="overflow-hidden border-b border-slate-100 bg-slate-50 [&:empty]:hidden lg:hidden">
          {media}
        </div>
        <div className="p-5 sm:p-6">{content}</div>
      </>
    );
  } else {
    noticeBody = <div className="p-5 sm:p-6">{content}</div>;
  }

  return createPortal(
    <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
      {/* Backdrop — click to dismiss, only after the countdown. */}
      <div
        className="absolute inset-0 bg-black/90 overlay-backdrop-blur-xs animate-backdrop-in"
        aria-hidden="true"
        onClick={() => {
          if (!locked) dismiss();
        }}
      />

      <div
        className={`relative z-10 flex w-full max-w-5xl flex-col items-center gap-4 lg:flex-row lg:justify-center ${
          gifPosition === 'right' ? 'lg:flex-row-reverse' : ''
        }`}
      >
        {(gifPosition === 'left' || gifPosition === 'right') && (
          <div className="hidden lg:block [&:empty]:hidden">
            <SystemStatusGif
              url={gifUrl}
              title={title}
              position={gifPosition}
              rimClassName={theme.rim}
              outside
            />
          </div>
        )}

        <div
          ref={panelRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="system-status-title"
          aria-describedby={message ? 'system-status-message' : undefined}
          tabIndex={-1}
          className={`relative flex w-full max-w-lg max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-xl border bg-white shadow-2xl outline-none animate-dialog-pop ${theme.panel}`}
        >
          <div
            className={`relative h-1.5 w-full overflow-hidden ${theme.accent}`}
            aria-hidden="true"
          >
            <span className="absolute inset-0 -translate-x-full animate-accent-sweep bg-gradient-to-r from-transparent via-white/60 to-transparent" />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {noticeBody}
          </div>

          <div className="h-0.5 w-full bg-slate-100" aria-hidden="true">
            {locked && (
              <div
                className={`h-full origin-left animate-countdown ${theme.accent}`}
                style={{ animationDuration: `${CLOSE_DELAY_SECONDS}s` }}
              />
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
            <p className="text-[11px] text-slate-500">
              {locked
                ? 'Please read the notice before closing.'
                : 'You can close this notice now.'}
            </p>

            <button
              ref={closeButtonRef}
              type="button"
              onClick={dismiss}
              disabled={locked}
              aria-label={
                locked
                  ? `Close notice available in ${secondsLeft} second${secondsLeft === 1 ? '' : 's'}`
                  : 'Close notice'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-all duration-200 ${
                locked
                  ? 'cursor-not-allowed bg-slate-200 text-slate-500'
                  : 'bg-slate-900 text-white hover:bg-slate-700 hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1'
              }`}
            >
              {locked ? (
                <>
                  <Icon name="schedule" size={16} className="animate-pulse" />
                  <span className="tabular-nums">{secondsLeft}s</span>
                </>
              ) : (
                <>
                  <Icon name="close" size={16} className="animate-icon-pop" />
                  Close
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
