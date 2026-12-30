import { morseTones } from '../nav/morse';

const UNIT = 0.1, REPEAT = 8;

/** Keys a station's Morse identifier at 1020 Hz, repeating while it is selected. */
export function createIdent() {
  let audio: AudioContext | undefined, gain: GainNode | undefined, playing = '', next = 0;

  return function update(ident: string) {
    if (ident !== playing) {
      playing = ident;
      gain?.disconnect();
      gain = undefined;
      next = 0;
    }
    if (!ident) return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    if (audio.currentTime < next) return;
    if (!gain) {
      gain = audio.createGain();
      gain.gain.value = 0;
      const tone = audio.createOscillator();
      tone.frequency.value = 1020;
      tone.connect(gain).connect(audio.destination);
      tone.start();
    }
    const start = audio.currentTime + 0.1;
    for (const [at, length] of morseTones(ident)) {
      gain.gain.setTargetAtTime(0.12, start + at * UNIT, 0.005);
      gain.gain.setTargetAtTime(0, start + (at + length) * UNIT, 0.005);
    }
    next = start + REPEAT;
  };
}
