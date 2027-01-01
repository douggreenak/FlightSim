# The media pipeline

One command remakes every hero screenshot and trailer of FlightSim, the same way each time, so that after the simulator gets better you can run it again and get all the same pictures and films, only better.

```bash
npm run build                        # once, and again after you change the simulator
npm run media                        # everything: 28 screenshots, then both trailers
npm run media -- --only shots        # only the screenshots
npm run media -- --only trailer      # only the trailers
npm run media -- --only denali-winter-10k,alaska   # by name (shots and trailers share one list)
npm run media -- --quality draft     # quick and small, to see whether an idea works
npm run media -- --list              # what there is
```

Look at the results in `media/out/index.html` (open it in a browser): every picture with its caption, and the films.
Everything in `media/` is ignored by git, so pictures and films never end up in the repository.

## What you get

| Where | What |
| --- | --- |
| `media/out/shots/NAME.png` | lossless master (2560x1440 by default) |
| `media/out/web/NAME.webp`, `.jpg` | web copies, visually the same, about a tenth of the size |
| `media/out/trailers/NAME.mp4` | the films (H.264, yuv420p, faststart; `--codec h265` or `vp9` for others) |
| `media/out/index.html` | contact sheet of everything |
| `media/out/timings.json`, `trailers/*.timings.json` | how long each took |
| `media/tmp/` | working frames of a film, deleted after it is encoded |

## Options

| Option | Meaning |
| --- | --- |
| `--quality draft` or `final` | draft: 1280x720 shots on the Normal tier, films 960x540 at 24 fps with a fast encode. final (default): 2560x1440 shots on High, films 1920x1080 at 60 fps, CRF 15, slow preset |
| `--res 4k` (or `3840x2160`, `1440p`, `WxH`) | picture size; for films it replaces 1920x1080 |
| `--dsf 2` | device scale factor: draws a window half the size with twice the detail, as on a high-resolution screen; the pictures still come out at `--res` |
| `--tier high` | force a graphics tier (low, medium, normal, high) |
| `--fps 30` | film frame rate |
| `--segment cessna-landing` | make only that segment of a film (no captions), to check one part quickly |
| `--limit 3` | make only the first 3 seconds of each film (a test clip) |
| `--codec h265` / `vp9` | other film encoders |
| `--music song.mp3` | add a soundtrack (faded out over the last 2 s); films have no sound by default. A trailer file can also name one in `"music"` |
| `--pipe` | stream frames straight to ffmpeg instead of keeping them in `media/tmp` (no disk use, but an interrupted film cannot carry on) |
| `--skip-existing` | leave screenshots that are already in `media/out/shots` alone (to carry on after an interruption) |
| `--keep-frames` | keep the frames after encoding |

Environment variables (same as `tools/shots.mjs`): `CHROME` (browser program), `CHROME_GL` (its graphics flags, default `--use-angle=gl-egl`; on a machine without a card use `'--use-angle=swiftshader --enable-unsafe-swiftshader'`, which is very slow), `DIST` (another built copy of the simulator), `SLOT` (browser slot). The browser is started through `tools/browser-guard.mjs`, so it refuses to start when memory is low and shares the test browser slots and their saved map tiles (the first run downloads map pictures, later runs do not; it needs internet the first time).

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

## Editing the trailers: `tools/media/trailers/*.json`

A trailer is a list of **segments**. Each segment opens one link (aircraft, place, graphics) and then describes every frame by keyframes:

```json
{ "name": "denali-flyby", "duration": 9,
  "link": "aircraft=c172&view=outside&bare=1&lat=63.45&lon=-150.9&alt=10000&hdg=195&month=7&hour=15&clouds=0",
  "aircraft": [ { "t": 0, "lat": 63.45, "lon": -150.9, "alt": 10000, "hdg": 195, "ias": 110, "ease": "linear" },
                { "t": 9, "lat": 63.39, "lon": -150.92, "alt": 10000, "hdg": 195 } ],
  "camera": { "view": "outside", "mode": "free", "keys": [
      { "t": 0, "orbitR": 60, "orbitAz": -100, "orbitEl": 4, "lookAt": "aircraft", "fov": 50 },
      { "t": 9, "orbitR": 45, "orbitAz": -170, "orbitEl": 8, "lookAt": "aircraft", "fov": 50 } ] },
  "world": [ { "t": 0, "hour": 15 }, { "t": 9, "hour": 15.4 } ] }
```

