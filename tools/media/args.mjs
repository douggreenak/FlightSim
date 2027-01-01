/** Command line of `npm run media`: see tools/media/README.md. */
import { parseResolution } from './lib.mjs';

export const HELP = `npm run media -- [options]

  --only shots | trailer | NAME[,NAME]   what to make (default: everything: the screenshots, then ALL the films). NAME is a shot or a film name.
  --quality draft | final                 draft is quick and small (default final)
  --res 2560x1440 | 1440p | 4k           picture size of the screenshots and films (films default 2560x1440; 4k is 3840x2160)
  --dsf 2                                 device scale factor: draw at twice the detail on a window half the size
  --tier low|medium|normal|high           force one graphics tier (default: each shot's own, High for the masters)
  --fps 60                                frame rate of the films (default 30; draft 24)
  --blur N                                motion blur: N sub-frames per film frame (180-degree shutter; 1 is off; default 2 final, 1 draft)
  --bits 10                               10-bit colour (yuv420p10le; use with --codec h265)
  --ambient                               add a synthesised ambient sound bed (no recorded audio)
  --no-look                               skip the colour grade, vignette and grain (a flat render)
  --codec h264 | h265 | vp9               film codec (default h264)
  --music FILE                            add a soundtrack to the films (no audio by default)
  --segment NAME[,NAME]                   render only these segments of a film (a test clip)
  --limit SECONDS                         render only the first SECONDS of each film (for a test clip)
  --keep-frames                           keep media/tmp frames after encoding
  --skip-existing                         keep screenshots already in media/out/shots (carry on after an interruption)
  --list                                  list the shots and the films (with their length) and stop
`;

export function parseArgs(argv) {
  const o = { quality: 'final', names: null, what: { shots: true, trailer: true } };
  const need = (i, flag) => { if (argv[i + 1] === undefined) throw new Error(`${flag} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') {
      const v = need(i++, a).split(',');
      if (v.length === 1 && v[0] === 'shots') o.what = { shots: true, trailer: false };
      else if (v.length === 1 && (v[0] === 'trailer' || v[0] === 'trailers')) o.what = { shots: false, trailer: true };
      else { o.names = v; o.what = { shots: true, trailer: true }; }
    } else if (a === '--quality') {
      o.quality = need(i++, a);
      if (!['draft', 'final'].includes(o.quality)) throw new Error('--quality is draft or final');
    } else if (a === '--res') {
      const r = parseResolution(need(i++, a));
      if (!r) throw new Error('--res is WIDTHxHEIGHT, 720p, 1080p, 1440p or 4k');
      [o.width, o.height] = r;
    } else if (a === '--dsf') o.dsf = +need(i++, a);
    else if (a === '--tier') o.tier = need(i++, a);
    else if (a === '--fps') o.fps = +need(i++, a);
    else if (a === '--codec') o.codec = need(i++, a);
    else if (a === '--music') o.music = need(i++, a);
    else if (a === '--segment') o.segments = need(i++, a).split(',');
    else if (a === '--limit') o.limit = +need(i++, a);
    else if (a === '--blur') o.blur = Math.round(+need(i++, a));
    else if (a === '--bits') o.bits = +need(i++, a);
    else if (a === '--ambient') o.ambient = true;
    else if (a === '--no-look') o.noLook = true;
    else if (a === '--keep-frames') o.keepFrames = true;
    else if (a === '--skip-existing') o.skipExisting = true;
    else if (a === '--list') o.list = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown option ${a}\n\n${HELP}`);
  }
  if (o.dsf !== undefined && !(o.dsf >= 0.5 && o.dsf <= 4)) throw new Error('--dsf is between 0.5 and 4');
  if (o.blur !== undefined && !(o.blur >= 1 && o.blur <= 8)) throw new Error('--blur is a whole number from 1 to 8');
  if (o.bits !== undefined && ![8, 10].includes(o.bits)) throw new Error('--bits is 8 or 10');
  if (o.fps !== undefined && !(o.fps >= 1 && o.fps <= 120)) throw new Error('--fps is between 1 and 120');
  if (o.tier !== undefined && !['low', 'medium', 'normal', 'high'].includes(o.tier)) throw new Error('--tier is low, medium, normal or high');
  if (o.codec !== undefined && !['h264', 'h265', 'vp9'].includes(o.codec)) throw new Error('--codec is h264, h265 or vp9');
  return o;
}
