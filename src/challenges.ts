import { angleDiff, destination, distanceNm, wrap360, type LatLon } from './nav/geo';
import { radialFrom, readVor, type Navaid, type Position } from './nav/vor';
import type { Start } from './sim/fdm';

export interface Aircraft extends Position { headingTrue: number }

export interface Challenge {
  title: string;
  brief: string;
  start: Start;
  /** Frequencies and courses set on NAV 1 and NAV 2. */
  radios: [{ freq: number; obs: number }, { freq: number; obs: number }];
  /**
   * Whether the map may be opened while the challenge is flown. It would give the answers away in most of them
   * (radials, airway numbers, the course lines), so it stays shut until the challenge is finished.
   */
  map: 'allowed' | 'hidden';
  /** The challenge needs NAV 2, so its box is opened for the pilot. */
  usesNav2?: boolean;
  /** Hide the name and frequency of NAV 1. */
  mystery?: boolean;
  /** A wind the pilot is not told: degrees true it blows from, and knots. */
  wind?: [number, number];
  /** Present when the pilot types an answer. */
  answer?: { label: string; check: (text: string, now: Aircraft) => { correct: boolean; message: string } };
  /** Called every frame for flying goals. */
  fly?: (now: Aircraft, dt: number) => { done: boolean; message: string };
}

const HOLD_SECONDS = 60;
const GROUND_FT = 439;

