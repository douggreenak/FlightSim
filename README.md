# FlightSim

A free, open-source flight simulator that runs in the web browser. It is made for learning VOR navigation and flying in a relaxed way, over interior Alaska: a Cessna 172 and a Boeing 737 MAX 8 in Alaska Airlines paint, real aerial imagery and elevation, Fairbanks, Anchorage and the fields and mountains around them. It has no name yet.

**Status:** ready to try, at https://webservices.apexengineeringak.com/flightsim/. **Desktop only:** it is made for a computer with a keyboard, a mouse and optionally a joystick. There is no phone or tablet version. Some touch code (an on-screen stick and buttons) is still in the source and still tested, but it is not supported and nobody looks at how it lays out. Not yet tried in Safari, with a real joystick, or on a school laptop. It is for learning and fun, not for real-world navigation.

To work on it, start with [CLAUDE.md](CLAUDE.md) (the rules), [HANDOFF.md](HANDOFF.md) (where things stand, how it is built) and [ROADMAP.md](ROADMAP.md) (what is left, and how far it is from a commercial simulator).

## Screenshots

The hero screenshots are not kept in the repository. They are made by the media pipeline (`npm run media`, see [tools/media/README.md](tools/media/README.md)) and published as assets of a GitHub release with `tools/media/publish.sh`. Links: _to be added once a release exists_ (screenshots), _to be added_ (films; the films have not been rendered yet).

## What it does

**Aircraft and flying**

- **Cessna 172 and Boeing 737 MAX 8**, flown by JSBSim running in the browser. The flight models are tuned until test flights match published figures for the 172P and the MAX 8 (climb, cruise, stall, glide, take-off, landing roll, fuel; `tests/performance.test.ts` and `tests/landingRoll.test.ts` fly them). The 737 is JSBSim's generic 737 adjusted to MAX 8 size, weight and thrust, so treat its handling as a likeness.
- **Crashes are forgiving.** Only clearly destructive events count (a very hard touchdown, a dive into the ground, a cartwheel, a fast landing on water), and after one you can **keep flying** from the same spot (the aircraft is put level and at rest) or restart there; a setting under Weather and settings turns that off.
- **Turbulence** is a Dryden gust model scaled by airspeed and terrain; **easy handling** (off unless you turn it on) holds your heading when you let go of the keys.
- **Places to start:** Fairbanks runway 02L, Eielson, Nenana, Delta Junction, Fort Yukon and Bettles (each with its own VOR tuned), Anchorage (runways 07R and 15, gate B-5, with the TED VOR), ILS approaches eight miles out, in the air, and a sightseeing start off Denali.
- **Views:** cockpit, a flat instrument panel, a chase camera you can swing right round, and a fly-by camera; **V** cycles them. Close outside, you can see the flight deck through the windows.
- **Landing report, replay** (Y: the last five minutes from outside), **live weather** from the Fairbanks report (US National Weather Service, no account), and two Cessnas that fly touch-and-go circuits at Fairbanks.

**Navigation (the reason the project exists)**

- Two VOR/ILS receivers with standby frequencies, DME, ADF, Morse identifiers, HSI and RMI, and a GPS with direct-to and typed routes. Mountains block signals, as in real interior Alaska. VORs, beacons and ILS antennas stand where the FAA surveyed them. Radials follow each station's published alignment. Localizer and glide slope come from FAA data, including both Fairbanks ILS approaches; back courses are not modelled.
- **VOR training is opt-in.** The teaching aids (seven VOR challenges, a short VOR guide with a diagram under Help, and a map overlay showing your radial and where TO and FROM lie) are **off to start with**. Tick **VOR training aids** under **Weather and settings** (remembered between visits) to get them. The radios work exactly the same with the aids on or off.
- The moving map lies over shaded relief made from the sim's own elevation tiles, with water, roads by rank, town names, airways and stations; **Big map** makes it larger and adds contours and spot heights. The radios column starts folded to a row of tabs (AP, NAV 1, NAV 2, ADF, GPS) so it never covers the cockpit's own radios; **Radios** (or H) puts it away.

