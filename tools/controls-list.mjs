import { readFileSync } from 'node:fs';

/** Every control, and what it should do. Run by tools/controls.mjs. */
const AIR = 'lat=64.75&lon=-147.9&alt=4000&hdg=38';
export const GROUPS = {};

/** The VOR training aids are off to start with and remembered once ticked: a test sets the box it needs. */
async function setTraining(t, on) {
  const { click, run } = t;
  const opened = await run("document.getElementById('settings').open");
  if (!opened) await click('#settings summary');
  if ((await run("document.getElementById('training').checked")) !== on) await click('#training');
  if (!opened) await click('#settings summary');
}

for (const [plane, id] of [['Cessna', 'c172'], ['737', 'b738max']]) {
  const jet = id === 'b738max';

  GROUPS[`${plane} keys on the ground`] = async t => {
    const { open, key, state, until, check, sleep, click } = t;
    await open(`aircraft=${id}`);
    let s = await state();
    check('starts on the runway, parked', s.parked && s.throttle === 0, s);
    for (const [code, field, sign] of [['ArrowLeft', 'aileron', -1], ['ArrowRight', 'aileron', 1], ['ArrowUp', 'elevator', 1], ['ArrowDown', 'elevator', -1], ['KeyZ', 'rudder', -1], ['KeyX', 'rudder', 1]]) {
      // Held until the control has moved (on a slow runner 600 ms of holding is a fraction of that in flight).
      await t.keyDown(code);
      s = await until(x => x[field] * sign > 0.2, 20000);
      await t.keyUp(code);
      check(`${code} moves the ${field}`, s[field] * sign > 0.2, s[field]);
      s = await until(x => x[field] === 0, 4000);
      check(`${code} let go centres the ${field}`, s[field] === 0, s[field]);
    }
    for (const code of ['Space', 'KeyB']) {
      s = await key(code, 500);
      check(`${code} brakes`, s.brake === 1, s.brake);
      check(`${code} let go releases`, (await state()).brake === 0);
    }
    for (const [up, down] of [['KeyR', 'KeyF'], ['PageUp', 'PageDown']]) {
      const was = (await state()).throttle;
      // Wait on the state, not the clock: drawn in software the simulator runs in slow motion and the throttle moves with it.
      await t.keyDown(up);
      s = await until(x => x.throttle > was + 0.25, 4000);
      await t.keyUp(up);
      check(`${up} adds power`, s.throttle > was + 0.2, [was, s.throttle]);
      const high = s.throttle;
      await t.keyDown(down);
      s = await until(x => x.throttle < high - 0.2, 6000);
      check(`${down} takes it off`, s.throttle < high - 0.2, [high, s.throttle]);
      await until(x => x.throttle === 0, 6000);
      await t.keyUp(down);
    }
    for (const [up, down] of [['KeyI', 'KeyK'], ['Home', 'End']]) {
      const was = (await state()).trim;
      // Held until the trim has moved (on a slow runner a second of holding is a fraction of a second of flight).
      await t.keyDown(up);
      s = await until(x => x.trim > was + 0.05, 20000);
      await t.keyUp(up);
      check(`${up} trims nose down/up one way`, s.trim > was + 0.05, [was, s.trim]);
      const high = s.trim;
      await t.keyDown(down);
      s = await until(x => x.trim < high - 0.05, 20000);
      await t.keyUp(down);
      check(`${down} trims the other way`, s.trim < high - 0.05, [high, s.trim]);
    }
    const steps = jet ? 8 : 3;
    for (let i = 0; i < steps; i++) await key('BracketRight');
    s = await until(x => x.flapsPos > 0.98, 60000);
    check(`] ${steps} times gives full flap`, s.flaps === 1 && s.flapsPos > 0.98, [s.flaps, s.flapsPos]);
    for (let i = 0; i < steps; i++) await key('BracketLeft');
    s = await until(x => x.flapsPos < 0.02, 60000);
    check('[ brings the flaps up', s.flaps === 0 && s.flapsPos < 0.02, [s.flaps, s.flapsPos]);
    if (!jet) {
      s = await key('Digit9', 2500);
      check('9 leans the mixture', s.mixture < 0.8, s.mixture);
      s = await key('Digit0', 5000);
      check('0 richens it', s.mixture > 0.95, s.mixture);
    }
    await key('KeyG');
    check('G leaves the gear down on the ground', (await state()).gear === 1);
    if (jet) {
      await key('KeyN');
      s = await until(x => x.brakePos > 0.9, 15000);
      check('N raises the speedbrake', s.speedbrake === 1 && s.brakePos > 0.9, [s.speedbrake, s.brakePos]);
      await key('KeyN');
      s = await until(x => x.brakePos < 0.05, 15000);
      check('N stows it', s.speedbrake === 0 && s.brakePos < 0.05, [s.speedbrake, s.brakePos]);
    }
    for (const want of ['panel', 'outside', 'flyby', 'cockpit']) {
      await key('KeyV');
      s = await until(x => x.view === want, 2000);
      check(`V gives the ${want} view`, s.view === want, s.view);
    }
    await key('KeyP');
    check('P pauses', (await until(x => x.paused, 2000)).paused);
    await key('KeyP');
    check('P again carries on', !(await until(x => !x.paused, 2000)).paused);
    const hidden = () => t.run("document.getElementById('map').hidden");
    const was = await hidden();
    await key('KeyM');
    check('M hides or shows the map', (await hidden()) !== was);
    await key('KeyM');
    // H opens the controls sheet beside the view and flying goes on; any key closes it. The Radios button puts the instruments away.
    const sheet = () => t.run("document.getElementById('helpBox').open");
    await key('KeyH');
    check('H opens the controls sheet', await sheet());
    check('the controls sheet does not pause the flight', !(await state()).paused);
    await key('KeyQ');
    check('any key closes the controls sheet', !(await sheet()));
    await key('KeyH');
    await key('KeyH');
    check('H again closes it, and does not open it again', !(await sheet()));
    const shown = () => t.run("!document.querySelector('footer').hasAttribute('hidden')");
    await click('#panelToggle');
    check('the Radios button hides the instruments', !(await shown()));
    await click('#panelToggle');
    check('and shows them again', await shown());
    const leveler = () => t.run("document.getElementById('leveler').checked");
    const easy = await leveler();
    await key('KeyL');
    check('L switches easy handling', (await leveler()) !== easy);
    await key('KeyL');
    for (const [code, radio, step] of [['Period', 1, 1], ['Comma', 1, -1], ['Quote', 2, 1], ['Semicolon', 2, -1]]) {
      const box = `[aria-label="OBS ${radio}"]`;
      for (const shift of [false, true]) {
        const before = +(await t.value(box));
        await key(code, 80, shift);
        const after = +(await t.value(box));
        check(`${shift ? 'Shift+' : ''}${code} turns OBS ${radio} by ${step * (shift ? 10 : 1)}`, (after - before + 360) % 360 === (step * (shift ? 10 : 1) + 360) % 360, [before, after]);
      }
    }
  };

  GROUPS[`${plane} flying`] = async t => {
    const { open, key, state, until, check, sleep } = t;
    await open(`aircraft=${id}&${AIR}`);
    let s = await state();
    check('starts in the air', !s.parked && s.alt > 3500, s.alt);
    const start = s;
    await t.keyDown('ArrowRight');
    s = await until(x => x.roll > 10, 20000);
    await t.keyUp('ArrowRight');
    check('right arrow rolls right', s.roll > 10, s.roll);
    await t.keyDown('ArrowLeft');
    s = await until(x => x.roll < -10, 30000);
    await t.keyUp('ArrowLeft');
    check('left arrow rolls left', s.roll < -10, s.roll);
    await until(x => Math.abs(x.roll) < 3, 20000);
    let was = (await state()).pitch;
    await t.keyDown('ArrowDown');
    s = await until(x => x.pitch > was + 3, 15000);
    await t.keyUp('ArrowDown');
    check('down arrow raises the nose', s.pitch > was + 3, [was, s.pitch]);
    was = s.pitch;
    await t.keyDown('ArrowUp');
    s = await until(x => x.pitch < was - 3, 15000);
    await t.keyUp('ArrowUp');
    check('up arrow lowers the nose', s.pitch < was - 3, [was, s.pitch]);
    if (jet) {
      await key('KeyG');
      s = await until(x => x.gearPos > 0.98, 40000);
      check('G lowers the gear in flight', s.gear === 1 && s.gearPos > 0.98, [s.gear, s.gearPos]);
      await key('KeyG');
      s = await until(x => x.gearPos < 0.02, 40000);
      check('G raises it again', s.gear === 0 && s.gearPos < 0.02, [s.gear, s.gearPos]);
      await key('KeyJ');
      s = await state();
      check('J does nothing in the air', s.reverse === 0 && s.reverser === 0, [s.reverse, s.reverser]);
    } else {
      await t.keyDown('Digit9');
      s = await until(x => x.mixture === 0 && x.rpm < start.rpm - 500, 40000);
      await t.keyUp('Digit9');
      check('mixture at cut-off stops the engine making power', s.rpm < start.rpm - 500, [start.rpm, s.rpm]);
      await t.keyDown('Digit0');
      s = await until(x => x.rpm > start.rpm - 300, 40000);
      await t.keyUp('Digit0');
      check('and it picks up again when rich', s.rpm > start.rpm - 300, [start.rpm, s.rpm]);
    }
  };

  GROUPS[`${plane} trim`] = async t => {
    const { open, state, until, check, keyDown, keyUp, click, run, spot, mouse } = t;
    // With easy handling off, so that only the trim moves the nose.
    const fresh = async () => {
      await open(`aircraft=${id}&${AIR}`);
      await run("document.getElementById('leveler').checked = false");
      return (await state()).pitch;
    };
    for (const [code, way] of [['KeyK', 1], ['KeyI', -1], ['End', 1], ['Home', -1]]) {
      const was = await fresh();
      await keyDown(code);
      const s = await until(x => (x.pitch - was) * way > 2, 8000);
      await keyUp(code);
      check(`${code} trims the nose ${way > 0 ? 'up' : 'down'}`, (s.pitch - was) * way > 2, [was, s.pitch]);
    }
    for (const [what, way] of [['trimUp', 1], ['trimDown', -1]]) {
      const was = await fresh();
      await run("window.dispatchEvent(new Event('touchstart'))");
      const at = await spot(`#touch [data-do=${what}]`);
      await mouse('mousePressed', at.x, at.y);
      const s = await until(x => (x.pitch - was) * way > 2, 8000);
      await mouse('mouseReleased', at.x, at.y);
      check(`the touch button "${what}" moves the nose ${way > 0 ? 'up' : 'down'}`, (s.pitch - was) * way > 2, [was, s.pitch]);
    }
    for (const [i, way, name] of [[0, 1, 'Trim nose up'], [1, -1, 'Trim nose down']]) {
      const was = await fresh();
      await run(`localStorage.removeItem('controller'); localStorage.setItem('buttons', JSON.stringify({ ${way > 0 ? 'trimUp' : 'trimDown'}: ${i} }))`);
      const again = await fresh();
      await run(`window.pad = { id: 'test pad', axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, k) => ({ pressed: k === ${i} })) }`);
      const s = await until(x => (x.pitch - again) * way > 2, 8000);
      check(`the joystick button "${name}" does that`, (s.pitch - again) * way > 2, [again, s.pitch]);
    }
    await run("localStorage.removeItem('buttons')");
  };

  GROUPS[`${plane} autopilot`] = async t => {
    const { open, state, until, check, click, enter, sleep } = t;
    await open(`aircraft=${id}&${AIR}`);
    let s = await state();
    const near = (a, b, by) => Math.abs(((a - b + 540) % 360) - 180) < by;
    const want = Math.round((s.hdg + 40) % 360);
    await enter('[aria-label="Autopilot heading"]', want);
    await click('#mcp [data-m=hdg]');
    s = await until(x => near(x.hdg, want, 3), 90000);
    check('HDG turns to the heading set', s.modes.hdg === want && near(s.hdg, want, 3), [want, s.hdg]);
    const height = Math.round(s.alt / 100) * 100 + 500;
    await enter('[aria-label="Autopilot altitude"]', height);
    await click('#mcp [data-m=alt]');
    s = await until(x => Math.abs(x.alt - height) < 60, 150000);
    check('ALT climbs to the altitude set and holds', Math.abs(s.alt - height) < 60, [height, s.alt]);
    if (jet) {
      await enter('[aria-label="Autopilot speed"]', 230);
      await click('#mcp [data-m=spd]');
      s = await until(x => Math.abs(x.ias - 230) < 5, 150000);
      check('SPD holds the speed set', Math.abs(s.ias - 230) < 5, s.ias);
      await click('#mcp [data-m=spd]');
      check('SPD again lets go', (await state()).modes.spd === null);
    }
    await click('#mcp [data-m=hdg]');
    check('HDG again lets go', (await until(x => x.modes.hdg === null, 2000)).modes.hdg === null);
    await click('#mcp [data-m=alt]');
    check('ALT again lets go', (await until(x => x.modes.alt === null, 2000)).modes.alt === null);
    await click('#mcp [data-m=nav]');
    check('VOR (NAV 1) engages', (await until(x => x.modes.nav, 2000)).modes.nav);
    await click('#mcp [data-m=hdg]');
    check('HDG takes over from VOR', !(await until(x => !x.modes.nav, 2000)).modes.nav);
    await click('#mcp [data-m=app]');
    check('APP arms', (await until(x => x.modes.app, 2000)).modes.app);
    await click('#mcp [data-m=app]');
    check('APP again lets go', !(await until(x => !x.modes.app, 2000)).modes.app);
    await t.key('ArrowRight', 900);
    check('moving the stick takes over from the autopilot', (await state()).modes.hdg === null);
  };
}

