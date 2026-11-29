import { neon } from '@neondatabase/serverless';

/** A preparation can outlive one SQL request's timeout. Allocate a new
 * deadline per query, including the witness after rendering/uploading. */
export function createPublicSqlReader(url: string) {
  const sql = neon(url);
  return (query: string, parameters: Array<string | null> = []) => sql.query(query, parameters, {
    fetchOptions: { cache: 'no-store', signal: AbortSignal.timeout(15_000) },
  });
}
