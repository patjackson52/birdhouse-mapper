(() => {
  let navigating = false;
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    navigating = false;
    const status = document.getElementById("wake-status");
    if (status) status.textContent = "";
  });
  document.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const link =
      event.target instanceof Element &&
      event.target.closest("a[data-full-app]");
    if (
      !link ||
      link.hasAttribute("download") ||
      (link.target && link.target !== "_self") ||
      link.origin !== location.origin
    )
      return;
    const status = document.getElementById("wake-status");
    if (!status) return;
    event.preventDefault();
    if (navigating) return;
    navigating = true;
    status.textContent =
      "Opening the workspace… This can take a few seconds after inactivity.";
    requestAnimationFrame(() =>
      requestAnimationFrame(() => location.assign(link.href)),
    );
  });
})();