/** A rejected take-off: power off and reverse. (Its own group, opening its own page, so that CI can run it beside the take-off.) */
GROUPS['737 rejected take-off'] = async t => {
  const { open, key, until, check, keyDown, keyUp } = t;
  await open('aircraft=b738max');
  await keyDown('KeyR');
  await until(x => x.ias > 100, 120000);
  await keyUp('KeyR');
  await keyDown('KeyF');
  let s = await until(x => x.throttle === 0, 20000);
  await keyUp('KeyF');
  s = await until(x => x.spoilers > 0.5, 15000);
  check('ground spoilers rise by themselves', s.spoilers > 0.5, s.spoilers);
  await key('KeyJ');
  s = await until(x => x.reverser > 0.9, 15000);
  check('J deploys reverse thrust on the ground', s.reverse === 1 && s.reverser > 0.9, [s.reverse, s.reverser]);
  await key('KeyJ');
  s = await until(x => x.reverser < 0.05, 15000);
  check('J again stows it', s.reverse === 0 && s.reverser < 0.05, [s.reverse, s.reverser]);
  await keyDown('Space');
  s = await until(x => x.ias < 25, 90000);
  await keyUp('Space');
  check('the brakes stop it', s.ias < 25, s.ias);
};

for (const [plane, id] of [['Cessna', 'c172'], ['737', 'b738max']]) {
  const jet = id === 'b738max';

  GROUPS[`${plane} takeoff and stopping`] = async t => {
    const { open, key, state, until, check, keyDown, keyUp } = t;
    await open(`aircraft=${id}`);
    for (let i = 0; i < (jet ? 3 : 0); i++) await key('BracketRight');
    await keyDown('KeyR');
    await until(x => x.ias > (jet ? 140 : 55), 120000);
    await keyUp('KeyR');
    let s = await state();
    check('full power from the runway reaches flying speed', s.ias > (jet ? 130 : 50) && s.throttle === 1, [s.ias, s.throttle]);
    // Easy handling keeps the wings level, as nobody is minding them.
    await t.run("(() => { const box = document.getElementById('leveler'); if (!box.checked) box.click(); return box.checked; })()");
    // A pilot inside the page, who looks at every frame: pulls until the nose is up, then eases off.
    // From out here a slow machine would leave the key down, or up, for far too long.
    const ground = s.alt;
    s = JSON.parse(await t.run(`new Promise(done => {
      const press = type => document.body.dispatchEvent(new KeyboardEvent(type, { code: 'ArrowDown', key: 'ArrowDown', bubbles: true }));
      const end = Date.now() + 90000;
      let held = false, trail = [], frame = 0;
      const look = () => {
        const s = JSON.parse(document.body.dataset.controls);
        // Where it went, to explain a failure: height gained, pitch, roll and speed.
        if (frame++ % 10 === 0) trail = [...trail.slice(-11), [s.alt - ${ground}, s.pitch, s.roll, s.ias].map(Math.round).join('/')];
        if (s.wreck || s.alt >= ${ground} + 100 || Date.now() > end) { press('keyup'); return done(JSON.stringify({ ...s, trail: trail.join(' ') })); }
        const pull = s.pitch < 7;
        if (pull !== held) press((held = pull) ? 'keydown' : 'keyup');
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    })`));
    check('pulling back takes off', !s.wreck && s.alt >= ground + 100, [s.wreck, s.alt, ground, s.trail]);
    await key('KeyL');
  };

  // The rudder steers the nose wheel on the ground (src/sim/steering.ts): at taxi speed the aircraft turns with it.
  GROUPS[`${plane} taxi steering`] = async t => {
    const { open, state, until, check, keyDown, keyUp } = t;
    await open(`aircraft=${id}`);
    // A little power to get rolling (releases the parking brake), then off again to coast at walking pace.
    await keyDown('KeyR');
    let s = await until(x => x.gs > 4, 60000);
    await keyUp('KeyR');
    await keyDown('KeyF');
    await until(x => x.throttle < 0.05, 20000);
    await keyUp('KeyF');
    s = await state();
    check('rolling on the apron', s.gs > 2 && s.gs < 30, s.gs);
    const h0 = s.hdg;
    await keyDown('KeyX');
    let peak = 0;
    s = await until(x => { peak = Math.max(peak, x.steerDeg); return ((x.hdg - h0 + 540) % 360) - 180 > 15; }, 40000);
    await keyUp('KeyX');
    check('full right rudder turns the nose wheel to the right', peak > (jet ? 8 : 3), peak);
    check('and the aircraft turns right at taxi speed', ((s.hdg - h0 + 540) % 360) - 180 > 15, [h0, s.hdg, s.gs]);
    s = await until(x => x.rudder === 0, 5000);
    s = await until(x => Math.abs(x.steerDeg) < 1.5, 8000);
    check('the wheel comes back to centre when the rudder is let go', Math.abs(s.steerDeg) < 1.5, s.steerDeg);
  };

  GROUPS[`${plane} toolbar`] = async t => {
    const { open, state, until, check, click, enter, value, text, run, sleep } = t;
    await open(`aircraft=${id}`);
    const home = await state();
    await click('#pause');
    check('Pause button pauses', (await until(x => x.paused, 2000)).paused);
    await click('#pause');
    check('and resumes', !(await until(x => !x.paused, 2000)).paused);
    await click('#chase');
    check('View button changes the view', (await until(x => x.view !== 'cockpit', 2000)).view === 'panel');
    for (let i = 0; i < 3; i++) await click('#chase');
    const starts = JSON.parse(await run("JSON.stringify([...document.querySelector('#start').options].map(o => o.text))"));
    for (let i = starts.length - 1; i >= 0; i--) {
      await enter('#start', i);
      await sleep(1500);
      const air = /In the air|approach|Sightseeing/.test(starts[i]);
      // A ground start waits (briefly) for the ground under it to load, so the state still shows the last start for a while on a slow runner.
      const s = await until(x => x.alt > 0 && !x.wreck && x.parked === !air, 30000);
      check(`start "${starts[i]}"`, !s.wreck && s.parked === !air, { parked: s.parked, alt: Math.round(s.alt), wreck: s.wreck });
    }
    await enter('#start', 1);
    await sleep(3000);
    const moved = await state();
    await click('#reset');
    await sleep(1500);
    check('Restart goes back to the start', Math.abs((await state()).lat - 64.6) < 0.01, [moved.lat, (await state()).lat]);
    // The training aids are off to start with: Help says so and hides the VOR guide until the box is ticked.
    await click('#help');
    check('Help opens', await run("document.getElementById('helpBox').open"));
    check('the VOR guide is hidden while the training aids are off', await run("document.getElementById('toVorHelp').hidden && document.getElementById('vorLesson').hidden && !document.getElementById('vorOff').hidden"));
    await click('#helpBox form button');
    await setTraining(t, true);
    await click('#help');
    check('ticking the training aids shows the VOR guide', await run("!document.getElementById('toVorHelp').hidden && !document.getElementById('vorLesson').hidden && document.getElementById('vorOff').hidden"));
    await click('#toVorHelp');
    check('its VOR button scrolls to the guide', (await run("document.getElementById('helpBox').scrollTop")) > 100);
    await click('#helpBox form button');
    check('Close closes it', !(await run("document.getElementById('helpBox').open")));
    await click('#settings summary');
    check('Weather and settings opens', await run("document.getElementById('settings').open"));
    await enter('#windDir', 120);
    await enter('#windKts', 25);
    check('wind boxes take a wind', (await value('#windDir')) === '120' && (await value('#windKts')) === '25');
    await click('#surprise');
    check('Surprise wind hides the wind', (await value('#windKts')) === '' && (await text('#surprise')) === 'Show wind');
    await click('#surprise');
    check('Show wind shows it', (await value('#windKts')) !== '' && (await text('#surprise')) === 'Surprise wind');
    await enter('#aloftDir', 200);
    await enter('#aloftKts', 30);
    for (const [box, v] of [['#month', 1], ['#hour', 23], ['#visibility', 3], ['#airKind', 'smoke'], ['#airKind', 'fog'], ['#airKind', 'inversion'], ['#airKind', 'auto'], ['#clouds', '1 1800 6000 1'], ['#quality', 'high'], ['#quality', 'normal'], ['#quality', 'medium'], ['#quality', 'auto'], ['#quality', 'low']]) {
      await enter(box, v);
      await sleep(700);
      check(`${box} takes ${v}`, (await value(box)) === String(v) && !(await state()).wreck);
    }
    for (const box of ['#hsi', '#airways', '#explain', '#sounds', '#drift', '#leveler']) {
      const was = await run(`document.querySelector('${box}').checked`);
      await click(box);
      check(`${box} ticks and unticks`, (await run(`document.querySelector('${box}').checked`)) !== was);
      if (box !== '#drift') await click(box);
    }
    // Remembered between visits, and off again afterwards so that the other groups start as a new visitor does.
    await setTraining(t, false);
    check('the training aids can be switched off again', await run("localStorage.getItem('set-training') === '0' && document.getElementById('challenge').hidden && document.getElementById('explainLabel').hidden"));
    await enter('#start', 1);
    await sleep(1500);
    await run("document.querySelector('#drift').checked = true");
    const drifted = await until(x => x.gyroError > 0.03, 20000);
    check('Gyro drift drifts', drifted.gyroError > 0.03, drifted.gyroError);
    await run("document.querySelector('#drift').checked = false");
    await click('#sync');
    check('Align gyro puts it right', (await until(x => x.gyroError === 0, 2000)).gyroError === 0);
    await enter('#setting', '29.50');
    check('altimeter setting takes a figure', (await value('#setting')) === '29.50');
    await click('#live');
    await sleep(8000);
    const note = await text('#liveNote');
    check('Live weather answers', /Alaska time/.test(note), note);
    const kept = await run("localStorage.getItem('set-hsi')");
    check('switches are remembered', kept !== null, kept);
  };

  GROUPS[`${plane} radios, GPS and map`] = async t => {
    const { open, state, until, check, click, enter, value, text, run, sleep } = t;
    await open(`aircraft=${id}&${AIR}`);
    // NAV 2 and the ADF are folded into one line until opened.
    check('NAV 2 and the ADF start folded away', !(await run("document.querySelector('details.more').open")));
    await click('details.more summary');
    check('their line opens them', await run("document.querySelector('details.more').open"));
    for (const n of [1, 2]) {
      const freq = `[aria-label="NAV ${n} frequency"]`, standby = `[aria-label="NAV ${n} standby"]`, obs = `[aria-label="OBS ${n}"]`;
      await enter(freq, '115.80');
      await enter(standby, '108.60');
      await click(`js:document.querySelectorAll('.radio .swap')[${n - 1}]`);
      check(`NAV ${n} ⇄ swaps`, +(await value(freq)) === 108.6 && +(await value(standby)) === 115.8, [await value(freq), await value(standby)]);
      await enter(obs, 90);
      for (const [d, add] of [[-10, -10], [-1, -1], [1, 1], [10, 10]]) {
        const before = +(await value(obs));
        await click(`js:document.querySelectorAll('.radio')[${n - 1}].querySelector('button[data-d="${d}"]')`);
        check(`NAV ${n} OBS button ${d}`, +(await value(obs)) === before + add, [before, await value(obs)]);
      }
      const ident = `js:document.querySelectorAll('.radio .ident')[${n - 1}]`;
      await click(ident);
      check(`NAV ${n} Ident on`, (await run(`${ident.slice(3)}.getAttribute('aria-pressed')`)) === 'true');
      await click(ident);
      check(`NAV ${n} Ident off`, (await run(`${ident.slice(3)}.getAttribute('aria-pressed')`)) === 'false');
      await click(`js:document.querySelectorAll('.radio details summary')[${n - 1}]`);
      check(`NAV ${n} station notes open`, await run(`document.querySelectorAll('.radio details')[${n - 1}].open`));
    }
    await sleep(1500);
    check('DME reads a distance', /DME [\d.]+ NM/.test(await text('.radio .dme')), await text('.radio .dme'));
    await enter('[aria-label="ADF frequency"]', 257);
    await sleep(500);
    check('ADF names its station', (await run("document.querySelector('[aria-label=\"ADF frequency\"]').parentElement.querySelector('span').textContent")) === 'CUN');
    const adfIdent = "js:document.querySelector('[aria-label=\"ADF frequency\"]').parentElement.querySelector('.ident')";
    await click(adfIdent);
    check('ADF Ident on', (await run(`${adfIdent.slice(3)}.getAttribute('aria-pressed')`)) === 'true');
    await click(adfIdent);
    check('ADF Ident off', (await run(`${adfIdent.slice(3)}.getAttribute('aria-pressed')`)) === 'false');
    await click("js:[...document.querySelectorAll('.radio summary')].find(s => s.textContent === 'GPS')");
    await enter('.route', 'ENN');
    await click('.route + button');
    await sleep(500);
    check('GPS Go gives a route', /→ ENN/.test(await text('.radio .out')), await text('.radio .out'));
    const follow = "js:document.querySelector('.route').closest('details').querySelector('input[type=checkbox]')";
    check('GPS ticks follow', await run(`${follow.slice(3)}.checked`));
    await click(follow);
    check('follow can be unticked', !(await run(`${follow.slice(3)}.checked`)));
    await click('.clear');
    await sleep(300);
    check('GPS ✕ clears', (await text('.radio .out')) === 'No route', await text('.radio .out'));
    await enter('.route', 'ZZZZZ');
    await click('.route + button');
    await sleep(500);
    check('GPS says when it does not know a name', (await text('.radio .out')) !== 'No route' && !/→/.test(await text('.radio .out')), await text('.radio .out'));
    let r = (await state()).radius;
    await click('#zoomIn');
    check('map + zooms in', (await until(x => x.radius < r, 2000)).radius === r / 2);
    await click('#zoomOut');
    check('map − zooms out', (await until(x => x.radius === r, 2000)).radius === r);
    await click('#fit');
    check('Whole flight fits the map', (await state()).radius !== undefined && !(await run("document.getElementById('map').hidden")));
    await click('#mapToggle');
    check('Hide map hides', await run("document.getElementById('map').hidden"));
    await click('#mapToggle');
    check('Show map shows', !(await run("document.getElementById('map').hidden")));
    const before = await state();
    const at = await t.spot('#map');
    await t.mouse('mousePressed', at.x + 60, at.y - 60);
    await t.mouse('mouseReleased', at.x + 60, at.y - 60);
    await t.mouse('mousePressed', at.x + 60, at.y - 60, { clickCount: 2 });
    await t.mouse('mouseReleased', at.x + 60, at.y - 60, { clickCount: 2 });
    await sleep(2000);
    const after = await state();
    check('double-clicking the map moves there', after.lat > before.lat + 0.02 && after.lon > before.lon + 0.02, [before.lat, after.lat, before.lon, after.lon]);
  };

  GROUPS[`${plane} replay and view`] = async t => {
    const { open, key, state, until, check, click, enter, value, run, sleep, mouse } = t;
    await open(`aircraft=${id}&${AIR}`);
    await sleep(6000);
    // A replay needs about two seconds of flight recorded, which a slow runner draws late: ask again until it starts.
    for (let i = 0; i < 20 && !(await state()).replay; i++) {
      await click('#replayToggle');
      await sleep(1500);
    }
    let s = await until(x => x.replay, 3000);
    check('Replay starts', s.replay && s.view === 'outside', s.view);
    const playing = s.replay?.playing;
    await click('#replayPlay');
    check('its Pause pauses', (await state()).replay.playing !== playing);
    await enter('#replayAt', 1);
    check('the slider goes to a moment', Math.abs((await until(x => x.replay.at === 1, 2000)).replay.at - 1) < 0.2);
    await enter('#replaySpeed', 4);
    check('speed can be set', (await value('#replaySpeed')) === '4');
    await click('#replayPlay');
    check('Play plays', (await until(x => x.replay.at > 1, 4000)).replay.at > 1);
    await key('KeyV');
    check('V swaps to fly-by', (await until(x => x.view === 'flyby', 2000)).view === 'flyby');
    await click('#replayEnd');
    s = await until(x => !x.replay, 3000);
    check('Back to flying', !s.replay && !s.paused && s.view === 'cockpit', [s.paused, s.view]);
    await key('KeyY');
    check('Y starts a replay too', !!(await until(x => x.replay, 3000)).replay);
    await key('KeyY');
    check('and ends it', !(await until(x => !x.replay, 3000)).replay);
    // Looking about, outside.
    await key('KeyV');
    await key('KeyV');
    await mouse('mousePressed', 700, 300);
    for (let i = 1; i <= 5; i++) await mouse('mouseMoved', 700 + i * 30, 300 + i * 10, { buttons: 1 });
    await mouse('mouseReleased', 850, 350);
    s = await state();
    check('dragging looks around', Math.abs(s.look.yaw) > 0.2 && Math.abs(s.look.pitch) > 0.05, s.look);
    await t.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 300, deltaX: 0, deltaY: 300 });
    await sleep(400);
    check('the wheel zooms', (await state()).look.distance > 1.1, (await state()).look.distance);
    await key('KeyC');
    s = await state();
    check('C looks ahead again', s.look.yaw === 0 && s.look.pitch === 0 && s.look.distance === 1, s.look);
  };
}

