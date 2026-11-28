import { project, type Snapshot } from "./snapshot.mts";

// All authorization decisions start on the D1 primary. A session bookmark alone
// only guarantees reads at least as recent as the preceding request.
const now = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
const unfenced = "NOT EXISTS (SELECT 1 FROM pending_writes)";
const valid = `snapshot IS NOT NULL AND expires_ms > ${now} AND ${unfenced}`;

export async function fence(
  db: D1Database,
  nonce: string,
  action: "begin" | "end",
) {
  const session = db.withSession("first-primary");
  const statement =
    action === "begin"
      ? "INSERT OR IGNORE INTO pending_writes(nonce) VALUES(?)"
      : "DELETE FROM pending_writes WHERE nonce = ?";
  await session.batch([
    session.prepare(statement).bind(nonce),
    session.prepare(
      "UPDATE publication SET epoch=epoch+1, captured_ms=0, expires_ms=0, snapshot=NULL WHERE id=1",
    ),
  ]);
}

export async function claimWarm(db: D1Database) {
  const result = await db
    .withSession("first-primary")
    .prepare(
      `UPDATE publication SET warm_after_ms=${now}+60000 WHERE id=1 AND warm_after_ms <= ${now} RETURNING id`,
    )
    .first();
  return result !== null;
}

type State = { epoch: number; started: number; contents: string | null };
function read(db: D1Database) {
  return db
    .withSession("first-primary")
    .prepare(
      `SELECT epoch, ${now} AS started, CASE WHEN ${valid} THEN snapshot END AS contents
     FROM publication WHERE id=1 AND ${unfenced}`,
    )
    .first<State>();
}

export async function currentPublication(
  db: D1Database,
  fetchProjection: () => Promise<unknown>,
): Promise<{ snapshot: Snapshot | null; epoch: number }> {
  const state = await read(db);
  if (!state) throw new Error("Publication unavailable");
  if (state.contents !== null)
    return {
      snapshot: project(JSON.parse(state.contents)),
      epoch: state.epoch,
    };
  // D1 supplied started before the source query, so SQL, validation and network
  // latency consume the same hard lease as a subsequent cache read.
  const data = project(await fetchProjection());
  const serialized = JSON.stringify(data);
  if (new TextEncoder().encode(serialized).length > 500_000)
    throw new Error("Projection too large");
  const installed = await db
    .withSession("first-primary")
    .prepare(
      `UPDATE publication SET snapshot=?, captured_ms=?, expires_ms=?
     WHERE id=1 AND epoch=? AND captured_ms <= ? AND ? > ${now} AND ${unfenced} RETURNING id`,
    )
    .bind(
      serialized,
      state.started,
      state.started + 45000,
      state.epoch,
      state.started,
      state.started + 45000,
    )
    .first();
  if (installed) return { snapshot: data, epoch: state.epoch };
  // An independent refresh may have won. An invalidated/expired projection
  // must never escape even when the SQL or media request succeeds.
  const latest = await read(db);
  if (!latest || latest.contents === null)
    throw new Error("Publication changed");
  return {
    snapshot: project(JSON.parse(latest.contents)),
    epoch: latest.epoch,
  };
}

export async function currentSnapshot(
  db: D1Database,
  fetchProjection: () => Promise<unknown>,
) {
  return (await currentPublication(db, fetchProjection)).snapshot;
}

export async function stillPublished(db: D1Database, epoch: number) {
  return (
    (await db
      .withSession("first-primary")
      .prepare(`SELECT id FROM publication WHERE id=1 AND epoch=? AND ${valid}`)
      .bind(epoch)
      .first()) !== null
  );
}
