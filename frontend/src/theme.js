import { useEffect, useState } from 'react';

const KEY = 'af_theme'; // 'light' | 'dark', remembered per browser, same key for every role

function readStored() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function systemPrefersDark() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function getInitialTheme() {
  return readStored() || (systemPrefersDark() ? 'dark' : 'light');
}

export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
}

// Runs the moment this module is imported (before React mounts), so the page never flashes the wrong theme.
applyTheme(getInitialTheme());

/** Dark-mode toggle, shared by every role - reads/writes the same key so it carries across the whole app. */
export function useTheme() {
  const [theme, setTheme] = useState(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      /* storage blocked: the toggle still works for this tab, just won't be remembered */
    }
  }, [theme]);

  const toggle = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  return [theme, toggle];
}
