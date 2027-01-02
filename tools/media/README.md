# The media pipeline

One command remakes every hero screenshot and every film of FlightSim, the same way each time, so that after the simulator gets better you can run it again and get all the same pictures and films, only better.

```bash
npm run build                        # once, and again after you change the simulator
npm run media                        # everything: 28 screenshots, then ALL the films (showreel, aircraft, teaser)
npm run media -- --only shots        # only the screenshots
npm run media -- --only trailer      # only the films
npm run media -- --only denali-winter-10k,showreel   # by name (shots and films share one list)
npm run media -- --quality draft     # quick and small, to see whether an idea works
npm run media -- --res 4k --codec h265 --bits 10     # the 4K master
npm run media -- --list              # what there is, with the length of each film
```

A plain `npm run media` always makes the films: there is no switch to leave them out except `--only shots`. It prints the plan, a progress line for every segment with the estimated time to go, and a summary at the end (also in `media/out/summary.json`).

Look at the results in `media/out/index.html` (open it in a browser): every picture with its caption, and the films (they play there, with a poster frame and their size and length).
Everything in `media/` is ignored by git, so pictures and films never end up in the repository.

## The films

Three films, each a file in `tools/media/trailers/`, built from the camera-move library (below) and finished with the same film look:

| Film | Length | What |
| --- | --- | --- |
| `showreel` | 88 s, 16 segments | A cold open on a slow sunrise over the Tanana, a low fly-by over Fairbanks at golden hour, a Cessna take-off with a tracking camera, Denali through a long lens in summer and in winter alpenglow, an aurora night over a lake with a dolly-in through the Cessna's window, a 737 at the gate at dusk (crane up), a 737 on final at night with a wet runway and a low fly-by, an overcast sky that breaks up (a matched dissolve), a sunset over clouds, the Anchorage skyline, a bush-strip landing at Bettles, the 737 flight deck, the braided river, and a wide orbit that rises and closes on the end card. |
| `aircraft` | 43 s, 10 segments | The 737 (walk-around, dolly-in through the window, the lit glass flight deck, a wet roll-out with spoilers and reversers, gear and flaps coming down, the engines and lights at dusk) and the Cessna (walk-around, window dolly-in, the panel, the flaps and the propeller). |
| `teaser` | 15 s, 6 segments | Six of the showreel's best moments for social media (16:9). |

