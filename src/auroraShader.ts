/**
 * The northern lights as the sky dome and the water draw them (GLSL, shared so that a lake can mirror exactly what is above it).
 *
 * The model is a few curtains, each a thin sheet of glowing air that stands along the magnetic east-west line and reaches from
 * about 100 km up to several hundred. The sheet is not flat: it is folded (big slow waves, smaller ripples) and it leans with
 * the magnetic field, so that the rays, which follow the field, all seem to converge on the magnetic zenith (a little south
 * of straight up at Fairbanks), which is the corona of a big display. For every pixel the ray from the eye is followed to
 * the height where it meets a curtain, and the glow of the air along the short stretch it spends inside the sheet is summed
 * by a closed formula:
 *   green, the 557.7 nm oxygen line: a sharp lower edge at 100 km that fades slowly upward (brightest at the edge);
 *   pink and violet, molecular nitrogen, in a thin hem below that edge, only in an active display;
 *   red, 630 nm oxygen, a faint fringe above 200 km, in a strong display;
 *   a wide faint green glow round the sheet.
 * Rays (fine vertical strips) ride along the sheet, and a pulsation that comes and goes in patches, slowly.
 *
 * The includer declares the uniforms aurora, auroraAt (x: kilometres to the main arc along magnetic north, y: magnetic
 * declination in radians, z: how far the curtains spread, 1 when quiet), skyDetail and time.
 * auroraStyle: x the lean of the field (east-west components aside, kilometres south per kilometre up), y how active
 * the display is (0 to 1), which makes it more folded, raised, pinker and redder.
 */
