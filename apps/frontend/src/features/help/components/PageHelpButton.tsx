import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Icon from '../../../components/ui/Icon';
import { useAuthStore } from '../../../store/auth.store';
import { useTutorialStore } from '../../../store/tutorial.store';
import { getTourForPath } from '../../tutorial/tours';
import { getVideoTutorialForPath } from '../data/videoTutorials';

const OFFER_KEY_PREFIX = 'coe-nnect:tour-offered:';
const OFFER_CHANGED_EVENT = 'coe-nnect:tour-offered-changed';
const OFFERED_FALLBACK = new Set<string>();

const VIDEO_OFFER_KEY_PREFIX = 'coe-nnect:video-offered:';
const VIDEO_OFFER_CHANGED_EVENT = 'coe-nnect:video-offered-changed';
const VIDEO_OFFERED_FALLBACK = new Set<string>();

function wasOffered(tourId: string): boolean {
  if (OFFERED_FALLBACK.has(tourId)) return true;
  try {
    return localStorage.getItem(`${OFFER_KEY_PREFIX}${tourId}`) !== null;
  } catch {
    return false;
  }
}

function markOffered(tourId: string): void {
  // Keep the flag even when storage is blocked, so a dismissed or started
  // offer cannot reappear later in this session.
  OFFERED_FALLBACK.add(tourId);
  try {
    localStorage.setItem(`${OFFER_KEY_PREFIX}${tourId}`, '1');
  } catch {
    /* Storage may be unavailable in private mode. */
  }
  // Both responsive header instances stay mounted; keep their offers in sync.
  window.dispatchEvent(new Event(OFFER_CHANGED_EVENT));
}

function videoOfferKey(videoId: string, pathname: string): string {
  return `${VIDEO_OFFER_KEY_PREFIX}${videoId}:${pathname}`;
}

