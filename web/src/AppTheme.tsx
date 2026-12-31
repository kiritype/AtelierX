import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { DEFAULT_DESIGN_STYLE, type AppTheme, type DesignStyle, type ThemePreference } from './types';

const SYSTEM_THEME_QUERY = '(prefers-color-scheme: dark)';
const ThemeContext = createContext<AppTheme>('light');

function subscribeToSystemTheme(onChange: () => void) {
  const query = window.matchMedia?.(SYSTEM_THEME_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

const ignoreSystemTheme = () => () => {};

type AppThemeProps = { preference: ThemePreference; designStyle?: DesignStyle; children: ReactNode };

export function AppThemeProvider({ preference, designStyle = DEFAULT_DESIGN_STYLE, children }: AppThemeProps) {
  const theme = useSyncExternalStore<AppTheme>(
    preference === 'system' ? subscribeToSystemTheme : ignoreSystemTheme,
    () => preference === 'system'
      ? (window.matchMedia?.(SYSTEM_THEME_QUERY)?.matches ? 'dark' : 'light')
      : preference,
  );

  // The first screen waits for auth status. Apply the theme in the same commit, before that screen paints.
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.theme = theme;
    dataset.designStyle = designStyle;
    return () => {
      delete dataset.theme;
      delete dataset.designStyle;
    };
  }, [theme, designStyle]);

  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export const useAppTheme = () => useContext(ThemeContext);
