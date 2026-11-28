let lastWarm = -Infinity;
function warm(event: Event) {
  const anchor = (event.target as Element | null)?.closest?.(
    "a[data-full-app]",
  );
  if (!anchor || document.visibilityState !== "visible") return;
  if (performance.now() - lastWarm < 60000) return;
  lastWarm = performance.now();
  void fetch("/_edge/warm", {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    keepalive: true,
  }).catch(() => {});
}
for (const event of ["pointerover", "focusin", "touchstart", "click"])
  document.addEventListener(event, warm, { passive: true });
for (const img of document.querySelectorAll<HTMLImageElement>(
  "img[data-optional-image]",
)) {
  const unavailable = () => {
    img.hidden = true;
    if (img.parentElement?.tagName === "FIGURE")
      img.parentElement.hidden = true;
  };
  img.addEventListener("error", unavailable);
  if (img.complete && img.naturalWidth === 0) unavailable();
}
