/** Only build-owned URLs go into this document. Account records are loaded in the browser. */
export function offlineShell(script: string, style: string, method: string) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline workspace</title><link rel="icon" href="data:,"><link rel="stylesheet" href="${style}">
</head><body>
<header class="mast"><div class="frame mast-inner"><h1>Offline workspace</h1><a id="full-app" href="/map?full=1">Open full app</a></div></header>
<main class="frame"><p id="connection" role="status">Opening offline workspace…</p>
<section id="workspace" hidden>
<label id="property-picker" hidden>Saved property<select id="property-choice"></select></label>
<div class="property-heading"><h2 id="property"></h2><p id="pending"></p></div>
<div class="workspace-grid">
<section class="map-section" aria-label="Saved property map"><div id="offline-map" aria-label="Offline map"></div>
<p class="hint">Map tiles are available for areas previously viewed on this device.</p></section>
<section class="items"><h3>Saved items</h3><label for="search">Search by name or type</label>
<input id="search" type="search" autocomplete="off"><ul id="item-list"></ul><p id="empty" hidden>No matching items.</p></section>
</div>
<section id="detail" hidden aria-labelledby="detail-name"><h2 id="detail-name"></h2><p id="detail-summary"></p>
<form id="editor" hidden autocomplete="off"><div class="fields">
<label>Name<input id="item-name" name="name" maxlength="300" required></label>
<label>Status<select id="item-status" name="status"><option value="active">Active</option><option value="planned">Planned</option><option value="damaged">Needs repair</option></select></label>
<label>Latitude<input id="latitude" name="latitude" type="number" step="any" min="-90" max="90" required></label>
<label>Longitude<input id="longitude" name="longitude" type="number" step="any" min="-180" max="180" required></label>
</div><button type="submit" id="editor-save">Save offline change</button></form><p id="feedback" role="status"></p></section>
</section>
<noscript>Enable JavaScript to open a saved workspace.</noscript></main>
<script type="module" src="${script}"></script></body></html>`;
  return new Response(method === "HEAD" ? null : html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "cdn-cache-control": "no-store",
      "cloudflare-cdn-cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-offline-shell": "1",
      "x-offline-script": script,
      "x-offline-style": style,
      link: `<${script}>; rel=modulepreload, <${style}>; rel=stylesheet`,
      "referrer-policy": "strict-origin-when-cross-origin",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org https://a.tile.openstreetmap.org https://b.tile.openstreetmap.org https://c.tile.openstreetmap.org; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    },
  });
}
