/**
 * The VOR training aids are opt-in. They are the challenges, the guide to the VOR in Help and the map overlay
 * that shows how NAV 1 sees the aircraft. The radios themselves never depend on this.
 */
export interface Teaching {
  /** The challenge in force: the one chosen when the aids are on, otherwise none (free flight). */
  challenge: string;
  /** Whether the "how NAV 1 sees you" overlay is drawn on the map. */
  overlay: boolean;
}

export function teaching(on: boolean, challenge: string, overlayTicked: boolean): Teaching {
  return { challenge: on ? challenge : '', overlay: on && overlayTicked };
}

/** What is remembered between visits: only an explicit "1" turns the aids on, so the default is off. */
export const trainingFrom = (kept: string | null) => kept === '1';
