# Roadmap

Each phase is a GitHub milestone. The issues under it hold the detail.

| Phase | Goal | Done when |
|---|---|---|
| 0. Foundations | Project setup and the riskiest technical check | JSBSim runs a Cessna 172 in the browser |
| 1. First flight | Fly a 172 around Fairbanks | A user can take off, fly and land at Fairbanks over real terrain |
| 2. VOR training | The reason the project exists | A user can tune, identify, intercept and track VOR radials, and the math is tested |
| 3. Public release | Ready to share | Hosted and documented |
| 4. 737 MAX 8 | Second aircraft | The MAX 8 flies with its own instruments and Alaska Airlines livery |
| Later | ILS, ADF, GPS, weather | Done |

Still open: testing with real joystick hardware, a school laptop and the public web host.

## Known limits

Not yet checked by anyone:

- Frame rate on a real graphics chip. All testing so far used software rendering.
- A real joystick or yoke, a real touch screen, and Safari.
- The sound, by ear.
- An actual upload to the web host.
- A person flying: takeoffs, landings and the challenges have been run by tests and scripted key presses.

Known and not fixed:

- The ILS back course is not modelled.
- A few small humps stand in Cook Inlet. They are in the source elevation data.
- Close to the ground the town imagery is soft, road edges can look wavy, and faint seams show between some map tiles.

## Principles

- **VOR behavior comes first.** Where scenery and navigation accuracy compete, accuracy wins.
- **Radials follow each station's published alignment** (FAA `MAG_VARN`), not current magnetic variation.
- **Free to use.** Data and assets must allow redistribution in an open project.
- **Runs on ordinary computers**, such as a school laptop. Performance targets are set in phase 1.

## Planned technology

These are starting choices, to be confirmed in phase 0.

- Flight model: JSBSim 1.2.4 as WebAssembly, from the `@0x62/jsbsim-wasm` package
- Hosting: static files on an ordinary web server (GoDaddy), no Vercel or server code
- Rendering: three.js (WebGL for now)
- Language: TypeScript, built with Vite
- Terrain: AWS Terrain Tiles elevation; USGS and EOX Sentinel-2 imagery
- Navigation data: FAA NASR 28-day subscription
