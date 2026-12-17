import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { crc32 } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { chunks, prepare, run, verify } from './prepare-image.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'blog-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = name => join(dir, name);
  const magick = (...args) => run('magick', args, dir);
  const exif = (...args) => run('exiftool', ['-config', '', ...args], dir);
  const convert = (input, output = 'out.png') => prepare(path(input), path(output));
  return { dir, path, magick, exif, convert };
}

test('HEVC primary item and native container rotation', t => {
  const { magick, convert } = fixture(t);
  magick('-size','32x16','xc:red','-size','28x18','xc:blue','multi.heic');
  assert.equal(magick('multi.heic','-format','%wx%h ', 'info:').toString(), '32x16 28x18 ');
  convert('multi.heic');
  assert.equal(magick('out.png','-format','%wx%h','info:').toString(), '32x16');
  magick('-size','36x24','gradient:red-blue','-orient','RightTop','rot.heic');
  convert('rot.heic','rot.png');
  assert.equal(magick('rot.png','-format','%wx%h','info:').toString(), '24x36');
});

test('all eight EXIF orientations match independent pixel transforms', t => {
  const { magick, exif, convert } = fixture(t);
  magick('-size','21x13','gradient:red-blue','-fill','yellow','-draw','rectangle 1,1 4,4','a.jpg');
  const transforms = [[],['-flop'],['-rotate','180'],['-flip'],['-transpose'],['-rotate','90'],['-transverse'],['-rotate','270']];
  for (const [i, transform] of transforms.entries()) {
    exif('-overwrite_original','-IFD0:Orientation#=' + (i + 1),'a.jpg');
    convert('a.jpg', i + '.png');
    assert.ok(magick('a.jpg', ...transform, '-depth','8','rgb:-').equals(magick(i + '.png','-depth','8','rgb:-')));
  }
});

test('only six timestamp strings survive private JPEG metadata', t => {
  const { path, magick, exif, convert } = fixture(t);
  const input = 'a [1] $.jpg';
  magick('-size','30x12','gradient:','a.jpg');
  const values = {
    DateTimeOriginal:'2020:01:01 00:00:00', CreateDate:'2020:01:01 01:02:03',
    SubSecTimeOriginal:'00100', SubSecTimeDigitized:'0001',
    OffsetTimeOriginal:'+07:00', OffsetTimeDigitized:'-04:30',
  };
  exif('-o',input,...Object.entries(values).map(([k,v]) => '-ExifIFD:' + k + '=' + v),
    '-GPSLatitude=1','-GPSLongitude=2','-Make=PRIVATE','-Model=PRIVATE','-SerialNumber=PRIVATE',
    '-ImageUniqueID=PRIVATE','-Artist=PRIVATE','-Copyright=PRIVATE','-Comment=PRIVATE',
    '-XMP:Creator=PRIVATE','-IPTC:Keywords=PRIVATE','-ThumbnailImage<=a.jpg','a.jpg');
  const original = readFileSync(path(input));
  assert.ok(original.includes('PRIVATE'));
  convert(input);
  assert.deepEqual(original, readFileSync(path(input)));
  const output = readFileSync(path('out.png'));
  assert.ok(!output.includes('PRIVATE'));
  const tags = exif('-s','-a','-G1','-EXIF:all','-XMP:all','-IPTC:all','out.png').toString().trim().split('\n');
  assert.equal(tags.length, 6);
  for (const [key,value] of Object.entries(values)) assert.ok(tags.some(line => line.includes(key) && line.endsWith(value)));
  const expected = Object.fromEntries(Object.entries(values).map(([key, value]) => ['ExifIFD:' + key, value]));
  exif('-api', 'NoMandatory=1', '-overwrite_original', '-IFD0:Make=PRIVATE', 'out.png');
  assert.throws(() => verify(exif, 'out.png', readFileSync(path('out.png')), expected), /EXIF|validation/);
});

test('transparent and 16-bit samples and unprofiled PNG color declarations', t => {
  const { magick, path, convert } = fixture(t);
  magick('-size','33x21','gradient:red-none','-depth','16','-set','comment','PRIVATE','source.png');
  convert('source.png');
  const pixels = file => magick(file,'-depth','16','rgba:-');
  assert.ok(pixels('source.png').equals(pixels('out.png')));
  const colors = file => chunks(readFileSync(path(file))).filter(c => ['gAMA','cHRM','sRGB'].includes(c.type));
  assert.ok(colors('source.png').length);
  assert.deepEqual(colors('source.png'), colors('out.png'));
  assert.ok(!readFileSync(path('out.png')).includes('PRIVATE'));
});

