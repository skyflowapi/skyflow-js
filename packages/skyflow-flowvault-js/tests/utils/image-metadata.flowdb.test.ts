/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// JPEG metadata stripping for the stripImageMetadata option. The test JPEGs
// are built byte by byte: an Exif segment with camera, date, GPS, orientation
// and exposure tags, an XMP packet, a quantization table and image data.
import {
  IMAGE_METADATA_STRIP_FAILED,
  isStrippableImage,
  stripImageFileMetadata,
  stripJpegMetadata,
} from '../../src/utils/helpers';

// --- a tiny TIFF writer -------------------------------------------------------
type Entry = { tag: number; type: number; count: number; data: number[] };
const ascii = (text: string) => [...Array.from(text, (c) => c.charCodeAt(0)), 0];

const buildTiff = (little: boolean, ifd0: Entry[], exif: Entry[], gps: Entry[], ifd1: Entry[]) => {
  const out: number[] = [];
  const u16 = (v: number) => (little ? [v & 0xff, (v >> 8) & 0xff] : [(v >> 8) & 0xff, v & 0xff]);
  const u32 = (v: number) => {
    const b = [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    return little ? b : b.reverse();
  };
  const put = (at: number, bytes: number[]) => bytes.forEach((b, i) => { out[at + i] = b; });
  out.push(...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  // Writes an IFD at the end and returns its offset; `pointers` are filled later.
  const writeIfd = (entries: Entry[]) => {
    const at = out.length;
    out.push(...u16(entries.length));
    const valueSlots: Array<{ slot: number; data: number[] }> = [];
    entries.forEach((entry) => {
      out.push(...u16(entry.tag), ...u16(entry.type), ...u32(entry.count));
      const slot = out.length;
      if (entry.data.length <= 4) {
        out.push(...entry.data, ...Array(4 - entry.data.length).fill(0));
      } else {
        out.push(0, 0, 0, 0);
        valueSlots.push({ slot, data: entry.data });
      }
    });
    const nextSlot = out.length;
    out.push(0, 0, 0, 0);
    valueSlots.forEach(({ slot, data }) => {
      put(slot, u32(out.length));
      out.push(...data);
    });
    return { at, nextSlot, entrySlot: (tag: number) => at + 2 + entries.findIndex((e) => e.tag === tag) * 12 + 8 };
  };
  const ifd0Written = writeIfd(ifd0);
  const exifAt = writeIfd(exif).at;
  const gpsAt = writeIfd(gps).at;
  const ifd1At = writeIfd(ifd1).at;
  put(ifd0Written.entrySlot(0x8769), u32(exifAt));
  put(ifd0Written.entrySlot(0x8825), u32(gpsAt));
  put(ifd0Written.nextSlot, u32(ifd1At));
  return { bytes: out, little };
};

const rational = (n: number, d: number, little: boolean) => {
  const u32 = (v: number) => {
    const b = [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    return little ? b : b.reverse();
  };
  return [...u32(n), ...u32(d)];
};
const short = (v: number, little: boolean) => (little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);

const SECRETS = [
  'SecretCam', 'Model-X1', 'EditorApp', '2024:05:01 10:00:00', '2024:05:02 11:11:11', 'GPSDATA',
  'Jane Doe', 'MAKERNOTE-SN123', 'BODY-SN-998', 'IPTC-City-Paris',
];

const buildExif = (little: boolean) => buildTiff(little, [
  { tag: 0x010f, type: 2, count: 10, data: ascii('SecretCam') },
  { tag: 0x0110, type: 2, count: 9, data: ascii('Model-X1') },
  { tag: 0x0112, type: 3, count: 1, data: short(6, little) }, // Orientation: keep
  { tag: 0x0131, type: 2, count: 10, data: ascii('EditorApp') },
  { tag: 0x0132, type: 2, count: 20, data: ascii('2024:05:01 10:00:00') },
  { tag: 0x013b, type: 2, count: 9, data: ascii('Jane Doe') }, // Artist
  { tag: 0x8769, type: 4, count: 1, data: [0, 0, 0, 0] },
  { tag: 0x8825, type: 4, count: 1, data: [0, 0, 0, 0] },
], [
  { tag: 0x829a, type: 5, count: 1, data: rational(1, 250, little) }, // ExposureTime: keep
  { tag: 0x9003, type: 2, count: 20, data: ascii('2024:05:02 11:11:11') },
  { tag: 0x9004, type: 2, count: 20, data: ascii('2024:05:02 11:11:11') },
  { tag: 0x927c, type: 7, count: 16, data: ascii('MAKERNOTE-SN123') }, // MakerNote
  { tag: 0xa431, type: 2, count: 12, data: ascii('BODY-SN-998') }, // BodySerialNumber
], [
  { tag: 0x0001, type: 2, count: 2, data: ascii('N') },
  { tag: 0x0002, type: 5, count: 3, data: [...rational(37, 1, little), ...rational(25, 1, little), ...rational(19, 1, little)] },
  { tag: 0x001b, type: 7, count: 8, data: Array.from('GPSDATA\0', (c) => c.charCodeAt(0)) },
], [
  { tag: 0x010f, type: 2, count: 10, data: ascii('SecretCam') },
  { tag: 0x0103, type: 3, count: 1, data: short(6, little) }, // Compression: keep
]);

const segment = (marker: number, payload: number[]) => {
  const length = payload.length + 2;
  return [0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload];
};
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0];
const IMAGE_DATA = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78];
const xmp = ascii('http://ns.adobe.com/xap/1.0/').concat(ascii('<x:xmpmeta>GPSDATA 2024:05:01 10:00:00</x:xmpmeta>'));

const buildJpeg = (little: boolean) => new Uint8Array([
  0xff, 0xd8,
  ...segment(0xe0, ascii('JFIF').concat([1, 1, 0, 0, 1, 0, 1, 0, 0])),
  ...segment(0xe1, [...EXIF_HEADER, ...buildExif(little).bytes]),
  ...segment(0xe1, xmp),
  ...segment(0xed, ascii('Photoshop 3.0').concat(ascii('8BIM IPTC-City-Paris'))),
  ...segment(0xdb, [0, ...Array(64).fill(1)]),
  ...segment(0xda, [1, 1, 0, 0, 63, 0]),
  ...IMAGE_DATA,
  0xff, 0xd9,
]);

// --- a tiny TIFF reader, to check the result ----------------------------------
const findExifTiff = (jpeg: Uint8Array) => {
  let pos = 2;
  while (pos < jpeg.length) {
    const marker = jpeg[pos + 1];
    const length = (jpeg[pos + 2] << 8) | jpeg[pos + 3];
    if (marker === 0xe1 && EXIF_HEADER.every((b, i) => jpeg[pos + 4 + i] === b)) {
      return jpeg.subarray(pos + 10, pos + 2 + length);
    }
    if (marker === 0xda) return null;
    pos += 2 + length;
  }
  return null;
};
const readTiff = (tiff: Uint8Array) => {
  const little = tiff[0] === 0x49;
  const u16 = (o: number) => (little ? tiff[o] | (tiff[o + 1] << 8) : (tiff[o] << 8) | tiff[o + 1]);
  const u32 = (o: number) => (little
    ? (tiff[o] | (tiff[o + 1] << 8) | (tiff[o + 2] << 16) | (tiff[o + 3] << 24)) >>> 0
    : ((tiff[o] << 24) | (tiff[o + 1] << 16) | (tiff[o + 2] << 8) | tiff[o + 3]) >>> 0);
  const ifd = (at: number) => {
    const count = u16(at);
    const tags: Record<number, number> = {};
    for (let i = 0; i < count; i += 1) tags[u16(at + 2 + i * 12)] = u32(at + 2 + i * 12 + 8);
    return { tags, next: u32(at + 2 + count * 12), raw: (tag: number) => at + 2 + Object.keys(tags).indexOf(String(tag)) * 12 + 8 };
  };
  return { ifd, u16, u32, first: u32(4) };
};
const text = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');

describe.each([['little-endian', true], ['big-endian', false]])('stripJpegMetadata (%s)', (_label, little) => {
  const input = buildJpeg(little as boolean);
  const output = stripJpegMetadata(input);

  test('removes every trace of the camera, date and GPS values, and the XMP packet', () => {
    SECRETS.forEach((secret) => expect(text(output)).not.toContain(secret));
    expect(text(output)).not.toContain('ns.adobe.com/xap');
  });

  test('keeps orientation, exposure, the thumbnail IFD and the image data', () => {
    const tiff = findExifTiff(output)!;
    const reader = readTiff(tiff);
    const ifd0 = reader.ifd(reader.first);
    expect(Object.keys(ifd0.tags).map(Number).sort()).toEqual([0x0112, 0x8769]);
    expect(reader.u16(ifd0.raw(0x0112))).toBe(6);
    const exif = reader.ifd(ifd0.tags[0x8769]);
    expect(Object.keys(exif.tags).map(Number)).toEqual([0x829a]);
    const exposureAt = exif.tags[0x829a];
    expect([reader.u32(exposureAt), reader.u32(exposureAt + 4)]).toEqual([1, 250]);
    expect(ifd0.next).not.toBe(0);
    expect(Object.keys(reader.ifd(ifd0.next).tags).map(Number)).toEqual([0x0103]);
    expect(Array.from(output.slice(-IMAGE_DATA.length - 2))).toEqual([...IMAGE_DATA, 0xff, 0xd9]);
    expect(Array.from(output.slice(0, 2))).toEqual([0xff, 0xd8]);
  });

  test('leaves the input untouched and keeps the Exif segment length', () => {
    expect(text(input)).toContain('SecretCam');
    // Only the XMP and Photoshop/IPTC segments are dropped; every other segment
    // keeps its size.
    const app13 = ascii('Photoshop 3.0').concat(ascii('8BIM IPTC-City-Paris'));
    expect(output.length).toBe(input.length - (xmp.length + 4) - (app13.length + 4));
  });
});

describe('stripJpegMetadata on other input', () => {
  test('returns a JPEG without metadata unchanged', () => {
    const plain = new Uint8Array([0xff, 0xd8, ...segment(0xdb, [0, 1, 2]), ...segment(0xda, [0]), 9, 9, 0xff, 0xd9]);
    expect(Array.from(stripJpegMetadata(plain))).toEqual(Array.from(plain));
  });

  test('strips XMP and APP13 between the scans of a progressive JPEG', () => {
    const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), ...IMAGE_DATA];
    const app13 = ascii('Photoshop 3.0').concat(ascii('8BIM IPTC-City-Paris'));
    const progressive = new Uint8Array([
      0xff, 0xd8,
      ...segment(0xdb, [0, ...Array(64).fill(1)]),
      ...scan,
      ...segment(0xe1, xmp),
      ...segment(0xc4, [0, 1, 2]),
      ...scan,
      ...segment(0xed, app13),
      ...scan,
      0xff, 0xd9,
    ]);
    const output = stripJpegMetadata(progressive);
    expect(text(output)).not.toContain('GPSDATA');
    expect(text(output)).not.toContain('IPTC-City');
    expect(output.length).toBe(progressive.length - (xmp.length + 4) - (app13.length + 4));
    expect(Array.from(output.slice(-IMAGE_DATA.length - 2))).toEqual([...IMAGE_DATA, 0xff, 0xd9]);
  });

  test('drops data appended after the end-of-image marker', () => {
    const plain = [0xff, 0xd8, ...segment(0xda, [0]), 9, 9, 0xff, 0xd9];
    const withTrailer = new Uint8Array([...plain, ...ascii('GPS 48.85N 2.35E')]);
    expect(Array.from(stripJpegMetadata(withTrailer))).toEqual(plain);
  });

  test.each([
    ['not a JPEG', [0x89, 0x50, 0x4e, 0x47]],
    ['a truncated segment', [0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40, 0x01]],
    ['a bad Exif byte order', [0xff, 0xd8, ...segment(0xe1, [...EXIF_HEADER, 0x41, 0x41, 0, 42, 0, 0, 0, 8])]],
    ['an IFD offset out of range', [0xff, 0xd8, ...segment(0xe1, [...EXIF_HEADER, 0x49, 0x49, 42, 0, 0xff, 0, 0, 0])]],
  ])('throws on %s', (_label, bytes) => {
    expect(() => stripJpegMetadata(new Uint8Array(bytes as number[]))).toThrow();
  });
});

