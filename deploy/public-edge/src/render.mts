import { assets, navigationGate } from "../dist/manifest.mts";
import type { Component, Snapshot } from "./snapshot.mts";

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const escapeJSON = (value: unknown) =>
  JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
function link(label: string, to: string, cls = "") {
  return `<a class="${cls}" href="${escape(to)}"${to === "/" || to === "/map" ? "" : " data-full-app"}>${escape(label)}</a>`;
}
function image(id: string, alt: string, media: Set<string>, attrs = "") {
  return media.has(id)
    ? `<img data-optional-image src="/_edge/asset/${id}" alt="${escape(alt)}" ${attrs}>`
    : "";
}
function bodyComponent(component: Component, media: Set<string>): string {
  const figure = (i: { mediaId: string; alt: string; caption: string }) =>
    media.has(i.mediaId)
      ? `<figure>${image(i.mediaId, i.alt, media, 'loading="lazy"')}${i.caption ? `<figcaption>${escape(i.caption)}</figcaption>` : ""}</figure>`
      : "";
  switch (component.type) {
    case "RichText":
      return `<p>${escape(component.text)}</p>`;
    case "ButtonGroup":
      return `<p class="actions">${component.buttons.map((b) => link(b.label, b.href, "btn")).join("")}</p>`;
    case "ImageBlock":
      return figure(component.image);
    case "Gallery":
      return `<div class="gallery">${component.images.map(figure).join("")}</div>`;
    case "Columns":
      return `<div class="cols">${component.columns.map((c) => `<div>${c.map((b) => bodyComponent(b, media)).join("")}</div>`).join("")}</div>`;
  }
}
// Browser chrome can request the icon before a visitor chooses the full app.
export const faviconSVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#243b2a"/><path d="M8 23C8 12 15 7 25 7c0 10-6 17-15 17l11-13Z" fill="#d9e5bb"/></svg>';
const faviconURL = "data:image/svg+xml," + encodeURIComponent(faviconSVG);
const terrain =
  '<svg class="terrain" viewBox="0 0 1000 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><path d="M-50 280 Q160 80 410 245 T1060 165 M-50 297 Q160 90 410 263 T1060 184 M-50 320 Q160 106 410 287 T1060 210 M-50 346 Q160 126 410 314 T1060 241 M-50 377 Q160 150 410 348 T1060 281 M-50 415 Q160 180 410 391 T1060 330 M-50 465 Q160 218 410 442 T1060 385"/></g></svg>';
export function render(data: Snapshot, isMap: boolean, pointer?: unknown) {
  const { property, landing, markers, types } = data;
  const approved = new Set(data.media.map((m) => m.id));
  const heroPhoto = image(
    landing.heroMediaId,
    "",
    approved,
    'class="hero-photo" fetchpriority="high" data-perf-hero-image data-perf-visual',
  );
  const brand = landing.brand || property.name;
  const label = landing.ctaLabel || "Explore the map",
    target = landing.ctaHref || "/map";
  const body = isMap
    ? `<main><div class="mapbar frame"><h1 data-perf-headline>${escape(property.name)}</h1>${link("Full map & layers", "/map?full=1")}</div>
      <div id="public-map" class="map-canvas" aria-label="Public map" data-perf-map></div>
      <script type="application/json" id="map-data">${escapeJSON({ property: { lat: property.lat, lng: property.lng, zoom: property.zoom }, markers, types })}</script>
      <div class="frame"><details class="legend"><summary>Map legend</summary><ul>${types.map((t) => `<li>${escape(t.name)}</li>`).join("")}</ul><p>Green · Active &nbsp; Gray · Planned &nbsp; Amber · Needs repair</p></details>
      ${link("View as list", "/list")}</div></main><script type="module" src="${assets.map}"></script>`
    : `<main><section class="hero" data-perf-primary-visual${heroPhoto ? "" : " data-perf-visual"}>${terrain}${heroPhoto}<div class="shade"></div><div class="frame">
      <h1 data-perf-headline>${escape(landing.title)}</h1>${landing.subtitle ? `<p>${escape(landing.subtitle)}</p>` : ""}
      ${link(label, target, "btn")}</div></section><div class="frame content">${landing.components.map((c) => bodyComponent(c, approved)).join("")}</div></main>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#243b2a"><title>${escape(isMap ? "Map · " + brand : landing.title)}</title>
    <link rel="icon" type="image/svg+xml" href="${faviconURL}"><link rel="stylesheet" href="${assets.site}">${isMap ? `<link rel="modulepreload" href="${assets.map}"><link rel="preconnect" href="https://tile.openstreetmap.org">` : ""}
    <script>${navigationGate.source}</script></head><body data-public-page="${isMap ? "map" : "landing"}" data-public-verified="false"><script type="application/json" id="public-bootstrap">${escapeJSON(data)}</script><script type="application/json" id="public-pointer">${escapeJSON(pointer ?? null)}</script><div id="public-status" role="status"></div><div class="wake" id="wake-status" role="status"></div>${landing.announcement ? `<div class="announce">${escape(landing.announcement)}</div>` : ""}
    <header class="frame mast"><a class="identity" href="/">${image(landing.logoMediaId, "", approved)}${escape(brand)}</a><nav aria-label="Main navigation" data-perf-nav>
    ${link("Home", "/")}${link("Map", "/map")}${!isMap ? link("Full site", "/?full=1") : ""}${link("Sign in", "/login")}</nav></header>${body}
    ${landing.footer ? `<footer><div class="frame">${escape(landing.footer)}</div></footer>` : ""}
    <script type="module" src="${assets.intent}"></script>${pointer ? `<script type="module" src="${assets.live}"></script>` : ""}</body></html>`;
}

/** New arrivals during a fail-closed publication keep subscribing/retrying.
 * No previously published or account-specific data enters this neutral shell. */
export function renderPending(isMap:boolean){
 const map=isMap?`<main><div class="mapbar frame"><h1 data-perf-headline>Preparing map…</h1></div><div id="public-map" class="map-canvas" aria-label="Public map" data-perf-map></div><script type="application/json" id="map-data">{"property":{"lat":0,"lng":0,"zoom":2},"markers":[],"types":[]}</script><div class="frame"><details class="legend"><summary>Map legend</summary></details></div></main><script type="module" src="${assets.map}"></script>`:'<main></main>';
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Preparing public content</title><link rel="stylesheet" href="${assets.site}"><script>${navigationGate.source}</script></head><body data-public-page="${isMap?'map':'landing'}" data-public-pending="true"><div id="public-status" role="status" data-state="updating">Publishing updates…</div><div id="wake-status" class="wake" role="status"></div>${map}<script type="module" src="${assets.live}"></script><script type="module" src="${assets.intent}"></script></body></html>`;
}
