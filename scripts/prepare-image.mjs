import { spawnSync } from 'node:child_process';
import { copyFileSync, linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';

const dates = ['DateTimeOriginal', 'CreateDate', 'OffsetTimeOriginal', 'OffsetTimeDigitized',
  'SubSecTimeOriginal', 'SubSecTimeDigitized'];
const colors = { gAMA: 4, cHRM: 32, sRGB: 1 };
const quality = '95';
const method = 6;
const binaries = new Map();

function check(ok, message) {
  if (!ok) throw new Error(message);
}

export function run(tool, args, cwd) {
  if (!binaries.has(tool)) {
    const result = spawnSync('mise', ['which', tool], { encoding: 'utf8', env: { ...process.env, MISE_OFFLINE: '1' } });
    check(result.status === 0, 'Missing ' + tool + '. Run mise install.');
    binaries.set(tool, result.stdout.trim());
  }
  const result = spawnSync(binaries.get(tool), args, {
    cwd, maxBuffer: 32 * 1024 * 1024, timeout: 180000,
    env: { ...process.env, MAGICK_TEMPORARY_PATH: cwd },
  });
  // A tool may exit successfully with a warning. Keep its private metadata out of logs.
  check(result.status === 0, tool + ' failed (' + (result.status ?? result.error?.code ?? result.signal) +
    '). Check input integrity, installed versions and codec support.');
  check(!result.stderr.length, tool + ' reported a warning. Check the source image locally.');
  return result.stdout;
}

// PNG input only. Inspect animation and color declarations before decoding.
export function chunks(bytes) {
  const parts = [];
  for (let i = 8; i < bytes.length;) {
    const end = i + bytes.readUInt32BE(i) + 12;
    check(end <= bytes.length, 'Truncated PNG chunk');
    const type = bytes.toString('latin1', i + 4, i + 8);
    parts.push({ type, raw: bytes.subarray(i, end) });
    i = end;
  }
  return parts;
}

// JSONQ keeps fractional seconds as strings. Family 4 exposes duplicate tags.
function metadata(exif, file, ...fields) {
  return JSON.parse(exif('-j', '-api', 'StructFormat=JSONQ', '-G1:4', '-a', '-u', '-n', ...fields, file))[0];
}

function captureTimes(tags) {
  const times = {};
  for (const [key, value] of Object.entries(tags)) {
    if (!key.startsWith('ExifIFD:')) continue;
    const name = key.slice('ExifIFD:'.length);
    const pattern = name.startsWith('SubSec') ? /^\d+$/ : name.startsWith('Offset') ?
      /^[+-]\d\d:[0-5]\d$/ : /^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/;
    check(dates.includes(name) && pattern.test(value), 'Invalid or duplicate capture timestamp');
    times[key] = value;
  }
  return times;
}

// Accept only the still, lossy subset emitted by our encoder and metadata writer.
export function webp(bytes, times = {}, icc = Buffer.alloc(0)) {
  const id = i => bytes.toString('latin1', i, i + 4);
  check(bytes.length >= 12 && id(0) === 'RIFF' && id(8) === 'WEBP' &&
    bytes.readUInt32LE(4) === bytes.length - 8, 'Invalid WebP header');
  const parts = new Map();
  for (let i = 12; i < bytes.length;) {
    check(i + 8 <= bytes.length, 'Truncated WebP header');
    const name = id(i);
    const size = bytes.readUInt32LE(i + 4);
    const end = i + 8 + size;
    check(size && end <= bytes.length && (!(size % 2) || bytes[end] === 0), 'Invalid WebP size or padding');
    check(!parts.has(name), 'Duplicate WebP chunk');
    parts.set(name, bytes.subarray(i + 8, end));
    i = end + size % 2;
  }
  const image = parts.get('VP8 ');
  const alpha = parts.get('ALPH');
  const flags = (icc.length ? 32 : 0) | (alpha ? 16 : 0) | (Object.keys(times).length ? 8 : 0);
  const expected = [flags && 'VP8X', icc.length && 'ICCP', alpha && 'ALPH', 'VP8 ', (flags & 8) && 'EXIF'];
  check(isDeepStrictEqual([...parts.keys()], expected.filter(Boolean)), 'Unexpected WebP chunks');
  check(image.length >= 10 && image.readUIntLE(3, 3) === 0x2a019d && !(image[0] & 1), 'Invalid VP8 frame');
  if (flags) {
    const header = parts.get('VP8X');
    check(header.length === 10 && header.readUInt32LE() === flags &&
      header.readUIntLE(4, 3) + 1 === image.readUInt16LE(6) &&
      header.readUIntLE(7, 3) + 1 === image.readUInt16LE(8), 'Invalid WebP extended header');
  }
  if (icc.length) check(parts.get('ICCP').equals(icc), 'ICC mismatch');
  return { image, alpha };
}

export function verify(exif, file, bytes, times = {}, icc = Buffer.alloc(0)) {
  const payload = webp(bytes, times, icc);
  const { SourceFile, 'ExifTool:Validate': status, ...actual } =
    metadata(exif, file, '-Validate', '-EXIF:all', '-MakerNotes:all', '-XMP:all', '-IPTC:all');
  check(status === '0 0 0', 'ExifTool validation failed');
  check(isDeepStrictEqual(actual, times), 'Unexpected EXIF metadata or changed timestamps');
  check(exif('-b', '-ICC_Profile', file).equals(icc), 'ICC mismatch');
  return payload;
}

function publish(bytes, destination) {
  // Only verified bytes enter the destination directory. linkSync never overwrites.
  const stage = mkdtempSync(join(dirname(destination), '.prepare-'));
  try {
    const ready = join(stage, 'verified');
    writeFileSync(ready, bytes);
    linkSync(ready, destination);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function inspect(exif, input, format, path) {
  const fields = metadata(exif, input, '-FileType', '-HEVCConfigurationVersion', '-ICC-header:ColorSpaceData',
    '-IFD0:Orientation', '-Rotation', '-ImageRotation', '-Mirroring', '-TransferCharacteristics',
    '-ColorPrimaries', '-HDRGainMapVersion', ...dates.map(name => '-ExifIFD:' + name));
  const times = captureTimes(fields);
  const tags = new Map(Object.entries(fields).map(([key, value]) => [key.split(':').at(-1), value]));
  const heic = format === 'HEIC';
  check(heic ? ['HEIC','HEIF'].includes(tags.get('FileType')) && tags.has('HEVCConfigurationVersion') :
    tags.get('FileType') === format, 'Unsupported or mismatched image. Check Git LFS checkout.');
  const icc = exif('-b', '-ICC_Profile', input);
  const color = [];
  if (format === 'PNG') {
    for (const part of chunks(readFileSync(path(input)))) {
      check(!['acTL','fcTL','fdAT'].includes(part.type), 'Animated PNG is unsupported');
      if (Object.hasOwn(colors, part.type) && !icc.length) {
        check(part.raw.length - 12 === colors[part.type] && !color.some(c => c.type === part.type),
          'Invalid or duplicate color declaration');
        color.push(part);
      }
      if (part.type === 'cICP') tags.set('TransferCharacteristics', String(part.raw[9]));
    }
  }
  if (color.some(({ type, raw }) =>
    (type === 'gAMA' && raw.readUInt32BE(8) !== 45455) ||
    (type === 'cHRM' && [31270,32900,64000,33000,30000,60000,15000,6000].some((v,i) => raw.readUInt32BE(8+i*4) !== v)))) {
    console.warn('Warning: Nonstandard PNG color declarations cannot be retained. Check color appearance.');
  }
  return { tags, times, icc, heic };
}

function encode(magick, image, output, tags, heic, icc) {
  const [width, height, depth, space] = magick(image, '-format', '%w %h %z %[colorspace]', 'info:').split(' ');
  check(['sRGB','Gray','RGB','LinearGray'].includes(space), 'Unsupported color space. Export an RGB image first.');
  if (icc.length) {
    check(!space.includes('Gray') && tags.get('ColorSpaceData') === 'RGB ', 'ICC incompatible with RGB WebP');
  }
  check(width <= 16383 && height <= 16383, 'WebP dimensions cannot exceed 16383 pixels');
  if (depth > 8) console.warn('Warning: WebP reduces high bit depth to 8 bits per channel.');
  if (tags.has('HDRGainMapVersion') || ['16','18'].includes(tags.get('TransferCharacteristics')) ||
      (!icc.length && (heic || tags.has('TransferCharacteristics') || tags.has('ColorPrimaries')))) {
    console.warn('Warning: SDR fallback uses decoded base pixels. HDR, gain maps or color appearance may differ.');
  }

  // libheif already applies container transforms. Only apply standalone EXIF once.
  const transformed = heic && (tags.has('Mirroring') ||
    ['Rotation', 'ImageRotation'].some(key => Number(tags.get(key) ?? 0) !== 0));
  const orientation = transformed ? 1 : Number(tags.get('Orientation') ?? 1);
  const names = ['', 'TopLeft','TopRight','BottomRight','BottomLeft','LeftTop','RightTop','RightBottom','LeftBottom'];
  check(names[orientation], 'Invalid EXIF orientation');
  const dimensions = (orientation >= 5 ? [height,width] : [width,height]).join('x');
  const normalize = icc.length ? [] : ['-colorspace', 'sRGB'];
  magick(image, '-orient', names[orientation], '-auto-orient', ...normalize, '-strip', '-orient', 'Undefined',
    '-depth', '8', '-quality', quality, '-define', 'webp:method=' + method, output);
  return dimensions;
}

export function prepare(source, destination) {
  const ext = extname(source).toLowerCase();
  const format = { '.jpg': 'JPEG', '.jpeg': 'JPEG', '.png': 'PNG', '.heic': 'HEIC', '.heif': 'HEIC' }[ext];
  check(format && /\.webp$/i.test(destination), 'Expected HEIC, JPEG or PNG input and a WebP destination');
  check(statSync(source).isFile(), 'Expected a regular source file');
  check(!lstatSync(destination, { throwIfNoEntry: false }), 'Destination already exists');
  const dir = mkdtempSync(join(tmpdir(), 'prepare-image-'));
  const input = 'source' + ext;
  const output = 'result.webp';
  const path = name => join(dir, name);
  const exif = (...args) => run('exiftool', ['-config', '', ...args], dir);
  const magick = (...args) => run('magick', args, dir).toString();
  try {
    copyFileSync(source, path(input));
    const { tags, times, icc, heic } = inspect(exif, input, format, path);
    const image = format + ':' + input + '[0]';
    const dimensions = encode(magick, image, output, tags, heic, icc);
    const pixels = () => magick(output, '-format', '%wx%h %#', 'info:');
    const before = pixels();
    check(before.startsWith(dimensions + ' '), 'Unexpected oriented dimensions');
    const encoded = webp(readFileSync(path(output)));

    const assignments = Object.entries(times).map(([key, value]) => '-' + key + '=' + value);
    if (icc.length) {
      writeFileSync(path('original.icc'), icc);
      assignments.push('-ICC_Profile<=original.icc');
    }
    if (assignments.length) exif('-api', 'NoMandatory=1', '-overwrite_original', ...assignments, output);
    const result = readFileSync(path(output));
    const payload = verify(exif, output, result, times, icc);
    check(isDeepStrictEqual(encoded, payload), 'Encoded image changed');
    check(pixels() === before, 'Pixel verification failed');
    publish(result, destination);
    console.log('Verified WebP Q' + quality, dimensions, result.length, 'bytes,', Object.keys(times).length, 'timestamp fields, ICC', icc.length ? 'matched' : 'absent');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const usage = 'Usage: mise run image:prepare -- <source> <destination.webp> (lossy WebP Q' + quality + ', method ' + method + ')';
  try {
    if (args.length === 1 && args[0] === '--help') console.log(usage);
    else {
      check(args.length === 2, usage);
      prepare(resolve(args[0]), resolve(args[1]));
    }
  } catch (error) {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  }
}
