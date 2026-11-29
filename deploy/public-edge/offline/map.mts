import L from "leaflet";

type Point = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  status: string;
  item_type_id: string;
};
type MarkerType = {
  id: string;
  name: string;
  icon: { set: string; name: string } | null;
};

// Only ask the existing public tile cache for coordinates in the current viewport.
// The full map uses OSM subdomains; the public edge map uses the canonical hostname.
class SavedTiles extends L.GridLayer {
  protected createTile(coords: L.Coords, done: L.DoneCallback) {
    const tile = document.createElement("div");
    const path = `/${coords.z}/${coords.x}/${coords.y}.png`;
    const load = async () => {
      for (const subdomain of ["", "a.", "b.", "c."]) {
        const url = "https://" + subdomain + "tile.openstreetmap.org" + path;
        if (!(await caches.match(url, { cacheName: "map-tiles" }))) continue;
        const img = document.createElement("img");
        img.alt = "";
        img.width = 256;
        img.height = 256;
        img.onload = () => done(undefined, tile);
        img.onerror = () => done(undefined, tile);
        tile.append(img);
        img.src = url;
        return;
      }
      done(undefined, tile);
    };
    void load().catch(() => done(undefined, tile));
    return tile;
  }
}

export function drawMap(
  container: HTMLElement,
  property: { lat: number; lng: number; zoom: number },
  items: Point[],
  types: MarkerType[],
  onSelect: (id: string) => void,
) {
  const map = L.map(container).setView(
    [property.lat, property.lng],
    property.zoom,
  );
  new SavedTiles({
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">OpenStreetMap</a> contributors',
  }).addTo(map);
  const index = new Map(types.map((t) => [t.id, t]));
  const pins = new Map<string, L.Marker>();
  for (const item of items) {
    if (item.status === "removed") continue;
    const type = index.get(item.item_type_id);
    const glyph = document.createElement("span");
    glyph.textContent = type?.icon?.set === "emoji" ? type.icon.name : "•";
    const label = document.createElement("strong");
    label.textContent = item.name;
    const marker = L.marker([item.latitude, item.longitude], {
      title: item.name,
      alt: item.name,
      icon: L.divIcon({
        html: glyph,
        className: "offline-pin " + item.status,
        iconSize: [27, 27],
        iconAnchor: [13, 13],
      }),
    })
      .bindPopup(label)
      .addTo(map);
    marker.on("click", () => onSelect(item.id));
    pins.set(item.id, marker);
  }
  return {
    select(id: string) {
      const pin = pins.get(id);
      if (pin) {
        map.panInside(pin.getLatLng());
        pin.openPopup();
      }
    },
    destroy() {
      map.remove();
    },
  };
}