/** The 737 flight management computer, on its pop-up keypad: a route made on the pages is flown by the GPS. */
GROUPS['737 CDU and route'] = async t => {
  const { open, check, click, run, sleep, text } = t;
  await open(`aircraft=b738max&${AIR}`);
  await sleep(1000);
  check('the CDU button shows for the 737', await run("!document.getElementById('cduOpen').hidden"));
  check('the CDU pad starts shut', await run("document.getElementById('cdu').hidden"));
  await click('#cduOpen');
  check('the CDU button opens the pad', await run("!document.getElementById('cdu').hidden"));
  const press = async (...keys) => { for (const k of keys) await click(`#cdu [data-cdu="${k}"]`); };
  const screen = () => run("JSON.stringify([...document.querySelectorAll('#cdu .lsk button')].length)");
  check('the pad has six line keys a side', (await screen()) === '12', await screen());
  await press('RTE', 'P', 'A', 'F', 'A', 'L1', 'P', 'A', 'N', 'C', 'R1');
  check('a route being made lights EXEC', await run("document.querySelector('#cdu [data-cdu=\"EXEC\"]').classList.contains('lit')"));
  check('nothing is flown before EXEC', (await text('.radio .out')) === 'No route', await text('.radio .out'));
  await press('EXEC');
  await sleep(500);
  check('EXEC gives the GPS the route', /→ PANC/.test(await text('.radio .out')), await text('.radio .out'));
  check('and the needle follows it', await run("document.querySelector('.route').closest('details').querySelector('input[type=checkbox]').checked"));
  await press('LEGS');
  await press('DIR INTC', 'E', 'N', 'N', 'L1');
  check('a direct-to waits for EXEC too', await run("document.querySelector('#cdu [data-cdu=\"EXEC\"]').classList.contains('lit')"));
  await press('EXEC');
  await sleep(500);
  check('and then flies to the fix', /→ ENN/.test(await text('.radio .out')), await text('.radio .out'));
  await click('#cdu .close');
  check('✕ shuts the pad', await run("document.getElementById('cdu').hidden"));
};

