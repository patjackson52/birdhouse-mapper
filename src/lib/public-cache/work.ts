/** Keep the publication request alive until all already-started bounded work
 * settles, even when one sibling fails. Business operations are never retried. */
export async function joinPublicWork<T>(work: Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(work);
  const failed = results.find(result => result.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  return results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
}