Every film ends on one line, the tagline "A free flight simulator in your browser". The owner has not chosen a name for the simulator (issue #232), so **no name appears anywhere in the films**, and the words "Interior Alaska" appear nowhere (no title card, no end card, no caption; `tests/media.test.ts` checks this). The tagline lives in ONE constant, `tools/media/title.mjs`; film files write `{tagline}`.

The films are the story of the simulator, not a copy of anyone's trailer: no third-party footage, music or pictures are used or committed.

## What you get

| Where | What |
| --- | --- |
| `media/out/shots/NAME.png` | lossless master (2560x1440 by default) |
| `media/out/web/NAME.webp`, `.jpg` | web copies, visually the same, about a tenth of the size |
| `media/out/trailers/NAME.mp4` | the films (H.264, yuv420p, faststart; `--codec h265` or `vp9` for others; `--bits 10` for 10-bit) |
| `media/out/trailers/NAME.jpg` | a poster frame of each film |
| `media/out/index.html` | contact sheet of everything, with the films |
| `media/out/timings.json`, `trailers/*.timings.json`, `summary.json` | how long each took |
| `media/tmp/` | working pictures of the segment being drawn; each segment is encoded into a clip and its pictures deleted, and everything is deleted after the film is made |

## Options

| Option | Meaning |
| --- | --- |
| `--quality draft` or `final` | draft: 1280x720 shots on the Normal tier, films 960x540, no motion blur, a fast encode. final (default): 2560x1440 shots on High, films 2560x1440 at 30 frames a second with 2 motion-blur sub-frames, CRF 15, slow preset |
| `--res 4k` (or `3840x2160`, `1440p`, `WxH`) | picture size; for films it replaces 2560x1440 (a 2.39:1 film keeps its shape and takes the width) |
| `--dsf 2` | device scale factor: draws a window half the size with twice the detail, as on a high-resolution screen; the pictures still come out at `--res` |
| `--tier high` | force a graphics tier (low, medium, normal, high) |
| `--fps 60` | film frame rate (default 30, the cinematic rate; 60 is available and doubles the render time; draft films are 30 too) |
| `--blur N` | motion blur: every film frame is N pictures spread over a 180-degree shutter (half a frame), blended by ffmpeg. 1 is off. Default 2 for final, 1 for draft; 3 is smoother and costs half as much again |
| `--bits 10` | 10-bit colour (`yuv420p10le`). Use it with `--codec h265`: browsers do not play H.264 High 10 |
| `--codec h265` / `vp9` | other film encoders (H.265 at CRF 19 is about the same quality as H.264 at 15 in half the bytes: for the 4K file) |
| `--ambient` | add a quiet synthesised ambient sound bed (ffmpeg's own sine tones and filtered noise; no recordings, nothing to license) |
| `--music song.mp3` | add a soundtrack of your own (faded out over the last 2 s); films have no sound by default. A film file can also name one in `"music"`. Never commit music you do not have the rights to |
| `--no-look` | skip the colour grade, vignette and grain (a flat render, to judge the simulator's own picture) |
| `--segment cessna-takeoff` | make only that segment of a film (no captions, no transitions), to check one part quickly |
| `--limit 3` | make only the first 3 seconds of each film (a test clip) |
| `--skip-existing` | leave screenshots that are already in `media/out/shots` alone (to carry on after an interruption) |
| `--keep-frames` | keep the pictures after encoding |

A cheap way to check a camera move or a transition: `--quality draft --fps 2 --segment NAME`: the move is a function of time, so two pictures a second show it all at a fiftieth of the cost.

Environment variables (same as `tools/shots.mjs`): `CHROME` (browser program), `CHROME_GL` (its graphics flags, default `--use-angle=gl-egl`; on a machine without a card use `'--use-angle=swiftshader --enable-unsafe-swiftshader'`, which is very slow), `DIST` (another built copy of the simulator), `SLOT` (browser slot). The browser is started through `tools/browser-guard.mjs`, so it refuses to start when memory is low (and stops a film when it runs low; run the same command again and it carries on at the segment it stopped in) and shares the test browser slots and their saved map tiles (the first run downloads map pictures, later runs do not; it needs internet the first time).

## How it stays the same every time

The simulator has a small filming hook (`src/cine.ts`, used only when the link has `cine=1`, which the pipeline adds; normal flying never sees it). For each picture the pipeline describes the whole moment: the aircraft's place and attitude, the camera, the hour (fractions allowed), the weather, and the film's own clock. The simulator pauses its flight model, draws that moment, waits until every terrain tile, building and tree has arrived (`scene.busy() === 0` for several pictures running), lets time pass for the eye's adjustment to the light only in the last picture, and only then is the picture taken. Nothing depends on how fast the computer is: a slow card only makes it take longer. The water, cloud and light-blink clocks follow the film's clock, not the computer's.

## Editing the screenshots: `tools/media/shots.json`

One entry per picture:

```json
{ "name": "denali-winter-10k", "group": "landscape",
  "caption": "Denali from 10,000 ft in deep winter, low sun on the snow.",
  "query": "aircraft=c172&view=outside&bare=1&lat=63.45&lon=-150.9&alt=10000&hdg=195&month=2&hour=12&clouds=0&zoom=1.6&pitch=-3" }
```

* `query` is a simulator link as read by `src/ui/link.ts` (without the `?`). Write it with the same parameters as any link: `lat`, `lon`, `alt` (feet; leave out to start on the ground, then `elev`), `hdg`, `aircraft` (`c172` or `b738max`), `view` (`cockpit`, `outside`), `month`, `hour`, `clouds` (0 to 7, the list in Weather and settings), `vis`, `air` (`smoke`, `fog`, `inversion`), `kp` (aurora, 0 to 9), `sky=bearing,elevation`, `zoom`, `yaw`, `pitch`, `lens`, `aim`, `approach=1`, `cold=1`, `bare` (hides the page furniture: keep it). Do not add `paused`, `cine` or `quality`: the pipeline adds them.
* `tier` (default `high` from `defaults`), `resolution` (for example `"4k"` for one hero picture), `group` (heading on the contact sheet).
* The shots are checked by `npm test` (`tests/media.test.ts`: names unique, every link parses through `readLink`, no unknown parameters, valid sizes), so a typo is caught before an hour of rendering.

A handy way to find a view: open the simulator, fly there, and copy the numbers from a link. Then try it quickly with `npm run media -- --only my-new-shot --quality draft` and open `media/out/index.html`.

## Editing the films: `tools/media/trailers/*.json`

A film is a list of **segments** (shots). Each segment opens one link (aircraft, place, graphics), then says where the aircraft is, what the camera does and what the sky does, second by second:

```json
{ "name": "denali-summer", "duration": 5,
  "link": "aircraft=c172&view=outside&bare=1&lat=63.45&lon=-150.9&alt=10000&hdg=195&month=7&hour=15&clouds=0",
  "aircraft": [ { "t": 0, "lat": 63.45, "lon": -150.9, "alt": 10000, "hdg": 195, "ias": 105, "rpm": 2350, "throttle": 0.78, "mixture": 1 },
                { "t": 5, "lat": 63.4478, "lon": -150.9, "alt": 10000, "hdg": 195 } ],
  "camera": { "view": "outside", "mode": "free",
              "moves": [ { "move": "track", "fromPos": { "right": -70, "fwd": -300, "up": 18 }, "toPos": { "right": -60, "fwd": -240, "up": 12 }, "fov": [11, 9], "ease": "smooth" } ],
              "handheld": { "pos": 0.02, "rot": 0.03, "seed": 7 } },
  "world": [ { "t": 0, "hour": 15 } ],
  "in": { "type": "whip", "d": 0.5 } }
```

**Aircraft keys** (each property is interpolated between the keys that mention it): `lat`, `lon`; `alt` (feet above the sea) **or** `agl` (feet the wheels are above the ground, 0 is on the ground: the height is worked out from the terrain once it has loaded, so runways are right; do not mix the two in one segment); `hdg`, `pitch`, `roll` (degrees), `ias`, `gs`, `vs`, `gear` (0 to 1), `flaps` (0 to 1), `speedbrake` and `reverse` (737), `rpm` and `throttle`, `mixture` (Cessna), `n1` (737, percent). A key's `ease` says how the stretch to the *next* key is travelled: `spline` (default, a smooth curve with no stops), `linear`, `smooth`, `in`, `out`, `inOut` or `hold`. Angles take the short way round. The simulator's flight model is paused: the films describe the whole motion, so a moving aircraft needs positions that match its speed (a 100 kt Cessna goes 51 m a second).

**Camera moves** (`camera.moves`, in `tools/media/moves.mjs`, tested without a browser): named, parameterised moves that expand into keyframes. Moves of one segment run one after the other (`from` and `to` in seconds; `from` defaults to where the last one stopped, so the first of several needs a `to`). A number written as a pair `[a, b]` goes from a to b over the move; `ease` shapes it. With `"mode": "free"` (the films' camera) the moves are:

| Move | What it does |
| --- | --- |
| `orbit` | a drone circling the aircraft: `r` metres, `az` (0 is straight behind, 90 off the right wing, negative left), `el` degrees up, `fov` |
| `push` | a push-in or pull-out: `r`, `az`, `el`, `fov`; `"dollyZoom": true` keeps the aircraft's size while the background stretches |
| `crane` | a camera that stands on one spot of the ground and rises: `az`, `r` (where it stands), `up` metres above the aircraft |
| `flyby` | a camera that stands still while the aircraft passes: `at` (second of the closest pass), `side` (metres to the right, negative left), `up`, `ahead`; it turns to follow |
| `track` | alongside or behind, moving with the aircraft: `fromPos` and `toPos` as `{ right, fwd, up }` in metres, aimed at the aircraft or with `aim: { yaw, pitch }` |
| `dolly` | the same, eased at both ends, for going in through a window; the last pose is the pilot's eye |
| `hold` | fixed in the aircraft's frame: `pos` |
| `whip` | a fast swing of the view from where the last move ended: `yaw`, `pitch` (ease `in` into a cut) |

All of them take `fov` (vertical degrees), `lookUp` (aim that many metres above the aircraft), `roll` and `ground` (how close to the ground the camera may come, metres: 2 by default; a runway-level shot asks for 0.4, and a dolly through a window on the apron 0.3). With `"mode": "look"` (the simulator's own cockpit or chase camera) the move is `look` with `yaw`, `pitch`, `lens`, `distance`. The camera can also still be written as raw keys (`camera.keys`: `orbitR`, `orbitAz`, `dx`, `dy`, `dz`, `lat`, `lon`, `alt`, `hdg`, `pitch`, `roll`, `lookAt`, `fov`).

`camera.handheld` (`{ pos metres, rot degrees, hz, seed }`) adds a small smooth shake that depends only on the time in the shot, so it is the same in every render at every frame rate. A segment's `ramp` (`[{ "t": 2, "rate": 0.5 }]`) is a speed ramp: the rate of the film's time against the shot's (1 is normal, 0.5 slow motion); the aircraft, the camera and the sky follow it, and the keys and moves are in the shot's own seconds.

**World keys**: `hour` (fractions allowed, so a sunrise or a dusk moves; a ramp from 19.5 to 20 is half an hour), `month`, `clouds` (0 to 7), `visibility` (miles), `air`. Discrete choices change at their key; `hour` blends. Links can hold `wet=1` for a wet runway, `kp=9` for aurora and the rest of the list in the screenshot section.

**Transitions** (`"in"` on a segment, or `"transition"` for the whole film; the default is a dip to black): `cut`, `match` (a cut between two shots made to line up), `dip` and `dipwhite` (out and in over `d`, no overlap), `dissolve` (crossfade over `d`, the two shots overlap by `d`), `whip` (a sideways swipe with blur over `d`), `zoom` (a push into the next shot). The film is shorter by `d` for each overlapping transition, and the checks refuse a transition longer than half of either shot.

**Film options**: `fps` (30), `size`, `aspect` (2.39 draws the film at that shape, and `"bars": true` pads a 16:9 picture with bars instead), `fadeIn`, `fadeOut` (seconds), `look` (`{ "grade": 1, "vignette": 1, "grain": 1 }`, each 0 for off or more for stronger), `music`, `overlays` (`{ "text", "sub", "from", "to", "at": "center" | "lower-left" | "lower-center", "size", "fade" }` in seconds of the film) and per-segment `captions` (the same, counted from the start of the shot). Text is drawn by ffmpeg in B612 Bold (SIL OFL, unpacked from `public/fonts`); `{tagline}` becomes the one tagline.

**The look** (`tools/media/look.mjs`, done in ffmpeg on the whole film so it works for every segment): a gentle S-curve, teal shadows and warm highlights, saturation held just above neutral, a soft vignette, very light film grain with a fixed seed (the same film every time), the fades and captions. `--no-look` switches it off.

**Motion blur** (`--blur N`): each film frame is N pictures taken at fixed moments inside a half-frame shutter (the same moments every render), blended in ffmpeg; a whip transition also blurs sideways.

Add a film by adding a file; `npm run media` finds it. To make a new shot quickly, try it with `--quality draft --fps 2 --segment NAME` and look at the film.

## How long it takes, how much disk

Measured on the shared development computer, with a busy graphics card and up to three other renders and a Java job running beside it (a free card will be faster; the first run is slower because map tiles are downloaded, and it needs internet then):

* **Screenshot, draft** (1280x720, Normal tier): 14 s to 60 s each, about 35 s on average, of which 3 to 7 s is starting the page, the warm-up pictures 3 to 15 s and the rest waiting for tiles, trees and buildings (the Anchorage city shots are the slowest). The whole list of 28 takes about 15 minutes.
* **Screenshot, final** (2560x1440, High tier): about 70 s each (measured: 68 s for Denali). With `--dsf 2` (a 1280x720 window drawn at twice the detail) it took 170 s. Plan on half an hour for the 28.
* **Film picture (draft, 960x540, Normal tier)**, measured on 1 January 2027 while about ten other agents were rendering on the same card and memory (the guard stopped two runs for lack of memory and they carried on): the first picture of a segment took 134 to 171 s (starting a fresh browser on a new map-tile cache, loading the link, 12 warm-up pictures and waiting for the tiles), and the pictures after it about 6 to 12 s each (segment averages of 19 s, 22 s and 24 s a picture with the first one included; without it 6.3 s, 8.6 s and 12.1 s). On a quiet machine the earlier measurement stands: 2 to 3.5 s a picture. Every picture waits for the tiles, takes a PNG and writes it.
* **Film picture (final size, 2560x1440, High tier)**: NOT measured in this session. The development computer was too busy and every attempt to get a browser slot for a full-size test waited for more than half an hour behind the other renders, so the figures below are extrapolations, not measurements: the window has 7.1 times the pixels of the draft (2.25 times more again at 4K), so count on 2 to 3 times the draft time a picture on a quiet machine, 4 to 10 s at 1440p and 8 to 20 s at 4K. Replace them with measured numbers from the first real run (`media/out/trailers/*.timings.json` holds `secondsPerFrame` and the time of each segment).
* **Estimated render time of each film** = (pictures x seconds a picture) + (segments x about 4 minutes for the browser start, the warm-up and the first tiles). A film frame is `--blur` pictures (2 in final), so the showreel is 2646 frames = 5292 pictures:

| Film | Frames at 30 fps | Pictures (blur 2) | 1440p, 4 to 10 s a picture | 4K, 8 to 20 s a picture | Encoding |
| --- | --- | --- | --- | --- | --- |
| showreel (88 s, 16 segments) | 2646 | 5292 | about 7.5 to 16 hours | about 13 to 30 hours | minutes |
| aircraft (44 s, 10 segments) | 1311 | 2622 | about 3.5 to 8 hours | about 6.5 to 15 hours | minutes |
| teaser (15 s, 6 segments) | 453 | 906 | about 1.5 to 3 hours | about 2.5 to 5.5 hours | minutes |

The machine is slow and shared, so these are a planning range, not a promise. `--blur 1` halves them, `--fps 24` cuts a fifth, a free card is faster, and nothing is lost if it is stopped: run the same command again and it carries on at the first segment that is not finished (the guard may stop a run when other work takes the memory; that is what it is for). The teaser draws the same shots as the showreel again (it is a separate film, not a cut of the showreel's file) so that it is also 16:9 at full quality.
* **Encoding** takes a few seconds for the drafts; final H.264 at CRF 15, preset slow, takes a few minutes for 90 s of 1440p (more for 4K and H.265).
* **Disk**: the pictures of ONE segment are kept in `media/tmp/NAME/` (PNG, about 3 to 6 MB each at 1440p, so a 9 s segment at blur 2 is 540 pictures, 2 to 3 GB; 4K is 2.25 times that) and are deleted when the segment has been encoded into its near-lossless clip (about 100 to 200 MB a segment at 1440p); the clips of a film (up to 2 GB in all for the showreel) are deleted when the film is made. The finished final film is about 150 to 400 MB at 1440p, and H.265 at 4K about the same. The 28 masters are about 100 MB (2.6 to 4.3 MB each), the web copies about 0.7 to 1 MB each.

Exact numbers of the last run are in `media/out/timings.json` (screenshots) and `media/out/trailers/*.timings.json` (films).

## Repeatable

Running the same screenshot twice gives the same picture to within a few pixels (measured: PSNR 57.9 dB between two runs made with different versions of the waiting code). The small differences were not traced to one cause (the water, cloud and light clocks follow the film's clock; a few things in the simulator still use the computer's clock, such as the retry timing of tiles that failed to load). Map tiles can change if the map servers' pictures change.

## Publishing masters

Pictures and films are not committed. To share them, make a GitHub release and upload:

```bash
tools/media/publish.sh                 # release media-YYYY-MM-DD
tools/media/publish.sh media-v2 web    # only the web copies and films
```

It needs the GitHub command line tool (`gh auth login`). A few small web images may be kept in `docs/media/` for the README; nothing else goes in git.

## Files

`run.mjs` (command, listing, progress summary), `args.mjs` (options), `lib.mjs` (presets, shot checks, browser session), `capture.mjs` (screenshots, contact sheet), `trailer.mjs` (film renderer: pictures, sub-frame blend, clips, the ffmpeg command), `moves.mjs` (camera-move library), `path.mjs` (keyframes, speed ramps, handheld, timeline and transitions, film checks), `look.mjs` (the film look, the ffmpeg graph, codecs, the ambient bed), `title.mjs` (the end-card tagline), `font.mjs` (WOFF2 to TrueType for ffmpeg), `shots.json`, `trailers/`, `publish.sh`, and in the simulator `src/cine.ts` with small guarded changes in `src/main.ts` and `src/scene.ts` (`look.free`, a free camera used only by films, with an optional `ground` allowance).

## What has to be rendered at the end

Nothing has been rendered in full yet: the films are rendered once, at the very end, after all other work. Then, on a machine with a free card and a built copy (`npm run build`):

```bash
npm run media                                              # 28 screenshots and the three films at 2560x1440, 30 fps, blur 2
npm run media -- --only trailer --res 4k --codec h265 --bits 10   # the 4K masters (H.265, 10-bit; much longer)
```

Then look at `media/out/index.html`, listen to nothing (no sound unless `--ambient` or `--music`), and check the first frame of each segment for loading pop-in (the log says how many pictures were taken before the scenery had settled).
