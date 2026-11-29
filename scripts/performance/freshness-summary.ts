import readline from 'node:readline';
import { summarizeFreshness, type FreshnessRow } from './freshness';
async function main() {
  const rows: FreshnessRow[] = [];
  for await (const line of readline.createInterface({ input: process.stdin }))
    if (line.trim()) rows.push(JSON.parse(line) as FreshnessRow);
  for (const row of summarizeFreshness(rows)) console.log(JSON.stringify(row));
}
main().catch(() => {
  process.stderr.write('Could not summarize sanitized freshness evidence.\n');
  process.exitCode = 1;
});