function wasVideoOffered(videoId: string, pathname: string): boolean {
  const key = videoOfferKey(videoId, pathname);
  if (VIDEO_OFFERED_FALLBACK.has(key)) return true;
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

function markVideoOffered(videoId: string, pathname: string): void {
  const key = videoOfferKey(videoId, pathname);
  VIDEO_OFFERED_FALLBACK.add(key);
  try {
    localStorage.setItem(key, '1');
  } catch {
    /* Storage may be unavailable in private mode. */
  }
  window.dispatchEvent(new Event(VIDEO_OFFER_CHANGED_EVENT));
}

export default function PageHelpButton() {
  const location = useLocation();
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.profile?.role);
  const startTour = useTutorialStore((s) => s.startTour);
  const activeTourId = useTutorialStore((s) => s.activeTourId);
  const pendingTourId = useTutorialStore((s) => s.pendingTourId);
  const welcomeOpen = useTutorialStore((s) => s.welcomeOpen);

  const [open, setOpen] = useState(false);
  const [offerVisible, setOfferVisible] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const tour = getTourForPath(location.pathname, role);
  const videoTutorial = getVideoTutorialForPath(location.pathname);

  // Close on outside click + Escape, matching the notification bell pattern.
  useEffect(() => {
    if (!open) return;

    const onDown = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!videoOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        videoRef.current?.pause();
        setVideoOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [videoOpen]);

  // One short offer per page, on arrival. The welcome dialog and an active or
  // queued tour always take precedence.
  const refreshOffer = useCallback(() => {
    const canOffer =
      !activeTourId &&
      !pendingTourId &&
      !welcomeOpen &&
      !open &&
      !videoOpen &&
      location.pathname !== '/';
    const tourEligible =
      !!tour &&
      !!tour.paths?.length &&
      tour.steps.length <= 5 &&
      !wasOffered(tour.id);
    const videoEligible =
      !!videoTutorial &&
      !wasVideoOffered(videoTutorial.id, location.pathname);
    setOfferVisible(canOffer && (tourEligible || videoEligible));
  }, [
    tour,
    videoTutorial,
    location.pathname,
    activeTourId,
    pendingTourId,
    welcomeOpen,
    open,
    videoOpen,
  ]);

  useEffect(() => {
    refreshOffer();
  }, [refreshOffer]);

  useEffect(() => {
    window.addEventListener(OFFER_CHANGED_EVENT, refreshOffer);
    window.addEventListener(VIDEO_OFFER_CHANGED_EVENT, refreshOffer);
    return () => {
      window.removeEventListener(OFFER_CHANGED_EVENT, refreshOffer);
      window.removeEventListener(VIDEO_OFFER_CHANGED_EVENT, refreshOffer);
    };
  }, [refreshOffer]);

  const acknowledgeOffers = () => {
    if (tour) markOffered(tour.id);
    if (videoTutorial) {
      markVideoOffered(videoTutorial.id, location.pathname);
    }
    setOfferVisible(false);
  };

  const beginTour = (id: string) => {
    acknowledgeOffers();
    setOpen(false);
    startTour(id);
  };

  const dismissOffer = acknowledgeOffers;

  const openVideo = () => {
    acknowledgeOffers();
    setOpen(false);
    setVideoOpen(true);
  };

  const closeVideo = () => {
    videoRef.current?.pause();
    setVideoOpen(false);
  };

  const navigateTo = (path: string) => {
    setOpen(false);
    navigate(path);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-tour="page-help"
        onClick={() => setOpen((value) => !value)}
        className="tap-target hover:bg-surface-container transition-colors flex items-center justify-center text-slate-500 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        aria-label="Page help"
        title="Help for this page"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Icon name="help" />
      </button>

      {offerVisible && (tour || videoTutorial) && (
        // The offer floats over page controls, so only its buttons should
        // receive pointer events.
        <div
          role="region"
          aria-label="Page help offer"
          className="pointer-events-none absolute right-0 z-50 mt-2 w-[280px] max-w-[calc(100vw-1.5rem)] animate-fade-in rounded-lg border border-slate-200 bg-white p-3 shadow-xl"
        >
          <div className="flex items-start gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon name={videoTutorial ? 'smart_display' : 'help'} size={16} />
            </span>
            <div className="flex-1">
              <p className="text-xs leading-relaxed text-slate-700">
                {videoTutorial
                  ? 'New here? Watch a quick video tour of this page.'
                  : 'New here? Take a 30-second tour of this page.'}
              </p>
              {videoTutorial && tour && (
                <p className="mt-0.5 text-[10px] text-slate-500">
                  Prefer a guided walkthrough? You can take the page tour too.
                </p>
              )}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={dismissOffer}
              className="pointer-events-auto rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100"
            >
              Dismiss
            </button>
            {tour && (
              <button
                type="button"
                onClick={() => beginTour(tour.id)}
                className="pointer-events-auto rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
              >
                Take tour
              </button>
            )}
            {videoTutorial && (
              <button
                type="button"
                onClick={openVideo}
                className="pointer-events-auto rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary transition-opacity hover:opacity-90"
              >
                Watch video
              </button>
            )}
          </div>
        </div>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="Page help"
          className="absolute right-0 z-50 mt-2 w-[230px] max-w-[calc(100vw-1.5rem)] animate-fade-in overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl"
        >
          <button
            type="button"
            disabled={!tour}
            onClick={() => tour && beginTour(tour.id)}
            className="flex w-full items-start gap-2.5 px-3 py-2.5 text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
          >
            <Icon
              name="play_circle"
              size={16}
              className="mt-0.5 shrink-0 text-primary"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold">
                Take a tour of this page
              </span>
              {!tour && (
                <span className="mt-0.5 block text-[10px] text-slate-500">
                  No tour for this page yet
                </span>
              )}
            </span>
          </button>
          <button
            type="button"
            disabled={!videoTutorial}
            onClick={() => videoTutorial && openVideo()}
            className="flex w-full items-start gap-2.5 border-t border-slate-100 px-3 py-2.5 text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
          >
            <Icon
              name="smart_display"
              size={16}
              className="mt-0.5 shrink-0 text-primary"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold">
                Watch video tutorial
              </span>
              {!videoTutorial && (
                <span className="mt-0.5 block text-[10px] text-slate-500">
                  No video for this page yet
                </span>
              )}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('/help')}
            className="flex w-full items-center gap-2.5 border-t border-slate-100 px-3 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            <Icon name="menu_book" size={16} className="shrink-0 text-primary" />
            Open the Help page
          </button>
          <button
            type="button"
            onClick={() => navigateTo('/help#version')}
            className="flex w-full items-center gap-2.5 border-t border-slate-100 px-3 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            <Icon name="history" size={16} className="shrink-0 text-primary" />
            What's new
          </button>
        </div>
      )}

      {videoOpen && videoTutorial && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={videoTutorial.title}
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/85 p-4 overlay-backdrop-blur-sm"
          onClick={closeVideo}
        >
          <div
            className="relative w-full max-w-5xl"
            onClick={(event) => event.stopPropagation()}
          >
            <video
              ref={videoRef}
              src={videoTutorial.src}
              controls
              autoPlay
              loop
              playsInline
              preload="metadata"
              aria-label={videoTutorial.title}
              className="aspect-video w-full bg-black object-contain"
            />
            <div className="mt-3 flex items-center justify-between gap-3 text-sm text-white/90">
              <span>{videoTutorial.title}</span>
              <button
                type="button"
                onClick={closeVideo}
                className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/10"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
