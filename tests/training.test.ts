import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { teaching, trainingFrom } from '../src/ui/training';

describe('VOR training aids', () => {
  it('are off unless the pilot has turned them on', () => {
    expect(trainingFrom(null)).toBe(false);
    expect(trainingFrom('0')).toBe(false);
    expect(trainingFrom('garbage')).toBe(false);
    expect(trainingFrom('1')).toBe(true);
  });

  it('start unticked, with the challenge list, the guide and the map overlay out of sight', () => {
    const page = readFileSync('index.html', 'utf8');
    expect(page).toMatch(/<input id="training" type="checkbox">/);
    expect(page).toMatch(/<select id="challenge"[^>]* hidden>/);
    expect(page).toMatch(/<label id="explainLabel" hidden/);
    expect(page).toMatch(/<div id="vorLesson" hidden>/);
    expect(page).toMatch(/<button type="button" id="toVorHelp" hidden>/);
  });

  it('give free flight and no overlay when off, whatever was chosen before', () => {
    expect(teaching(false, '3', true)).toEqual({ challenge: '', overlay: false });
    expect(teaching(false, '', false)).toEqual({ challenge: '', overlay: false });
  });

  it('let the chosen challenge and the overlay through when on', () => {
    expect(teaching(true, '3', true)).toEqual({ challenge: '3', overlay: true });
    expect(teaching(true, '', false)).toEqual({ challenge: '', overlay: false });
  });
});
