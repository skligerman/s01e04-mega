import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readNight } from '../src/digest/read-night.js';

const tempDirs: string[] = [];

function tempRunsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rig-reader-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('readNight', () => {
  it('summarizes the Oct 28 run log and counts every valid event', () => {
    const digest = readNight('runs', '2026-10-28');

    expect(digest?.rows.map((row) => row.job)).toEqual([
      'digest/render', 'fixtures/refresh', 'lane/sync', 'notes/backup', 'rig/rotate-logs',
    ]);
    expect(digest?.badLines).toBe(1);
    expect(digest?.counts).toEqual({ ok: 10, retry: 4, fail: 1 });
    expect(digest?.rows[1]).toEqual({
      job: 'fixtures/refresh', owner: 'rook', runs: 4, retries: 3, lastStatus: 'ok', lastError: null,
      firstAt: '2026-10-29T01:30:00+01:00', lastAt: '2026-10-29T01:37:00+01:00',
    });
  });

  it('reads a different night from the supplied dir in file order and skips invalid rows', () => {
    const dir = tempRunsDir();
    writeFileSync(join(dir, '2026-10-28.jsonl'),
      '{"at":"2026-10-28T01:00:00Z","job":"not/this-night","status":"ok","owner":null}');
    writeFileSync(join(dir, '2026-10-27.jsonl'), [
      '{"at":"2026-10-27T23:00:00-07:00","job":"zeta","status":"retry","owner":"previous","error":"busy"}',
      '{"at":"2026-10-27T23:05:00-07:00","job":"Alpha/rotate","status":"fail","owner":"lane","error":"quota"}',
      '{"job":',
      'null',
      '{"at":"2026-10-27T23:10:00-07:00","job":"zeta","status":"unknown","owner":null}',
      '{"at":"2026-10-27T23:20:00-07:00","job":"zeta","status":"ok"}',
      '{"at":42,"job":"zeta","status":"ok","owner":null}',
      '{"at":"2026-10-27T23:30:00-07:00","job":"zeta","status":"ok","owner":null,"error":42}',
      '',
      '{"at":"2026-10-27T01:00:00+05:30","job":"zeta","status":"ok","owner":null}',
      '{"at":"2026-10-27T01:02:00+05:30","job":"beta/watch","status":"retry","owner":"lane","error":"busy"}',
      '',
    ].join('\r\n'));

    expect(readNight(dir, '2026-10-27')).toEqual({
      rows: [
        {
          job: 'Alpha/rotate', owner: 'lane', runs: 1, retries: 0, lastStatus: 'fail', lastError: 'quota',
          firstAt: '2026-10-27T23:05:00-07:00', lastAt: '2026-10-27T23:05:00-07:00',
        },
        {
          job: 'beta/watch', owner: 'lane', runs: 1, retries: 1, lastStatus: 'retry', lastError: 'busy',
          firstAt: '2026-10-27T01:02:00+05:30', lastAt: '2026-10-27T01:02:00+05:30',
        },
        {
          job: 'zeta', owner: null, runs: 2, retries: 1, lastStatus: 'ok', lastError: null,
          firstAt: '2026-10-27T23:00:00-07:00', lastAt: '2026-10-27T01:00:00+05:30',
        },
      ],
      badLines: 7,
      counts: { ok: 1, retry: 2, fail: 1 },
    });
    expect(readNight(dir, '2026-10-28')?.rows.map((row) => row.job)).toEqual(['not/this-night']);
  });

  it('distinguishes missing nights from empty files', () => {
    const dir = tempRunsDir();
    expect(readNight(dir, '2026-10-28')).toBeNull();
    writeFileSync(join(dir, '2026-10-28.jsonl'), '');
    expect(readNight(dir, '2026-10-28')).toEqual({ rows: [], badLines: 0, counts: { ok: 0, retry: 0, fail: 0 } });
  });

  it('rejects traversal and names that are not date-shaped basenames', () => {
    const dir = tempRunsDir();
    const nested = join(dir, 'runs');
    mkdirSync(nested);
    writeFileSync(join(dir, '2026-10-28.jsonl'), '');
    writeFileSync(join(nested, 'not-a-night.jsonl'), '');

    expect(readNight(nested, '../2026-10-28')).toBeNull();
    expect(readNight(nested, 'not-a-night')).toBeNull();
  });

  it('propagates I/O errors other than a missing file', () => {
    const dir = tempRunsDir();
    const file = join(dir, 'file');
    writeFileSync(file, '');
    expect(() => readNight(file, '2026-10-28')).toThrow(expect.objectContaining({ code: 'ENOTDIR' }));
  });
});