**The 737 flight deck**

- A primary flight display, a navigation display (moving map or centred VOR rose, with TFC, TERR, WPT, ARPT and STA switches; terrain shown by clearance with the summits named; Q looks at the flight and navigation displays), an engine display with a second page for the systems, a working **CDU** (route, legs, performance, take-off and approach reference, DEP ARR, PROG, NAV RAD; changes wait on EXEC), and an autopilot that holds heading, altitude and speed, follows a VOR course or the GPS, and flies an ILS (**APP**). The Cessna's autopilot is the same less the speed, as on its KAP 140.
- **Autobrake** (key **U**: off, 1, 2, 3, max, RTO), ground spoilers, reversers (J) and real brake friction: about 800 m (2,600 ft) from touchdown at 67 tonnes with the brakes hard on, 1,400 to 1,900 m on autobrake 3 or 2, and farther on a wet, snowy or icy runway.
- **Systems:** electrics, APU, engine start, fuel, hydraulics and air as small state machines beside JSBSim (`src/sim/systems737.ts`). The default is ready to fly; **cold and dark** is a setting or `cold=1`. A Systems pad has every switch for a start and an **Autostart**. Hydraulics and bleed air are shown, not flown.
- The displays are drawn by `src/ui/panel737.ts` in the manner of FlightGear's 737 displays (credited in [CREDITS.txt](public/models/CREDITS.txt); no code copied). The CDU's page layout and key set follow the 737-800 CDU of [FlightGear](https://github.com/zakalawe/737-800) (GPL-2.0, Michael Soitanen and contributors); the code here is a new TypeScript implementation. Not there: SID and STAR procedures, VNAV speeds and schedules, holds, thrust derate.
- Night lighting of the deck with a slider, and the Cessna has cabin lamps with a switch.

**The world**

- **Scenery:** real terrain and satellite imagery, with rivers, lakes and the sea, spruce and birch in clumps with undergrowth near the aircraft and a canopy of cheap crowns out to about 7 km, town buildings with roofs, facades and lit windows, roads with lanes, lamps and traffic, bridges, the railroad and the pipeline, the University campus, and at Fairbanks and Anchorage jet bridges, gates and jets at the gates. Fields have hangars and fuel stands from OpenStreetMap; Eielson and the small strips have less.
- **Airports:** runways with worn paint, edge, threshold, centreline, touchdown-zone and approach lights (ALSF-2, MALSR and the rest as the FAA lists them), PAPI, REIL, signs, hold-short lines, taxiways with fillets, aprons, windsocks and parked aircraft.
- **Sky:** a physically based sky (Rayleigh and Mie scattering and ozone with multiple scattering, after Hillaire 2020) baked on the graphics card, so sunsets, the June midnight glow and the low winter sun get their colours from the air, and distant ground fades through the same table. **Haze, wildfire smoke, ice fog and temperature inversions** follow the visibility and the Air box.
- **Night:** about 8,800 real stars, a Milky Way modelled with dust lanes, the Moon in its right phase and place, and **northern lights** that follow NOAA's live Kp index (or a choice in the settings), mirrored in open water and visible from the cockpit on every graphics tier.
- **Weather:** lit cumulus and billowing overcast decks, up to three layers from the live report, murk inside cloud, rain and snow streaming past, frost and drops on the windscreen, wet and icy runways with mirrored lights, lamp streaks and glitter, and contrails at the right temperature.
- **Seasons:** snow from November to March, gold birch and tundra in September, and a seasonal snow line on the Alaska Range (bare rock, moraine, meltwater and green valleys in July; snow to the valleys in March). Mountains shade valleys from the sun and keep an alpenglow after sunset.
- **Water:** wind sets how rough lakes and rivers are, with a sun and moon glitter path, Fresnel reflection of the sky and smooth shores.

**Graphics and hardware**

- **Tiers: Low, Medium, Normal, High.** **Auto** is the default and **detects the hardware**: it reads the chip's name (NVIDIA, AMD, Apple, Intel Arc, Iris Xe, older Intel, software drawing), the screen size and pixel ratio, cores, memory, texture limits and whether a half-float picture can be drawn, turns that into a starting tier and the richest tier it may try, then measures real frames, climbs when they are comfortable (a newly won tier is on trial for 40 seconds and given back at once if it stays under about 40 fps for five seconds) and steps down when they are not. The Auto entry under **Weather and settings** says what it chose and why, for example `Auto: High (NVIDIA GeForce RTX 3060, 1440p, 144 fps)`. Choosing a tier yourself is respected and remembered.
- **Sharp by default.** The picture follows your screen's pixel ratio (up to 1.25 on Medium, 1.5 on Normal, 2 on High), so it is not blurred by the browser on a scaled display. When frames are slow the simulator sheds shadow size, tree count and the glow pass first, then resolution, and by default never below 80 percent of the screen's sharpness (**Keep the picture sharp**; the frame rate drops instead). A slow picture shows an amber bar with Auto and Low buttons.
- **Graphics card line and tip.** A web page cannot choose a card or use two together; the browser picks. The simulator asks every graphics context for the high-performance card, and under Weather and settings the line `Graphics card: NAME (high-performance)` names the chip the picture really uses, the one Auto scores. If that looks like an integrated chip on a machine that may have a second card, a short tip gives the steps for Windows, macOS and Linux; it can be closed for good and **Wrong card?** reopens it.
- Heavy scenery building (each tile's ground, shore distance, tree places, start-up pictures) runs in a few Web Workers, so the page has more time for drawing and the flight model. `workers=0` in a link turns that off.

## Run it

```bash
npm install
npm run dev     # then open the address it prints
npm test        # unit tests
npm run build   # type check and build into dist/
```

The browser tests (`node tools/controls.mjs`) and screenshots (`node tools/shots.mjs list.json out/`) need Chrome or Chromium; CI runs the whole browser suite on every push (see [CLAUDE.md](CLAUDE.md)).

### Put it on a web server

The project's own website updates itself: a push to `main` that passes every test is uploaded by CI. To host a copy elsewhere, the simulator is only static files (no server code, database or Vercel):

1. `npm run build`
2. Upload **everything inside** `dist/` to `public_html/`, or to a folder such as `public_html/flightsim/`, with cPanel File Manager or FTP.
3. `dist/.htaccess` is a hidden file and must be uploaded too. In File Manager, turn on **Show Hidden Files**.
4. Open the site with `https://`. Browsers only allow joysticks on secure pages.

This assumes Linux (cPanel) hosting. Windows hosting ignores `.htaccess` and needs a `web.config` instead.

## Controls

Arrows pitch and roll, Z/X rudder (on the ground it also steers the nose wheel: fully at taxi speed, fading to a small help on the take-off and landing roll, and nothing in the air), R/F throttle, 9/0 mixture, I/K trim nose down/up, [ ] flaps, Space brakes, U autobrake (737), G gear, N speedbrake and J reverse thrust (737), P pause, Y replay, V view, M map, H or ? the controls sheet (every key, in groups, beside the view; any key closes it), drag to look around, C look ahead, L easy handling, , and . for OBS 1, ; and ' for OBS 2 (Shift for 10 degrees). Scroll the mouse over a cockpit dial to turn it, and click the radio and autopilot windows. The controls on screen are small and translucent and fade away after a few quiet seconds; moving the mouse brings them back. A corner read-out shows the stick, rudder and power. Joysticks, yokes, pedals and gamepads are set up under **Controller**: move or press the thing you want for each job (pedals with toe brakes can brake each wheel on its own). The 737's rudder pedals lose authority as speed rises, as the real ratio changer does. On a slow computer Auto looks after itself, or choose **Low graphics**.

## URL parameters

A link can open the simulator at a chosen place and time, for sharing and for screenshots. They are read by `src/ui/link.ts` (and the few noted below); a typo is ignored. Example: `?aircraft=b738max&lat=64.81&lon=-147.86&alt=2500&hdg=20&month=1&hour=13&clouds=2&view=outside`.

| Parameter | Meaning |
|---|---|
| `lat`, `lon`, `hdg` | Start position and true heading. With `alt` (feet) the start is in the air; leave `alt` out, or give it at the field's `elev` (feet), to start on the ground. `approach` starts on an approach. |
| `aircraft` | `c172` or `b738max` |
| `month`, `hour`, `minute`, `date` | Season and time of day; `date=YYYY-MM-DD` fixes the calendar day (moon phase and haze pattern follow it). |
| `clouds`, `vis`, `air`, `kp` | Cloud choice (0 to 7, the list in Weather and settings), visibility in miles (goes to the nearest choice), air (`smoke`, `fog`, `inversion`), aurora Kp (0 to 9; negative for off) |
| `view` | `cockpit`, `panel`, `outside` or `flyby` |
| `quality` | `low`, `medium`, `normal` or `high`: a fixed tier instead of Auto |
| `paused`, `bare`, `ui` | Open paused; hide the on-screen controls; `ui=show`, `idle` or `hide` |
| `cold` | 737 cold and dark (`cold=1`), or part way (`cold=battery`, `cold=apu`) |
| `fov`, `zoom`, `lens`, `yaw`, `pitch`, `aim`, `sky` | Camera: field of view across a 16:9 screen; outside-view distance and lens; look direction; `sky=bearing,elevation` looks at the sky with the aircraft hidden |
| `moon`, `wet`, `ice`, `glass`, `pose`, `paint`, `eicas` | Things to look at: `moon=phase,azimuth,elevation`; a wet or icy runway; windscreen weather (`glass=rain:0.8,ice:0.3`); held moving parts (`pose=flaps:1`); a Cessna paint (`paint=PT-IAO`); the 737 systems page |
| `radios=all`, `probe`, `crashinfo`, `workers`, `loading`, `loadingdemo`, `fastload`, `cine` | Test and diagnostic aids: every radio at once (the browser tests use it); the drawn ground against the flight model's; the numbers behind a crash; worker threads (`workers=0` is off); hold the loading screen; skip its wait; the filming hook of the media pipeline |

## The media pipeline

`npm run media` remakes every hero screenshot (28, in `tools/media/shots.json`) and three films (`showreel`, `aircraft`, `teaser`, in `tools/media/trailers/`) into `media/out/`, which git ignores, with a contact sheet `media/out/index.html`. A link with `cine=1` installs a small filming hook (`src/cine.ts`) that pauses the flight model and draws exactly the described moment, so the pictures come out the same way each time. Options (`--only shots`, `--quality draft`, `--res 4k`, and more), the camera-move library and how to edit shots and films are in [tools/media/README.md](tools/media/README.md); `tools/media/publish.sh` uploads the results as release assets. The films carry only a tagline, since the simulator has no name yet. The simulator's loading screen uses stills made by this pipeline (`public/loading/`, remade with `tools/loading-images.mjs`).

## Map data

| Data | Source | Terms |
|---|---|---|
| Roads (with their surface), parking lots, road bridges (`bridges.json`, from `tools/import_bridges.py`), rivers, lakes, taxiways and their letters, place names (`places.json`, for the map), airport hangars and terminals (`fields.json` for Anchorage, Merrill Field, Bettles, Fort Yukon, Nenana and Delta Junction, `fai.json`), the University's outlines (`campus.json`) and Troth Yeddha' Park with its footpaths (`campus-park.json`, from `tools/import_campus_park.py`), gates, jet bridges and concourse outlines (`gates.json`), control towers | [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, shipped in `public/data/` | ODbL |
| Buildings (footprints reduced to boxes, with heights; where the data has no measured height the browser guesses one from the footprint) | [Overture Maps Foundation](https://overturemaps.org/) buildings theme, release 2026-12-16.0: OpenStreetMap contributors, Microsoft Global ML Building Footprints and Esri Community Maps footprints, heights from USGS 3DEP lidar. Shipped in `public/data/buildings*.json`; those files are a derived database offered under the same licence | ODbL (Esri Community Maps: CC BY 4.0) |
| Runway surfaces and edge lights | [OurAirports](https://ourairports.com/data/), by `tools/import_surfaces.py` | Public domain |
| Which runway ends have approach lights (ALSF-2, ALSF-1, MALSR, MALSF), PAPI (side and angle), REIL, touchdown zone and centreline lamps | Hand-entered in `src/terrain/lighting.ts` from the FAA's published airport data (Airport/Facility Directory entries, as listed on airnav.com) for Fairbanks, Anchorage, Merrill, Eielson, Elmendorf and Ladd. Lamp colours, spacing and patterns follow FAA AC 150/5340-30 and AIM 2-1 | US government data, public domain; no data file is shipped |
| Elevation | AWS Terrain Tiles (Mapzen) | [Attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| Close imagery | USGS The National Map | Public domain per USGS. Its notes mention a license limit on downloading a 10 m Alaska product, worth confirming before wide release |
| Distant imagery | [Sentinel-2 cloudless 2016](https://s2maps.eu) by EOX | CC BY 4.0 |
| Forest type and height (ground colour, treeline, bogs, floodplains), shipped in `public/data/veg/` | [NLCD 2016 Alaska land cover](https://www.mrlc.gov/data) (USGS) with the [Meta and World Resources Institute Canopy Height Maps v2](https://registry.opendata.aws/dataforgood-fb-forests/) (imagery: Vantor/Maxar), made by `tools/import_vegetation.py` | NLCD public domain; canopy height CC BY 4.0 |
| Stars | Hipparcos Catalogue (ESA 1997), brighter than magnitude 6.5, read through [VizieR](https://vizier.cds.unistra.fr/) (CDS), packed by `tools/make_sky_data.py` into `public/data/sky/stars.bin` (53 KB) | ESA data, free to use with the citation |
| Milky Way | A model of the Galaxy (disc, bulge, star clouds and dust lanes at their published galactic coordinates), drawn by `tools/make_sky_data.py` into `public/data/sky/milkyway.jpg` (about 60 KB); nothing is copied from a survey or photograph | Made here, no external data |
| Moon | LROC Wide Angle Camera colour mosaic, NASA/GSFC/ASU, from the NASA Scientific Visualization Studio CGI Moon Kit (svs.gsfc.nasa.gov/4720), reduced to `public/data/sky/moon.jpg` (77 KB) | NASA media, free to reuse with credit |
| Northern lights strength | Planetary Kp index, [NOAA Space Weather Prediction Center](https://www.swpc.noaa.gov/), fetched by the player's browser at run time | US government work, public domain |

The sky's air needs no data files: its scattering coefficients are the published values for Earth's atmosphere (Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique", 2020, the method as described in the paper; the code is original, and no third-party sky library is used).

Deliberately not used: HYG (CC BY-SA) and Gaia-derived sky maps (CC BY-SA IGO), which do not fit a GPL project cleanly. To rebuild the sky files run `python3 tools/make_sky_data.py` (numpy and ffmpeg; downloads are kept in `.cache/sky/`, a few tens of megabytes, and made once).

Tiles load from those servers straight to the player's browser, not through your web host. The browser keeps them, so each is downloaded once. A new area is several megabytes.

## Updating navigation data

Download the current CSV set from the [FAA NASR subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/), then run `python3 tools/import_nasr.py <zip>`.

Buildings are rebuilt with `tools/import_overture.py` (DuckDB reads only the bounding boxes it needs from the pinned Overture release on S3 and keeps each in `.cache/`; it needs `pip install duckdb`; the older `tools/import_buildings.py` makes the same file from an Overpass download). Place names for the map are made by `tools/import_places.py` (query in its header, download in `.cache/osm/`). Water and roads are refreshed with `tools/import_water.py`, `tools/import_aeroway.py` (then `tools/import_taxiway_names.py` for the taxiway letters), `tools/import_roads.py`, `tools/import_fai.py`, `tools/import_gates.py` (gates, jet bridges and Anchorage's terminal outlines, `gates.json`) and `tools/import_fields.py` (Anchorage, Merrill Field, Bettles and Fort Yukon airport buildings; the Overpass queries are in the scripts and `tools/fetch_osm.py` keeps each download in `.cache/osm/` and never fetches it twice). Trees are placed where the satellite picture shows forest.

Forest type and height: `python3 tools/import_vegetation.py` (needs `numpy` and `rasterio`) reads the NLCD 2016 Alaska land cover (a 409 MB zip, fetched once into `.cache/veg/`) and the 4096-pixel overview of each Meta/WRI canopy height tile (about 32 m a pixel, by range requests, never the 200 to 400 MB files), and writes one small PNG for each 1 by 2 degrees (1024 x 1024 cells of about 100 m, one byte a cell: group, and height in 3 m steps) to `public/data/veg/v1/` with an `index.json`. About 6 MB in all, fetched a block at a time as the aircraft nears it and kept by the browser. The ground shader reads them for the colour and crowns of spruce, bog spruce, birch, floodplain poplar, shrub and tundra, and for where the trees stop; it works on Low graphics too, since it needs no tree geometry. Where a block is missing the shader falls back on the picture's darkness. Species are inferred from NLCD's classes and the canopy height, not measured, and LANDFIRE is not used.

It is for learning and fun, not for real-world navigation.

## Aircraft models and other pictures

The aircraft in `public/models/` are converted from FlightGear add-ons with `tools/convert_models.py`, which needs ImageMagick, NumPy and the URW Nimbus Sans font (the `fonts-urw-base35` package). FlightGear draws one shape for the 737 MAX 8 and 9, the longer 9's; `tools/shorten.py` takes out two lengths of body to make it an 8. The Cessna's sharper pictures (2048-pixel cabin and panel, normal maps, light maps, grime, and the extra paints N35799, N73429, PT-IAO and OH-CTL) come from the same c172p repository through `tools/cessna_textures.py`, which needs only ffmpeg and NumPy (the sources are cached under `.cache/fg/`). The Cessna's cabin cloth, carpet, vinyl and headliner pictures (and their normal maps) are drawn by `tools/cabin_textures.py` from noise and weave patterns, with only ffmpeg and NumPy; they are this project's own work and need no attribution. The cockpit fonts are [B612 and B612 Mono](https://github.com/polarsys/b612) (SIL Open Font License 1.1; `public/fonts/OFL.txt` and `CREDITS.txt`), packed as WOFF2 by `tools/fonts.mjs`. See [CREDITS.txt](public/models/CREDITS.txt). To look at a change, `npm run build && node tools/shots.mjs <list.json> <folder>` takes screenshots in headless Chromium.

Ground colour: the far ground is Sentinel-2 and the near ground USGS, which are not the same colour. `python3 tools/imagery_match.py` (needs `numpy`, `ffmpeg` and `curl`) downloads 36 pairs of zoom-12 tiles of the same ground from both servers (each once, cached in `.cache/match/`), matches the histogram of their brightness and prints the numbers (`CURVE_KNOTS`, `DEFAULT_TINT`) that go into `src/terrain/match.ts`; nothing but those numbers is kept. The ground shader adds grass blades, pebbles, moss and snow ripples by land cover close to the aircraft (small seamless patterns made from seeded noise when the page starts, `src/terrain/landDetail.ts`: no files, no download).

## License

The code is GPL-2.0-or-later. The aircraft models are GPL version 2, so **the simulator as a whole, models included, is distributed under GPL version 2**. Other third-party parts keep their own licenses, including JSBSim and its Cessna 172P model (`public/jsbsim/`), and the `@0x62/jsbsim-wasm` build (MIT).
