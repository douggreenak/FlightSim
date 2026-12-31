import { describe, expect, it } from 'vitest';
import { CONTACT_HEIGHT, contactDark } from '../src/aircraftShadow';
import { FOOT, remainingBoards, remainingBoardsBack } from '../src/terrain/signage';

describe('distance remaining boards', () => {
  it('shows the thousands of feet left, counting down along the roll', () => {
    const length = 9000 * FOOT;
    const boards = remainingBoards(length);
    expect(boards.map(b => b.n)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    for (const { m, n } of boards) expect(length - m).toBeCloseTo(n * 1000 * FOOT, 6);
    // Ascending along the runway.
    expect(boards.every((b, i) => i === 0 || b.m > boards[i - 1].m)).toBe(true);
  });

  it('leaves out the first 300 m and the last 150 m', () => {
    const length = 3000;
    for (const { m } of remainingBoards(length)) {
      expect(m).toBeGreaterThanOrEqual(300);
      expect(m).toBeLessThanOrEqual(length - 150);
    }
  });

  it('counts the same from the other end', () => {
    const length = 2743; // About 9,000 ft.
    const back = remainingBoardsBack(length);
    for (const { m, n } of back) expect(m).toBeCloseTo(n * 1000 * FOOT, 6);
    expect(back.length).toBe(remainingBoards(length).length);
  });

  it('puts none on a short strip', () => {
    expect(remainingBoards(600)).toEqual([]);
  });
});

describe('the contact shadow under an aircraft', () => {
  it('is darkest where a part touches the ground and gone by its reach', () => {
    expect(contactDark(0)).toBe(1);
    expect(contactDark(CONTACT_HEIGHT)).toBe(0);
    expect(contactDark(CONTACT_HEIGHT * 2)).toBe(0);
    expect(contactDark(-1)).toBe(1);
  });

  it('falls steadily with height', () => {
    let last = 2;
    for (let h = 0; h <= CONTACT_HEIGHT; h += 0.2) {
      expect(contactDark(h)).toBeLessThan(last);
      last = contactDark(h);
    }
  });

  it('still shows a nacelle half a metre up, and hardly the belly high up', () => {
    expect(contactDark(0.5)).toBeGreaterThan(0.7);
    expect(contactDark(2.6)).toBeLessThan(0.15);
  });
});

describe('the contact shadow of a big aircraft', () => {
  it('reaches higher, so an airliner belly well over two metres up still shades the ground', () => {
    expect(contactDark(2.3)).toBeLessThan(0.2);
    expect(contactDark(2.3, 5)).toBeGreaterThan(0.4);
    expect(contactDark(5, 5)).toBe(0);
  });
});
