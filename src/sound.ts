export interface Noises {
  /** Engine speed: RPM for the propeller, N1 percent for the jets. */
  rpm: number; jet: boolean; kts: number; aglFt: number; flaps: number; stalling: boolean; quiet: boolean;
}

/** Engine, propeller, wind, stall warning and touchdown, all made on the fly. */
export function createSound() {
  let audio: AudioContext | undefined;
  let parts: ReturnType<typeof build> | undefined;
  let airborne = false;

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
    return {
      out, firing, beat, whine,
      engine: voice(firing, 'lowpass', 500), prop: voice(beat, 'lowpass', 260), fan: voice(whine, 'lowpass', 6000),
      roar: voice(hiss(), 'lowpass', 400), wind: voice(hiss(), 'bandpass', 900), stall: voice(horn, 'lowpass', 1800),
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
    set(parts.stall.gain, n.stalling ? 0.09 : 0);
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
