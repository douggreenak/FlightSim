/**
 * Keeps the test browsers from taking the whole machine down with them, as three side
 * by side once did: one at a time, none when memory is short, and stopped if it runs low.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const START_GB = +(process.env.START_GB ?? 4), STOP_GB = +(process.env.STOP_GB ?? 2.5);
const lock = join(process.env.HOME, 'snap/chromium/common/flightsim-browser.lock');
const availableGb = () => +readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1] / 1024 ** 2;
const running = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

export function startBrowser(args) {
  const free = availableGb();
  if (free < START_GB) throw new Error(`Only ${free.toFixed(1)} GB of memory free: not starting a browser (needs ${START_GB}). Try later.`);
  mkdirSync(dirname(lock), { recursive: true });
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' });
  } catch {
    const holder = +readFileSync(lock, 'utf8');
    if (running(holder)) throw new Error(`A test browser is already running (process ${holder}). One at a time.`);
    writeFileSync(lock, String(process.pid));
  }
  // Its own process group, so that all of it can be stopped at once.
  const browser = spawn(process.env.CHROME ?? 'chromium-browser', args, { stdio: 'ignore', detached: true });
  const stop = () => { try { process.kill(-browser.pid, 'SIGKILL'); } catch { /* already gone */ } };
  process.on('exit', () => { stop(); rmSync(lock, { force: true }); });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));
  setInterval(() => {
    const now = availableGb();
    if (now >= STOP_GB) return;
    console.error(`Stopped: only ${now.toFixed(1)} GB of memory left.`);
    process.exit(2);
  }, 500).unref();
  return { kill: stop };
}
