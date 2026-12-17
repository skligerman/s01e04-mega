import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { NightDigest, RunStatus } from '../src/digest/types.js';

const night = '2026-10-28';
const otherNight = '2026-10-27';
type App = ReturnType<typeof createApp>;
type RunLine = [job: string, status: RunStatus, second?: number];

function requestBoth(app: App, date: string) {
  return Promise.all([app.request(`/digest/${date}`), app.request(`/api/digest/${date}`)]);
}

async function expectRows(app: App, date: string, jobs: string[], counts: NightDigest['counts'], badLines = 0) {
  const [page, api] = await requestBoth(app, date);
  expect([page.status, api.status]).toEqual([200, 200]);
  const digest: NightDigest = await api.json();
  expect(digest).toMatchObject({ badLines, counts });
  expect(digest.rows.map(({ job }) => job)).toEqual(jobs);

  const tables = [...(await page.text()).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  expect(tables).toHaveLength(1);
  const rows = [...tables[0][1].matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)].flatMap(([html]) => {
    const job = html.match(/>\s*(job-[a-z-]+)\s*</)?.[1];
    return job ? [{ job, html }] : [];
  });
  expect(rows.map(({ job }) => job)).toEqual(digest.rows.map(({ job }) => job));
  return rows;
}

// Remove values that necessarily differ between the matched test rows. Retain the
// markup and any added marker text, without requiring a class name or a specific tag.
function presentation(row: string) {
  return row.replace(/>([^<]+)</g, (_, text: string) =>
    `>${text.replace(/\b(?:job-[a-z-]+|ok|fail|\d+)\b/gi, '#')}<`,
  );
}

describe('digest routes', () => {
  let runsDir: string;
  let app: App;

  beforeEach(() => {
    runsDir = mkdtempSync(join(tmpdir(), 'rig-digest-'));
    app = createApp({ adapter: 'shim', installed: '2026-10-29T14:06:00+01:00', beatEverySeconds: 60, runsDir });
  });

  afterEach(() => rmSync(runsDir, { recursive: true, force: true }));

  function writeNight(date: string, lines: (RunLine | string)[]) {
    const log = lines.map((line) => {
      if (typeof line === 'string') return line;
      const [job, status, second = 0] = line;
      return JSON.stringify({ at: `${date}T02:30:0${second}+01:00`, job, status, owner: 'mira' });
    });
    writeFileSync(join(runsDir, `${date}.jsonl`), log.length ? `${log.join('\n')}\n` : '');
  }

  it('keeps both routes in sync per night and marks failures and high retries', async () => {
    writeNight(night, [
      ['job-plain', 'ok'],
      ['job-heavy', 'retry'],
      ['job-heavy', 'retry', 1],
      ['job-heavy', 'retry', 2],
      ['job-heavy', 'ok', 3],
      ['job-failed', 'fail'],
      ['job-few', 'retry'],
      ['job-few', 'retry', 1],
      ['job-few', 'ok', 3],
    ]);
    writeNight(otherNight, [['job-previous', 'ok']]);

    const [failed, fewRetries, manyRetries, plain] = await expectRows(
      app, night, ['job-failed', 'job-few', 'job-heavy', 'job-plain'], { ok: 3, retry: 5, fail: 1 },
    );
    expect(presentation(failed.html)).not.toBe(presentation(plain.html));
    expect(presentation(manyRetries.html)).not.toBe(presentation(fewRetries.html));
    await expectRows(app, otherNight, ['job-previous'], { ok: 1, retry: 0, fail: 0 });
  });

  it('returns 404 from both routes for a missing night', async () => {
    writeNight(otherNight, [['job-previous', 'ok']]);
    const [page, api] = await requestBoth(app, night);
    expect([page.status, api.status]).toEqual([404, 404]);
  });

  it('shows an empty state rather than a 404 for an empty file', async () => {
    writeNight(night, []);
    const [page, api] = await requestBoth(app, night);
    expect([page.status, api.status]).toEqual([200, 200]);
    expect(await page.text()).toMatch(/nothing ran/i);
    expect(await api.json()).toEqual({ rows: [], badLines: 0, counts: { ok: 0, retry: 0, fail: 0 } });
  });

  it('renders the valid jobs on both sides of a malformed line', async () => {
    writeNight(night, [['job-zebra', 'ok'], '{malformed', ['job-alpaca', 'ok']]);
    await expectRows(app, night, ['job-alpaca', 'job-zebra'], { ok: 2, retry: 0, fail: 0 }, 1);
  });
});
