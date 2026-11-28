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
  const pending=document.body.dataset.publicPending==='true';
  if(!pending)tiles.addTo(map);
  const items = new Map<string, L.Marker>();
  let openId: string | null=null, layers: L.Layer[]=[];
  let lastMarkers='', lastTypes='', lastGeometry='';
  function replaceMarkers(markers:MapData['markers'],types:MapData['types']) {
  const selected=openId;
  for(const marker of items.values())marker.remove();items.clear();
  const typeMap = new Map(types.map((t) => [t.id, t]));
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
    marker.on("popupopen",()=>{openId=item.id;});
    marker.on("popupclose",()=>{if(openId===item.id)openId=null;});
    const element=marker.getElement(),position=marker.getLatLng();
    if(element){element.dataset.publicItem=item.id;element.dataset.publicLatitude=String(position.lat);element.dataset.publicLongitude=String(position.lng);}
    items.set(item.id, marker);
  }
  if(selected&&items.has(selected))items.get(selected)!.openPopup();
  container.dataset.markersReady = String(items.size);
  }
  replaceMarkers(markers,types);
  const deepItem=new URL(location.href).searchParams.get('item');
  let deepItemApplied=!deepItem;
  if(deepItem&&items.has(deepItem)){items.get(deepItem)!.openPopup();deepItemApplied=true;}
  performance.mark("ttrc:all-markers");
  document.addEventListener('public-withdrawn',()=>{for(const marker of items.values())marker.remove();items.clear();for(const layer of layers)layer.remove();layers=[];lastMarkers='';lastTypes='';lastGeometry='';container.dataset.markersReady='0';container.hidden=true;});
  document.addEventListener('public-data',event=>{
    const detail=(event as CustomEvent<{data:Snapshot;pointer:{property:string;revision:string;components:Record<string,string>};geometry:{id:string;name:string;color:string;opacity:number;visible_default:boolean;geojson:Parameters<typeof L.geoJSON>[0]}[];previous:{property:string}|null;applied:boolean}>).detail;
    const {data,pointer,geometry,previous}=detail;
    if(!data.property.mapAllowed){for(const marker of items.values())marker.remove();items.clear();for(const layer of layers)layer.remove();layers=[];container.hidden=true;detail.applied=true;return;}
    container.hidden=false;map.invalidateSize({pan:false});
    if(!map.hasLayer(tiles))tiles.addTo(map);
    const heading=document.querySelector('[data-perf-headline]');if(heading)heading.textContent=data.property.name;
    if(!previous||previous.property!==pointer.property)map.setView([data.property.lat,data.property.lng],data.property.zoom);
    if(lastMarkers!==pointer.components.markers||lastTypes!==pointer.components.types){replaceMarkers(data.markers,data.types);lastMarkers=pointer.components.markers;lastTypes=pointer.components.types;}
    // A pending shell has no initial markers. Honor its requested item once
    // current public data arrives, without reopening it after user dismissal.
    if(!deepItemApplied){deepItemApplied=true;if(deepItem&&items.has(deepItem))items.get(deepItem)!.openPopup();}
    if(lastGeometry!==pointer.components.geometry){
      for(const layer of layers)layer.remove();layers=[];
      for(const layer of geometry)if(layer.visible_default){const drawn=L.geoJSON(layer.geojson,{style:{color:layer.color,opacity:layer.opacity,fillOpacity:Math.min(.2,layer.opacity)}}).addTo(map);layers.push(drawn);}
      lastGeometry=pointer.components.geometry;
    }
    container.dataset.publicVersion=pointer.revision;detail.applied=true;
  });
  function viewport(){const center=map.getCenter();container.dataset.publicCenterLatitude=String(center.lat);container.dataset.publicCenterLongitude=String(center.lng);container.dataset.publicZoom=String(map.getZoom());}
  map.on('moveend zoomend',viewport);viewport();
  map.whenReady(() => {
    container.dataset.interactive = "true";
    performance.mark("ttrc:interactive");
    document.dispatchEvent(new CustomEvent("public-map-mounted"));
  });
}
