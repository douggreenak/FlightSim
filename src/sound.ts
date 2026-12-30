export interface Noises {
  /** Engine speed: RPM for the propeller, N1 percent for the jets. */
  rpm: number; jet: boolean; kts: number; aglFt: number; flaps: number; stalling: boolean; quiet: boolean;
  /** Gear position, 0 up to 1 down, and whether the wheels are on the ground. */
  gear: number; onGround: boolean;
}

/** How loud the wheels are: louder with speed, silent in the air or stopped. */
export const rumble = (onGround: boolean, kts: number) => (onGround ? Math.min(1, Math.max(0, kts - 2) / 60) : 0);

/** Engine, propeller, wind, wheels, flap and gear motors, stall warning and touchdown, all made on the fly. */
export function createSound() {
  let audio: AudioContext | undefined;
  let parts: ReturnType<typeof build> | undefined;
  let airborne = false;
  let before = { flaps: 0, gear: 1, flapsUntil: 0, gearUntil: 0, seen: false };

  function build(ctx: AudioContext) {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(ctx.destination);
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0, last = 0; i < data.length; i++) data[i] = last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.02;
    /** A source through a filter and its own volume. */
    function voice(source: AudioScheduledSourceNode, type: BiquadFilterType, frequency: number) {
      const filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      filter.type = type;
      filter.frequency.value = frequency;
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(out);
      source.start();
      return { filter, gain: gain.gain };
    }
    const hiss = () => Object.assign(ctx.createBufferSource(), { buffer: noise, loop: true });
    const tone = (type: OscillatorType) => Object.assign(ctx.createOscillator(), { type });
    const firing = tone('sawtooth'), beat = tone('square'), whine = tone('sine'), horn = tone('square');
    horn.frequency.value = 620;
    const flapMotor = tone('sawtooth'), gearPump = tone('sawtooth'), rattle = tone('square');
    flapMotor.frequency.value = 190;
    gearPump.frequency.value = 118;
    // The stick shaker: a hard rattle, chopped twenty times a second.
    rattle.frequency.value = 62;
    const chop = tone('square'), depth = ctx.createGain(), shaken = ctx.createGain();
    chop.frequency.value = 21;
    depth.gain.value = 0.5;
    shaken.gain.value = 0.5;
    chop.connect(depth).connect(shaken.gain);
    rattle.connect(shaken);
    chop.start();
    rattle.start();
    const shaker = ctx.createGain();
    shaker.gain.value = 0;
    shaken.connect(shaker).connect(out);
    return {
      out, firing, beat, whine,
      engine: voice(firing, 'lowpass', 500), prop: voice(beat, 'lowpass', 260), fan: voice(whine, 'lowpass', 6000),
      roar: voice(hiss(), 'lowpass', 400), wind: voice(hiss(), 'bandpass', 900), stall: voice(horn, 'lowpass', 1800),
      wheels: voice(hiss(), 'lowpass', 120), flapMotor: voice(flapMotor, 'bandpass', 800), gearPump: voice(gearPump, 'bandpass', 500),
      shaker: shaker.gain,
      thump(strength: number) {
        const source = Object.assign(ctx.createBufferSource(), { buffer: noise });
        const { filter, gain } = voice(source, 'lowpass', 180);
        filter.Q.value = 2;
        gain.setValueAtTime(strength, ctx.currentTime);
        gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
        source.stop(ctx.currentTime + 0.45);
      },
    };
  }

  // Browsers only start sound after the player has done something.
  const wake = () => {
    if (!audio) parts = build((audio = new AudioContext()));
    else if (audio.state === 'suspended') void audio.resume();
  };
  addEventListener('keydown', wake);
  addEventListener('pointerdown', wake);

  return function update(n: Noises) {
    if (!audio || !parts) return;
    const set = (param: AudioParam, value: number) => param.setTargetAtTime(value, audio!.currentTime, 0.08);
    set(parts.out.gain, n.quiet ? 0 : 0.5);
    const power = n.jet ? n.rpm / 100 : n.rpm / 2700;
    // Four cylinders fire twice a turn; a two-blade propeller beats at the same rate.
    set(parts.firing.frequency, Math.max(8, n.rpm / 30));
    set(parts.beat.frequency, Math.max(8, n.rpm / 30) * 0.5);
    set(parts.engine.filter.frequency, 200 + power * 700);
    set(parts.engine.gain, n.jet ? 0 : 0.08 + power * 0.14);
    set(parts.prop.gain, n.jet ? 0 : power * 0.12);
    set(parts.whine.frequency, 300 + power * 2600);
    set(parts.fan.gain, n.jet ? 0.004 + power * power * 0.025 : 0);
    set(parts.roar.filter.frequency, n.jet ? 250 + power * 600 : 300);
    set(parts.roar.gain, n.jet ? 0.15 + power * 0.9 : power * 0.5);
    set(parts.wind.gain, Math.min(1.2, (n.kts / (n.jet ? 320 : 150)) ** 2 * (1 + n.flaps * 0.6)));
    set(parts.stall.gain, n.stalling && !n.jet ? 0.09 : 0);
    set(parts.shaker, n.stalling && n.jet ? 0.16 : 0);
    const roll = rumble(n.onGround, n.kts);
    // Seams and frost heaves: the rumble swells and fades as the wheels cross them.
    set(parts.wheels.gain, roll * (1.6 + Math.random() * 1.2));
    set(parts.wheels.filter.frequency, 80 + roll * 160);
    // The motors run while what they drive is moving. A jump to a new start is not movement.
    const now = audio.currentTime;
    if (before.seen) {
      if (Math.abs(n.flaps - before.flaps) > 0.0005 && Math.abs(n.flaps - before.flaps) < 0.2) before.flapsUntil = now + 0.25;
      if (Math.abs(n.gear - before.gear) > 0.0005 && Math.abs(n.gear - before.gear) < 0.2) before.gearUntil = now + 0.25;
      // The gear locks with a clunk.
      if ((n.gear > 0.999 && before.gear <= 0.999 && before.gear > 0.8) || (n.gear < 0.001 && before.gear >= 0.001 && before.gear < 0.2)) parts.thump(0.9);
    }
    before = { ...before, flaps: n.flaps, gear: n.gear, seen: true };
    set(parts.flapMotor.gain, now < before.flapsUntil ? 0.05 : 0);
    set(parts.gearPump.gain, now < before.gearUntil ? 0.09 : 0);
    // A thump on touching down, harder for a harder landing.
    if (airborne && n.aglFt < 2 && n.kts > 20) parts.thump(1.5);
    if (n.aglFt > 8) airborne = true;
    else if (n.aglFt < 2) airborne = false;
  };
}

/** Speaks a warning in the browser's own voice, where it has one. */
export function say(words: string) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel(); // A newer height matters more than the one before.
  const line = new SpeechSynthesisUtterance(words);
  line.lang = 'en-US';
  line.rate = 1.15;
  speechSynthesis.speak(line);
}
