import L from "leaflet";
const birdhouse =
  '<svg aria-hidden="true" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m2 8 8-6 8 6M4.5 7v9h11V7M10 16v3"/><circle cx="10" cy="9" r="2"/></svg>';
import type { Snapshot } from "./snapshot.mts";
type MapData = Pick<Snapshot, "property" | "markers" | "types">;
const root = document.querySelector<HTMLElement>("#public-map");
const data = document.querySelector("#map-data")?.textContent;
if (root && data) draw(root, JSON.parse(data) as MapData);
function draw(container: HTMLElement, published: MapData) {
  const { property, markers, types } = published;
  const map = L.map(container).setView(
    [property.lat, property.lng],
    property.zoom,
  );
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  });
  tiles.once("tileload", () => {
    container.dataset.tilesReady = "true";
    performance.mark("ttrc:first-paint-tile");
  });
  tiles.addTo(map);
  const typeMap = new Map(types.map((t) => [t.id, t]));
  const items = new Map<string, L.Marker>();
  for (const item of markers) {
    const type = typeMap.get(item.item_type_id);
    const pin = document.createElement("div");
    pin.className = "pin " + item.status;
    const glyph = document.createElement("span");
    glyph.textContent = type?.icon?.set === "emoji" ? type.icon.name : "●";
    if (
      type?.icon?.set === "lucide" &&
      type.icon.name.toLowerCase() === "birdhouse"
    )
      glyph.innerHTML = birdhouse;
    pin.append(glyph);
    const marker = L.marker([item.latitude, item.longitude], {
      title: item.name,
      alt: item.name,
      icon: L.divIcon({
        html: pin,
        className: "public-marker",
        iconSize: [30, 35],
        iconAnchor: [15, 32],
        popupAnchor: [0, -30],
      }),
    });
    const body = document.createElement("section"),
      name = document.createElement("strong"),
      link = document.createElement("a");
    name.textContent = item.name;
    link.textContent = "View full details";
    link.href = "/map?full=1&item=" + encodeURIComponent(item.id);
    link.dataset.fullApp = "";
    body.append(name, document.createElement("br"), link);
    marker.bindPopup(body).addTo(map);
    items.set(item.id, marker);
  }
  container.dataset.markersReady = String(items.size);
  performance.mark("ttrc:all-markers");
  map.whenReady(() => {
    container.dataset.interactive = "true";
    performance.mark("ttrc:interactive");
  });
}
