import { spawnSync } from 'node:child_process';
import { copyFileSync, linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';

const dates = ['DateTimeOriginal', 'CreateDate', 'OffsetTimeOriginal', 'OffsetTimeDigitized',
  'SubSecTimeOriginal', 'SubSecTimeDigitized'];
const colors = { gAMA: 4, cHRM: 32, sRGB: 1 };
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

// ExifTool validates the PNG but accepts unknown ancillary chunks. Keep their
// names visible and retain exact source color declarations without re-encoding.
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

export function verify(exif, file, bytes, times = {}, icc = Buffer.alloc(0), color = []) {
  const { SourceFile, 'ExifTool:Validate': status, 'PNG:ProfileName': profileName, ...actual } =
    metadata(exif, file, '-Validate', '-PNG:ProfileName', '-EXIF:all', '-MakerNotes:all', '-XMP:all', '-IPTC:all');
  check(status === '0 0 0', 'ExifTool validation failed');
  check(isDeepStrictEqual(actual, times), 'Unexpected EXIF metadata or changed timestamps');
  check(profileName === (icc.length ? 'icm' : undefined) && exif('-b', '-ICC_Profile', file).equals(icc), 'ICC mismatch');

  const expected = ['IHDR', 'IEND', ...color.map(c => c.type)];
  if (Object.keys(times).length) expected.push('eXIf');
  if (icc.length) expected.push('iCCP');
  const parts = chunks(bytes);
  const names = parts.map(c => c.type).filter(name => name !== 'IDAT');
  check(isDeepStrictEqual(names.sort(), expected.sort()), 'Unexpected, missing or duplicate PNG chunk');
  check(color.every(c => parts.some(p => p.raw.equals(c.raw))), 'Changed PNG color information');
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
  return { tags, times, icc, color, heic };
}

function encode(magick, image, output, tags, heic, icc) {
  const [width, height, depth, space, channels] = magick(image, '-format', '%w %h %z %[colorspace] %[channels]', 'info:').split(' ');
  check(['sRGB','Gray','RGB','LinearGray'].includes(space), 'Unsupported color space. Export an RGB image first.');
  if (icc.length) {
    const expected = space.includes('Gray') ? 'GRAY' : 'RGB ';
    check(tags.get('ColorSpaceData') === expected, 'ICC profile does not match decoded color space');
  }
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
  const bits = depth > 8 ? '16' : '8';
  const colorType = (space.includes('Gray') ? 0 : 2) + (channels.endsWith('a') && channels !== 'gray' ? 4 : 0);
  magick(image, '-orient', names[orientation], '-auto-orient', '-strip', '-orient', 'Undefined',
    '-depth', bits, '-define', 'png:bit-depth=' + bits, '-define', 'png:color-type=' + colorType,
    '-define', 'png:exclude-chunk=all', output);
  return dimensions;
}

export function prepare(source, destination) {
  const ext = extname(source).toLowerCase();
  const format = { '.jpg': 'JPEG', '.jpeg': 'JPEG', '.png': 'PNG', '.heic': 'HEIC', '.heif': 'HEIC' }[ext];
  check(format && /\.png$/i.test(destination), 'Expected HEIC, JPEG or PNG input and a PNG destination');
  check(statSync(source).isFile(), 'Expected a regular source file');
  check(!lstatSync(destination, { throwIfNoEntry: false }), 'Destination already exists');
  const dir = mkdtempSync(join(tmpdir(), 'prepare-image-'));
  const input = 'source' + ext;
  const output = 'result.png';
  const path = name => join(dir, name);
  const exif = (...args) => run('exiftool', ['-config', '', ...args], dir);
  const magick = (...args) => run('magick', args, dir).toString();
  try {
    copyFileSync(source, path(input));
    const { tags, times, icc, color, heic } = inspect(exif, input, format, path);
    const image = format + ':' + input + '[0]';
    const dimensions = encode(magick, image, output, tags, heic, icc);
    const pixels = () => magick(output, '-format', '%wx%h %#', 'info:');
    const before = pixels();
    check(before.startsWith(dimensions + ' '), 'Unexpected oriented dimensions');
    run('oxipng', ['-q', '-o', '2', '--nx', '--strip', 'all', output], dir);

    const assignments = Object.entries(times).map(([key, value]) => '-' + key + '=' + value);
    if (icc.length) {
      writeFileSync(path('original.icc'), icc);
      assignments.push('-ICC_Profile<=original.icc');
    }
    if (assignments.length) exif('-api', 'NoMandatory=1', '-overwrite_original', ...assignments, output);
    if (color.length) {
      const png = readFileSync(path(output));
      // Insert color declarations immediately after the fixed PNG header.
      writeFileSync(path(output), Buffer.concat([png.subarray(0, 33), ...color.map(c => c.raw), png.subarray(33)]));
    }
    const result = readFileSync(path(output));
    verify(exif, output, result, times, icc, color);
    check(pixels() === before, 'Pixel verification failed');
    publish(result, destination);
    console.log('Verified PNG', dimensions, result.length, 'bytes,', Object.keys(times).length, 'timestamp fields, ICC', icc.length ? 'matched' : 'absent');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const usage = 'Usage: mise run image:prepare -- <source> <destination.png>';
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
