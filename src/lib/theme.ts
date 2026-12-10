import type { AccentColor, ThemeMode } from './types';

/** Metadata for a selectable appearance theme preset. */
export interface ThemePreset {
  id: ThemeMode;
  label: string;
  isDark: boolean;
  swatch: string;
}

/** Built-in appearance themes including system auto-detection and curated dark palettes. */
export const THEME_PRESETS: ThemePreset[] = [
  { id: 'system', label: 'System (Auto)', isDark: false, swatch: '#64748b' },
  { id: 'light', label: 'Light', isDark: false, swatch: '#f8fafc' },
  { id: 'dark', label: 'Slate Dark', isDark: true, swatch: '#0f172a' },
  { id: 'dark-led', label: 'Dark LED (OLED)', isDark: true, swatch: '#000000' },
  { id: 'tokyo-night', label: 'Tokyo Night', isDark: true, swatch: '#1a1b26' },
  { id: 'dracula', label: 'Dracula', isDark: true, swatch: '#282a36' },
  { id: 'nord', label: 'Nord', isDark: true, swatch: '#2e3440' },
  { id: 'catppuccin-mocha', label: 'Catppuccin Mocha', isDark: true, swatch: '#1e1e2e' },
  { id: 'gruvbox-dark', label: 'Gruvbox Dark', isDark: true, swatch: '#282828' },
];

/**
 * Resolves `'system'` to `'dark'` or `'light'` using `prefers-color-scheme`,
 * or returns the explicit {@link ThemeMode} unchanged.
 *
 * @param theme - Selected {@link ThemeMode}.
 * @returns Concrete theme ID (never `'system'`).
 */
export function resolveEffectiveTheme(theme: ThemeMode): Exclude<ThemeMode, 'system'> {
  if (theme !== 'system') return theme;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

/**
 * Returns `true` when the resolved theme is a dark palette.
 *
 * @param theme - Selected {@link ThemeMode}.
 */
export function isDarkTheme(theme: ThemeMode): boolean {
  return resolveEffectiveTheme(theme) !== 'light';
}

/** CSS color token preset for an {@link AccentColor} theme option. */
export interface AccentPreset {
  id: AccentColor;
  label: string;
  c500: string;
  c600: string;
  c700: string;
  softLight: string;
  softDark: string;
  textLight: string;
  textDark: string;
}

/** Available UI accent color presets keyed by {@link AccentColor}. */
export const ACCENT_PRESETS: AccentPreset[] = [
  {
    id: 'blue',
    label: 'Cobalt',
    c500: '#3b82f6',
    c600: '#2563eb',
    c700: '#1d4ed8',
    softLight: '#eff6ff',
    softDark: 'rgba(23, 37, 84, 0.55)',
    textLight: '#1d4ed8',
    textDark: '#60a5fa',
  },
  {
    id: 'indigo',
    label: 'Indigo',
    c500: '#6366f1',
    c600: '#4f46e5',
    c700: '#4338ca',
    softLight: '#eef2ff',
    softDark: 'rgba(30, 27, 75, 0.55)',
    textLight: '#4338ca',
    textDark: '#818cf8',
  },
  {
    id: 'teal',
    label: 'Teal',
    c500: '#14b8a6',
    c600: '#0d9488',
    c700: '#0f766e',
    softLight: '#f0fdfa',
    softDark: 'rgba(19, 78, 74, 0.5)',
    textLight: '#0f766e',
    textDark: '#2dd4bf',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    c500: '#10b981',
    c600: '#059669',
    c700: '#047857',
    softLight: '#ecfdf5',
    softDark: 'rgba(6, 78, 59, 0.5)',
    textLight: '#047857',
    textDark: '#34d399',
  },
  {
    id: 'amber',
    label: 'Amber',
    c500: '#f59e0b',
    c600: '#d97706',
    c700: '#b45309',
    softLight: '#fffbeb',
    softDark: 'rgba(69, 26, 3, 0.5)',
    textLight: '#b45309',
    textDark: '#fbbf24',
  },
  {
    id: 'rose',
    label: 'Rose',
    c500: '#f43f5e',
    c600: '#e11d48',
    c700: '#be123c',
    softLight: '#fff1f2',
    softDark: 'rgba(76, 5, 25, 0.5)',
    textLight: '#be123c',
    textDark: '#fb7185',
  },
];

/**
 * Applies light/dark mode, `data-theme` attribute, and CSS custom properties for the chosen
 * {@link ThemeMode} and {@link AccentColor} to `document.documentElement`.
 *
 * @param theme - Active theme mode (`'system'`, `'light'`, `'dark'`, `'dark-led'`, `'tokyo-night'`, etc.).
 * @param accent - Accent color identifier (defaults to `'blue'`).
 */
export function applyThemeAndAccent(theme: ThemeMode, accent: AccentColor = 'blue') {
  if (typeof document === 'undefined') return;
  const effective = resolveEffectiveTheme(theme);
  const dark = effective !== 'light';
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.setAttribute('data-theme', effective);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.style.backgroundColor = '';
  try {
    localStorage.setItem('pkgpulse:theme', theme);
  } catch {
    // ignore storage errors
  }

  const preset = ACCENT_PRESETS.find((p) => p.id === accent) ?? ACCENT_PRESETS[0];
  root.style.setProperty('--accent-500', preset.c500);
  root.style.setProperty('--accent-600', preset.c600);
  root.style.setProperty('--accent-700', preset.c700);
  root.style.setProperty('--accent-soft', dark ? preset.softDark : preset.softLight);
  root.style.setProperty('--accent-text', dark ? preset.textDark : preset.textLight);
}