export const AURORA_GLSL = /* glsl */ `
  uniform vec4 auroraStyle;
  float auHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float auN(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(auHash(i), auHash(i + vec2(1, 0)), u.x), mix(auHash(i + vec2(0, 1)), auHash(i + vec2(1, 1)), u.x), u.y);
  }
  // A soft step standing in for the integral of a narrow bell.
  float auCdf(float x) { return smoothstep(-2.4, 2.4, x); }
  // The green glow added up over a stretch of height, from lo to hi kilometres: nothing under 100, a steep rise over a few
  // kilometres, then a slow fall with scale hs. (Closed form of the integral of (1 - exp(-x/4)) exp(-x/hs).)
  float auGreen(float lo, float hi, float hs) {
    float a = min(max(lo, 100.0) - 100.0, 220.0), b = min(max(hi, 100.0) - 100.0, 220.0);
    float h2 = 1.0 / (1.0 / hs + 0.25);
    return (hs * (exp(-a / hs) - exp(-b / hs)) - h2 * (exp(-a / h2) - exp(-b / h2))) / 61.0;
  }
  // The light of the northern lights along direction d (y up), before clear-sky and night are applied. pix is the
  // angle one pixel covers, in radians, so that rays finer than a pixel fade into an even glow instead of shimmering.
  vec3 auroraLight(vec3 d, float pix) {
    vec3 lights = vec3(0.0);
    if (aurora <= 0.0 || d.y < 0.012) return lights;
    float act = auroraStyle.y, tilt = auroraStyle.x;
    float k = length(d.xz) / d.y;                 // Kilometres along the ground per kilometre of height.
    float bearing = atan(d.x, -d.z) - auroraAt.y;
    vec2 along = vec2(sin(bearing), cos(bearing)); // East and north in magnetic terms.
    // The curtain leans with the field: at height h it lies tilt * (h - 100) kilometres south of where it is at 100 km.
    float den = k * along.y + tilt;
    den = (den < 0.0 ? -1.0 : 1.0) * max(abs(den), 1e-3);
    // The glow is measured along the ray, not up it: a ray low in the sky is a long way through a sheet.
    float path = min(sqrt(1.0 + k * k), 7.0);
    float amp = 1.0 + 1.6 * act;                 // How big the folds are.
    for (int i = 0; i < 7; i++) {
      if (i > 0 && skyDetail < 0.5) break;
      float j = float(i);
      float offset = (i == 0 ? 0.0 : i == 1 ? -48.0 : i == 2 ? 62.0 : 0.0) * auroraAt.z;
      // More curtains stand in a stronger display, and in a great one some stand right over the observer: the whole sky
      // is alive, and the rays all seem to come from one point, the magnetic zenith.
      float present = i == 3 ? smoothstep(1.15, 1.7, auroraAt.z) : i == 4 ? smoothstep(1.4, 2.0, auroraAt.z) : i == 5 ? smoothstep(1.7, 2.3, auroraAt.z) : i == 6 ? smoothstep(1.9, 2.5, auroraAt.z) : 1.0;
      if (present <= 0.0) continue;
      // The Low tier draws one curtain, kept in the northern sky where a person looks.
      float arc = skyDetail < 0.5 ? clamp(auroraAt.x, 70.0, 400.0) : auroraAt.x;
      float base = (i < 3 ? arc + offset : i == 3 ? 4.0 : i == 4 ? 110.0 : i == 5 ? 230.0 : -80.0) + 100.0 * tilt;
      // The folds are given along the sheet, and where the ray meets it depends on them: the height the flat sheet would be met
      // at fixes where along the sheet the folds are read (a step of the true solution, which is smooth, where the
      // full solution makes creases).
      float h = clamp(base / den, 20.0, 600.0);
      float east = h * k * along.x;
      float wall = base
        + (auN(vec2(east / 170.0 + j * 5.0 - time * 0.004, time * 0.005 + j)) - 0.5) * 30.0 * amp
        + (auN(vec2(east / 55.0 + j * 9.0 - time * 0.012, time * 0.01 + j * 2.0)) - 0.5) * (4.0 + 12.0 * act)
        + (auN(vec2(east / 17.0 + j * 13.0 - time * 0.03, time * 0.04)) - 0.5) * (0.6 + 2.2 * act);
      h = clamp(wall / den, 20.0, 600.0);
      east = h * k * along.x;
      float pixKm = pix * h * sqrt(1.0 + k * k);    // The width of one pixel at the curtain.
      // The stretch of height inside a sheet about 7 km thick.
      float h1 = (wall - 3.5) / den, h2 = (wall + 3.5) / den;
      float lo = min(h1, h2), hi = max(h1, h2);
      // How far off the glow starts, in kilometres along the ground: where the ray first is inside the sheet and above 100 km.
      float reach = clamp(lo, 100.0, 3000.0) * k;
      // The fine rays, clustered, some running higher than others.
      float w1 = 1.0 - smoothstep(0.3, 0.9, pixKm / 2.4), wf = 1.0 - smoothstep(0.3, 0.9, pixKm / 0.9);
      float r1 = auN(vec2(east / 2.4 + j * 31.0, time * 0.05 + j * 3.0));
      float r2 = auN(vec2(east / 0.9 + j * 17.0, time * 0.09));
      float rays = 0.22 + 1.15 * r1 * r1;
      rays *= 1.0 + wf * (r2 - 0.5) * 0.9;
      rays = mix(0.6, rays, w1);
      float tall = 0.65 + 0.7 * auN(vec2(east / 6.0 + j * 7.0, time * 0.03));
      float green = auGreen(lo, hi, (26.0 + 30.0 * act) * tall);
      green = green / (1.0 + 1.1 * green);
      // Above 200 km a faint red fringe, stronger and taller in a strong display.
      float mid = clamp(0.5 * (lo + hi), 100.0, 600.0), width = clamp(hi - lo, 0.0, 150.0);
      float red = (0.08 + 0.4 * act * act) * tall * width / 90.0 * smoothstep(150.0, 230.0, mid) * (1.0 - smoothstep(320.0, 520.0, mid)) * exp(-max(mid - 200.0, 0.0) / 100.0) * 0.55;
      // The hem under the lower edge: pink at about 98 km, violet at 91, thin, and brighter in an active display.
      float hemAmount = 0.04 + 0.2 * smoothstep(0.15, 0.85, act);
      float pink = hemAmount * (auCdf((hi - 98.0) / 3.2) - auCdf((lo - 98.0) / 3.2));
      float violet = hemAmount * 0.5 * (auCdf((hi - 91.0) / 4.0) - auCdf((lo - 91.0) / 4.0));
      // Sharper and brighter exactly at the lower edge.
      float edge = exp(-max(lo - 100.0, 0.0) / 7.0) * step(100.0, hi);
      // A wide faint glow round the sheet, smooth across it: the same stretch of the ray, taken wider, and only where the
      // ray passes the sheet within the height the glow lives at (so that it never floods the sky along the sheet).
      float midH = 0.5 * (lo + hi), spanH = clamp(3.0 * (hi - lo), 20.0, 120.0);
      float glow = auGreen(midH - 0.5 * spanH, midH + 0.5 * spanH, 70.0) * (0.12 + 0.35 * act) * smoothstep(60.0, 110.0, midH) * (1.0 - smoothstep(300.0, 450.0, midH))
                 * (0.5 + 0.5 * auN(vec2(east / 110.0 + j * 4.0, time * 0.004)));
      // Curtains have ends and gaps; a brighter run here, a dim run there.
      float clump = 0.3 + 0.7 * smoothstep(0.2, 0.65, auN(vec2(east / 200.0 - time * 0.003, j * 3.0 + 1.0)));
      // Pulsing patches, slow: some parts of the sky breathe over eight seconds or so, more in a quiet display.
      float breathing = smoothstep(0.45, 0.7, auN(vec2(east / 45.0 + j * 5.0, time * 0.01)));
      float pulse = 1.0 - breathing * (0.55 - 0.3 * act) * (0.5 + 0.5 * sin(time * 0.75 + 6.28 * auN(vec2(east / 70.0, j))));
      // Brightness falls off over some hundreds of kilometres, and is gone at the edge of what a sheet can be seen through.
      float far = (1.0 - smoothstep(700.0, 1100.0, reach)) * (1.0 - smoothstep(300.0, 450.0, h));
      vec3 hue = green * vec3(0.05, 0.95, 0.34) * (1.0 + 0.5 * edge) + red * vec3(0.75, 0.06, 0.15)
               + pink * vec3(0.85, 0.17, 0.5) + violet * vec3(0.4, 0.22, 0.95);
      lights += (hue * rays * pulse * clump + vec3(0.04, 0.9, 0.36) * glow * clump) * path * far * present * (1.0 - 0.13 * j) * 1.43;
    }
    // Quieter on a bright night, but never lost: the moon and the Milky Way are far fainter than a curtain.
    // Several curtains in line with each other add up; a soft knee keeps a storm from burning out to one flat green.
    float peak = max(lights.g, max(lights.r, lights.b)) * aurora;
    lights *= aurora / (1.0 + 0.55 * peak);
    return lights * smoothstep(0.015, 0.05, d.y) * 1.5;
  }
`;
