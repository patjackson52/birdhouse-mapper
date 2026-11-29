import {
  loadOfflineCapability,
  listOfflineProperties,
  queueOfflineItemEdit,
} from "../../../src/lib/offline/account-capability";
import { drawMap } from "./map.mts";
type Capability = NonNullable<
  Awaited<ReturnType<typeof loadOfflineCapability>>
>;
type Item = Capability["items"][number];

function element<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
const workspace = element("workspace"),
  connection = element("connection"),
  detail = element("detail"),
  feedback = element("feedback");
const propertyChoice = element<HTMLSelectElement>("property-choice");
const search = element<HTMLInputElement>("search"),
  editor = element<HTMLFormElement>("editor"),
  list = element("item-list");
const nameInput = element<HTMLInputElement>("item-name"),
  status = element<HTMLSelectElement>("item-status");
const lat = element<HTMLInputElement>("latitude"),
  lng = element<HTMLInputElement>("longitude");
const statuses = {
  active: "Active",
  planned: "Planned",
  damaged: "Needs repair",
  removed: "Removed",
};
let active: Capability | null = null;
let selected: string | null = null;
let map: ReturnType<typeof drawMap> | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
let saving = false;
let reconnect: Promise<boolean> | null = null;
const neutral = "Connect and sign in to prepare a property for offline use.";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function allowedEntry(cap: Capability) {
  const url = new URL(location.href);
  if (
    [...url.searchParams].some(([key]) => key !== "item" && key !== "full") ||
    url.searchParams.getAll("item").length > 1 ||
    url.searchParams.getAll("full").length > 1 ||
    (url.searchParams.has("full") && url.searchParams.get("full") !== "1")
  )
    return null;
  let itemId = url.searchParams.get("item");
  if (!["/", "/map", "/list", "/_edge/offline/shell"].includes(url.pathname)) {
    const legacy = /^\/manage\/edit\/([^/]+)\/?$/.exec(url.pathname);
    if (legacy) {
      if (itemId && itemId !== legacy[1]) return null;
      itemId = legacy[1];
    } else {
      const scoped = /^\/p\/([^/]+)(?:\/(?:list|edit\/([^/]+)))?\/?$/.exec(
        url.pathname,
      );
      if (!scoped || scoped[1] !== encodeURIComponent(cap.property.slug))
        return null;
      if (scoped[2]) {
        if (itemId && itemId !== scoped[2]) return null;
        itemId = scoped[2];
      }
    }
  }
  if (
    itemId &&
    (!uuid.test(itemId) ||
      !cap.items.some((i) => i.id === itemId && i.status !== "removed"))
  )
    return null;
  return { itemId };
}