describe('isStrippableImage', () => {
  test.each([
    ['photo.JPG', '', true],
    ['photo.jpeg', '', true],
    ['photo.jfif', '', true],
    ['photo', 'image/jpeg', true],
    ['scan.png', 'image/png', false],
    ['doc.pdf', 'application/pdf', false],
  ])('%s (%s) → %s', (name, type, expected) => {
    expect(isStrippableImage(new File(['x'], name, { type }))).toBe(expected);
  });
});

describe('stripImageFileMetadata', () => {
  test('returns a stripped copy with the same name and type', async () => {
    const original = new File([buildJpeg(true)], 'photo.jpg', { type: 'image/jpeg' });
    const stripped = await stripImageFileMetadata(original);
    expect(stripped).not.toBe(original);
    expect(stripped.name).toBe('photo.jpg');
    expect(stripped.type).toBe('image/jpeg');
    expect(stripped.size).toBeLessThan(original.size);
  });

  test('returns any other file unchanged', async () => {
    const pdf = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    expect(await stripImageFileMetadata(pdf)).toBe(pdf);
  });

  test('rejects a JPEG it cannot parse, so it is never sent with its metadata', async () => {
    const broken = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00])], 'photo.jpg', { type: 'image/jpeg' });
    await expect(stripImageFileMetadata(broken)).rejects.toThrow(IMAGE_METADATA_STRIP_FAILED);
  });
});
