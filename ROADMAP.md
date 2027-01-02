# Roadmap

Where the project is going and what is left, built from the open GitHub issues (98 open on 2 January 2027; `gh issue list --state open --limit 400`). The issues hold the detail; [HANDOFF.md](HANDOFF.md) says what to do first and how things are built, [CLAUDE.md](CLAUDE.md) holds the working rules.

## Where the project is

The simulator is built and public at https://webservices.apexengineeringak.com/flightsim/: two aircraft (Cessna 172, Boeing 737 MAX 8) flown by JSBSim, interior Alaska from real aerial imagery and elevation, VOR, ILS, DME, ADF and GPS navigation (the VOR training aids are opt-in), a physically based sky with aurora, moon and stars, weather and seasons, and both flight decks. It is **desktop only**: there is no phone or tablet version, and the existing touch code is unsupported. The simulator has no name yet.

Almost every open issue is an **audit** finding: a picture-by-picture review written against an older build. Many were worked on afterwards; the tables below say which. "Fix landed, needs a screenshot check" means the work is on `main` but nobody has re-shot the audit's view and closed the issue; look first, then close with the screenshot. Numbers: 98 open, 7 high, 49 medium, 30 low, 12 with no severity label.

## Done in the last waves

- **Flight and controls:** 737 landing roll, brakes, autobrake and runway friction; a control-realism test harness and the faults it found (pedal direction, tail strike, wave drag, rudder ratio, roll power, toe brakes); forgiving crash rules, flying on after a crash; Dryden turbulence; engine, fan and propeller speeds; a 737 systems layer (electrics, APU, start, fuel, hydraulics, air) and a working CDU.
- **Graphics policy:** Auto detects the hardware and climbs to what it can hold; sharp by default (the picture follows the screen's pixel ratio); a calmer dynamic-resolution watch; graphics card line and tip; worker threads for scenery building.
- **Sky and weather:** physically based sky with aerial perspective; night sky with real stars, a modelled Milky Way and the moon; aurora on every tier and from the cockpit; lit cumulus, soft overcast decks and structured murk; bright haze, fog and smoke; wet runways, snow and ice; a seasonal snow line on the Alaska Range.
- **Ground and scenery:** forest canopy ring and slope-fitted crowns; winter forest; alpine relief and rock faces; water with one smooth shore; town buildings with facades, far massing, lane lines, lamps and bridges; airport pavement, fillets, gates at Fairbanks and Anchorage, gate floodlights and lamps.
- **Cockpits:** Cessna cabin (fabrics, belts, night lighting, glass, paint), 737 deck (view, exposure, night, CDU keypad, overhead), both seen from outside through the windows.
- **Interface and media:** controls that fade, a map with relief, contours and spot heights, the folding radios column, a loading screen with stills per aircraft, and the media pipeline (`npm run media`): 28 screenshots and three films, which are **not rendered yet** by the owner's wish.
- **CI:** 12 timing-balanced browser shards (about 13 minutes) and a separate build; documentation-only pushes skip the browser shards and the upload.

## What only the owner can decide or check

| Issue | What |
|---|---|
| #4 | A real joystick, yoke and pedals: the mapping is tested only with synthetic readings. |
| #9 | The target laptop and the frame rate to aim for. Only an Intel HD 530 is available to the agents; Auto lands on Medium there. |
| #230 | Safari, and sound by ear. (A phone is out of scope: desktop only.) |
| #231 | The terms for the USGS close imagery (the notes mention a licence limit on downloading a 10 m Alaska product). |
| #232 | The name of the simulator. Until it is chosen no name appears in the interface, films or docs. |
| #245 | Where to host large data packs: sharper elevation for Denali, Anchorage imagery, and any all-Alaska preprocessing (#229). The cPanel hosting cannot hold them. |

## Open issues by area

"Severity" is the issue's label. The tables are in order of severity, then number.

### Sky, clouds, haze, night light

| Issue | Severity | Title | Status |
|---|---|---|---|
| #295 | high | Low-visibility fog and haze go dark grey in full daylight | fix landed, needs a screenshot check |
| #123 | medium | Inside overcast the picture is a single flat grey with a fully lit aircraft | fix landed, needs a screenshot check |
| #124 | medium | Overcast from above is a flat printed pattern, not a cloud deck | fix landed, needs a screenshot check |
| #125 | medium | Cumulus are a few identical puffy sprites with hard cut-out lumps | fix landed, needs a screenshot check |
| #257 | medium | Cloud base from below is featureless and banded | fix landed, needs a screenshot check |
| #287 | medium | Night clouds are dark-red silhouettes | fix landed, needs a screenshot check |
| #297 | medium | A thin dark ridge line floats in the sky above the haze in murk and smoke | fix landed, needs a screenshot check |
| #298 | medium | Far ground shows a straight diagonal seam and a dark flat band near the horizon | partly done |
| #299 | medium | Alaska Range and Denali from Fairbanks is a dark hump with no snow | fix landed, needs a screenshot check |
| #302 | medium | Overcast deck and high cloud sheet look like camouflage, blown out at low sun | fix landed, needs a screenshot check |
| #277 | low | Hard-edged orange block under high overcast at sunset | fix landed, needs a screenshot check |
| #321 | low | Night ground is saturated teal-green and uniform | partly done |
| #338 | low | Autumn canopy reads as flat orange hexagons from above at dusk | open |
| #239 | - | Quality: Physically based sky: atmospheric scattering, aerial perspective, Alaska haze/smoke/ice fog | fix landed, needs a screenshot check |

### Terrain, ground, mountains, water

| Issue | Severity | Title | Status |
|---|---|---|---|
| #55 | high | Denali looks like a melted smooth dome | partly done |
| #57 | high | Hard rectangular seam between imagery sources | partly done |
| #73 | medium | Grass and infield are smeared satellite photo | fix landed, needs a screenshot check |
| #77 | medium | Ground imagery is dark, muddy and soft in summer | partly done (Low and Medium brighter and textured) |
| #127 | medium | Ground photo under 3D buildings is a muddy smear | partly done |
| #131 | medium | Field areas are pale featureless patches | partly done |
| #134 | medium | Steep slopes show stretched streaked texture | fix landed, needs a screenshot check |
| #145 | medium | Blurry cloud-like smears baked into the ground imagery | fix landed, needs a screenshot check |
| #259 | medium | Fine cross-hatch moire over far forest and tundra | partly done |
| #261 | medium | Airport grass shows a repeated donut stamp pattern | fix landed, needs a screenshot check |
| #262 | medium | Eye-level pavement and grass are low-resolution and blotchy | fix landed, needs a screenshot check |
| #268 | medium | Hard-edged tonal boundary in winter ground | fix landed, needs a screenshot check |
| #341 | medium | Denali: pale flat patches with hard polygonal edges on the slopes | open |
| #209 | low | Unexplained white dot floating in the scene | open |
| #317 | low | Pale teal halo rings around islands and sandbars | open |
| #318 | low | Hard-edged pale patches on Denali slopes | fix landed, needs a screenshot check |
| #319 | low | Denali at 10000 ft looks the same in July and March | fix landed, needs a screenshot check |

### Trees and forest

| Issue | Severity | Title | Status |
|---|---|---|---|
| #50 | high | Trees only exist in a patch near the aircraft | partly done |
| #89 | medium | Trees, lights and buildings on the horizon look like a row of game sprites | partly done |
| #119 | medium | Trees stand on snow as sparse black dots with long streak shadows | partly done |
| #132 | medium | Forested hills are a flat green photo with sparse cones | partly done |
| #146 | medium | Remote country has no vegetation or 3D detail at all | partly done |
| #194 | low | Tree patch is clipped to a smooth circle/edge | partly done |

### Towns, roads, airports

| Issue | Severity | Title | Status |
|---|---|---|---|
| #91 | medium | No runway signs, hold-short markings or light fixtures visible | fix landed, needs a screenshot check |
| #126 | medium | Buildings are identical extruded boxes with stamped windows | partly done |
| #304 | medium | Fairbanks apron concrete is tiled flat grey squares | fix landed, needs a screenshot check |
| #333 | medium | Runway lights do not resolve into lines at 8 and 5 NM on a night final | open |
| #206 | low | UAF campus is not recognisable | partly done |
| #274 | low | Divided roads carry yellow dashes on each one-way carriageway | fix landed, needs a screenshot check |
| #275 | low | Night road lighting is patchy and has no lamp points | fix landed, needs a screenshot check |
| #289 | low | Runway paint speckle reads as digital camouflage | fix landed, needs a screenshot check |
| #320 | low | Road traffic is nearly invisible from flying height | fix landed, needs a screenshot check |
| #228 | - | Model the other airports in 3D, as Fairbanks has been | partly done |
| #229 | - | Consider pre-processing scenery for all of Alaska | researched, waits on #245 |
| #234 | - | Quality: Buildings: real heights from Overture, roof colours from the photo, tile-seam inset | fix landed, needs a screenshot check |

### Cessna

| Issue | Severity | Title | Status |
|---|---|---|---|
| #33 | high | Cessna interior is untextured flat grey | fix landed, needs a screenshot check |
| #79 | medium | Pedestal, pedals, trim and fuel selector are untextured white-grey primitives | fix landed, needs a screenshot check |
| #307 | medium | Night cessna cabin has no real night look for the instruments | fix landed, needs a screenshot check |
| #308 | medium | Cessna windscreen has no header and only one A-pillar in the default view | fix landed, needs a screenshot check |
| #314 | medium | 3D KAP 140 flickers between an inert grey unit and a black slab | fix landed, needs a screenshot check |
| #175 | low | Aircraft cabin windows and flight deck glass are flat dark decals | partly done |
| #176 | low | Aircraft paint is matte and unlit-looking | fix landed, needs a screenshot check |
| #291 | low | Cessna weathering looks blotchy and overexposed | fix landed, needs a screenshot check |
| #324 | low | Cessna interior textures use about 180 MB at High | partly done |
| #340 | low | Cessna night cabin: glareshield and dash top turn rust-orange | open |

### Boeing 737

| Issue | Severity | Title | Status |
|---|---|---|---|
| #45 | high | 737 interior is flat blue-grey low-poly plastic | partly done |
| #48 | high | 737 night cockpit is unlit | fix landed, needs a screenshot check |
| #108 | medium | 737 overhead panel is a floating dark slab with stray labels | fix landed, needs a screenshot check |
| #109 | medium | 737 pedestal and lower panel are dead and black | fix landed, needs a screenshot check |
| #113 | medium | 737 overhead panel labels shimmer and break up | fix landed, needs a screenshot check |
| #115 | medium | 737 cockpit side walls are untextured near-white | fix landed, needs a screenshot check |
| #266 | medium | 737 ND terrain overlay is a dense yellow/green checkerboard | fix landed, needs a screenshot check |
| #267 | medium | 737 2D panel view overflows the window and is covered by UI strips | fix landed, needs a screenshot check |
| #285 | medium | 737 fan has no motion blur at power | fix landed, needs a screenshot check |
| #309 | medium | Rear bulkhead and cab walls in the 737 have jagged smeared shadow blobs | fix landed, needs a screenshot check |
| #310 | medium | 737 yoke changes colour between day and night | fix landed, needs a screenshot check |
| #311 | medium | 737 2D panel view clips the PFD and overlaps the HUD | fix landed, needs a screenshot check |
| #312 | medium | 737 night overhead has bright white unlit plates | fix landed, needs a screenshot check |
| #325 | low | 737 has no passenger cabin | open |
| #327 | low | Low tier looks blocky in the 737 cockpit | open |
| #339 | low | 737 overhead panel: bright white sub-panels and speckle noise | open |
| #243 | - | Quality: 737 displays: PFD/ND/EICAS upgrades with a terrain overlay, cockpit performance | partly done |
| #244 | - | Quality: 737 CDU/FMC: a working flight-management computer over the GPS route | partly done |

### Interface, map, loading, links

| Issue | Severity | Title | Status |
|---|---|---|---|
| #271 | medium | Big map covers the 737's MCP at 1080p | fix landed, needs a screenshot check |
| #272 | medium | Map legend is unreadable over snow relief | fix landed, needs a screenshot check |
| #273 | medium | Graphics setting label is truncated and the slow warning is easy to miss | fix landed, needs a screenshot check |
| #313 | medium | Outside view radios column is a shrunk, unreadable strip on the runway centreline | fix landed, needs a screenshot check |
| #280 | low | Outside-view overlay panel covers the lower centre of every exterior shot | fix landed, needs a screenshot check |
| #315 | low | Start height differs between day and night with the same link | fix landed, needs a screenshot check |
| #316 | low | Camera spawned inside terrain or canopy is not pushed out | partly done |
| #322 | low | No link parameter to place the moon or date, so moon glow and glitter cannot be checked | fix landed, needs a screenshot check |
| #326 | low | Reference screenshot position puts the 737 on a lake | open |
| #328 | low | Big map roads invisible at 40 NM; airway labels clutter relief | fix landed, needs a screenshot check |
| #342 | low | Loading screen is good, but its still is always the Cessna cockpit | fix landed, needs a screenshot check |

### Performance, flight model and the owner's items

| Issue | Severity | Title | Status |
|---|---|---|---|
| #162 | medium | Memory use climbs steeply while several 737 views are loaded in one browser (unconfirmed) | partly done |
| #337 | medium | Low tier is what Auto picks here and it looks a long way off High | partly done |
| #189 | low | Frame rate warning appears on a normal desktop view | partly done |
| #335 | low | Scripted hard landing is only a rough check | open |
| #4 | - | Flight controls: joystick, yoke and keyboard | owner only |
| #9 | - | Set performance targets and test on a school-class laptop | owner only |
| #230 | - | Try on Safari, a real phone and by ear | owner only |
| #231 | - | Confirm the terms for the USGS close imagery | owner only |
| #232 | - | Choose a name for the simulator | owner only |
| #245 | - | Decision: where to host large data packs (sharper elevation, Anchorage imagery) | owner only |

## How far from Microsoft Flight Simulator

The aim is to get as close as a free, static-file browser simulator can. It is not there, and the honest gaps are these:

- **Data resolution.** Terrain is free elevation data (about 17 m a pixel at best, coarser far away) and free imagery (USGS close, Sentinel-2 far, of different dates and colours, so seams show). Denali's summit is a smooth dome with shading on it, not cliffs or seracs; there is no photogrammetry, and no sharper free DEM is in the repository (#245).
- **Forest and building detail.** Trees are planted from land-cover and canopy-height rasters, 3D only out to about 7 km, with a canopy of cheap mounds beyond and painted crowns to the horizon; there are no impostor billboards and no real bushes. Buildings are boxes with roofs and facade styles, not modelled or photogrammetry; roof shape and use are guessed from size. Only Fairbanks and Anchorage have gates and terminals in detail; the other fields have OSM hangars, and Eielson and the bush strips little.
- **Cockpit art.** Both decks are good but are converted FlightGear models: low-poly walls, a 737 overhead 0.7 m wide, a Cessna KAP 140 that is a picture, no baked ambient occlusion, no people, no passenger cabin.
- **Clouds.** Cumulus and decks are lit pictures, not volumes: no ray-marched cloud, no flying through a cloud's structure, cloud shadows on the ground are from one layer only.
- **ATC and traffic.** None. No ATIS, no controllers, no airline traffic, no ground traffic at the gates beyond parked vehicles; only two Cessnas fly circuits at Fairbanks.
- **World coverage.** Only interior Alaska, Anchorage and the Alaska Range. No worldwide scenery, no SID/STAR or procedures data, no back-course ILS, no failures or fires, no hydraulic dependence of the controls, and a flight model that is JSBSim's generic 737 adjusted to MAX 8 size (a likeness, not a study sim).
- **Other limits.** No stall buffet or true spin on the Cessna, no icing or carburettor heat, no wake turbulence. Reflections of banks, trees and buildings in water are missing. A few small humps stand in Cook Inlet (they are in the source elevation data). Close to the ground the town imagery is soft and faint seams show between some map tiles.

## Principles

- **VOR behaviour comes first.** Where scenery and navigation accuracy compete, accuracy wins.
- **Radials follow each station's published alignment** (FAA `MAG_VARN`), not current magnetic variation.
- **Free to use.** Data and assets must allow redistribution in an open project.
- **Runs on ordinary computers**, such as a school laptop (#9): Auto graphics and the Low tier exist for this.
- **Desktop only.** No phone layouts.

## Technology

- Flight model: JSBSim as WebAssembly, from the `@0x62/jsbsim-wasm` package
- Hosting: static files on an ordinary web server (cPanel), no Vercel or server code
- Rendering: three.js (WebGL)
- Language: TypeScript, built with Vite
- Terrain: AWS Terrain Tiles elevation; USGS and EOX Sentinel-2 imagery
- Navigation data: FAA NASR 28-day subscription
