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

/** Each marker's tone, and its keying: [on, off] seconds, repeated. */
const MARKERS = {
  OM: { hz: 400, keys: [[0.36, 0.14]] },
  MM: { hz: 1300, keys: [[0.1, 0.1], [0.3, 0.13]] },
  IM: { hz: 3000, keys: [[0.08, 0.085]] },
};

/** Whether a marker's tone and lamp are on at this moment, in seconds. */
export function markerKeyed(marker: keyof typeof MARKERS, seconds: number) {
  const { keys } = MARKERS[marker];
  let at = seconds % keys.reduce((sum, [on, off]) => sum + on + off, 0);
  for (const [on, off] of keys) {
    if (at < on) return true;
    at -= on + off;
    if (at < 0) return false;
  }
  return false;
}

/** The marker receiver's speaker. */
export function createMarker() {
  let audio: AudioContext | undefined, tone: OscillatorNode, gain: GainNode;
  return (marker: keyof typeof MARKERS | null) => {
    if (!marker && !audio) return;
    if (!audio) {
      audio = new AudioContext();
      gain = audio.createGain();
      tone = audio.createOscillator();
      gain.gain.value = 0;
      tone.connect(gain).connect(audio.destination);
      tone.start();
    }
    if (audio.state === 'suspended') void audio.resume();
    if (marker) tone.frequency.value = MARKERS[marker].hz;
    gain.gain.setTargetAtTime(marker && markerKeyed(marker, performance.now() / 1000) ? 0.1 : 0, audio.currentTime, 0.005);
  };
}
