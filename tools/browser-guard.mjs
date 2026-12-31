/**
 * Keeps the test browsers from taking the whole machine down with them, as three side
 * by side once did. Several may run at once (up to MAX_BROWSERS, 3 unless set), each in
 * its own slot with its own lock, profile and ports, so renders do not collide; none
 * starts when memory is short, and each stops itself if memory runs low.
 * Slot 0 is the plain profile (the one CI caches); a busy slot sends the next run to the
 * next one, whose profile is made from a copy of slot 0, so map tiles are not downloaded
 * again. SLOT=n picks a slot by hand.
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const START_GB = +(process.env.START_GB ?? 4), STOP_GB = +(process.env.STOP_GB ?? 2.5), MAX_BROWSERS = +(process.env.MAX_BROWSERS ?? 3);
const home = join(process.env.HOME, 'snap/chromium/common');
const availableGb = () => +readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1] / 1024 ** 2;
const running = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lockFile = slot => join(home, `flightsim-browser${slot ? '.' + slot : ''}.lock`);
export const profileDir = slot => join(home, `flightsim-test${slot ? '-' + slot : ''}`);

/** Takes the lock of a slot; false if another live run holds it. */
export function takeSlot(slot) {
  const lock = lockFile(slot);
  mkdirSync(home, { recursive: true });
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' });
    return true;
  } catch {
    const holder = +readFileSync(lock, 'utf8');
    if (holder !== process.pid && running(holder)) return false;
    writeFileSync(lock, String(process.pid));
    return true;
  }
}

/**
 * Starts a browser in a free slot. `ports` are the base ports of the caller (slot 0 uses them
 * as they are, slot n adds 10n); `makeArgs({ profile, debugPort })` gives the command line.
 */
export function startBrowser(ports, makeArgs) {
  const free = availableGb();
  if (free < START_GB) throw new Error(`Only ${free.toFixed(1)} GB of memory free: not starting a browser (needs ${START_GB}). Try later.`);
  const wanted = process.env.SLOT === undefined ? null : +process.env.SLOT;
  const slot = wanted ?? Array.from({ length: MAX_BROWSERS }, (_, i) => i).find(takeSlot);
  if (slot === undefined) throw new Error(`${MAX_BROWSERS} test browsers are already running. Try later.`);
  if (wanted !== null && !takeSlot(slot)) throw new Error(`Slot ${slot} already has a test browser running.`);
  const profile = profileDir(slot);
  if (slot && !existsSync(profile) && existsSync(profileDir(0))) {
    cpSync(profileDir(0), profile, { recursive: true });
    for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) rmSync(join(profile, f), { force: true });
  }
  const httpPort = ports.http + 10 * slot, debugPort = ports.debug + 10 * slot;
  // Its own process group, so that all of it can be stopped at once.
  const browser = spawn(process.env.CHROME ?? 'chromium-browser', makeArgs({ profile, debugPort }), { stdio: 'ignore', detached: true });
  const stop = () => { try { process.kill(-browser.pid, 'SIGKILL'); } catch { /* already gone */ } };
  process.on('exit', () => { stop(); rmSync(lockFile(slot), { force: true }); });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));
  setInterval(() => {
    const now = availableGb();
    if (now >= STOP_GB) return;
    console.error(`Stopped: only ${now.toFixed(1)} GB of memory left.`);
    process.exit(2);
  }, 500).unref();
  return { kill: stop, slot, httpPort, debugPort };
}