/** The 737 systems layer: the ordinary start is untouched; cold and dark starts from the battery. */
GROUPS['737 systems'] = async t => {
  const { open, state, until, check, click, run, sleep, text } = t;
  await open('aircraft=b738max');
  await sleep(800);
  let s = await state();
  check('the ordinary start has power and both engines running', s.systems.main && s.systems.engines.every(e => e === 'run'), s.systems);
  check('the Systems button shows for the 737', await run("!document.getElementById('systemsOpen').hidden"));
  check('the Systems pad starts shut', await run("document.getElementById('systems').hidden"));
  await click('#systemsOpen');
  check('the button opens the pad', await run("!document.getElementById('systems').hidden"));
  check('the pad says both engines are running', /Both engines are running/.test(await text('#systems .hint')), await text('#systems .hint'));
  await click('#systems .page');
  check('the display button turns to the engines', /engines/.test(await text('#systems .page')), await text('#systems .page'));
  await click('#systems .page');
  await click('#systems .down');
  s = await until(x => x.systems.engines.every(e => e !== 'run'), 8000);
  check('Shut down stops both engines', s.systems.engines.every(e => e !== 'run'), s.systems.engines);
  await click('#systems .close');
  check('✕ shuts the pad', await run("document.getElementById('systems').hidden"));
  // Cold and dark.
  await open('aircraft=b738max&cold=1');
  await sleep(800);
  s = await state();
  check('cold and dark has no power and stopped engines', !s.systems.main && !s.systems.lamps && s.systems.engines.every(e => e === 'off'), s.systems);
  check('with the setting showing cold and dark', (await run("document.getElementById('startState').value")) === 'cold');
  check('the flight deck lights dimmer is there and starts at the usual level', (await run("document.getElementById('deckLights').value")) === '100');
  check('the Cessna cabin lights switch is there and starts on', (await run("document.getElementById('cabinLamps').checked")) === true);
  await click('#systemsOpen');
  check('the pad says to switch the battery on', /battery/i.test(await text('#systems .hint')), await text('#systems .hint'));
  await click('#systems [data-row="0:0"]');
  s = await until(x => x.systems.lamps, 4000);
  check('the battery gives lamps and standby power, not the big displays', s.systems.lamps && s.systems.standby && !s.systems.main, s.systems);
  check('and the hint moves on to the APU', /APU/.test(await text('#systems .hint')), await text('#systems .hint'));
  await click('#systems [data-row="1:0"]');
  s = await until(x => x.systems.apuRpm > 20, 40000);
  check('starting the APU spins it up', s.systems.apuRpm > 20, s.systems.apuRpm);
};