export function buildChallenges(navaids: Navaid[], random: () => number = Math.random, variation = 14.5): Challenge[] {
  const get = (id: string) => navaids.find(n => n.id === id && n.freq !== null && n.type.startsWith('VOR'))!;
  const fai = get('FAI'), enn = get('ENN'), big = get('BIG');
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  /** A point on a station's magnetic radial. */
  const on = (s: Navaid, radial: number, nm: number): LatLon => destination(s, wrap360(radial + (s.declination ?? 0)), nm);
  const inAir = (at: LatLon, magHeading: number, altFt: number): Start =>
    ({ ...at, headingTrue: wrap360(magHeading + variation), groundElevFt: GROUND_FT, altFt });
  const radio = (s: Navaid, obs = 0) => ({ freq: s.freq!, obs });

  /** Holding a course: needle within 2 degrees, right flag, heading roughly along it. */
  function track(station: Navaid, course: number, flag: 'TO' | 'FROM', beyondNm = 3) {
    let held = 0;
    return (now: Aircraft, dt: number) => {
      const r = readVor(station, now, course);
      const heading = now.headingTrue - variation;
      const good = r.flag === flag && Math.abs(r.needle) <= 0.2 && Math.abs(angleDiff(heading, course)) < 35 &&
        distanceNm(station, now) > beyondNm;
      held = good ? held + dt : 0;
      const done = held >= HOLD_SECONDS;
      return {
        done,
        message: done ? 'Well flown. You held the course for a minute.'
          : good ? `On course. Hold it for ${Math.ceil(HOLD_SECONDS - held)} s.` : 'Not established yet.',
      };
    };
  }

  const lost = pick([30, 75, 160, 215, 250, 340]);
  const mystery = pick([fai, enn, big]);
  const fix = on(fai, 263, 18.6);
  const crossing = Math.round(radialFrom(enn, fix)) % 360;
  const pad = (n: number) => String(n || 360).padStart(3, '0');
  let atFix = false;
  // Airway V444 leaves Fairbanks on the 107 radial; IMARE is the second intersection along it.
  const imare = on(fai, 106.67, 23.65);
  let joined = false, arrived = false;
  // Square across the 200 radial, from one side or the other.
  const across = wrap360(200 + variation + (random() < 0.5 ? 90 : -90));

  return [
    {
      title: '1. Which station is that?',
      map: 'hidden',
      brief: 'Flown in the Cessna. NAV 1 is tuned to a station you cannot see. Press Ident, listen to the Morse code and type the three letters.',
      start: inAir({ lat: 64.6, lon: -147.6 }, 270, 8000),
      // NAV 2 must not be tuned to the answer.
      radios: [radio(mystery), radio(mystery === fai ? enn : fai)],
      mystery: true,
      answer: {
        label: 'Station letters',
        check: text => text.trim().toUpperCase() === mystery.id
          ? { correct: true, message: `Correct, that is ${mystery.id} (${mystery.name}).` }
          : { correct: false, message: 'Not that one. Listen again.' },
      },
    },
    {
      title: '2. Which radial are you on?',
      map: 'hidden',
      brief: 'Using NAV 1 (FAI), turn the OBS until the needle centres with a FROM flag, then type the radial.',
      start: inAir(on(fai, lost, 14), wrap360(lost + 90), 5500),
      radios: [radio(fai, wrap360(lost + 120)), radio(enn)],
      answer: {
        label: 'Radial',
        check: (text, now) => {
          const radial = radialFrom(fai, now);
          const correct = text.trim() !== '' && Math.abs(angleDiff(Number(text), radial)) <= 4;
          return {
            correct,
            message: correct ? `Correct. You are on radial ${pad(Math.round(radial) % 360)}.`
              : 'Not quite. Check for a FROM flag and a centred needle.',
          };
        },
      },
    },
    {
      title: '3. Intercept and fly outbound',
      map: 'hidden',
      brief: 'Intercept the FAI 250 radial and track it away from the station for one minute.',
      start: inAir(on(fai, 225, 9), 300, 5500),
      radios: [radio(fai), radio(enn)],
      fly: track(fai, 250, 'FROM'),
    },
    {
      title: '4. Intercept and fly inbound',
      map: 'hidden',
      brief: 'Intercept course 230 TO Nenana (ENN) and track it toward the station for one minute.',
      start: inAir(on(enn, 70, 28), 200, 5500),
      radios: [radio(enn), radio(fai)],
      fly: track(enn, 230, 'TO'),
    },
    {
      title: '5. Find the fix',
      map: 'hidden',
      usesNav2: true,
      brief: `Fly to where the FAI ${pad(263)} radial crosses the ENN ${pad(crossing)} radial.`,
      start: inAir({ lat: 64.66, lon: -147.75 }, 320, 5500),
      radios: [radio(fai, 263), radio(enn, crossing)],
      fly: now => {
        atFix ||= distanceNm(now, fix) <= 1;
        return { done: atFix, message: atFix ? 'You found the fix.' : 'Watch both needles.' };
      },
    },
    {
      title: '6. Hold it in a crosswind',
      map: 'hidden',
      brief: 'Track the FAI 200 radial away from the station for one minute. There is a stiff wind you have not been told about: find the heading that stops the needle sliding.',
      start: inAir(on(fai, 200, 6), 200, 5500),
      radios: [radio(fai, 200), radio(enn)],
      wind: [Math.round(across / 10) * 10 % 360, 22],
      fly: track(fai, 200, 'FROM', 10),
    },
    {
      title: '7. Fly the airway',
      map: 'allowed',
      brief: 'Follow airway V444 from Fairbanks out to IMARE, its second triangle to the south-east. Use the map (M) to see which radial it runs along, set that on NAV 1, join it near the station and stay within half a scale of it all the way.',
      start: inAir(on(fai, 250, 7), 70, 5500),
      radios: [radio(fai), radio(enn)],
      fly: now => {
        const r = readVor(fai, now, 107);
        const onIt = r.flag === 'FROM' && Math.abs(r.needle) <= 0.5;
        // It has to be followed from near the start, not reached across country.
        joined = onIt && (joined || distanceNm(fai, now) <= 12);
        arrived ||= joined && distanceNm(now, imare) <= 1.5;
        return {
          done: arrived,
          message: arrived ? 'That is IMARE. You flew the airway.'
            : joined ? `On V444, ${distanceNm(now, imare).toFixed(0)} miles to IMARE.`
            : 'Not on the airway yet. Join it within 12 miles of Fairbanks.',
        };
      },
    },
  ];
}
