/** Shared presentation contract for the Dev Tools editor and public banner. */
export type SystemStatusSeverity =
  | 'info'
  | 'success'
  | 'warning'
  | 'critical'
  | 'maintenance';

export type TitleAnimation = 'none' | 'fade' | 'float' | 'pop' | 'glow';

export type GifPosition = 'top' | 'bottom' | 'left' | 'right';

export const GIF_POSITION_OPTIONS: Array<{
  value: GifPosition;
  label: string;
}> = [
  { value: 'top', label: 'Top' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
];

export const SEVERITY_OPTIONS: Array<{
  value: SystemStatusSeverity;
  label: string;
  dot: string;
}> = [
  { value: 'info', label: 'Info', dot: 'bg-blue-500' },
  { value: 'success', label: 'Success', dot: 'bg-emerald-500' },
  { value: 'warning', label: 'Warning', dot: 'bg-amber-500' },
  { value: 'critical', label: 'Critical', dot: 'bg-red-500' },
  { value: 'maintenance', label: 'Maintenance', dot: 'bg-violet-500' },
];

export interface SeverityTheme {
  panel: string;
  accent: string;
  icon: string;
  iconName: string;
  title: string;
  body: string;
  close: string;
  link: string;
  pill: string;
  rim: string;
}

export const SEVERITY_THEMES: Record<SystemStatusSeverity, SeverityTheme> = {
  info: {
    panel: 'border-blue-200',
    accent: 'bg-blue-500',
    icon: 'bg-blue-100 text-blue-700',
    iconName: 'info',
    title: 'text-blue-900',
    body: 'text-blue-800',
    close: 'text-blue-500 hover:text-blue-700',
    link: 'text-blue-700 underline underline-offset-2 hover:text-blue-900 font-semibold',
    pill: 'bg-blue-100 text-blue-700',
    rim: 'text-blue-500',
  },
  success: {
    panel: 'border-emerald-200',
    accent: 'bg-emerald-500',
    icon: 'bg-emerald-100 text-emerald-700',
    iconName: 'check_circle',
    title: 'text-emerald-900',
    body: 'text-emerald-800',
    close: 'text-emerald-500 hover:text-emerald-700',
    link: 'text-emerald-700 underline underline-offset-2 hover:text-emerald-950 font-semibold',
    pill: 'bg-emerald-100 text-emerald-700',
    rim: 'text-emerald-500',
  },
  warning: {
    panel: 'border-amber-200',
    accent: 'bg-amber-500',
    icon: 'bg-amber-100 text-amber-700',
    iconName: 'warning',
    title: 'text-amber-900',
    body: 'text-amber-800',
    close: 'text-amber-500 hover:text-amber-700',
    link: 'text-amber-800 underline underline-offset-2 hover:text-amber-950 font-semibold',
    pill: 'bg-amber-100 text-amber-700',
    rim: 'text-amber-500',
  },
  critical: {
    panel: 'border-red-200',
    accent: 'bg-red-500',
    icon: 'bg-red-100 text-red-700',
    iconName: 'error',
    title: 'text-red-900',
    body: 'text-red-800',
    close: 'text-red-500 hover:text-red-700',
    link: 'text-red-700 underline underline-offset-2 hover:text-red-950 font-semibold',
    pill: 'bg-red-100 text-red-700',
    rim: 'text-red-500',
  },
  maintenance: {
    panel: 'border-violet-200',
    accent: 'bg-violet-500',
    icon: 'bg-violet-100 text-violet-700',
    iconName: 'build',
    title: 'text-violet-900',
    body: 'text-violet-800',
    close: 'text-violet-500 hover:text-violet-700',
    link: 'text-violet-700 underline underline-offset-2 hover:text-violet-950 font-semibold',
    pill: 'bg-violet-100 text-violet-700',
    rim: 'text-violet-500',
  },
};

export const TITLE_ANIMATION_OPTIONS: Array<{
  value: TitleAnimation;
  label: string;
}> = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade in' },
  { value: 'float', label: 'Float' },
  { value: 'pop', label: 'Pop' },
  { value: 'glow', label: 'Glow' },
];

export const TITLE_ANIMATION_CLASSES: Record<TitleAnimation, string> = {
  none: '',
  fade: 'animate-title-fade',
  float: 'animate-title-float',
  pop: 'animate-title-pop',
  glow: 'animate-title-glow',
};