GROUPS['challenges'] = async t => {
  const { open, state, until, check, click, enter, text, run, sleep } = t;
  await open('aircraft=c172');
  check('the challenges are out of sight until the training aids are on', await run("document.getElementById('challenge').hidden"));
  await setTraining(t, true);
  check('ticking the training aids shows the challenge list', await run("!document.getElementById('challenge').hidden"));
  const names = JSON.parse(await run("JSON.stringify([...document.querySelector('#challenge').options].map(o => o.text))"));
  for (let i = 1; i < names.length; i++) {
    await enter('#challenge', i - 1);
    // A restart takes as long as the runner takes: wait until the box shows this challenge, not a fixed time (a slow runner still showed the last one).
    for (let waited = 0; waited < 30000 && (await text('#challengeBox b')) !== names[i]; waited += 500) await sleep(500);
    await sleep(1000);
    const shown = await run("!document.getElementById('challengeBox').hidden");
    check(`"${names[i]}" starts`, shown && !(await state()).wreck && (await text('#challengeBox b')) === names[i], await text('#challengeBox b'));
    // Only the airway challenge may use the map; the others keep it shut until they are done.
    const locked = await run("document.getElementById('mapToggle').disabled && document.getElementById('map').hidden");
    check(`"${names[i]}" ${i < names.length - 1 ? 'keeps the map shut' : 'allows the map'}`, locked === (i < names.length - 1), locked);
    await click('#challengeBox .how');
    check(`"${names[i]}" explains VOR`, await run("document.getElementById('helpBox').open"));
    await click('#helpBox form button');
    if (await run("!document.querySelector('#challengeBox form').hidden")) {
      await enter('#challengeBox input', '1');
      await click('#challengeBox form button');
      await sleep(300);
      check(`"${names[i]}" judges an answer`, (await text('#challengeBox .result')).length > 3, await text('#challengeBox .result'));
    }
  }
  await click('#challengeBox .close');
  await sleep(2500);
  check('✕ leaves the challenge', await run("document.getElementById('challengeBox').hidden && document.querySelector('#challenge').value === ''"));
  // Switching the aids off in the middle of a challenge returns to free flight.
  await enter('#challenge', 0);
  await sleep(2500);
  await setTraining(t, false);
  await sleep(2500);
  check('switching the aids off leaves the challenge', await run("document.getElementById('challengeBox').hidden && document.querySelector('#challenge').value === '' && document.getElementById('challenge').hidden"));
  check('the radios still work with the aids off', await run("document.querySelector('[aria-label=\"NAV 1 frequency\"]').value !== ''"));
};

for (const [plane, id] of [['Cessna', 'c172'], ['737', 'b738max']])
  GROUPS[`${plane} ILS approach`] = async t => {
    const { open, state, until, check, click, enter, run, sleep } = t;
    await open(`aircraft=${id}`);
    const i = await run("[...document.querySelector('#start').options].findIndex(o => o.text.startsWith('ILS approach to runway'))");
    await enter('#start', i);
    await sleep(2000);
    await click('#mcp [data-m=app]');
    let s = await state();
    const high = s.alt;
    s = await until(x => x.alt < 700 && x.alt < high - 800, 240000);
    check('APP flies down the ILS', s.alt < high - 800 && !s.wreck, [high, s.alt, s.wreck]);
    // How far to the side of the line of the runway, in metres.
    const fai = JSON.parse(readFileSync('public/data/airports.json', 'utf8')).airports.find(a => a.id === 'FAI');
    const [a, b] = fai.runways.find(r => r.id === '02L/20R').ends, east = 111320 * Math.cos((a.lat * Math.PI) / 180);
    const run_ = [(b.lon - a.lon) * east, (b.lat - a.lat) * 111320], to = [(s.lon - a.lon) * east, (s.lat - a.lat) * 111320];
    const off = Math.abs(run_[0] * to[1] - run_[1] * to[0]) / Math.hypot(...run_);
    check('and stays on the centreline', off < 120, `${Math.round(off)} m`);
  };