test('refuse animation, unknown chunks, corruption, trailers and overwrites', t => {
  const { magick, path, dir, exif, convert } = fixture(t);
  const reject = data => {
    writeFileSync(path('invalid.png'), data);
    assert.throws(() => verify(exif, 'invalid.png', data));
  };
  magick('-size','8x7','xc:red','-strip','-define','png:exclude-chunk=all','a.png');
  const bytes = readFileSync(path('a.png'));
  for (const name of ['acTL','tEXt','vpAg','eXIf']) {
    const extra = Buffer.alloc(20);
    extra.writeUInt32BE(8);
    extra.write(name,4);
    extra.writeUInt32BE(crc32(extra.subarray(4,16)),16);
    const bad = Buffer.concat([bytes.subarray(0,33),extra,bytes.subarray(33)]);
    reject(bad);
    if (name === 'acTL') {
      writeFileSync(path('animated.png'),bad);
      assert.throws(() => convert('animated.png'));
    }
  }
  reject(Buffer.concat([bytes,bytes]));
  bytes[25] ^= 1;
  reject(bytes);
  symlinkSync(path('a.png'),path('alias.png'));
  assert.throws(() => convert('a.png','alias.png'));
  assert.throws(() => convert('a.png','a.png'));
  writeFileSync(path('bad.jpg'),'not an image');
  assert.throws(() => convert('bad.jpg'));
  assert.deepEqual(readdirSync(dir).sort(), ['a.png','alias.png','animated.png','bad.jpg','invalid.png']);
});

test('usage and exit codes', () => {
  const cli = (...args) => spawnSync(process.execPath,['scripts/prepare-image.mjs',...args]);
  assert.equal(cli('--help').status,0);
  assert.equal(cli().status,1);
  assert.equal(cli('file.txt','out.png').status,1);
});

test('restore the bundled RGB profile byte for byte, including with partial dates', t => {
  const { magick, exif, path, convert } = fixture(t);
  // Use only the color profile of a tracked, non-LFS blog asset.
  const profile = exif('-b', '-ICC_Profile', join(process.cwd(), 'content/posts/net-automation101/featured-image.jpg'));
  assert.ok(profile.length > 128);
  writeFileSync(path('rgb.icc'), profile);
  magick('-size', '27x15', 'gradient:red-blue', 'source.jpg');
  exif('-overwrite_original', '-ICC_Profile<=rgb.icc', '-ExifIFD:SubSecTimeOriginal=001', 'source.jpg');
  convert('source.jpg');
  assert.ok(exif('-b', '-ICC_Profile', 'out.png').equals(profile));
  assert.equal(exif('-s3', '-ExifIFD:SubSecTimeOriginal', 'out.png').toString().trim(), '001');
  assert.equal(exif('-s3', '-ExifIFD:DateTimeOriginal', 'out.png').length, 0);
});

test('HEIC EXIF-only orientation and matching container orientation rotate once', t => {
  const { magick, exif, convert } = fixture(t);
  for (const name of ['TopLeft', 'RightTop']) {
    magick('-size', '28x16', 'gradient:red-blue', '-orient', name, name + '.heic');
    exif('-overwrite_original', '-IFD0:Orientation#=6', name + '.heic');
    convert(name + '.heic', name + '.png');
    assert.equal(magick(name + '.png', '-format', '%wx%h', 'info:').toString(), '16x28');
  }
});

test('HEIC mirroring is applied once even with matching EXIF', t => {
  const { magick, exif, convert } = fixture(t);
  magick('-size', '25x15', 'gradient:red-blue', '-rotate', '90', '-orient', 'TopRight', 'mirror.heic');
  exif('-overwrite_original', '-IFD0:Orientation#=2', 'mirror.heic');
  assert.ok(exif('-s3', '-Mirroring', 'mirror.heic').length);
  const signature = name => magick(name, '-format', '%#', 'info:').toString();
  convert('mirror.heic');
  assert.equal(signature('mirror.heic'), signature('out.png'));
});