* `aircraft` keys (each property is interpolated between the keys that mention it): `lat`, `lon`; `alt` (feet above the sea) **or** `agl` (feet the wheels are above the ground, 0 is on the ground: the height is worked out from the terrain once it has loaded, so runways are right); `hdg`, `pitch`, `roll` (degrees), `ias`, `gs`, `vs`, `gear` (0 to 1), `flaps` (0 to 1), `rpm` and `throttle`, `mixture` (Cessna), `n1` (737, percent).
* `camera.view` is `outside`, `cockpit` or `flyby`. With `"mode": "look"` (the default) the keys are `yaw`, `pitch` (degrees), `distance`, `tele`, `lens` (like the link's `yaw`, `pitch`, `zoom`, `lens`). With `"mode": "free"` the camera is placed by: `orbitR` (metres), `orbitAz` (degrees from straight behind; 90 is off the right wing, negative the left), `orbitEl`; or `dx`, `dy`, `dz` (metres east, north, up of the aircraft); or `lat`, `lon`, `alt`. It looks by `hdg`, `pitch`, `roll`, or `"lookAt": "aircraft"` (or `{ "lat", "lon", "alt" }`, plus `lookUp` metres), and has `fov` (vertical degrees).
* `world` keys: `hour` (fractions allowed, so a sunrise can move), `month`, `clouds` (0 to 7), `visibility` (miles), `air`. Discrete choices change at their key; `hour` blends.
* A key's `ease` says how the stretch to the *next* key is travelled: `spline` (default, a smooth curve through the keys with no stops), `linear`, `smooth`, `in`, `out`, `inOut` or `hold`. Angles take the short way round.
* Top level: `name`, `fps` (60), `size` ([1920, 1080]), `tier`, `fade` (dip to black at each segment's ends, seconds), `music`, and `overlays`: `{ "text", "sub", "from", "to", "at": "center" | "lower-left" | "lower-center", "size", "fade" }` in seconds of the film. Text is drawn by ffmpeg in B612 Bold (SIL OFL, unpacked from `public/fonts`).
* The maths lives in `tools/media/path.mjs` and is tested without a browser (`tests/media.test.ts`).

Add a trailer by adding a file; `npm run media` finds it. Segments with a 737 or the Cessna start with the right aircraft by their link; everything a segment changes is frame by frame, so a long flight is really a string of short segments.

## How long it takes, how much disk

Measured on the shared development computer, with a busy graphics card and up to three other renders and a Java job running beside it (a free card will be faster; the first run is slower because map tiles are downloaded, and it needs internet then):

* **Screenshot, draft** (1280x720, Normal tier): 14 s to 60 s each, about 35 s on average, of which 3 to 7 s is starting the page, the warm-up pictures 3 to 15 s and the rest waiting for tiles, trees and buildings (the Anchorage city shots are the slowest). The whole list of 28 takes about 15 minutes.
* **Screenshot, final** (2560x1440, High tier): about 70 s each (measured: 68 s for Denali). With `--dsf 2` (a 1280x720 window drawn at twice the detail) it took 170 s. Plan on half an hour for the 28.
* **Film frame**: about 2 to 3.5 s per frame at 960x540 on that computer (every frame waits for the tiles, takes a PNG and writes it; the first frame of each segment adds 15 to 50 s for starting a fresh browser, loading the link and the warm-up). The 3 s test clips took 2.0 s and 3.2 s per frame. So a 60 s film at 60 fps (3600 frames) is hours there: expect roughly 2 to 3 hours at 1080p on a free card, 6 hours or more on a congested one. `--fps 30` halves it; `--limit`, `--segment` and `--quality draft` check a change first. An interrupted film carries on where it stopped when the same command is run again.
* **Encoding** takes a few seconds for the drafts; final H.264 at CRF 15, preset slow takes a few minutes for 60 s of 1080p.
* **Disk**: frames in `media/tmp/NAME/` are PNG at roughly 2 to 4 MB each at 1080p (10 GB or more for the 60 s film at 60 fps; use `--pipe` to keep none) and are deleted after the encode. The finished final film is about 100 to 300 MB. The 28 masters are about 100 MB (2.6 to 4.3 MB each), the web copies about 0.7 to 1 MB each.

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

`run.mjs` (command), `args.mjs` (options), `lib.mjs` (presets, shot checks, browser session), `capture.mjs` (screenshots, contact sheet), `trailer.mjs` (film renderer and ffmpeg), `path.mjs` (keyframes), `font.mjs` (WOFF2 to TrueType for ffmpeg), `shots.json`, `trailers/`, `publish.sh`, and in the simulator `src/cine.ts` with small guarded changes in `src/main.ts` and `src/scene.ts` (`look.free`, a free camera used only by films).
