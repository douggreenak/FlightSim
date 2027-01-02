/**
 * What is on the windscreen, from the weather outside: rain, wet snow, ice and dirt, each 0 to 1.
 * Drops build up in rain and are blown off by speed, snow sticks near freezing, ice grows in cloud or
 * precipitation below freezing and the heater clears it slowly. The view draws what this says
 * (src/windscreen.ts); nothing here depends on the graphics.
 */
export interface Outside {
  /** Rain or snow is falling at the aircraft. */
  falling: boolean;
  /** The falling kind is snow, not rain. */
  snow: boolean;
  /** Air temperature at the aircraft, in °C. */
  tempC: number;
  /** In cloud: 0 in clear air to 1 deep in it. */
  cloud: number;
  /** Speed over the ground, knots. */
  kts: number;
  onGround: boolean;
  /** The dust and insects of the season, 0 to 1. */
  dirt: number;
}

export interface Windscreen { rain: number; snow: number; ice: number; dirt: number }

const clamp = (v: number) => Math.max(0, Math.min(1, v));

export function createWindscreenWeather() {
  const now: Windscreen = { rain: 0, snow: 0, ice: 0, dirt: 0 };
  let first = true;
  return {
    state: now,
    /** Moves the state on by `dt` seconds (long gaps count as at most a few). */
    update(dt: number, o: Outside): Windscreen {
      dt = Math.min(dt, 5);
      if (first) {
        first = false;
        // A cold night leaves a rim of frost along the edges of a parked aircraft's glass.
        if (o.onGround && o.tempC < -5) now.ice = Math.min(0.3, (-o.tempC - 5) / 60);
      }
      const blow = 1 + o.kts / 40;
      const warm = o.tempC > 1, cold = o.tempC < 0.5;
      // Drops: rain, or snow that has melted; a fine mist of them in warm cloud.
      const wet = (o.falling && (!o.snow || warm) ? 1 : 0) + (o.cloud > 0.3 && !cold ? 0.25 + 0.4 * o.cloud : 0);
      const target = clamp(wet);
      now.rain = clamp(now.rain < target ? now.rain + 0.35 * dt : now.rain - 0.025 * blow * dt);
      // Snow: sticks while it is cold, slides and blows off.
      const stick = o.falling && o.snow && !warm ? 1 : 0;
      now.snow = clamp(now.snow + (stick ? 0.18 : warm ? -0.12 : -0.03 * blow) * dt - (stick ? 0.0015 * o.kts * dt : 0));
      // Ice: grows in cloud or falling rain or snow below freezing, and the heater wears it away.
      const accrete = o.tempC < 0 && o.tempC > -25 && (o.cloud > 0.3 || o.falling) && !o.onGround ? 0.012 * (0.4 + o.cloud) : 0;
      now.ice = clamp(now.ice + (accrete ? accrete : o.tempC > 0 ? -0.04 : -0.004) * dt);
      now.dirt = clamp(o.dirt);
      return now;
    },
  };
}
