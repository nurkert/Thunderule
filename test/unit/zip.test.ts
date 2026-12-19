// @ts-expect-error -- no Node type declarations are installed in this project
import { crc32 as crc32Untyped, inflateRawSync as inflateUntyped } from 'node:zlib';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs build script without type declarations
import { createZip as createZipUntyped } from '../../scripts/zip.mjs';

interface InputFile {
  name: string;
  data: Uint8Array;
}
const createZip = createZipUntyped as (files: InputFile[]) => Uint8Array;
const crc32 = crc32Untyped as (data: Uint8Array) => number;
const inflateRawSync = inflateUntyped as (data: Uint8Array) => Uint8Array;

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

interface ParsedEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
  time: number;
  date: number;
  data: Uint8Array;
}

/** A strict reader: every field of every record is checked against the others. */
function parseZip(zip: Uint8Array): ParsedEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const u16 = (offset: number): number => view.getUint16(offset, true);
  const u32 = (offset: number): number => view.getUint32(offset, true);
  const eocdOffset = zip.length - 22;
  expect(u32(eocdOffset), 'end of central directory signature').toBe(0x06054b50);
  expect(u16(eocdOffset + 4), 'disk number').toBe(0);
  expect(u16(eocdOffset + 6), 'central directory disk').toBe(0);
  const count = u16(eocdOffset + 8);
  expect(u16(eocdOffset + 10), 'total entries').toBe(count);
  const centralSize = u32(eocdOffset + 12);
  const centralOffset = u32(eocdOffset + 16);
  expect(u16(eocdOffset + 20), 'comment length').toBe(0);
  expect(centralOffset + centralSize, 'central directory ends where the EOCD begins').toBe(
    eocdOffset
  );

  const entries: ParsedEntry[] = [];
  let cursor = centralOffset;
  let expectedLocal = 0;
  for (let i = 0; i < count; i++) {
    expect(u32(cursor), 'central header signature').toBe(0x02014b50);
    const flags = u16(cursor + 8);
    const method = u16(cursor + 10);
    const time = u16(cursor + 12);
    const date = u16(cursor + 14);
    const crc = u32(cursor + 16);
    const compressedSize = u32(cursor + 20);
    const size = u32(cursor + 24);
    const nameLength = u16(cursor + 28);
    const extraLength = u16(cursor + 30);
    const commentLength = u16(cursor + 32);
    const localOffset = u32(cursor + 42);
    const name = decoder.decode(zip.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + extraLength + commentLength;

    // Local header must agree with the central one.
    expect(localOffset, `${name}: local offset is contiguous`).toBe(expectedLocal);
    expect(u32(localOffset), `${name}: local signature`).toBe(0x04034b50);
    expect(u16(localOffset + 6), `${name}: local flags`).toBe(flags);
    expect(u16(localOffset + 8), `${name}: local method`).toBe(method);
    expect(u32(localOffset + 14), `${name}: local crc`).toBe(crc);
    expect(u32(localOffset + 18), `${name}: local compressed size`).toBe(compressedSize);
    expect(u32(localOffset + 22), `${name}: local size`).toBe(size);
    const localNameLength = u16(localOffset + 26);
    const localExtra = u16(localOffset + 28);
    expect(
      decoder.decode(zip.subarray(localOffset + 30, localOffset + 30 + localNameLength)),
      'local name'
    ).toBe(name);
    const dataStart = localOffset + 30 + localNameLength + localExtra;
    const body = zip.subarray(dataStart, dataStart + compressedSize);
    expectedLocal = dataStart + compressedSize;

    const data = method === 8 ? inflateRawSync(body) : body.slice();
    expect([0, 8], `${name}: method`).toContain(method);
    expect(data.length, `${name}: uncompressed size`).toBe(size);
    expect(crc32(data) >>> 0, `${name}: crc32`).toBe(crc);
    entries.push({
      name,
      flags,
      method,
      crc,
      compressedSize,
      size,
      localOffset,
      time,
      date,
      data,
    });
  }
  expect(cursor, 'central directory is fully consumed').toBe(centralOffset + centralSize);
  expect(expectedLocal, 'local entries end where the central directory begins').toBe(centralOffset);
  return entries;
}

const bytes = (text: string): Uint8Array => encoder.encode(text);

/** Deterministic noise that does not compress. */
function noise(length: number): Uint8Array {
  const out = new Uint8Array(length);
  let state = 0x12345678;
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    out[i] = state & 0xff;
  }
  return out;
}

const manifest = '{"manifest_version":2,"name":"Thunderule","version":"0.1.0"}\n';
const sample: InputFile[] = [
  { name: 'manifest.json', data: bytes(manifest) },
  { name: 'background/main.js', data: bytes('console.log("hi");\n'.repeat(200)) },
  { name: 'icons/icon.png', data: noise(2048) },
  { name: 'ui/ünïcødé/日本語.txt', data: bytes('Grüße aus Köln\n') },
  { name: 'empty.txt', data: new Uint8Array(0) },
];

