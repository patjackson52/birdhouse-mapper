'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePublicCache } from './client';
import type { SelectedDetailMedia } from './detail-loader';

const MediaContext = createContext<SelectedDetailMedia | null>(null);
export function SelectedDetailMediaProvider({ media, children }: { media: SelectedDetailMedia | null; children: ReactNode }) {
  return <MediaContext.Provider value={media}>{children}</MediaContext.Provider>;
}
/** Authorized bytes stay in component-local revocable object URLs. Neither the
 * browser HTTP cache nor the public alias/Cache Storage namespaces receive them. */
export function useSelectedDetailPhoto(path: string | undefined, fallback: string | undefined) {
  const media = useContext(MediaContext);
  const prepared = usePublicCache();
  const alias = path && prepared.prepared ? prepared.view?.photoUrls[path] : undefined;
  const publicUrl = alias && /^\/public\/ui\/media\/[a-f0-9]{64}$/.test(alias) ? alias : undefined;
  const [loaded, setLoaded] = useState<{ media: SelectedDetailMedia; path: string; url: string } | null>(null);
  useEffect(() => {
    setLoaded(null);
    if (publicUrl || !media || !path || !media.paths.has(path)) return;
    let disposed = false, objectUrl: string | undefined;
    const controller = new AbortController();
    void media.readPhoto(path, controller.signal).then(blob => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(blob);
      setLoaded({ media, path, url: objectUrl });
    }).catch(() => {});
    return () => { disposed = true; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [media, path, publicUrl]);
  if (publicUrl) return publicUrl;
  if (!media) return fallback;
  return loaded?.media === media && loaded.path === path ? loaded.url : undefined;
}
