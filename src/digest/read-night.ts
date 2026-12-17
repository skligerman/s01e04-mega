import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DigestRow, ReadNight, RunStatus } from './types.js';

type RunEvent = {
  at: string;
  job: string;
  status: RunStatus;
  owner: string | null;
  error?: string;
};

function parseEvent(line: string): RunEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

  const { at, job, status, owner, error } = value as Record<string, unknown>;
  if (
    typeof at !== 'string' ||
    typeof job !== 'string' ||
    (status !== 'ok' && status !== 'retry' && status !== 'fail') ||
    (owner !== null && typeof owner !== 'string') ||
    (error !== undefined && typeof error !== 'string')
  ) {
    return null;
  }

  return { at, job, status, owner, error };
}

export const readNight: ReadNight = (runsDir, night) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night)) return null;

  let log: string;
  try {
    log = readFileSync(join(runsDir, `${night}.jsonl`), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }

  const jobs = new Map<string, DigestRow>();
  const counts: Record<RunStatus, number> = { ok: 0, retry: 0, fail: 0 };
  let badLines = 0;
  const lines = log.split('\n');
  // The empty segment after a final newline isn't a JSONL row.
  if (lines.at(-1) === '') lines.pop();

  for (const line of lines) {
    const event = parseEvent(line);
    if (event === null) {
      badLines++;
      continue;
    }

    const previous = jobs.get(event.job);
    counts[event.status]++;
    jobs.set(event.job, {
      job: event.job,
      owner: event.owner,
      runs: (previous?.runs ?? 0) + 1,
      retries: (previous?.retries ?? 0) + (event.status === 'retry' ? 1 : 0),
      lastStatus: event.status,
      lastError: event.error ?? null,
      firstAt: previous?.firstAt ?? event.at,
      lastAt: event.at,
    });
  }

  const rows = [...jobs.values()].sort((a, b) => (a.job < b.job ? -1 : a.job > b.job ? 1 : 0));
  return { rows, badLines, counts };
};
