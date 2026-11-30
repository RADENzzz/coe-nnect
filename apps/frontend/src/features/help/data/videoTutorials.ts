export interface VideoTutorial {
  id: string;
  title: string;
  src: string;
  /** Paths ending in `*` match by prefix. Omit to show on every app page. */
  paths?: string[];
}

const VIDEO = (name: string) => `/help/videos/${name}`;

export const VIDEO_TUTORIALS: VideoTutorial[] = [
  {
    id: 'dashboard-video',
    title: 'Dashboard video tour',
    src: VIDEO('Dashboard_Tutorial.mp4'),
  },
];

function matchesPath(pattern: string, pathname: string): boolean {
  if (pattern.endsWith('*')) {
    return pathname.startsWith(pattern.slice(0, -1));
  }
  return pathname === pattern;
}

/** The first-time video offer shown on any signed-in app page. */
export function getVideoTutorialForPath(pathname: string): VideoTutorial | null {
  if (pathname === '/') return null;
  return (
    VIDEO_TUTORIALS.find(
      (tutorial) =>
        !tutorial.paths ||
        tutorial.paths.some((pattern) => matchesPath(pattern, pathname)),
    ) ?? null
  );
}
