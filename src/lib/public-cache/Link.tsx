'use client';

import NextLink from 'next/link';
import type { ComponentProps } from 'react';
import { usePublicCache } from './client';
import { publicUuid } from './view';

/** Preserve the existing links and styling. A prepared page uses document
 * navigation so Next's live RSC/prefetch requests cannot wake the backend or
 * combine a cached public document with an unrelated live route generation. */
export default function PublicLink(props: ComponentProps<typeof NextLink>) {
  const { prepared } = usePublicCache();
  if (!prepared || typeof props.href !== 'string') return <NextLink {...props} prefetch={prepared ? false : props.prefetch} />;
  const { href, replace, scroll, shallow, locale, prefetch, legacyBehavior, passHref, ...anchor } = props;
  let target = href;
  if (href.startsWith('/?')) {
    const url = new URL(href, 'https://public.invalid'), entries = Array.from(url.searchParams);
    if (entries.length === 1 && entries[0][0] === 'item' && publicUuid.test(entries[0][1])) target = '/map' + url.search + url.hash;
  }
  return <a {...anchor} href={target} />;
}