for (const [plane, id] of [['Cessna', 'c172'], ['737', 'b738max']]) {
  const jet = id === 'b738max';

  GROUPS[`${plane} cockpit knobs`] = async t => {
    const { open, state, until, check, value, run, send, sleep, mouse } = t;
    await open(`aircraft=${id}&${AIR}`);
    await sleep(1500);
    // Sweeps the view for every knob that names itself under the pointer.
    const sweep = async () => JSON.parse(await run(`(async () => {
      const view = document.getElementById('view'), tip = document.getElementById('tip'), box = view.getBoundingClientRect(), seen = {};
      for (let y = 0; y < box.height; y += 5) for (let x = 0; x < box.width; x += 5) {
        if (document.elementFromPoint(x, y) !== view) continue;
        view.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
        if (tip.hidden) continue;
        const name = tip.textContent.match(/^(Speedbrake|NAV \\d (course|standby|in use)|Speed|Heading|Altitude|Altimeter setting|Autopilot altitude|Autopilot heading|Landing gear|Navigation display range|Throttle|Flaps|Pitch trim|Mixture)/)?.[0] ?? tip.textContent;
        const s = seen[name] ??= {};
        (s.points ??= []).push([x, y]);
      }
      // A real point of each, near its middle (there are two trim wheels).
      for (const s of Object.values(seen)) {
        const mean = [0, 1].map(k => s.points.reduce((a, p) => a + p[k], 0) / s.points.length);
        [s.x, s.y] = s.points.sort((p, q) => Math.hypot(p[0] - mean[0], p[1] - mean[1]) - Math.hypot(q[0] - mean[0], q[1] - mean[1]))[0];
        delete s.points;
      }
      return JSON.stringify(seen);
    })()`));
    const expected = jet ? ['NAV 1 course', 'Speed', 'Heading', 'Altitude', 'NAV 2 course', 'Landing gear', 'Navigation display range', 'Throttle', 'Flaps', 'Pitch trim', 'Speedbrake']
      : ['NAV 1 course', 'NAV 2 course', 'Altimeter setting', 'NAV 1 standby', 'NAV 1 in use', 'NAV 2 standby', 'NAV 2 in use', 'Autopilot altitude', 'Autopilot heading', 'Throttle', 'Flaps', 'Pitch trim', 'Mixture'];
    const found = await sweep();
    const drag = async (dx, dy) => {
      await mouse('mousePressed', 600, 250);
      await mouse('mouseMoved', 600 + dx, 250 + dy, { buttons: 1 });
      await mouse('mouseReleased', 600 + dx, 250 + dy);
      await sleep(600);
    };
    const hidden = expected.filter(e => !found[e]);
    if (hidden.length) console.log(`     off to the side at first: ${hidden.join(', ')}`);
    // Look down and to the right for the rest.
    const later = {};
    if (hidden.length) {
      await drag(-90, -60);
      Object.assign(later, await sweep());
    }
    check('every cockpit control can be pointed at, looking about if need be', expected.every(e => found[e] || later[e]), `missing ${expected.filter(e => !found[e] && !later[e]).join(', ')}`);
    const tip = () => run("document.getElementById('tip').textContent");
    // What was found straight ahead first, then what needed the view moved.
    const straight = expected.filter(e => found[e]), turned = expected.filter(e => !found[e] && later[e]);
    let looking = hidden.length > 0;
    if (looking) { await t.key('KeyC'); await sleep(600); looking = false; }
    for (const name of [...straight, ...turned]) {
      if (!found[name] && !looking) { await drag(-90, -60); looking = true; }
      const spot = found[name] ?? later[name];
      const { x, y } = spot;
      await mouse('mouseMoved', x, y, { button: 'none' });
      const wheel = async (dy, shift = false) => {
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy, modifiers: shift ? 8 : 0 });
        await sleep(250);
        return tip();
      };
      const press = async () => {
        await mouse('mousePressed', x, y);
        await mouse('mouseReleased', x, y);
        await sleep(300);
      };
      if (name === 'Landing gear') {
        await press();
        check('clicking the gear lever lowers the gear', (await until(s => s.gear === 1, 3000)).gear === 1);
        await press();
        check('and raises it', (await until(s => s.gear === 0, 3000)).gear === 0);
      } else if (name.endsWith('in use')) {
        const radio = name[4], box = `[aria-label="NAV ${radio} frequency"]`, was = await value(box);
        await press();
        check(`${name}: click swaps`, (await value(box)) !== was, [was, await value(box)]);
      } else if (name === 'Speedbrake') {
        await press();
        check('clicking the speedbrake lever raises it', (await until(s => s.speedbrake === 1, 3000)).speedbrake === 1);
        await press();
        check('and stows it', (await until(s => s.speedbrake === 0, 3000)).speedbrake === 0);
      } else if (name === 'Flaps') {
        await wheel(100);
        check('flap lever: wheel down lowers', (await until(s => s.flaps > 0, 3000)).flaps > 0);
        await wheel(-100);
        check('flap lever: wheel up raises', (await until(s => s.flaps === 0, 3000)).flaps === 0);
      } else {
        if (name === 'Throttle' || name === 'Mixture' || name === 'Pitch trim') {
          // Start from the middle, so that it can move both ways.
          const k = name === 'Pitch trim' ? 'KeyK' : null;
          if (name === 'Throttle') await t.key('KeyF', 700);
          if (name === 'Mixture') await t.key('Digit9', 700);
          if (k) await t.key(k, 300);
          await mouse('mouseMoved', x + 1, y, { button: 'none' });
        }
        const a = await tip(), b = await wheel(-100);
        check(`${name}: wheel up turns it`, a !== b, [a, b]);
        const c = await wheel(100);
        check(`${name}: wheel down turns it back`, c !== b, [b, c]);
        const d = await wheel(-100, true);
        check(`${name}: Shift turns it`, d !== c, [c, d]);
        if (name.endsWith('standby')) {
          const box = `[aria-label="NAV ${name[4]} standby"]`, was = await value(box);
          await press();
          check(`${name}: click swaps`, (await value(box)) !== was, [was, await value(box)]);
        }
        if (name === 'Navigation display range') {
          await press();
          const vor = await tip();
          check('the navigation display: click switches to the VOR rose', vor.includes('now VOR'), vor);
          await press();
          const map = await tip();
          check('and back to the map', map.includes('now MAP'), map);
        }
        const mode = { Speed: 'spd', Heading: 'hdg', Altitude: 'alt', 'Autopilot altitude': 'alt', 'Autopilot heading': 'hdg' }[name];
        if (mode) {
          await press();
          check(`${name}: click holds`, (await until(s => s.modes[mode] !== null, 3000)).modes[mode] !== null);
          await press();
          check(`${name}: click again lets go`, (await until(s => s.modes[mode] === null, 3000)).modes[mode] === null);
        }
      }
    }
  };

  GROUPS[`${plane} touch controls`] = async t => {
    const { open, state, until, check, run, spot, mouse, send, sleep, enter } = t;
    await open(`aircraft=${id}&${AIR}`);
    await run("window.dispatchEvent(new Event('touchstart'))");
    check('a touch brings up the controls', !(await run("document.getElementById('touch').hidden")));
    const stick = await spot('#touch .stick');
    await mouse('mousePressed', stick.x, stick.y);
    await mouse('mouseMoved', stick.x + 40, stick.y + 30, { buttons: 1 });
    let s = await until(x => x.aileron > 0.1 && x.elevator < -0.05, 3000);
    check('the stick rolls and pitches', s.aileron > 0.1 && s.elevator < -0.05, [s.aileron, s.elevator]);
    await mouse('mouseReleased', stick.x + 40, stick.y + 30);
    check('and springs back', (await until(x => x.aileron === 0 && x.elevator === 0, 5000)).aileron === 0);
    await enter('#touch .throttle', 80);
    check('the throttle slider sets power', (await until(x => x.throttle === 0.8, 3000)).throttle === 0.8);
    await run("(() => { const r = document.querySelector('#touch .rudder'); r.value = 70; r.dispatchEvent(new Event('input')); })()");
    check('the rudder slider steers', (await until(x => x.rudder === 0.7, 3000)).rudder === 0.7);
    await run("document.querySelector('#touch .rudder').dispatchEvent(new Event('change'))");
    const button = what => `#touch [data-do=${what}]`;
    const shown = what => run(`!!document.querySelector('${button(what)}') && !document.querySelector('${button(what)}').hidden`);
    for (const what of ['gear', 'speedbrake', 'reverse']) check(`${what} button ${jet ? 'shown' : 'hidden'}`, (await shown(what)) === jet);
    for (const what of ['mixtureLean', 'mixtureRich']) check(`${what} button ${jet ? 'hidden' : 'shown'}`, (await shown(what)) === !jet);
    const tap = async what => { await t.click(button(what)); };
    const hold = async (what, test) => {
      const at = await spot(button(what));
      await mouse('mousePressed', at.x, at.y);
      const got = await until(test, 4000);
      await mouse('mouseReleased', at.x, at.y);
      await sleep(200);
      return got;
    };
    check('Brake holds the brakes', (await hold('brake', x => x.brake === 1)).brake === 1);
    check('and lets go', (await state()).brake === 0);
    if (!jet) {
      check('Mixture - leans it', (await hold('mixtureLean', x => x.mixture < 0.8)).mixture < 0.8);
      check('Mixture + richens it', (await hold('mixtureRich', x => x.mixture > 0.95)).mixture > 0.95);
    }
    let was = (await state()).trim;
    check('Trim up', (await hold('trimUp', x => x.trim < was - 0.03)).trim < was - 0.03);
    was = (await state()).trim;
    check('Trim down', (await hold('trimDown', x => x.trim > was + 0.03)).trim > was + 0.03);
    await tap('flapsDown');
    check('Flaps ▼', (await until(x => x.flaps > 0, 3000)).flaps > 0);
    await tap('flapsUp');
    check('Flaps ▲', (await until(x => x.flaps === 0, 3000)).flaps === 0);
    await tap('view');
    check('View', (await until(x => x.view !== 'cockpit', 3000)).view !== 'cockpit');
    if (jet) {
      await tap('gear');
      check('Gear', (await until(x => x.gear === 1, 3000)).gear === 1);
      await tap('speedbrake');
      check('Spoilers', (await until(x => x.speedbrake === 1, 3000)).speedbrake === 1);
    }
  };

  GROUPS[`${plane} joystick`] = async t => {
    const { open, state, until, check, run, sleep, click } = t;
    await open(`aircraft=${id}&${AIR}`);
    await run("localStorage.removeItem('controller'); localStorage.removeItem('axes'); localStorage.removeItem('buttons')");
    await open(`aircraft=${id}&${AIR}`);
    await run("window.pad = { id: 'test pad', axes: [0, 0, 0, 0], buttons: Array.from({ length: 48 }, () => ({ pressed: false })) }");
    await sleep(800);
    const axis = (i, v) => run(`window.pad.axes[${i}] = ${v}`);
    // The standard set-up: a stick pulled back reads positive, and raises the nose.
    for (const [i, name, sign] of [[0, 'aileron', 1], [1, 'elevator', -1], [2, 'rudder', 1]]) {
      await axis(i, 0.6);
      const near = x => Math.abs(x[name] - 0.6 * sign) < 0.05;
      const s = await until(near, 4000);
      check(`axis ${i} is the ${name}`, near(s), s[name]);
      await axis(i, 0);
      check(`${name} centres with the stick`, (await until(x => x[name] === 0, 4000))[name] === 0);
    }
    await axis(3, -1);
    check('axis 3 forward is full power', (await until(x => x.throttle === 1, 4000)).throttle === 1);
    await axis(3, 1);
    check('and back is idle', (await until(x => x.throttle === 0, 4000)).throttle === 0);
    await axis(3, 0);

    // The controller screen: Set, then move the thing wanted.
    await click('#controller');
    await sleep(600);
    check('the screen names the controller', /test pad/.test(await t.text('#padBox .pad-status')), await t.text('#padBox .pad-status'));
    check('the flight waits meanwhile', (await state()).paused);
    await click('[data-axis=aileron]');
    await sleep(600);
    await axis(2, -0.9);
    await sleep(500);
    await axis(2, 0);
    check('moving an axis sets it', (await t.text('[data-axis=aileron]')) === 'Axis 3', await t.text('[data-axis=aileron]'));
    await click('#padBox .closer button');
    await axis(2, -0.6);
    check('in the direction it was moved', (await until(x => x.aileron > 0.5, 4000)).aileron > 0.5);
    await axis(2, 0);
    await click('#controller');
    await run("document.querySelector('[data-axis=aileron]').closest('.pad-row').querySelector('input').click()");
    await click('#padBox .closer button');
    await axis(2, -0.6);
    check('reversed turns the axis round', (await until(x => x.aileron < -0.5, 4000)).aileron < -0.5);
    await axis(2, 0);
    await click('#controller');
    await click('#calibrate');
    await axis(2, 0.5); await sleep(400); await axis(2, -0.5); await sleep(400); await axis(2, 0); await sleep(400);
    await click('#calibrate');
    check('Calibrate finishes', /Calibrated/.test(await t.text('#calibrate')), await t.text('#calibrate'));
    await click('#padBox .closer button');
    await axis(2, -0.5);
    check('a calibrated half throw gives full aileron', (await until(x => Math.abs(x.aileron) > 0.9, 4000)).aileron < -0.9);
    await axis(2, 0);

    // Every button action.
    await click('#controller');
    const actions = JSON.parse(await run("JSON.stringify([...document.querySelectorAll('[data-action]')].map(b => b.dataset.action))"));
    for (let i = 0; i < actions.length; i++) {
      await run(`document.querySelector('[data-action=${actions[i]}]').click()`);
      await sleep(500);
      await run(`window.pad.buttons[${i}].pressed = true`);
      await sleep(400);
      await run(`window.pad.buttons[${i}].pressed = false`);
      await sleep(150);
    }
    const labels = JSON.parse(await run("JSON.stringify([...document.querySelectorAll('[data-action]')].map(b => b.textContent))"));
    check('every action takes a controller button', labels.every((l, i) => l === `Button ${i + 1}`), labels);
    const untouched = await state();
    check('assigning a button does not also do its action', untouched.view === 'cockpit' && untouched.flaps === 0 && untouched.speedbrake === 0,
      { view: untouched.view, flaps: untouched.flaps, speedbrake: untouched.speedbrake });
    await click('#padBox .closer button');
    const names = JSON.parse(await run("JSON.stringify([...document.querySelectorAll('[data-action]')].map(b => b.closest('.pad-row').querySelector('b').textContent))"));
    const press = async (name, test) => {
      const i = names.indexOf(name);
      await run(`window.pad.buttons[${i}].pressed = true`);
      const s = await until(test, 3000);
      await run(`window.pad.buttons[${i}].pressed = false`);
      await sleep(300);
      return test(s);
    };
    const s = () => state();
    check('button: brakes', await press('Brakes (hold)', x => x.brake === 1));
    let was = (await s()).trim;
    check('button: trim up', await press('Trim nose up (hold)', x => x.trim < was - 0.03));
    was = (await s()).trim;
    check('button: trim down', await press('Trim nose down (hold)', x => x.trim > was + 0.03));
    check('button: flaps down', await press('Flaps down', x => x.flaps > 0));
    check('button: flaps up', await press('Flaps up', x => x.flaps === 0));
    if (jet) {
      check('button: gear', await press('Landing gear', x => x.gear === 1));
      check('button: speedbrake', await press('Speedbrake', x => x.speedbrake === 1));
    }
    for (const [name, radio, d] of [['OBS 1 +', 1, 1], ['OBS 1 \u2212', 1, -1], ['OBS 2 +', 2, 1], ['OBS 2 \u2212', 2, -1]]) {
      const before = +(await t.value(`[aria-label="OBS ${radio}"]`));
      await press(name, () => true);
      const after = +(await t.value(`[aria-label="OBS ${radio}"]`));
      check(`button: ${name}`, (after - before + 360) % 360 === (d + 360) % 360, [before, after]);
    }
    check('button: view', await press('Change view', x => x.view !== 'cockpit'));
    check('button: pause', await press('Pause', x => x.paused));
    check('button: pause again, while paused', await press('Pause', x => !x.paused));
    check('button: more power', await press('More power (hold)', x => x.throttle > 0.1));
    check('button: rudder right', await press('Rudder right (hold)', x => x.rudder > 0.2));
    check('button: look left', await press('Look left (hold)', x => x.look.yaw > 0.2));
    check('button: look ahead', await press('Look ahead', x => x.look.yaw === 0));
    await run("localStorage.removeItem('controller')");

    // Toe brakes on pedals: each works its own wheel (the left one alone turns the aircraft left on the ground). They rest at -1 and press to +1.
    await run("localStorage.setItem('controller', JSON.stringify({ axes: { brakeLeft: { pad: null, axis: 4, invert: false }, brakeRight: { pad: null, axis: 5, invert: false } }, buttons: {}, deadZone: 0.04, curve: 1 }))");
    await open(`aircraft=${id}&${AIR}`);
    await run("window.pad = { id: 'test pad', axes: [0, 0, 0, 0, -1, -1], buttons: Array.from({ length: 48 }, () => ({ pressed: false })) }");
    await sleep(800);
    await axis(5, 1);
    let toe = await until(x => x.brakeRight > 0.9, 4000);
    check('the right toe brake brakes the right wheel only', toe.brakeRight > 0.9 && !toe.brakeLeft && !toe.brake, [toe.brakeLeft, toe.brakeRight, toe.brake]);
    await axis(5, -1);
    await axis(4, 1);
    toe = await until(x => x.brakeLeft > 0.9, 4000);
    check('the left toe brake brakes the left wheel only', toe.brakeLeft > 0.9 && !toe.brakeRight && !toe.brake, [toe.brakeLeft, toe.brakeRight, toe.brake]);
    await axis(4, -1);
    toe = await until(x => !x.brakeLeft && !x.brakeRight, 4000);
    check('and both let go', !toe.brakeLeft && !toe.brakeRight, [toe.brakeLeft, toe.brakeRight]);
    await run("localStorage.removeItem('controller')");
  };
}