function lock(message = neutral) {
  generation++;
  clearTimeout(expiry);
  active = null;
  selected = null;
  saving = false;
  workspace.hidden = true;
  detail.hidden = true;
  editor.hidden = true;
  map?.destroy();
  map = null;
  list.replaceChildren();
  search.value = "";
  editor.reset();
  propertyChoice.replaceChildren();
  element("property-picker").hidden = true;
  for (const id of [
    "property",
    "pending",
    "detail-name",
    "detail-summary",
    "feedback",
  ])
    element(id).textContent = "";
  element<HTMLButtonElement>("editor-save").disabled = false;
  connection.textContent = message;
}
function canEdit(cap: Capability, item: Item) {
  return (
    cap.permissions.canEditAny ||
    (cap.permissions.canEditOwn && item.created_by === cap.subject)
  );
}
function showItem(id: string, pan: boolean) {
  const cap = active,
    item = cap?.items.find((i) => i.id === id && i.status !== "removed");
  if (!cap || !item) return;
  selected = id;
  detail.hidden = false;
  feedback.textContent = "";
  element("detail-name").textContent = item.name;
  element("detail-summary").textContent = [
    cap.types.find((t) => t.id === item.item_type_id)?.name,
    statuses[item.status],
    item.latitude.toFixed(5) + ", " + item.longitude.toFixed(5),
  ]
    .filter(Boolean)
    .join(" · ");
  editor.hidden = !canEdit(cap, item);
  nameInput.value = item.name;
  status.value = item.status;
  lat.value = String(item.latitude);
  lng.value = String(item.longitude);
  for (const button of list.querySelectorAll<HTMLButtonElement>("button"))
    button.setAttribute("aria-current", String(button.dataset.itemId === id));
  if (pan) map?.select(id);
}
function showList() {
  const cap = active;
  if (!cap) return;
  const needle = search.value.toLocaleLowerCase().trim();
  const types = new Map(cap.types.map((t) => [t.id, t.name]));
  const rows = document.createDocumentFragment();
  for (const item of cap.items) {
    const type = types.get(item.item_type_id) ?? "";
    if (
      item.status === "removed" ||
      ![item.name, type].some((v) => v.toLocaleLowerCase().includes(needle))
    )
      continue;
    const li = document.createElement("li"),
      button = document.createElement("button"),
      meta = document.createElement("span");
    button.type = "button";
    button.dataset.itemId = item.id;
    button.textContent = item.name;
    button.setAttribute("aria-current", String(selected === item.id));
    button.addEventListener("click", () => showItem(item.id, true));
    meta.className = "item-meta";
    meta.textContent = [type, statuses[item.status]]
      .filter(Boolean)
      .join(" · ");
    button.append(meta);
    li.append(button);
    rows.append(li);
  }
  element("empty").hidden = rows.childNodes.length > 0;
  list.replaceChildren(rows);
}
async function reconnectIfAvailable() {
  if (!navigator.onLine) return false;
  if (!reconnect)
    reconnect = (async () => {
      try {
        const response = await fetch("/_edge/offline/ping", {
          method: "HEAD",
          cache: "no-store",
          credentials: "omit",
          signal: AbortSignal.timeout(2500),
        });
        if (
          response.status !== 204 ||
          response.headers.get("x-offline-shell") !== "1"
        )
          return false;
        // Keep the open property/item when reconnecting to its normal online view.
        const destination = new URL("/map?full=1", location.origin);
        const current = new URL(location.href);
        if (
          ["/", "/map", "/list"].includes(current.pathname) ||
          /^\/p\/[^/]+(?:\/(?:list|edit\/[0-9a-f-]{36}))?\/?$/i.test(
            current.pathname,
          ) ||
          /^\/manage\/edit\/[0-9a-f-]{36}\/?$/i.test(current.pathname)
        )
          destination.pathname = current.pathname;
        const itemId = current.searchParams.get("item");
        if (itemId && uuid.test(itemId))
          destination.searchParams.set("item", itemId);
        lock("Reconnecting to the full application…");
        location.replace(destination.href);
        return true;
      } catch {
        return false;
      }
    })().finally(() => {
      reconnect = null;
    });
  return reconnect;
}
async function openWorkspace(preferId?: string, notice?: string) {
  lock("Opening offline workspace…");
  const token = generation;
  if (document.hidden) return;
  if ((await reconnectIfAvailable()) || token !== generation) return;
  try {
    const home = await loadOfflineCapability();
    if (!home || token !== generation || document.hidden) {
      if (token === generation) lock();
      return;
    }
    const choices = await listOfflineProperties(home.subject);
    const scopedSlug = /^\/p\/([^/]+)/.exec(location.pathname)?.[1];
    const target = scopedSlug
      ? choices.find((choice) => encodeURIComponent(choice.slug) === scopedSlug)
      : choices.find((choice) => choice.id === home.propertyId);
    const cap = target && (await loadOfflineCapability(target.id));
    if (token !== generation || document.hidden) return;
    if (!cap || cap.subject !== home.subject || cap.expiresAt <= Date.now()) {
      lock();
      return;
    }
    const entry = allowedEntry(cap);
    if (!entry) {
      lock("This page is unavailable offline for the current account.");
      return;
    }
    active = cap;
    workspace.hidden = false;
    connection.textContent = "Offline";
    element("property").textContent = cap.property.name;
    element("pending").textContent =
      cap.pendingCount === 0
        ? "No pending changes for this property"
        : cap.pendingCount +
          " " +
          (cap.pendingCount === 1 ? "change" : "changes") +
          " waiting to sync";
    if (choices.length > 1) {
      for (const choice of choices) {
        const option = document.createElement("option");
        option.value = choice.slug;
        option.textContent = choice.name;
        option.selected = cap.propertyId === choice.id;
        propertyChoice.append(option);
      }
      element("property-picker").hidden = false;
    }
    showList();
    map = drawMap(
      element("offline-map"),
      cap.property,
      cap.items,
      cap.types,
      (id) => showItem(id, false),
    );
    const selection = preferId ?? entry.itemId;
    if (selection) showItem(selection, true);
    if (notice) feedback.textContent = notice;
    const firstExpiry = Math.min(
      cap.expiresAt,
      ...choices.map((choice) => choice.expiresAt),
    );
    expiry = setTimeout(
      () => void openWorkspace(),
      Math.min(2147483647, Math.max(1, firstExpiry - Date.now())),
    );
  } catch {
    if (token === generation) lock();
  }
}
editor.addEventListener("submit", async (event) => {
  event.preventDefault();
  const cap = active,
    item = cap?.items.find((i) => i.id === selected);
  if (!cap || !item || saving || !canEdit(cap, item)) return;
  const name = nameInput.value.trim(),
    value = status.value,
    latitude = lat.valueAsNumber,
    longitude = lng.valueAsNumber;
  if (
    !name ||
    name.length > 300 ||
    (value !== "active" && value !== "planned" && value !== "damaged") ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    feedback.textContent = "Enter a name, status and valid coordinates.";
    return;
  }
  const token = generation;
  saving = true;
  element<HTMLButtonElement>("editor-save").disabled = true;
  try {
    await queueOfflineItemEdit(cap, item.id, {
      name,
      status: value,
      latitude,
      longitude,
    });
    if (token === generation)
      await openWorkspace(
        item.id,
        "Saved on this device. Your change will sync when connected.",
      );
  } catch {
    if (token === generation)
      await openWorkspace(
        undefined,
        "Unable to save. Check your offline access.",
      );
  }
});
propertyChoice.addEventListener("change", () => {
  const slug = propertyChoice.value;
  if (slug && active) {
    history.pushState(null, "", "/p/" + encodeURIComponent(slug));
    void openWorkspace();
  }
});
window.addEventListener("popstate", () => void openWorkspace());
search.addEventListener("input", showList);
element("full-app").addEventListener("click", async (event) => {
  event.preventDefault();
  if (!(await reconnectIfAvailable()))
    connection.textContent = "Offline. Reconnect to open the full application.";
});
function revalidate() {
  void openWorkspace();
}
window.addEventListener("online", revalidate);
window.addEventListener("pagehide", () => lock(""));
window.addEventListener("pageshow", revalidate);
window.addEventListener("focus", revalidate);
window.addEventListener("storage", revalidate);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) lock("");
  else revalidate();
});
if ("BroadcastChannel" in window) {
  const channel = new BroadcastChannel("fairbanks-offline-capability");
  channel.onmessage = revalidate;
}
if ("cookieStore" in window) {
  const store = window.cookieStore as EventTarget;
  store.addEventListener("change", revalidate);
}
revalidate();
