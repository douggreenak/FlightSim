import { describe, expect, it } from 'vitest';
import { createCallouts, type Heard } from '../src/sim/callouts';

const final: Heard = { aglFt: 0, vsFpm: -700, roll: 0, gearPos: 1, onGround: false };

describe('737 callouts', () => {
  it('counts down the heights once each on a normal landing', () => {
    const voice = createCallouts(), said: string[] = [];
    for (let agl = 2700; agl >= 4; agl -= 2) {
      const word = voice.update({ ...final, aglFt: agl }, 0.1);
      if (word) said.push(word);
    }
    expect(said).toEqual(['Twenty five hundred', 'One thousand', '500', '400', '300', '200', '100', '50', '40', '30', '20', '10']);
  });
  it('stays silent about height while climbing', () => {
    const voice = createCallouts();
    for (let agl = 4; agl < 2700; agl += 20) expect(voice.update({ ...final, aglFt: agl, vsFpm: 2000 }, 0.1)).toBeNull();
  });
  it('warns of a steep descent, a steep bank and gear still up, without chattering', () => {
    const voice = createCallouts();
    expect(voice.update({ ...final, aglFt: 1200, vsFpm: -3000 }, 0.1)).toBe('Sink rate');
    expect(voice.update({ ...final, aglFt: 1190, vsFpm: -3000 }, 0.1)).toBeNull();
    voice.reset();
    expect(voice.update({ ...final, aglFt: 3000, vsFpm: 0, roll: -40 }, 0.1)).toBe('Bank angle');
    voice.reset();
    expect(voice.update({ ...final, aglFt: 450, gearPos: 0 }, 0.1)).toBe('Too low, gear');
    expect(voice.update({ ...final, aglFt: 448, gearPos: 0 }, 0.1)).toBeNull();
    expect(voice.update({ ...final, aglFt: 440, gearPos: 0 }, 5)).toBe('Too low, gear');
  });
  it('says nothing on the ground', () => {
    expect(createCallouts().update({ ...final, aglFt: 4, onGround: true, gearPos: 0, roll: 50 }, 1)).toBeNull();
  });
  it('calls approaching minimums and minimums at the decision height set on the display', () => {
    const voice = createCallouts(), said: string[] = [];
    for (let agl = 703; agl >= 103; agl -= 2) {
      const word = voice.update({ ...final, aglFt: agl }, 0.1, 250);
      if (word) said.push(word);
    }
    expect(said).toEqual(['500', '400', 'Approaching minimums', '300', 'Minimums', '200', '100']);
  });
  it('says nothing extra with no decision height, or on a go-around', () => {
    const voice = createCallouts();
    for (let agl = 703; agl >= 103; agl -= 2) expect(voice.update({ ...final, aglFt: agl }, 0.1, null)).not.toBe('Minimums');
    voice.reset();
    for (let agl = 100; agl < 700; agl += 2) expect(voice.update({ ...final, aglFt: agl, vsFpm: 1500 }, 0.1, 250)).toBeNull();
  });
});