for (const [plane, id] of [['Cessna', 'c172'], ['737', 'b738max']])
  GROUPS[`${plane} crash and reverse`] = async t => {
    const { open, state, until, check, key, keyDown, keyUp, run, click, sleep } = t;
    const setting = v => run(`(() => { const s = document.getElementById('afterCrash'); s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`);
    const dive = async () => {
      await run("document.getElementById('leveler').checked = false");
      await keyDown('ArrowUp');
      const s = await until(x => x.wreck || x.crashes > 0, 90000);
      await keyUp('ArrowUp');
      return s;
    };
    // The default: a dive into the ground is a notice, not the end of the flight.
    await open(`aircraft=${id}&${AIR}`);
    await run("localStorage.removeItem('set-afterCrash')");
    await open(`aircraft=${id}&${AIR}`);
    check('the default after a crash is to keep flying', (await state()).afterCrash === 'keep');
    let s = await dive();
    check('diving into the ground shows a notice, and does not end the flight', s.crashes === 1 && s.notice && !s.wreck, [s.crashes, s.notice, s.wreck]);
    const spot = { lat: s.lat, lon: s.lon };
    await sleep(3000);
    s = await state();
    check('the aircraft lies level on the ground where it struck, at rest, and the flight model still runs',
      Math.abs(s.lat - spot.lat) < 0.005 && Math.abs(s.lon - spot.lon) < 0.01 && Math.abs(s.pitch) < 8 && Math.abs(s.roll) < 8 && s.ias < 40 && s.alt < 6000 && !s.wreck,
      [s.lat, s.lon, s.pitch, s.roll, s.ias, s.alt, s.wreck]);
    await click('#crashKeep');
    check('Keep flying closes the notice', !(await state()).notice);
    // Power on and roll: it can take off again.
    await keyDown('KeyR');
    s = await until(x => x.ias > 30, 60000);
    await keyUp('KeyR');
    check('it can roll again after the crash', s.ias > 30 && !s.wreck, [s.ias, s.wreck]);
    // Restart here.
    await open(`aircraft=${id}&${AIR}`);
    s = await dive();
    check('a second crash shows the notice again', s.crashes === 1 && s.notice, [s.crashes, s.notice]);
    // Enter is Restart here while the notice is up, Escape is Keep flying (the notice sits in a corner; the keys are the quick way).
    await key('Enter');
    s = await until(x => !x.notice && x.alt > 1000 && x.ias > 60, 30000);
    check('Restart here (Enter) starts a new flight in the air above the spot', !s.notice && !s.wreck && s.alt > 1000 && s.crashes === 0, [s.notice, s.alt, s.crashes]);
    await open(`aircraft=${id}&${AIR}`);
    s = await dive();
    check('a third crash shows the notice, off the instruments: it sits in the top half and the buttons can be clicked', s.notice && await run(`(() => { const r = document.getElementById('crashNotice').getBoundingClientRect(); const b = document.getElementById('crashRestart').getBoundingClientRect(); const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return r.bottom < innerHeight * 0.3 && (at === document.getElementById('crashRestart') || document.getElementById('crashRestart').contains(at)); })()`), [s.notice]);
    await key('Escape');
    check('Escape is Keep flying: it closes the notice and the flight goes on', !(await state()).notice && !(await state()).wreck);
    // The other choice: the flight stops at a crash until it is restarted (on a fresh page: the crash count of the last dive would end `dive` at once).
    await open(`aircraft=${id}&${AIR}`);
    await setting('stop');
    s = await dive();
    check('with the setting "stop the flight", diving into the ground ends the flight', !!s.wreck && !s.notice, [s.wreck, s.notice]);
    await key('Enter');
    await sleep(2000);
    s = await state();
    check('Enter starts again', !s.wreck && s.alt > 3000, [s.wreck, s.alt]);
    await setting('keep');
    if (id !== 'b738max') return;
    await open(`aircraft=${id}`);
    await run("window.dispatchEvent(new Event('touchstart'))");
    await keyDown('KeyR');
    await until(x => x.ias > 100, 120000);
    await keyUp('KeyR');
    await keyDown('KeyF');
    await until(x => x.throttle === 0, 20000);
    await keyUp('KeyF');
    await click('#touch [data-do=reverse]');
    s = await until(x => x.reverser > 0.9, 15000);
    check('the touch Reverse button deploys on the ground', s.reverser > 0.9, s.reverser);
  };

