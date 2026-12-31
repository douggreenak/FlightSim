import type { Start } from '../sim/fdm';

/**
 * A link can open the simulator at a chosen place and time, for sharing and for screenshots:
 * ?lat=64.8&lon=-147.8&alt=2000&hdg=90&aircraft=b738max&month=1&hour=13&clouds=2&view=outside&paused=1
 */
export function readLink(search: string) {
  const q = new URLSearchParams(search);
  const num = (name: string) => {
    const v = q.get(name);
    return v === null || v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
  };
  const lat = num('lat'), lon = num('lon'), alt = num('alt');
  const start: Start | null = lat === null || lon === null ? null : {
    lat, lon, headingTrue: num('hdg') ?? 0, groundElevFt: num('elev') ?? 439,
    ...(alt === null ? {} : { altFt: alt }), ...(q.has('approach') ? { approach: true } : {}),
  };
  return {
    start,
    aircraft: q.get('aircraft'), month: num('month'), hour: num('hour'), clouds: num('clouds'), visibility: num('vis'), air: q.get('air'), kp: num('kp'),
    /** The 737 starts cold and dark (ground starts only): cold=1 */
    cold: q.get('cold') !== null && q.get('cold') !== '0',
    /** With cold=battery or cold=apu: the cold and dark aircraft part way through its start, to look at it. */
    coldStage: (['battery', 'apu'] as const).find(v => v === q.get('cold')) ?? null,
    /** Lights every overhead annunciator and opens the systems page of the engine display, to look at them: lamps=all, eicas=sys */
    eicas: q.get('eicas') === 'sys',
    view: (['cockpit', 'panel', 'outside', 'flyby'] as const).find(v => v === q.get('view')) ?? null, paused: q.has('paused'), bare: q.has('bare'),
    /** radios=all lays every radio out at once in the cockpit view, as before the folding bar (the browser tests rely on it). */
    allRadios: q.get('radios') === 'all',
    yaw: num('yaw'), pitch: num('pitch'), quality: q.get('quality'), paint: q.get('paint'),
    /** For close looks outside: how far off the camera is (1 is usual), how long its lens is (under 1 is longer), and the part aimed at, aim=right,up,aft in metres. */
    zoom: num('zoom'), lens: num('lens'), aim: q.get('aim')?.split(',').map(Number).filter(Number.isFinite) ?? null,
    /** Holds the windscreen's weather where asked, to look at it: glass=rain:0.8,ice:0.3,snow:0,dirt:0.4 */
    glass: Object.fromEntries((q.get('glass') ?? '').split(',').map(p => p.split(':')).filter(p => ['rain', 'snow', 'ice', 'dirt'].includes(p[0]) && Number.isFinite(Number(p[1]))).map(([k, v]) => [k, Number(v)])) as Partial<Record<'rain' | 'snow' | 'ice' | 'dirt', number>>,
    /** Looks out from the aircraft at a compass bearing and height, with the aircraft out of the picture, to look at the sky: sky=bearing,elevation in degrees. */
    sky: q.get('sky')?.split(',').map(Number).filter(Number.isFinite) ?? null,
    /** Holds moving parts where asked, to look at them: pose=flaps:1,aileron:-1 */
    pose: Object.fromEntries((q.get('pose') ?? '').split(',').map(p => p.split(':')).filter(p => Number.isFinite(Number(p[1]))).map(([k, v]) => [k, Number(v)])),
  };
}
