# FlightSim: instructions for agents

Start with [HANDOFF.md](HANDOFF.md): where the work stands and what to do next. [README.md](README.md) describes what the simulator does.

This repository is **public**. Never commit passwords, keys, server logins, addresses of people or other personal details, here or in issues.

## What the owner wants

- A free, open-source flight simulator in the browser, as close to Microsoft Flight Simulator in quality as it can be made.
- It teaches VOR navigation, so radio navigation must be right. Where scenery and navigation accuracy compete, accuracy wins.
- Relaxed in tone, with no instructor features.
- Cessna 172 and Boeing 737 MAX 8 (Alaska Airlines paint), around Fairbanks and interior Alaska.
- Plain static files, uploaded to ordinary cPanel hosting. No Node server, Vercel or database.
- Use the internet as needed, but never download the same file twice. Cache in `.cache/`.
- Test widely, and look at screenshots before saying a graphics change works.
- Everything goes on `main`. No side branches.

## Publishing

**A push to `main` publishes.** CI runs the unit tests, then every cockpit control in a real browser on eight runners, and only if all pass does it upload to https://webservices.apexengineeringak.com/flightsim/. Never upload by hand. Watch the run after pushing: `gh run watch`.

A commit that says `fixes #N` closes the issue as soon as it is pushed, before the tests finish. If the run fails, reopen what is not really fixed.

## Commands

```bash
npm test                      # unit tests, a few minutes
npm run build                 # type check and build into dist/
node tools/controls.mjs [group…]                       # browser tests; CI runs all of them
node tools/shots.mjs <list.json> <out-dir>             # screenshots of the built sim
```

`list.json` is `[[name, query, optionalScript], …]`; the query is a link as read by `src/ui/link.ts`, for example `view=outside&paused=1&lat=64.81&lon=-147.86&alt=900&hdg=20&month=6&hour=14`.

Chain them with `&&`, so that a failed type check does not leave you looking at the previous build.

## The development computer

- It is shared and has 15 GB of memory. Several browser runs may go at once (up to 3, `MAX_BROWSERS`): `tools/browser-guard.mjs` gives each its own slot (lock, profile copy, ports) and refuses to start or stops a run when memory is low (`START_GB`, `STOP_GB`). Do not work around it; three with no guard once froze the machine.
- Run the full browser suite on GitHub, not here. The owner wants the power saved.
- For the graphics card, run browser commands as `sg render -c "…"`.