describe('createZip: archive validity', () => {
  it('produces an archive a strict reader accepts, with all content intact', () => {
    const entries = parseZip(createZip(sample));
    expect(entries).toHaveLength(sample.length);
    for (const input of sample) {
      const entry = entries.find((e) => e.name === input.name);
      expect(entry, input.name).toBeDefined();
      expect(same(entry!.data, input.data), input.name).toBe(true);
    }
  });

  it('writes entries sorted by name', () => {
    const names = parseZip(createZip(sample)).map((e) => e.name);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(names[0]).toBe('background/main.js');
  });

  it('deflates compressible data and stores incompressible data', () => {
    const entries = parseZip(createZip(sample));
    const repeated = entries.find((e) => e.name === 'background/main.js')!;
    expect(repeated.method).toBe(8);
    expect(repeated.compressedSize).toBeLessThan(repeated.size / 4);
    const random = entries.find((e) => e.name === 'icons/icon.png')!;
    expect(random.method).toBe(0);
    expect(random.compressedSize).toBe(random.size);
  });

  it('handles an empty file: size 0, CRC 0, stored', () => {
    const [entry] = parseZip(createZip([{ name: 'empty.txt', data: new Uint8Array(0) }]));
    expect(entry).toMatchObject({
      name: 'empty.txt',
      size: 0,
      compressedSize: 0,
      crc: 0,
      method: 0,
    });
    expect(entry!.data.length).toBe(0);
  });

  it('handles non-ASCII names with the UTF-8 flag set', () => {
    const entries = parseZip(createZip(sample));
    const entry = entries.find((e) => e.name === 'ui/ünïcødé/日本語.txt')!;
    expect(entry).toBeDefined();
    expect(entry.flags & 0x0800).toBe(0x0800);
    expect(decoder.decode(entry.data)).toBe('Grüße aus Köln\n');
  });

  it('writes a valid empty archive for no files', () => {
    const zip = createZip([]);
    expect(zip.length).toBe(22);
    expect(parseZip(zip)).toEqual([]);
  });

  it('copes with a single large file spanning many deflate blocks', () => {
    const big = new Uint8Array(3_000_000);
    for (let i = 0; i < big.length; i++) {
      big[i] = (i * 31) % 251;
    }
    const [entry] = parseZip(createZip([{ name: 'big.bin', data: big }]));
    expect(entry!.size).toBe(big.length);
    expect(same(entry!.data, big)).toBe(true);
  });

  it('accepts a Uint8Array view onto a larger buffer', () => {
    const backing = new Uint8Array(20).fill(0x58);
    backing.set(bytes('hello'), 7);
    const view = backing.subarray(7, 12);
    const [entry] = parseZip(createZip([{ name: 'a.txt', data: view }]));
    expect(decoder.decode(entry!.data)).toBe('hello');
  });

  it('uses the earliest DOS timestamp (1980-01-01 00:00) for every entry', () => {
    for (const entry of parseZip(createZip(sample))) {
      expect(entry.time, entry.name).toBe(0);
      expect(entry.date, entry.name).toBe((0 << 9) | (1 << 5) | 1);
    }
  });

  it('keeps entry paths exactly as given, including nested and dotted names', () => {
    const names = ['.hidden', 'a/b/c/d.txt', 'dir.with.dots/file', 'with space/ok.txt'];
    const entries = parseZip(createZip(names.map((name) => ({ name, data: bytes(name) }))));
    expect(entries.map((e) => e.name).sort()).toEqual([...names].sort());
  });
});

describe('createZip: determinism', () => {
  it('gives byte-identical output for identical input', () => {
    expect(same(createZip(sample), createZip(sample))).toBe(true);
  });

  it('gives byte-identical output regardless of the input order', () => {
    const reference = createZip(sample);
    const reversed = createZip([...sample].reverse());
    const rotated = createZip([...sample.slice(2), ...sample.slice(0, 2)]);
    expect(same(reversed, reference)).toBe(true);
    expect(same(rotated, reference)).toBe(true);
    for (let seed = 1; seed <= 20; seed++) {
      const shuffled = [...sample];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = (seed * 7919 + i * 104729) % (i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }
      expect(same(createZip(shuffled), reference), `shuffle ${seed}`).toBe(true);
    }
  });

  it('does not reorder or modify the caller’s array', () => {
    const input = [...sample].reverse();
    const names = input.map((f) => f.name);
    createZip(input);
    expect(input.map((f) => f.name)).toEqual(names);
  });

  it('changes when the content changes', () => {
    const changed = sample.map((f, i) => (i === 0 ? { ...f, data: bytes('x') } : f));
    expect(same(createZip(changed), createZip(sample))).toBe(false);
  });

  it('is independent of the time of day', () => {
    const first = createZip(sample);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 10 * 365 * 86_400_000;
      expect(same(createZip(sample), first)).toBe(true);
    } finally {
      Date.now = realNow;
    }
  });
});

describe('createZip: unsafe paths', () => {
  const file = (name: string): InputFile => ({ name, data: bytes('x') });

  it('rejects absolute paths, parent traversal and backslashes', () => {
    for (const name of [
      '/etc/passwd',
      '../evil.txt',
      'a/../../evil.txt',
      'a/b/../../../evil.txt',
      '..',
      'a/..',
      'dir\\file.txt',
      '..\\evil.txt',
      'C:\\Windows\\x',
    ]) {
      expect(() => createZip([file('ok.txt'), file(name)]), name).toThrow(/Unsafe archive path/);
    }
  });

  it('names the offending path in the error', () => {
    expect(() => createZip([file('../x')])).toThrow('../x');
  });

  it('still accepts names that merely contain dots', () => {
    expect(() => createZip([file('a..b/c'), file('..hidden'), file('x/..y')])).not.toThrow();
  });

  it('rejects an empty path', () => {
    expect(() => createZip([file('')])).toThrow();
  });
});