GROUPS['Changing aircraft'] = async t => {
  const { open, state, until, check, run, sleep } = t;
  const choose = async id => {
    await run(`(() => { const s = document.getElementById('aircraft'); s.value = '${id}'; s.dispatchEvent(new Event('change')); })()`);
    await sleep(1500);
  };
  const near = (a, b) => Math.abs(a.lat - b.lat) < 0.03 && Math.abs(a.lon - b.lon) < 0.06;
  for (const [where, link] of [['in the air', `aircraft=c172&${AIR}`], ['on the ground', 'aircraft=c172']]) {
    await open(link);
    const was = await state();
    for (const [id, name] of [['b738max', '737'], ['c172', 'Cessna']]) {
      await choose(id);
      const s = await until(x => near(x, was) && (id === 'c172') === (x.rpm > 100), 60000);
      check(`${where}, the ${name} takes over at the same place`, near(s, was), [was.lat, was.lon, s.lat, s.lon]);
      check(`${where}, the ${name} keeps the heading`, Math.abs(((s.hdg - was.hdg + 540) % 360) - 180) < 8, [was.hdg, s.hdg]);
      check(`${where}, the ${name} keeps the height`, Math.abs(s.alt - was.alt) < 400, [was.alt, s.alt]);
    }
  }
};

GROUPS['Aircraft paint'] = async t => {
  const { open, run, check, sleep } = t;
  const offered = () => run("(() => { const s = document.getElementById('livery'); return !s.hidden && s.options.length >= 2; })()");
  await open('aircraft=c172');
  for (let i = 0; i < 60 && !(await offered()); i++) await sleep(500);
  check('the Cessna offers a choice of paint', await offered());
  await run("(() => { const s = document.getElementById('livery'); s.value = 'PT-IAO'; s.dispatchEvent(new Event('change')); })()");
  check('the choice is remembered', await run("localStorage.getItem('set-paint-c172') === 'PT-IAO'"));
  await open('aircraft=c172&paint=N35799');
  for (let i = 0; i < 60 && !(await offered()); i++) await sleep(500);
  check('a link can choose the paint', await run("document.getElementById('livery').value === 'N35799'"));
  // A scripted link (paused) looks the same on every profile: it ignores the paint remembered above (PT-IAO) and wears the first.
  await open('aircraft=c172&paused=1');
  for (let i = 0; i < 60 && !(await offered()); i++) await sleep(500);
  check('a scripted link ignores the remembered paint', await run("document.getElementById('livery').value === 'N6575E'"));
  await open('aircraft=b738max');
  await sleep(1500);
  check('the 737 has one paint, so no choice is shown', await run("document.getElementById('livery').hidden"));
};

/**
 * The aircraft must stand on the ground that is drawn: the wheels at the height of the terrain mesh (a ray cut through the mesh on
 * show, see `probe=1` in src/ui/link.ts) and the eye a real height above it, on the Fairbanks runway and on another runway, in both aircraft.
 */
GROUPS['Wheels on the drawn runway'] = async t => {
  const { open, run, check, sleep, key, until } = t;
  const ground = async () => JSON.parse((await run('document.body.dataset.ground')) || 'null');
  const settled = async () => {
    for (let i = 0; i < 120; i++) {
      const g = await ground();
      // Not before the finest tile is on show: the first mesh up can be a coarser one (slow machines), which is not levelled alike, and the aircraft has settled from the published field elevation onto the ground.
      if (g && g.drawn !== null && g.sim !== null && Math.abs(g.sim - g.drawn) < 0.1 && Math.abs(g.wheel - g.drawn) < 0.1) return g;
      await sleep(500);
    }
    return await ground();
  };
  const places = [
    ['Fairbanks 02L', 'lat=64.80365&lon=-147.88401&hdg=38&elev=435.7'],
    ['Merrill Field 17', 'lat=61.21532&lon=-149.85251&hdg=180&elev=130.8'],
    ['Bettles gravel strip', 'lat=66.90866&lon=-151.53754&hdg=32&elev=635.9'],
  ];
  for (const [plane, id, eyeAbove] of [['Cessna', 'c172', [1.4, 2.0]], ['737', 'b738max', [3.2, 4.2]]]) {
    for (const [where, link] of places) {
      if (id === 'b738max' && where !== 'Fairbanks 02L') continue;
      await open(`aircraft=${id}&probe=1&${link}`);
      const g = await settled();
      check(`${plane} at ${where}: the ground under it is drawn`, !!g && g.drawn !== null, g);
      if (!g || g.drawn === null) continue;
      check(`${plane} at ${where}: the wheels rest on the drawn ground`, Math.abs(g.wheel - g.drawn) < 0.12, [g.wheel, g.drawn]);
      check(`${plane} at ${where}: the flight model's ground is the drawn ground`, Math.abs(g.sim - g.drawn) < 0.15, [g.sim, g.drawn]);
      check(`${plane} at ${where}: the eye is ${eyeAbove[0]} to ${eyeAbove[1]} m over the ground`, g.eye - g.drawn > eyeAbove[0] && g.eye - g.drawn < eyeAbove[1], g.eye - g.drawn);
    }
  }
  // After rolling down the runway the same must hold.
  await open('aircraft=c172&probe=1&lat=64.80365&lon=-147.88401&hdg=38&elev=435.7');
  await settled();
  await key('KeyR', 4000);
  const s = await until(x => x.ias > 25, 20000);
  await sleep(600);
  const g = await ground();
  check('Cessna rolling on the Fairbanks runway: the wheels stay on the drawn ground', !!g && g.drawn !== null && Math.abs(g.wheel - g.drawn) < 0.3, [s.ias, g]);
};
