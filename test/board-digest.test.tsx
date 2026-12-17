import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import * as digestReader from '../src/digest/read-night.js';

const config = { adapter: 'shim', installed: '2026-10-29T14:06:00+01:00', beatEverySeconds: 60 };

let runsDir: string;
beforeEach(() => {
  runsDir = mkdtempSync(join(tmpdir(), 'rig-board-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(runsDir, { recursive: true, force: true });
});

describe('status board digest links', () => {
  it('lists nights newest first with counts of valid events, not jobs', async () => {
    writeFileSync(join(runsDir, '2030-01-08.jsonl'), '');
    const events = ['ok', 'retry', 'ok', 'fail'].map((status, i) =>
      JSON.stringify({ at: `2030-01-09T01:0${i}:00+01:00`, job: 'backup', owner: null, status }),
    );
    writeFileSync(join(runsDir, '2030-01-09.jsonl'), [...events, '{bad line'].join('\n'));

    const res = await createApp({ ...config, runsDir }).request('/');
    const html = await res.text();
    const newer = '<a href="/digest/2030-01-09">2030-01-09</a> · ok: 2 · retry: 1 · fail: 1';
    const older = '<a href="/digest/2030-01-08">2030-01-08</a> · ok: 0 · retry: 0 · fail: 0';

    expect(res.status).toBe(200);
    expect(html).toContain(newer);
    expect(html).toContain(older);
    expect(html.indexOf(newer)).toBeLessThan(html.indexOf(older));
  });

  it('keeps the empty state when there are no nights', async () => {
    const res = await createApp({ ...config, runsDir }).request('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('nothing in runs/');
  });

  it('marks a night that disappears without linking it or showing zero counts', async () => {
    writeFileSync(join(runsDir, '2030-01-09.jsonl'), '');
    const readNight = vi.spyOn(digestReader, 'readNight').mockReturnValueOnce(null);

    const res = await createApp({ ...config, runsDir }).request('/');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(readNight).toHaveBeenCalledWith(runsDir, '2030-01-09');
    expect(html).toContain('2030-01-09 · <span class="mute">unavailable</span>');
    expect(html).not.toContain('/digest/2030-01-09');
    expect(html).not.toContain('ok: 0');
  });
});
