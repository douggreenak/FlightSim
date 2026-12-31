import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The test browsers share one machine: several may run at once, each in a slot of its own.
const home = mkdtempSync(join(tmpdir(), 'guard-'));
process.env.HOME = home;
const path = '../tools/browser-guard.mjs';
const guard: { takeSlot(n: number): boolean; profileDir(n: number): string } = await import(/* @vite-ignore */ path);

afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('browser slots', () => {
  const lock = (n: number) => join(home, 'snap/chromium/common', `flightsim-browser${n ? '.' + n : ''}.lock`);

  it('hands a free slot out, and refuses one another live run holds', () => {
    expect(guard.takeSlot(0)).toBe(true);
    mkdirSync(join(home, 'snap/chromium/common'), { recursive: true });
    writeFileSync(lock(1), String(process.ppid));
    expect(guard.takeSlot(1)).toBe(false);
    expect(readFileSync(lock(1), 'utf8')).toBe(String(process.ppid));
  });

  it('takes over the lock of a run that is gone', () => {
    writeFileSync(lock(2), '999999999');
    expect(guard.takeSlot(2)).toBe(true);
    expect(readFileSync(lock(2), 'utf8')).toBe(String(process.pid));
  });

  it('keeps slot 0 on the plain profile and the others apart', () => {
    expect(guard.profileDir(0).endsWith('flightsim-test')).toBe(true);
    expect(guard.profileDir(2).endsWith('flightsim-test-2')).toBe(true);
    expect(new Set([0, 1, 2].map(guard.profileDir)).size).toBe(3);
  });
});
