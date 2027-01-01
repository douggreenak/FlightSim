import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';

/** The 737 paint's touch-up (tools/livery_touchup.py): band order and proportions, checked with no pictures or mesh. */
describe('737 livery touch-up', () => {
  const run = spawnSync('python3', ['tools/livery_touchup.py', '--selftest'], { encoding: 'utf8' });
  const missing = run.error !== undefined || /No module named 'numpy'/.test(run.stderr);
  it.skipIf(missing)('keeps the bands in order and in the photographed shares', () => {
    expect(run.stderr).toBe('');
    expect(run.stdout.trim()).toBe('ok');
    expect(run.status).toBe(0);
  });
});
