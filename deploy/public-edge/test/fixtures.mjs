import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { project } from "../src/snapshot.mts";
export const id = "10000000-0000-4000-8000-000000000001",
  typeId = "20000000-0000-4000-8000-000000000002";
export const mediaId = "ab".repeat(32);
export function input() {
  return {
    property: {
      id,
      mapAllowed: true,
      name: "Fixture preserve",
      description: null,
      lat: 42,
      lng: -75,
      zoom: 16,
    },
    landing: {
      published: true,
      title: "Published preserve",
      subtitle: "Fixture",
      components: [],
    },
    media: [],
    markers: [
      {
        id,
        name: "Fixture marker",
        latitude: 42,
        longitude: -75,
        status: "active",
        item_type_id: typeId,
      },
    ],
    types: [
      {
        id: typeId,
        name: "Box",
        sort_order: 1,
        icon: { set: "lucide", name: "Birdhouse" },
      },
    ],
  };
}
export function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const wrapper = (query, values = []) => ({
    bind: (...args) => wrapper(query, args),
    first: () => Promise.resolve(db.prepare(query).get(...values) ?? null),
    run: () => db.prepare(query).run(...values),
  });
  const session = {
    prepare: wrapper,
    batch: async (statements) => {
      db.exec("BEGIN");
      try {
        const r = statements.map((s) => s.run());
        db.exec("COMMIT");
        return r;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return {
    db,
    withSession(mode) {
      if (mode !== "first-primary") throw Error("unverified replica");
      return session;
    },
    seed(value) {
      db.prepare(
        "UPDATE publication SET captured_ms=0,expires_ms=unixepoch('subsec')*1000+45000,snapshot=? WHERE id=1",
      ).run(JSON.stringify(project(value)));
    },
  };
}
