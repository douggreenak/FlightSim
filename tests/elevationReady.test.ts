import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElevation } from '../src/terrain/source';

const here = { lat: 63.85, lon: -148.95 };

describe('waiting for the ground under a start', () => {
  beforeEach(() => vi.stubGlobal('self', {}));
  afterEach(() => vi.unstubAllGlobals());

  it('gives null at once when the elevation server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    const began = Date.now();
    expect(await createElevation().heightReady(here, 8, 2000)).toBeNull();
    expect(Date.now() - began).toBeLessThan(1500);
  });

  it('gives up after the limit when the server never answers', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => { /* never */ })));
    const began = Date.now();
    expect(await createElevation().heightReady(here, 8, 80)).toBeNull();
    expect(Date.now() - began).toBeGreaterThanOrEqual(70);
  });
});
