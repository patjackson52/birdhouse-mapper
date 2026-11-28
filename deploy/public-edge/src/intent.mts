let lastWarm = -Infinity;
const message = document.querySelector<HTMLElement>("#wake-status");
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
document.addEventListener("click", (event) => {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return;
  if (
    (event.target as Element | null)?.closest?.("a[data-full-app]") &&
    message
  )
    message.textContent =
      "Opening the full application. Starting services if needed…";
});
window.addEventListener("pageshow", () => {
  if (message) message.textContent = "";
});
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
