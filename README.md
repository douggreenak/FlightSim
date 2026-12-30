# FlightSim

A free, open-source flight simulator that runs in the web browser, made for learning VOR navigation and related skills in a relaxed way. It starts in Fairbanks and interior Alaska with a Cessna 172, followed by a Boeing 737 MAX 8 in Alaska Airlines livery.

**Status:** early. You can fly the Cessna 172 and a Boeing 737 MAX 8 around Fairbanks with two VOR receivers, DME, Morse identifiers and five VOR challenges. Terrain and satellite imagery stream in as you fly. See [ROADMAP.md](ROADMAP.md) and the issues.

## The 737 MAX 8

It has a primary flight display, a navigation display with VOR course and bearing needles, gear, flaps, speedbrake and an autopilot that holds heading, altitude, speed or a VOR course. The flight model is JSBSim's generic 737 adjusted to approximate MAX 8 size, weight and thrust, so treat its handling as a likeness. The 3D model is simple and original, painted in Alaska Airlines' colours without the face on the tail.

## Conditions

Choose the month, local time and visibility to practise in winter twilight or in murk. **Surprise wind** sets a wind you are not told, so you have to find the correction from the needle. Mountains block VOR, DME and identifier signals, as they do in real interior Alaska. Double-click the map to move the aircraft.

## Run it

```bash
npm install
npm run dev     # then open the address it prints
npm test
```

## Put it on a web server (GoDaddy)

The simulator is only static files. No server code, database or Vercel is needed.

1. `npm run build`
2. Upload **everything inside** `dist/` to `public_html/`, or to a folder such as `public_html/flightsim/`, with cPanel File Manager or FTP.
3. `dist/.htaccess` is a hidden file and must be uploaded too. In File Manager, turn on **Show Hidden Files**.
4. Open the site with `https://`. Browsers only allow joysticks on secure pages.

This assumes Linux (cPanel) hosting. Windows hosting ignores `.htaccess` and needs a `web.config` instead.

## Controls

Arrows pitch and roll, Z/X rudder, R/F throttle, I/K trim, [ ] flaps, Space brakes, P pause, V view, M map, G gear and N speedbrake (737), L easy handling, , and . for OBS 1, ; and ' for OBS 2 (Shift for 10°). Easy handling is on by default and holds your heading when you let go.

## Map data

| Data | Source | Terms |
|---|---|---|
| Elevation | AWS Terrain Tiles (Mapzen) | [Attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| Close imagery | USGS The National Map | Public domain per USGS. Its notes mention a license limit on downloading a 10 m Alaska product, worth confirming before wide release |
| Distant imagery | [Sentinel-2 cloudless 2016](https://s2maps.eu) by EOX | CC BY 4.0 |

Tiles load from those servers straight to the player's browser, not through your web host. The browser keeps them, so each is downloaded once. A new area is several megabytes.

## Updating navigation data

Download the current CSV set from the [FAA NASR subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/), then run `python3 tools/import_nasr.py <zip>`.

It is for learning and fun, not for real-world navigation.

## License

GPL-2.0-or-later. Third-party parts keep their own licenses, including JSBSim and its Cessna 172P model (`public/jsbsim/`), and the `@0x62/jsbsim-wasm` build (MIT).
