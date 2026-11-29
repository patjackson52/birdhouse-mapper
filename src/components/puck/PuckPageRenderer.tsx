'use client';

import { Render } from '@puckeditor/core';
import { pageConfig } from '@/lib/puck/config';
import type { Data } from '@puckeditor/core';
import { usePublicCache } from '@/lib/public-cache/client';

interface PuckPageRendererProps {
  data: Data;
  path?: string;
}

export function PuckPageRenderer({ data, path }: PuckPageRendererProps) {
  const prepared = usePublicCache();
  if (prepared.prepared) {
    const route = path ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
    const current = prepared.view?.config.puckPages?.[route];
    if (!current) return <div className="p-6" role="status">This page is no longer publicly available.</div>;
    data = current as Data;
  }
  return <Render config={pageConfig} data={data} />;
}
