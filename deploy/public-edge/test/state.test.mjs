import test from "node:test";
import assert from "node:assert/strict";
import { currentSnapshot, claimWarm, fence } from "../src/state.mts";
import { database, input, id, typeId } from "./fixtures.mjs";

test("a fenced in-flight refresh cannot restore previously published content, even after end", async () => {
  const db = database();
  let finish, start;
  const started = new Promise((r) => (start = r));
  const pending = currentSnapshot(db, () => {
    start();
    return new Promise((r) => (finish = r));
  });
  await started;
  await fence(db, id, "begin");
  await fence(db, id, "end");
  finish(input());
  await assert.rejects(pending);
  assert.equal(
    db.db.prepare("SELECT snapshot FROM publication").get().snapshot,
    null,
  );
});
test("concurrent writers remain closed until each exact nonce is ended; begin retry is idempotent", async () => {
  const db = database();
  db.seed(input());
  let called = false;
  await fence(db, id, "begin");
  await fence(db, id, "begin");
  await fence(db, typeId, "begin");
  await fence(db, id, "end");
  await assert.rejects(
    currentSnapshot(db, async () => {
      called = true;
      return input();
    }),
  );
  assert.equal(called, false);
  await fence(db, typeId, "end");
  assert.equal(
    (await currentSnapshot(db, async () => input())).markers.length,
    1,
  );
});
test("hard expiry uses time captured before SQL; rejects old results and stale-on-error", async () => {
  const db = database();
  db.seed(input());
  db.db.exec("UPDATE publication SET expires_ms=1");
  await assert.rejects(
    currentSnapshot(db, () => {
      throw Error("backend asleep");
    }),
  );
  // Freeze a synthetic primary clock, advance while SQL is obtaining the snapshot.
  let now = 1000;
  db.db.function("unixepoch", () => now);
  db.db.function("unixepoch", { varargs: true }, () => now);
  await assert.rejects(
    currentSnapshot(db, async () => {
      now += 46;
      return input();
    }),
  );
  assert.equal(
    db.db.prepare("SELECT expires_ms FROM publication").get().expires_ms,
    1,
  );
});
test("unlisted or revoked publication returns stable denial only until lease or next edit", async () => {
  const db = database();
  assert.equal(await currentSnapshot(db, async () => null), null);
  assert.equal(
    await currentSnapshot(db, () => {
      throw Error("unexpected read");
    }),
    null,
  );
  await fence(db, id, "begin");
  await fence(db, id, "end");
  assert.equal(
    (await currentSnapshot(db, async () => input())).property.id,
    id,
  );
});
test("warm intent claims once per minute globally, independent of the publication lease", async () => {
  const db = database();
  assert.deepEqual(
    await Promise.all([claimWarm(db), claimWarm(db), claimWarm(db)]),
    [true, false, false],
  );
  db.db.exec("UPDATE publication SET warm_after_ms=0");
  assert.equal(await claimWarm(db), true);
});
