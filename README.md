# FlightSim

A free, open-source flight simulator that runs in the web browser, made for learning VOR navigation and related skills in a relaxed way. It starts in Fairbanks and interior Alaska with a Cessna 172, followed by a Boeing 737 MAX 8 in Alaska Airlines livery.

**Status:** ready to try, at https://webservices.apexengineeringak.com/flightsim/. Not yet tried in Safari, with a real joystick or on a school laptop. To work on it, start with [HANDOFF.md](HANDOFF.md).

## What is in it

- **Aircraft:** Cessna 172 and Boeing 737 MAX 8, flown by JSBSim in the browser.
- **Places to start:** the Fairbanks runways, Eielson, Nenana, Delta Junction, Fort Yukon and Bettles (each with its own VOR tuned), ILS approaches, in the air, and a sightseeing start off Denali, which keeps its snow all summer.
- **Radio navigation:** two VOR/ILS receivers with standby frequencies, DME, ADF, Morse identifiers, HSI and RMI. Mountains block signals, as they do in real interior Alaska.
- **The stations themselves:** VORs, radio beacons and the ILS localizer and glide slope antennas stand on the ground where the FAA surveyed them, so you can watch them pass underneath.
- **Approaches:** localizer and glide slope from FAA data, including both Fairbanks ILS approaches. Runway 02L has its inner marker beacon, with its lamp and tone. Back courses are not modelled.
- **737 navigation display:** a moving map (heading up, with the route, stations, airports, the course set on receiver 1 and the wind) or the centred VOR rose. Scroll or click the foot of the display in the cockpit to change the range or mode; on the flat panel, click its lower left for the mode and lower right for the range.
- **GPS:** direct-to and typed routes of FAA fixes, stations and airports. A training-style navigator, not a copy of a real unit.
- **Scenery:** real terrain and satellite imagery lit by the sun, a sky with the sun and stars, rivers, lakes and the sea that reflect or freeze, spruce and birch, buildings with measured heights where the data has them, roofs coloured from the aerial photo and lit windows at night, and cumulus or overcast cloud. Trees are off on Low graphics.
- **Sky and air:** a physically based sky (Rayleigh and Mie scattering and ozone, with multiple scattering, after Hillaire 2020) baked on the graphics card into small lookup tables, so that sunsets, the all-night glow of a June midnight and low winter sun get their colours from the air, and distant ground fades through the same table (aerial perspective) instead of a flat fog. The haze follows the visibility, and the Air box adds Alaska's own: wildfire smoke that reddens the sun, ice fog hugging the ground in hard cold, and haze trapped under a temperature inversion with a sharp top. Where a computer cannot draw to floating-point textures, and for the linear fog on Low graphics, the old gradient sky and fog remain.
- **Hands on:** scroll the mouse over a cockpit dial to turn it, and click the radio or autopilot windows.
- **Weather:** flat-based cumulus whose puffs are lit as domes, with sunlit sides, shaded cores, silver edges and blue shade, casting shadows on the ground; their tops go gold, pink and red in a low sun, after the ground has gone dark; up to three layers from the live report (a few clouds below, an overcast above); a billowing overcast seen from above, a grey ceiling from below; snow in the cold months and rain otherwise, streaming past with your speed.
- **Mountain shadows:** on Normal and High graphics the terrain shades itself from the sun, so that in the Alaskan winter the valleys lie in blue shade while the ridges are lit, and after sunset the Alaska Range, Denali first, keeps a pink and orange glow high up. Trees and buildings dim in the shade of a range. High graphics also add glare round the sun, lamps and stars and an exposure that follows the light.
- **Roads:** every street from the map is painted on the ground, black top in summer and packed snow in winter, with cars driving on the ones near you. Gravel roads and tracks are painted as gravel (pale, speckled), and parking lots are paved or gravel ground with parked cars standing in them.
- **Phones and tablets:** an on-screen stick, throttle, rudder and buttons.
- **Landmarks:** the Alaska Railroad and the Trans-Alaska Pipeline, raised on its supports where it runs above ground. A blue and gold train works the line, and freight cars stand in the yards. The Mears Memorial Bridge at Nenana and the pipeline's suspension bridge near Delta Junction cross the Tanana.
- **Effects:** tyre smoke on touchdown, snow thrown up on a winter runway, and contrails behind the 737 up high.
- **Steam plumes:** from the power plants, drifting with the wind, thickest in winter.
- **Windsocks:** by each runway, swinging and lifting with the surface wind.
- **Seasons:** snow from November to March, gold birch and tundra in September.
- **Learning the VOR (opt-in):** the teaching aids are off to start with. Tick **VOR training aids** under **Weather and settings** (remembered between visits) to get the challenge list, the short VOR guide with a diagram under Help (linked from each challenge) and the map overlay showing your radial. The radios (NAV 1/2, OBS, needles, DME, ILS, ADF, GPS) work exactly the same with the aids on or off.
- **Views:** cockpit, flat panel, a chase camera you can swing right round, and a fly-by camera; zoom with the wheel or a pinch.
- **Slower computers and phones:** graphics are on **Auto** by default. The sim picks Low, Medium or Normal from what the device reports (touch screen, processor cores, memory, graphics chip), checks it against a few seconds of measured frames, and goes one tier lighter by itself if frames stay slow after the picture has already dropped to a lower resolution. Low and Medium use a lighter ground shader (fewer texture reads, less fine noise) and keep the colour, lighting, water and snow. Choosing a tier yourself under **Weather and settings** always wins; choosing Auto again measures afresh. Multisampling (smoothed edges) is decided when the page loads, so it follows the tier the sim started on.
- **Autopilot:** the 737 holds heading, VOR course, altitude and speed and flies the ILS; the Cessna has the same less the speed, as on its KAP 140.
- **Sound:** engines, wind, stall warning and touchdown; the 737 calls its heights on landing and warns of sink rate, bank angle and gear still up. The wheels rumble on the runway, the flap and gear motors run while they move, and the 737's stall warning is a stick shaker.
- **Live weather:** one button sets the wind, visibility, cloud, snowfall, pressure and time from the latest report at Fairbanks airport (US National Weather Service; needs no account).
- **Landing report:** after each landing, how softly you touched down, how far from the centreline and how far down the runway.
- **Replay:** press Y to watch the last five minutes again from outside, with a time slider and slow or fast playback.
- **Traffic:** two other Cessnas fly touch-and-goes on the small runway at Fairbanks, landing into whatever wind you set.
- **Night:** the towns light up, with a lamp along every road from Anchorage to Fairbanks. The sky is the real one for the month and hour chosen: some 8,800 catalogued stars (Hipparcos) with their colours, turning round Polaris through the night and the year, a Milky Way made from star counts, and the Moon textured with real NASA imagery, in its right phase and place (sun and moon positions follow Meeus' algorithms, to about a hundredth of a degree). The northern lights follow NOAA's current planetary Kp index, read in the browser on a dark night (a usual Kp 3 when it cannot be reached; **Northern lights** under Weather and settings sets or turns them off): thin curtains along the magnetic east-west line that move south and brighten with Kp, and a green glow on snow.
- **Water:** the wind sets how rough lakes and rivers are (Cox and Munk wave slopes): a long narrow sun glitter path on a calm lake that widens and breaks up in a blow, Schlick Fresnel for the sky's reflection, ripples that run downwind, and a moon glitter at night.
- **Fairbanks International:** its terminal and jet bridges, hangars, parking lots and two Alaska jets at the gates.
- **Airports:** marked runways with worn touchdown zones, edge and approach lights, PAPI glide-path lights on the larger ones, plain gravel and turf strips without markings where the lists say a runway is unpaved, and taxiways (run on to the runway, with hold-short lines and runway signs), aprons, parked aircraft and windsocks where OpenStreetMap has them, and floatplanes tied up round the Fairbanks float pond while it is ice-free. The control towers at Fairbanks, Fort Wainwright and Eielson flash their beacons at night. The military runways are there too, with fighters and tankers at Eielson and helicopters at Fort Wainwright.
- **3D cockpits:** real FlightGear cockpits with the live gauges, or the 737's flight and navigation displays, on their own panels. **V** cycles between the cockpit, a large flat instrument panel and the view from outside. Drag to look around.
- **Practice:** with the training aids on, seven VOR challenges (including a crosswind you are not told and a real airway to follow), a map overlay showing your radial and where TO and FROM lie, hidden surprise wind, moving map with the real Victor airways and their radials, runways, airport codes, compass roses and your track, double-click to move.
- **Conditions:** month and time of day, visibility, cloud layers, winter snow, wind aloft, altimeter setting and optional gyro drift.

## The 737 MAX 8

It has a primary flight display, a navigation display, gear, flaps, speedbrake and an autopilot that holds heading, altitude and speed, follows a VOR course or the GPS, and flies an ILS (**APP**). The flight model is JSBSim's generic 737 adjusted to approximate MAX 8 size, weight and thrust, so treat its handling as a likeness. The flight spoilers help the ailerons in a turn, and all twelve spoilers deploy on landing with the thrust levers at idle. It wears the Alaska Airlines paint that comes with the FlightGear model.

The displays are drawn by `src/ui/panel737.ts` in the manner of FlightGear's 737 displays (credited in [CREDITS.txt](public/models/CREDITS.txt); no code copied). The **navigation display** has a moving MAP with a selectable range (5 to 320 NM), the route's waypoints, radio stations, airports, the wind, the track over the ground and the distance to the next waypoint, or the centred VOR rose. Four switches along its foot (**TERR**, **WPT**, **ARPT**, **STA**; click them, or point at them in the 3D cockpit) choose what the map shows. **TERR** colours the ground from the simulator's own elevation tiles against the aircraft's altitude, as a real ground proximity display does: red more than 2000 ft above the aircraft, yellow from 500 ft below it (250 with the gear down) upwards, then dense and light green down to 2000 ft below, nothing lower; the highest ground in view is read out in cyan. The **flight display** names the autopilot modes in three columns (MCP SPD, HDG SEL / VOR/LOC / LNAV, V/S / ALT ACQ / ALT HOLD / G/S), frames the altitude in white within 900 ft of the selected altitude and in flashing amber if it is left, shows the flight director, the radio altitude with the decision height set at its lower left (scroll over it to change, click to switch off; the voice calls "approaching minimums" and "minimums"), and the track over the ground on the heading scale. There is no air traffic in the simulator, so there is no TFC switch. The engine display shows no hydraulic, electrical or brake pages: the flight model has none of those systems.

**Flight management computer (CDU).** The two control display units on the pedestal work, over the same GPS route that the map, the navigation display and the autopilot follow (press the keys on the pedestal's two units with the mouse: click a screen to look closely first; or use the **CDU** button in the radios column for a larger pop-up keypad, which is the way to use it on a phone; a computer keyboard works while the pop-up's small box has focus). Pages: INIT REF (index, identification, position, **PERF INIT**, **TAKEOFF REF** with V1/VR/V2 from the weight, **APPROACH REF** with VREF, **N1 LIMIT**), **RTE** (origin, destination, departure runway, and VIA/TO lines, where a Victor airway entered between two fixes is expanded along the FAA airway data), **LEGS** (magnetic course and distance of each leg; type a fix at a line to insert it or, at the first line, to go direct; DEL then a line removes it), **DIR INTC** (on the model's pedestal units, which have no such key, from **MENU**), **FIX** (radial and distance from a fix), **DEP ARR** (runways from the airport data, and the ILS approaches: choosing one also tunes NAV 1), **PROG** (distance and time to go to the next fixes and the destination, cross-track error) and **NAV RAD**. Changes wait on EXEC (lit) or ERASE, as on the real unit. What is not there: SID and STAR procedures (the data set has none, so the DEP and ARR pages offer runways and ILS only), VNAV and the climb, cruise and descent pages, holds, and engine thrust reduction (the N1 LIMIT choice is only shown). The page layout and the key set follow the 737-800 CDU of [FlightGear](https://github.com/zakalawe/737-800) (GPL-2.0, Michael Soitanen and contributors); the code here is a new TypeScript implementation.

## Run it

```bash
npm install
npm run dev     # then open the address it prints
npm test
```

## Put it on a web server (GoDaddy)

The project's own website updates itself: a push to `main` that passes every test is uploaded by CI (see [HANDOFF.md](HANDOFF.md)). To host a copy elsewhere:

The simulator is only static files. No server code, database or Vercel is needed.

1. `npm run build`
2. Upload **everything inside** `dist/` to `public_html/`, or to a folder such as `public_html/flightsim/`, with cPanel File Manager or FTP.
3. `dist/.htaccess` is a hidden file and must be uploaded too. In File Manager, turn on **Show Hidden Files**.
4. Open the site with `https://`. Browsers only allow joysticks on secure pages.

This assumes Linux (cPanel) hosting. Windows hosting ignores `.htaccess` and needs a `web.config` instead.

## Controls

The flight models are JSBSim's, tuned until test flights match published figures for the 172P and MAX 8 (climb, cruise, stall, glide, takeoff, fuel); `tests/performance.test.ts` flies them.

Arrows pitch and roll, Z/X rudder, R/F throttle, 9/0 mixture, I/K trim nose down/up, [ ] flaps, Space brakes, P pause, Y replay, V view, M map, H hide instruments, drag to look around, C look ahead, G gear, N speedbrake and J reverse thrust (737), L easy handling, , and . for OBS 1, ; and ' for OBS 2 (Shift for 10°). The controls have their full authority. Easy handling, off unless you turn it on, holds your heading when you let go and keeps held keys from rolling over, diving or stalling the aircraft. On a phone or tablet there is an on-screen stick, throttle, rudder and buttons. Joysticks, yokes, pedals and gamepads are set up under **Controller**: move or press the thing you want for each job. On a slow computer the Auto graphics setting under **Weather and settings** looks after itself; or choose **Low graphics**.

## Map data

| Data | Source | Terms |
|---|---|---|
| Roads (with their surface), parking lots, rivers, lakes, taxiways | [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, shipped in `public/data/` | ODbL |
| Buildings (footprints reduced to boxes, with heights) | [Overture Maps Foundation](https://overturemaps.org/) buildings theme, release 2026-12-16.0: OpenStreetMap contributors, Microsoft Global ML Building Footprints and Esri Community Maps footprints, heights from USGS 3DEP lidar. Shipped in `public/data/buildings*.json`; those files are a derived database offered under the same licence | ODbL (Esri Community Maps: CC BY 4.0) |
| Runway surfaces and edge lights | [OurAirports](https://ourairports.com/data/), by `tools/import_surfaces.py` | Public domain |
| Elevation | AWS Terrain Tiles (Mapzen) | [Attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| Close imagery | USGS The National Map | Public domain per USGS. Its notes mention a license limit on downloading a 10 m Alaska product, worth confirming before wide release |
| Distant imagery | [Sentinel-2 cloudless 2016](https://s2maps.eu) by EOX | CC BY 4.0 |
| Forest type and height (ground colour, treeline, bogs, floodplains), shipped in `public/data/veg/` | [NLCD 2016 Alaska land cover](https://www.mrlc.gov/data) (USGS) with the [Meta and World Resources Institute Canopy Height Maps v2](https://registry.opendata.aws/dataforgood-fb-forests/) (imagery: Vantor/Maxar), made by `tools/import_vegetation.py` | NLCD public domain; canopy height CC BY 4.0 |
| Stars | Hipparcos Catalogue (ESA 1997), brighter than magnitude 6.5, read through [VizieR](https://vizier.cds.unistra.fr/) (CDS), packed by `tools/make_sky_data.py` into `public/data/sky/stars.bin` (53 KB) | ESA data, free to use with the citation |
| Milky Way | Star counts from the Tycho-2 Catalogue (Høg et al. 2000, ESA), via VizieR, smoothed into `public/data/sky/milkyway.jpg` (26 KB); no star is kept | ESA data, free to use with the citation |
| Moon | LROC Wide Angle Camera colour mosaic, NASA/GSFC/ASU, from the NASA Scientific Visualization Studio CGI Moon Kit (svs.gsfc.nasa.gov/4720), reduced to `public/data/sky/moon.jpg` (77 KB) | NASA media, free to reuse with credit |
| Northern lights strength | Planetary Kp index, [NOAA Space Weather Prediction Center](https://www.swpc.noaa.gov/), fetched by the player's browser at run time | US government work, public domain |

The sky's air needs no data files: its scattering coefficients are the published values for Earth's atmosphere (Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique", 2020, the method as described in the paper; the code is original, and no third-party sky library is used).

Deliberately not used: HYG (CC BY-SA) and Gaia-derived sky maps (CC BY-SA IGO), which do not fit a GPL project cleanly. To rebuild the sky files run `python3 tools/make_sky_data.py` (numpy and ffmpeg; downloads are kept in `.cache/sky/`, a few tens of megabytes, and made once).

Tiles load from those servers straight to the player's browser, not through your web host. The browser keeps them, so each is downloaded once. A new area is several megabytes.

## Updating navigation data

Download the current CSV set from the [FAA NASR subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/), then run `python3 tools/import_nasr.py <zip>`.

Buildings are rebuilt with `tools/import_overture.py` (DuckDB reads only the bounding boxes it needs from the pinned Overture release on S3 and keeps each in `.cache/`; it needs `pip install duckdb`; the older `tools/import_buildings.py` makes the same file from an Overpass download). Water and roads are refreshed with `tools/import_water.py`, `tools/import_aeroway.py`, `tools/import_roads.py` and `tools/import_fai.py` (each script gives its query). Trees are placed where the satellite picture shows forest.

Forest type and height: `python3 tools/import_vegetation.py` (needs `numpy` and `rasterio`) reads the NLCD 2016 Alaska land cover (a 409 MB zip, fetched once into `.cache/veg/`) and the 4096-pixel overview of each Meta/WRI canopy height tile (about 32 m a pixel, by range requests, never the 200 to 400 MB files), and writes one small PNG for each 1 by 2 degrees (1024 x 1024 cells of about 100 m, one byte a cell: group, and height in 3 m steps) to `public/data/veg/v1/` with an `index.json`. About 6 MB in all, fetched a block at a time as the aircraft nears it and kept by the browser. The ground shader reads them for the colour and crowns of spruce, bog spruce, birch, floodplain poplar, shrub and tundra, and for where the trees stop; it works on Low graphics too, since it needs no tree geometry. Where a block is missing the shader falls back on the picture's darkness. Species are inferred from NLCD's classes and the canopy height, not measured, and LANDFIRE is not used.

It is for learning and fun, not for real-world navigation.

## Aircraft models

The aircraft in `public/models/` are converted from FlightGear add-ons with `tools/convert_models.py`, which needs ImageMagick, NumPy and the URW Nimbus Sans font (the `fonts-urw-base35` package). FlightGear draws one shape for the 737 MAX 8 and 9, the longer 9's; `tools/shorten.py` takes out two lengths of body to make it an 8. The Cessna's sharper pictures (2048-pixel cabin and panel, normal maps, light maps, grime, and the extra paints N35799, N73429, PT-IAO and OH-CTL) come from the same c172p repository through `tools/cessna_textures.py`, which needs only ffmpeg and NumPy (the sources are cached under `.cache/fg/`). The cockpit fonts are [B612 and B612 Mono](https://github.com/polarsys/b612) (SIL Open Font License 1.1; `public/fonts/OFL.txt` and `CREDITS.txt`), packed as WOFF2 by `tools/fonts.mjs`. See [CREDITS.txt](public/models/CREDITS.txt). To look at a change, `npm run build && node tools/shots.mjs <list.json> <folder>` takes screenshots in headless Chromium.

## Cockpit look

Both flight decks are lit and finished in code (`src/aircraft3d.ts`): metal knobs and levers against matt lining, a dim cabin probe that the matt parts reflect, glass over every display and gauge that mirrors the room and the sun, display glow at night, and the Cessna's own FlightGear light maps for its panel. The windscreen layer (`src/windscreen.ts`, `src/windscreenWeather.ts`) draws rain, wet snow, frost and dirt on the glass from the weather and speed, and a sun bloom that grows with whatever is on the glass; **Low graphics** leaves it out. The Cessna's paint can be chosen under **Weather and settings**.

## License

The code is GPL-2.0-or-later. The aircraft models are GPL version 2, so **the simulator as a whole, models included, is distributed under GPL version 2**. Other third-party parts keep their own licenses, including JSBSim and its Cessna 172P model (`public/jsbsim/`), and the `@0x62/jsbsim-wasm` build (MIT).
