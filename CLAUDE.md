# FlightSim: instructions for agents

Start with [HANDOFF.md](HANDOFF.md): where the work stands, what to do next, and the design notes. [README.md](README.md) says what the simulator does; [ROADMAP.md](ROADMAP.md) lists the open work by area.

This repository is **public**. Never commit passwords, keys, server logins, addresses of people or other personal details, here or in issues.

## What the owner wants

- A free, open-source flight simulator in the browser, as close to Microsoft Flight Simulator in quality as it can be made (without claiming parity).
- It teaches VOR navigation, so radio navigation must be right. Where scenery and navigation accuracy compete, accuracy wins. The teaching aids are opt-in; the radios work the same with them off.
- Relaxed in tone, with no instructor features.
- Cessna 172 and Boeing 737 MAX 8 (Alaska Airlines paint), around Fairbanks and interior Alaska.
- **Desktop only. There is no phone or tablet version:** do not work on phone or touch layouts. The touch code stays, is still tested, and is unsupported.
- Plain static files, uploaded to ordinary cPanel hosting. No Node server, Vercel or database.
- Use the internet as needed, but never download the same file twice. Cache in `.cache/`.
- Test widely, and look at screenshots before saying a graphics change works.
- Everything goes on `main`. No side branches.
- The simulator has **no name yet** (#232). Do not use any product name in the UI, films, captions or docs.

## Publishing, CI and the integrator rule

**A push to `main` publishes.** CI runs the unit tests and the build as separate jobs, then every cockpit control in a real browser on **12 timing-balanced shards** (about 13 minutes, dealt out by `tools/controls-timings.json`, see `tools/controls-shards.mjs`), and only if all pass does it upload to https://webservices.apexengineeringak.com/flightsim/. A push that changes only documentation (`*.md`, `docs/`, `LICENSE`) skips the browser shards and the upload. Never upload by hand. Watch the run after pushing: `gh run watch`.

- **One integrator on `main` at a time.** Whoever integrates a wave pushes **once per wave**, watches the run, and if a shard fails **fixes forward** from the failing shard's log (`gh run view <id> --log`), not by reverting blindly. Other agents hold their work until the integrator is done.
- **Harden timing flakes.** A test that failed only because a runner was slow is a bug in the test: wait on the state (`until`), hold a key until the control has moved, never sleep a fixed time. Do not rerun and hope.
- After adding or slowing browser groups, refresh the timings: `node tools/controls-shards.mjs update <logs of green runs>`, then `node tools/controls-shards.mjs plan 12`.
- **A commit message saying `fixes #N` (or closes, resolves) closes the issue the moment it is pushed**, before the tests finish. So never write it. Refer to issues as `#N` only, and close them by hand after the run is green and you have looked at a screenshot.
- Commit trailers (for example `Co-Authored-By`) go at the very end of the message, after everything else.
- **Owner-only items**, which no agent can settle: #4 (real joystick or yoke), #9 (school-class laptop), #230 (Safari, sound by ear), #231 (USGS terms for the close imagery), #232 (the name), #245 (where to host large data). Do not close, answer or work around them.

## Commands

```bash
npm test                      # unit tests, a few minutes
npm run build                 # type check and build into dist/
node tools/controls.mjs [group…]                       # browser tests; CI runs all of them
node tools/shots.mjs <list.json> <out-dir>             # screenshots of the built sim
npm run media                                          # hero screenshots and films into media/out/ (tools/media/README.md)
```

`list.json` is `[[name, query, optionalScript], …]`; the query is a link as read by `src/ui/link.ts`, for example `view=outside&paused=1&lat=64.81&lon=-147.86&alt=900&hdg=20&month=6&hour=14`.

Chain them with `&&`, so that a failed type check does not leave you looking at the previous build.

## The development computer

- It is shared and has 15 GB of memory. Browser runs go through `tools/browser-guard.mjs`: each gets its own slot (lock, profile copy, ports), up to 4 at once (`MAX_BROWSERS`; the code's default is 3, set it to 4), and the guard refuses to start or stops a run when memory is low (`START_GB`, `STOP_GB`). Do not work around it; three with no guard once froze the machine.
- **Use the graphics card.** Run browser commands as `sg render -c "…"` (the user must be in the `render` group) with the default flag `--use-angle=gl-egl` (`CHROME_GL`). Software drawing (`--use-angle=swiftshader --enable-unsafe-swiftshader`) is about 5 times slower and shows a different picture; use it only to imitate a CI runner.
- Run the full browser suite on GitHub, not here. The owner wants the power saved.
