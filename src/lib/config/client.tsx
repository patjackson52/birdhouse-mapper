'use client';

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { SiteConfig } from './types';
import type { ResolvedTheme } from './themes';
import { DEFAULT_CONFIG } from './defaults';
import { resolveTheme, themeToCssVars } from './themes';
import { usePublicCache } from '@/lib/public-cache/client';

interface ConfigContextValue {
  config: SiteConfig;
  theme: ResolvedTheme;
}

const defaultTheme: ResolvedTheme = {
  colors: {
    primary: '#5D7F3A',
    'primary-dark': '#2C3E2D',
    accent: '#D4A853',
    background: '#FAFAF7',
    'surface-light': '#EEF2EA',
    muted: '#7F8C7A',
  },
  tileUrl: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  tileAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
};

const ConfigContext = createContext<ConfigContextValue>({
  config: DEFAULT_CONFIG,
  theme: defaultTheme,
});

interface ConfigProviderProps {
  config: SiteConfig;
  theme: ResolvedTheme;
  children: ReactNode;
}

export function ConfigProvider({ config, theme, children }: ConfigProviderProps) {
  const prepared = usePublicCache();
  const current = prepared.prepared && prepared.view ? prepared.view.config : config;
  const resolved = useMemo(() => prepared.prepared ? resolveTheme(current.theme, current.mapStyle) : theme,
    [prepared.prepared, current, theme]);
  useEffect(() => {
    if (!prepared.prepared) return;
    document.title = current.siteName;
    document.querySelector('meta[name="description"]')?.setAttribute('content', current.tagline);
    // Replace exactly the theme's CSS variables when published configuration changes.
    const style = document.getElementById('prepared-public-theme') ?? document.createElement('style');
    style.id = 'prepared-public-theme'; style.textContent = ':root {' + themeToCssVars(resolved) + '}';
    if (!style.isConnected) document.head.append(style);
    return () => style.remove();
  }, [prepared.prepared, resolved]);
  return (
    <ConfigContext.Provider value={{ config: current, theme: resolved }}>
      {children}
    </ConfigContext.Provider>
  );
}

/**
 * Access site configuration from any client component.
 */
export function useConfig(): SiteConfig {
  return useContext(ConfigContext).config;
}

/**
 * Access resolved theme (colors + tile URL) from any client component.
 */
export function useTheme(): ResolvedTheme {
  return useContext(ConfigContext).theme;
}
