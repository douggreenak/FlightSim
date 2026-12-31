# Handoff

State as of 30 December 2026. Rules for working here are in [CLAUDE.md](CLAUDE.md).

## Where things stand

- `main` holds everything. There are no other branches or stashes.
- The last full CI run (commit 9116473) passed every unit and browser test and updated the website.
- Live at https://webservices.apexengineeringak.com/flightsim/. The live copy was checked by requesting its files, not by flying it.
- Last full results: 252 unit tests; about 540 browser checks over eight runners.

## What to do next

Open issues are the to-do list: `gh issue list --state open --limit 300`.

1. **Cessna left roll after take-off** (#227). It affects how true the flight model is, which the owner cares about.
2. **High-severity audit issues:** `gh issue list --label "severity: high" --state open`. Mostly the two cockpit interiors, phone layout, the 737 displays, trees and buildings, and Denali.
3. **The other audit issues** (label `audit`). They were written by an independent review of commit 95f3f0c, before many fixes, so **look first whether each still happens**. Some are probably fixed already and only need closing with a screenshot check.
4. **Airports in 3D** beyond Fairbanks (#228).
5. **Things only the owner's equipment can show:** joystick (#4), school laptop (#9), Safari, phone and sound (#230).

Questions waiting on the owner: the name of the simulator (#232).

## How it is put together

| Where | What |
|---|---|
| `src/main.ts` | Start positions, the frame loop, settings, and wiring of everything else |
| `src/scene.ts` | three.js scene; owns the terrain and scenery layers |
| `src/atmos.ts`, `skyLut.ts`, `aerial.ts`, `skyBake.ts` | Physical sky: air presets and CPU physics; Hillaire lookup tables baked on the GPU; the rewritten three.js fog chunks (aerial perspective) and the Material.onBeforeCompile hook that feeds them (import `aerial.ts` first); the high-cloud picture redrawn now and then (the northern lights are drawn by the sky dome itself) |
| `src/aircraft3d.ts` | Aircraft models, moving surfaces, cockpits, parked jets |
| `src/sim/` | JSBSim flight model, autopilot, instruments, spoilers, crashes |
| `src/nav/` | VOR, ILS, DME, ADF, GPS, airways, signal blocking; `fmc.ts` is the 737 flight management computer's route model |
| `src/terrain/` | Tiles, airports, buildings (`fai.ts` for Fairbanks), trees, water, roads |
| `src/ui/` | `panel.ts` (Cessna), `panel737.ts`, radios, map, controller setup, touch; `cdu.ts` (pages), `cduKeys.ts`, `cduDraw.ts`, `cduPanel.ts` (the 737 CDU: pages, keys, screen, pop-up keypad) |
| `public/data/` | Navigation and map data, made by the `tools/import_*.py` scripts |
| `tests/` | Unit tests (Vitest) |
| `tools/controls-list.mjs` | The browser tests; `controls.mjs` runs them |
| `tools/deploy.py`, `.github/workflows/ci.yml` | Test and publish |

## Traps already met

**Tests on GitHub runners.** They have no graphics card and run the simulator in slow motion.

- A script that presses a key, waits and reads from outside is far too coarse there. Wait on the state (`until`), or steer from inside the page on each frame, as the take-off test does.
- `SLOW=4` lengthens every `until` wait. To imitate a runner here: `CHROME_GL='--use-angle=swiftshader --enable-unsafe-swiftshader' SLOW=3 node tools/controls.mjs <group>`. `THROTTLE=8` slows the processor instead.
- Settings such as easy handling are remembered between visits. A test should set the box it needs, not press its key and hope.
- The VOR training aids (challenge list, the VOR guide in Help, the "how NAV 1 sees you" map overlay) are opt-in: the `#training` box under Weather and settings, off by default, remembered as `set-training`. `src/ui/training.ts` holds the rule and `showTraining()` in `src/main.ts` shows or hides the pieces. Nothing in the radios, needles, DME, ILS, ADF or GPS reads it. A browser test that needs challenges or the guide sets the box first (`setTraining` in `tools/controls-list.mjs`). The take-off hint and the weather broadcast are not VOR teaching and stay on.

**Graphics tiers.** `src/quality.ts` is the whole policy (tested in `tests/quality.test.ts`): `seedTier` picks Low, Medium or Normal from the device's hints (`src/ui/device.ts`: touch, cores, memory, GPU name), `afterWarmup` lowers it from a median of about 90 calm frames, `watch` runs once per steady second and drops Auto a tier when the resolution has sat at its floor for 10 s, and `slowAdvice` decides whether the frame-rate warning shows (#189). Auto is the default; any choice in the select, or `?quality=` in a link, is fixed and never changes tier. A step-down is remembered for 14 days in `quality-auto`. The ladder is `DETAIL` in `src/terrain/tiles.ts`; `lite` selects the lighter terrain shader (`#ifdef LITE` blocks in `dress()` in `src/terrain/terrain.ts`; its tiles are rebuilt when the flag flips). Multisampling is chosen when the canvas is made, so it follows the tier at start. Not done: automatic step-up, lazy-loading the cockpit models on phones, a per-frame tile-build budget, and timing on a real school laptop or phone (#9, #230).

**Scenery budgets.** Trees are not meshes per tile any more: `src/terrain/batches.ts` keeps one instanced mesh per tree kind and layer (single trees, their shadows, cones, stands of cheap trees on wide tiles) for the whole scene, rewritten only when the set of tiles in view changes (tiles are frustum-culled on the CPU first). Each tile keeps only its matrices and tints (`Stand`). What each tier may draw and keep is in `DETAIL` in `src/terrain/tiles.ts` (`trees`, `tiles`); tree shadows only reach tiles within `shadowM` metres along the ground. The debug readout (`document.body.dataset.cost`, also printed by `tools/shots.mjs`) gives draws, triangles, trees per layer, buffer slots and the milliseconds the CPU takes to submit a frame. WP-9 (trees from vegetation data) must stay inside these budgets or raise them in `DETAIL` on purpose.

**Aircraft look (cockpit materials, windscreen weather, paints).** Fonts: `public/fonts/` holds B612 and B612 Mono as WOFF2 with their SIL OFL text; `tools/fonts.mjs` writes them (no font tool needed) and `src/fonts.ts` loads them, bumping `fontEpoch()` so cached `lcd()`/`cduScreen()` text is drawn again. Cessna pictures and maps: `tools/cessna_textures.py` (ffmpeg and NumPy only, sources cached in `.cache/fg/c172p`) writes the 2048 cabin and panel, the normal maps, the light maps, the grime tile and the extra paints (`public/models/liveries.json`), and adds `normal`, `dirt` and `glow` to the material lists; `convert_models.py` calls it last, so re-converting keeps them. Both flight decks get their metal/roughness from `cessnaFinish` and `jetFinish` in `src/aircraft3d.ts`, a dim interior probe (`cabinProbe`, turned with the heading), reflective glass over every display and gauge (`glassOver`) and display glow at night. The windscreen layer is `src/windscreen.ts` (shader over each window pane; Low graphics turns it off) driven by `src/windscreenWeather.ts` (rain, snow, ice, dirt from the air); a link can hold it with `glass=rain:0.8,ice:0.3,snow:0,dirt:0.4` and choose a paint with `paint=PT-IAO`. Low graphics also skips the normal maps and grime. Not done: a Blender-baked lightmap for either deck, CC0 micro-textures for the lining, a low-poly pilot, extra 737 liveries (the Alaska retouch needs ImageMagick, and other airlines' paints are trademarks).

**Clouds, mountain shadows and glare.** `src/clouds.ts` lights each cumulus puff from a four-channel picture (lean, thickness, shape; `puffPixels()`) with forward and back scattering, a silver edge and sky-coloured shade, and every layer takes the sun's colour as seen at its own height (`cloudSunlight` in `src/sky.ts`: gold and red tops after the ground is dark). A weather choice may hold up to three layers separated by `;` (`parseClouds`); the live METAR now gives the ceiling and up to two more, each drawn as heaps or a sheet (only the main layer casts shadows on the ground). `src/terrain/sunShadow.ts` draws the terrain tiles alone (layer 3) depth-only from the sun into a near and a far square of one picture, and the terrain shader reads it (`terrainSun`): mountains shade valleys, and after sunset the Earth's shadow climbs the range (`earthShadowHeight`) so that only high ground glows (alpenglow). The sun for this is held just above the horizon (`shadowSun`). It is off on Low, under overcast, when the sun is above about 30 degrees, and on a software renderer. Trees, buildings and the aircraft dim by a CPU ray toward the sun (`sunReaches`, twice a second). `src/post.ts` (High only, not on a software renderer) draws through a half-float picture with bloom and an exposure that follows the light (bloom threshold 2.0, above sunlit white paint at about 1.3; the sun disc is drawn at 4 times its colour so that it still glows). The puff pictures are built once, lazily, and shared by all three cumulus layers; Low gets only the cheap shade-in-red version (`puffPixels(false)`), and the rich one replaces it in place if a better tier is chosen later. Not done: shadows from terrain on trees and buildings themselves (only the dimming), sun lens flare on Normal, aerial perspective from the sky LUT.

**Night sky and northern lights.** `src/sky.ts` has the astronomy (Meeus: sun to 0.01 degree, moon from the main 60 terms of the lunar theory with parallax and refraction, `skyMatrix` for the stars). The stars (`public/data/sky/stars.bin`, Hipparcos, 6 bytes each), the Milky Way (`milkyway.jpg`, from Tycho-2 star counts) and the Moon picture (`moon.jpg`, NASA LROC) are made by `tools/make_sky_data.py` (downloads cached in `.cache/sky/`; VizieR's main server was down when it was written, so it uses the `vizier.china-vo.org` mirror) and fetched only when the sun is near or below the horizon (`loadSky()` in `src/scene.ts`); Low graphics skips the Milky Way and draws one aurora arc instead of three. The aurora is `src/aurora.ts` (NOAA SWPC Kp, asked once on a dark night, `DEFAULT_KP` when offline; a link that opens paused never asks) plus the sky shader in `src/atmosphere.ts`, which follows each ray up to where it meets a thin curtain. The Weather and settings select `#aurora` sets or turns off Kp; a link takes `kp=` (any value 0 to 9, or negative for off; one with no matching step in the list gets its own "From link" entry, `linkKp` in `src/main.ts`) (and `sky=bearing,elevation` to look at the sky with the aircraft hidden). The water shader (`src/terrain/terrain.ts`, the `if (wet > 0.0)` block) reads `air.wind` (set by `scene.setWind`). Far off, the broad GGX lobe is scaled by `mix(0.35, 10.0, rough)` and broken up by a slow `flash` noise, so a 12 to 18 kt blow gives a wide, ragged sun or moon glitter patch (checked at a 2 degree sun and a full moon; the moon one needs a date with a bright moon, which the page takes from the real year, so look at it with `Date.prototype.getFullYear`/`getDate` overridden).

**Runway starts** must take their ground height from the runway's slope at that point (`src/main.ts`), or the aircraft drops and is wrecked, as happened at Delta Junction.

**Publishing.** `deploy.py` sends only files that differ from the server's `deployed.sha256`, and `index.html` last. It uses a key that can only transfer files, held as secrets in the GitHub environment `website`, which only `main` can use. The host blocks SSH for a few minutes after several quick connections. To cut off GitHub's access, remove the key ending `flightsim-github-deploy` from `authorized_keys` on the server.

Old `assets/index-*` files from uploads made by hand are still on the server. They do no harm and can be deleted.

**Town buildings.** `public/data/buildings.json` (Fairbanks, about 30k) loads at start; the other `buildings-*.json` (Anchorage to Eagle River, Mat-Su, Nenana, Delta, Healy, Talkeetna, Fort Yukon) are fetched only when the aircraft is within `nm` of their middle (`src/terrain/regions.ts`; not at all on Low graphics, which draws no buildings). All are made by `tools/import_overture.py` from the pinned Overture Maps release (DuckDB bbox queries on S3, cached in `.cache/`; needs `pip install duckdb`; the region boxes are in the script, keep them in step with `regions.ts`). Format is still `[lat, lon, w, d, angle, h]`; heights are Overture's (lidar) where known. The importer trims boxes back to the river bank using `water.json`. Roof colours: `terrain.roofAt` reads the 256 px copy of each close (z15, non-Sentinel) tile that has buildings (`src/terrain/roofs.ts`); `buildings.repaint` recolours the instances when a tile arrives. `tools/import_buildings.py` and `clip_buildings.py` are the older Overpass route.

**Fairbanks buildings.** After editing `tools/import_fai.py`, run `python3 tools/import_fai.py .cache/osm/buildings.json`. `.cache/` is not in git; the script's notes give the query that makes it again.

**University campus.** `public/data/campus.json` holds the real outlines of the University of Alaska Fairbanks buildings that are not plain rectangles, drawn by `src/terrain/campus.ts` in place of the shader boxes. Make it with `python3 tools/import_campus.py .cache/uaf.json`; the script's notes give the Overpass query. The boxes of the same buildings are left out of the town by `nearCampus`.

**Snow on buildings.** Snow is white albedo plus a small emissive lift (not lit by the low orange winter sun alone, which turned it peach). Pitched roofs, wall banks and flat roofs in `src/terrain/buildings.ts` and campus roofs in `campus.ts` all do this. To photograph cars, note that traffic keeps moving while the sim is paused.

**The 737 CDU** edits the GPS route (`createGps().set/leg`), so the map, navigation display and autopilot follow what the pages show. Changes are drafts until EXEC (`createFmc().modify/execute`). The 3D keypad's keys are `Dial`s built in `main.ts` (`cduDials`) from positions `aircraft3d.ts` computes after the model loads. Not done: SID/STAR (no procedure data), VNAV pages, holds, thrust derate effect.

## Not verified

Safari, sound by ear, a real joystick or yoke, a real touch screen, and a person flying the take-offs, landings and challenges (all have been run by scripts). The phone layout has not been looked at since its last label changes.

**Roads: gravel, tracks, service roads, parked cars.** `tools/import_roads.py highways.json service-fai.json service-anc.json` (downloads in `.cache/osm/`, queries in the script header) writes `roads.json` (motorway to residential; a road's first number is its rank, plus 16 if OSM says the surface is unpaved), `roads-more.json` (unclassified roads, rank 6, and tracks, rank 7; fetched once flying) and `roads-fai.json` / `roads-anc.json` (`{roads, lots}`: service roads, rank 8, and parking-lot rings; fetched within 25 NM of the city, see `src/terrain/regions.ts`). `scene.loadRoads(data, extra)` and `loadCity` add to one list. The ground mask's blue has two new levels (`ROAD_LEVEL.track`, `.gravel`; the shader reads bands, not exact values); lots are filled into the mask at zoom 15 and up. Parked cars (`parkedCars` in `src/terrain/parking.ts`: bays across a lot's long side, fixed per lot) are one more instanced draw in `traffic.ts`. Not done: gravel is not drawn on the moving map, untagged roads count as paved, multi-storey and street-side parking has no cars, parking relations (multipolygons) are skipped.
