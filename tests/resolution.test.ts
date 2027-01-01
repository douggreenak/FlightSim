import { describe, expect, it } from 'vitest';
import { canRise, comfortFpsFor, estimateRefresh, floorFor, LEAST, LEAST_FAST, LEAST_SHARP, lessScale, moreScale, shedFpsFor } from '../src/resolution';

describe('resolution policy', () => {
  it('has a high floor when the picture is kept sharp, and the old one only on Low', () => {
    expect(floorFor('normal', true)).toBe(LEAST_SHARP);
    expect(floorFor('high', false)).toBe(LEAST_FAST);
    expect(floorFor('low', true)).toBe(LEAST);
    expect(LEAST_SHARP).toBeGreaterThanOrEqual(0.8);
  });
  it('steps down to the floor and back to 1 and no further', () => {
    let s = 1;
    for (let i = 0; i < 20; i++) s = lessScale(s, LEAST_SHARP);
    expect(s).toBe(LEAST_SHARP);
    for (let i = 0; i < 20; i++) s = moreScale(s);
    expect(s).toBe(1);
  });
  it('measures the refresh rate from animation-frame gaps', () => {
    const at = (ms: number, n = 200) => Array.from({ length: n }, (_, i) => ms + (i % 5) * 0.1);
    expect(estimateRefresh(at(16.7))).toBe(60);
    expect(estimateRefresh(at(6.94))).toBe(144);
    expect(estimateRefresh(at(8.3))).toBe(120);
    expect(estimateRefresh(at(33.3))).toBe(30);
    expect(estimateRefresh(at(16.7, 20))).toBeNull();
  });
  it('is not fooled by a few long hitches or a hidden tab', () => {
    const gaps = [...Array.from({ length: 200 }, () => 16.7), 400, 5000, 250, 90, 2000];
    expect(estimateRefresh(gaps)).toBe(60);
  });
  it('scales the thresholds with the display: 24 and 55 on a 60 Hz screen', () => {
    expect(shedFpsFor(60)).toBe(24);
    expect(shedFpsFor(144)).toBe(36);
    expect(comfortFpsFor(60)).toBe(55);
    expect(comfortFpsFor(30)).toBe(25);
  });
  it('takes a step back when the result would stay playable, even well under the refresh rate', () => {
    expect(canRise(60, 0.8, 0, 60)).toBe(true);
    expect(canRise(40, 0.8, 0, 60)).toBe(true);
    expect(canRise(28, 0.8, 0, 60)).toBe(false);
    expect(canRise(60, 1, 0, 60)).toBe(false);
    expect(canRise(35, 1, 2, 60)).toBe(true);
  });
});
