function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid projection");
  return value as Record<string, unknown>;
}
function string(value: unknown, max = 500): string {
  if (typeof value !== "string" || value.length > max)
    throw new Error("Invalid text");
  return value;
}
function optional(value: unknown, max = 500) {
  return value == null ? "" : string(value, max);
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new Error("Invalid list");
  return value;
}
function number(value: unknown, min: number, max: number): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    throw new Error("Invalid number");
  return value;
}
export const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const opaque = /^[a-f0-9]{64}$/;
function id(v: unknown) {
  if (typeof v !== "string" || !uuid.test(v)) throw new Error("Invalid id");
  return v;
}
function imageId(v: unknown) {
  if (typeof v !== "string" || !opaque.test(v))
    throw new Error("Invalid asset");
  return v;
}
export function href(raw: unknown) {
  if (
    typeof raw !== "string" ||
    raw.length > 1024 ||
    !/^\/(?!\/)[a-zA-Z0-9/_#?=&%.+-]*$/.test(raw) ||
    raw.startsWith("/_edge")
  )
    return "";
  return raw;
}
function assetType(value: unknown) {
  if (
    value !== "image/jpeg" &&
    value !== "image/webp" &&
    value !== "image/avif" &&
    value !== "image/png"
  )
    throw new Error("Invalid image type");
  return value;
}
type Image = { mediaId: string; alt: string; caption: string };
export type Component =
  | { type: "RichText"; text: string }
  | { type: "ButtonGroup"; buttons: { label: string; href: string }[] }
  | { type: "ImageBlock"; image: Image }
  | { type: "Gallery"; images: Image[] }
  | { type: "Columns"; columns: Component[][] };
function readImage(v: unknown): Image {
  const p = record(v);
  return {
    mediaId: imageId(p.mediaId),
    alt: optional(p.alt),
    caption: optional(p.caption),
  };
}
function components(values: unknown, depth = 0): Component[] {
  if (depth > 3) throw new Error("Invalid nesting");
  return list(values ?? [], 50).map((v) => {
    const c = record(v);
    switch (c.type) {
      case "RichText":
        return { type: c.type, text: string(c.text, 30000) };
      case "ButtonGroup":
        return {
          type: c.type,
          buttons: list(c.buttons, 24)
            .map((b) => {
              const p = record(b);
              return { label: string(p.label), href: href(p.href) };
            })
            .filter((b) => b.href),
        };
      case "Columns":
        return {
          type: c.type,
          columns: list(c.columns, 4).map((col) => components(col, depth + 1)),
        };
      case "Gallery":
        return { type: c.type, images: list(c.images, 40).map(readImage) };
      case "ImageBlock":
        return { type: c.type, image: readImage(c.image ?? c) };
      default:
        throw new Error("Unsupported published component");
    }
  });
}
function iconValue(value: unknown) {
  if (value == null) return null;
  const v = record(value);
  if (v.set !== "emoji" && v.set !== "lucide" && v.set !== "heroicons")
    throw new Error("Invalid icon");
  return {
    set: v.set as "emoji" | "lucide" | "heroicons",
    name: string(v.name, 80),
    style: v.style === "solid" ? "solid" : "outline",
  };
}
export function project(raw: unknown) {
  if (raw === null) return null;
  const v = record(raw),
    p = record(v.property),
    l = record(v.landing);
  if (typeof p.mapAllowed !== "boolean") throw new Error("Missing map access");
  const media = list(v.media, 100).map((m) => {
    const a = record(m);
    return { id: imageId(a.id), contentType: assetType(a.contentType) };
  });
  const heroId = l.heroMediaId ? imageId(l.heroMediaId) : "";
  const logoId = l.logoMediaId ? imageId(l.logoMediaId) : "";
  return {
    property: {
      mapAllowed: p.mapAllowed,
      id: id(p.id),
      name: string(p.name),
      description: optional(p.description, 3000),
      lat: number(p.lat, -90, 90),
      lng: number(p.lng, -180, 180),
      zoom: number(p.zoom, 0, 22),
    },
    landing: {
      published: l.published === true,
      title: string(l.title),
      subtitle: optional(l.subtitle, 3000),
      components: components(l.components),
      heroMediaId: heroId,
      logoMediaId: logoId,
      brand: optional(l.brand),
      announcement: optional(l.announcement, 2000),
      footer: optional(l.footer, 3000),
      ctaLabel: optional(l.ctaLabel),
      ctaHref: href(l.ctaHref),
    },
    media,
    markers: list(v.markers, 3000).map((m) => {
      const a = record(m);
      if (!["active", "planned", "damaged"].includes(String(a.status)))
        throw new Error("Invalid status");
      return {
        id: id(a.id),
        name: string(a.name),
        latitude: number(a.latitude, -90, 90),
        longitude: number(a.longitude, -180, 180),
        status: string(a.status),
        item_type_id: id(a.item_type_id),
      };
    }),
    types: list(v.types, 500).map((t) => {
      const a = record(t);
      return {
        id: id(a.id),
        name: string(a.name),
        icon: iconValue(a.icon),
        sort_order: number(a.sort_order, -2147483648, 2147483647),
      };
    }),
  };
}
export type Snapshot = NonNullable<ReturnType<typeof project>>;
