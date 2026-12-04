/*
Copyright (c) 2026 Skyflow, Inc.
*/
/* eslint-disable no-bitwise */
// Removes identifying metadata from JPEG photos before upload, for the
// `stripImageMetadata` element option. Removes what the Android SDK's
// ImageMetadataStripper removes (GPS data, capture dates, camera make, model
// and software) and also the other places phones and editors put identifying
// data: the camera maker's notes, owner, artist and serial numbers, XMP
// packets, and Photoshop/IPTC blocks (which can hold city, country and dates).
// Everything else, including orientation, is kept so the photo still displays
// the same.
//
// The JPEG is edited byte by byte, not re-encoded, so image quality is
// unchanged. Only the metadata segments before the image data are touched.
// Any file that cannot be parsed throws, so the caller can fail the upload
// rather than send the original (fail-closed, as on Android).

// IFD0 (and IFD1) tags: Make, Model, Software, DateTime, Artist.
const IFD0_TAGS = [0x010f, 0x0110, 0x0131, 0x0132, 0x013b];
// Exif IFD tags: DateTimeOriginal, DateTimeDigitized, their time zone offsets
// and sub-second parts; MakerNote; ImageUniqueID; CameraOwnerName,
// BodySerialNumber, LensMake, LensModel, LensSerialNumber.
const EXIF_IFD_TAGS = [
  0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9290, 0x9291, 0x9292,
  0x927c, 0xa420, 0xa430, 0xa431, 0xa433, 0xa434, 0xa435,
];
const EXIF_IFD_POINTER = 0x8769;
const GPS_IFD_POINTER = 0x8825;

// Bytes per value of each TIFF field type.
const TYPE_SIZES: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8,
};

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const XMP_PREFIXES = ['http://ns.adobe.com/xap/1.0/\0', 'http://ns.adobe.com/xmp/extension/\0'];

const JPEG_EXTENSIONS = ['jpg', 'jpeg', 'jfif'];
const JPEG_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/pjpeg'];

export const IMAGE_METADATA_STRIP_FAILED = 'Could not remove image metadata before upload.';

class MalformedImageError extends Error {}

const fail = (reason: string): never => {
  throw new MalformedImageError(reason);
};

// Whether a file is a JPEG this module strips: by extension or by type, so a
// JPEG with an unusual name is still stripped (as on Android).
export const isStrippableImage = (file: File): boolean => {
  const name = (file.name || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const extension = dot >= 0 ? name.slice(dot + 1) : '';
  const type = (file.type || '').split(';')[0].trim().toLowerCase();
  return JPEG_EXTENSIONS.includes(extension) || JPEG_MIME_TYPES.includes(type);
};

// In-place editor for the TIFF structure inside an Exif segment.
class TiffEditor {
  private readonly bytes: Uint8Array;

  private readonly little: boolean;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    if (bytes.length < 8) fail('short TIFF header');
    const order = String.fromCharCode(bytes[0], bytes[1]);
    if (order !== 'II' && order !== 'MM') fail('bad byte order');
    this.little = order === 'II';
    if (this.u16(2) !== 42) fail('bad TIFF magic');
  }

  private check(offset: number, length: number) {
    if (offset < 0 || length < 0 || offset + length > this.bytes.length) fail('offset out of range');
  }

  u16(offset: number): number {
    this.check(offset, 2);
    const [a, b] = [this.bytes[offset], this.bytes[offset + 1]];
    return this.little ? a | (b << 8) : (a << 8) | b;
  }

  u32(offset: number): number {
    this.check(offset, 4);
    const b = this.bytes;
    const value = this.little
      ? b[offset] | (b[offset + 1] << 8) | (b[offset + 2] << 16) | (b[offset + 3] << 24)
      : (b[offset] << 24) | (b[offset + 1] << 16) | (b[offset + 2] << 8) | b[offset + 3];
    return value >>> 0;
  }

  private setU16(offset: number, value: number) {
    this.check(offset, 2);
    if (this.little) {
      this.bytes[offset] = value & 0xff;
      this.bytes[offset + 1] = (value >> 8) & 0xff;
    } else {
      this.bytes[offset] = (value >> 8) & 0xff;
      this.bytes[offset + 1] = value & 0xff;
    }
  }

  private zero(offset: number, length: number) {
    this.check(offset, length);
    this.bytes.fill(0, offset, offset + length);
  }

  // Offset of the first IFD (IFD0).
  firstIfd(): number {
    return this.u32(4);
  }

  // The entries of the IFD at `offset`, each 12 bytes: tag, type, count, value
  // (inline when it fits in 4 bytes, else an offset to it).
  entries(offset: number) {
    const count = this.u16(offset);
    this.check(offset + 2, count * 12 + 4);
    return Array.from({ length: count }, (_, i) => {
      const at = offset + 2 + i * 12;
      return {
        at,
        tag: this.u16(at),
        type: this.u16(at + 2),
        count: this.u32(at + 4),
        value: this.u32(at + 8),
      };
    });
  }

  nextIfd(offset: number): number {
    return this.u32(offset + 2 + this.u16(offset) * 12);
  }

  // Zeroes the bytes an entry's value occupies outside the IFD, if any.
  private zeroValue(entry: { type: number; count: number; value: number }) {
    const size = (TYPE_SIZES[entry.type] || 1) * entry.count;
    if (size > 4) this.zero(entry.value, size);
  }

  // Removes the entries whose tag is listed, compacting the IFD in place and
  // zeroing their values, so no trace of them is left in the file.
  removeTags(offset: number, tags: number[]) {
    const all = this.entries(offset);
    const removed = all.filter((entry) => tags.includes(entry.tag));
    if (removed.length === 0) return;
    const next = this.nextIfd(offset);
    removed.forEach((entry) => this.zeroValue(entry));
    const kept = all.filter((entry) => !tags.includes(entry.tag));
    // Copy the kept 12-byte entries forward before overwriting the old list.
    const keptBytes = kept.map((entry) => this.bytes.slice(entry.at, entry.at + 12));
    const oldLength = 2 + all.length * 12 + 4;
    this.zero(offset, oldLength);
    this.setU16(offset, kept.length);
    keptBytes.forEach((entryBytes, i) => this.bytes.set(entryBytes, offset + 2 + i * 12));
    const nextAt = offset + 2 + kept.length * 12;
    this.bytes.set(this.encodeU32(next), nextAt);
  }

  // Zeroes a whole IFD (the GPS IFD) and every value it points to.
  zeroIfd(offset: number) {
    const all = this.entries(offset);
    all.forEach((entry) => this.zeroValue(entry));
    this.zero(offset, 2 + all.length * 12 + 4);
  }

  private encodeU32(value: number): Uint8Array {
    const out = new Uint8Array(4);
    for (let i = 0; i < 4; i += 1) {
      const shift = this.little ? i * 8 : (3 - i) * 8;
      out[i] = (value >>> shift) & 0xff;
    }
    return out;
  }
}

// Strips one Exif segment's TIFF data in place.
const stripTiff = (tiff: Uint8Array) => {
  const editor = new TiffEditor(tiff);
  const ifd0 = editor.firstIfd();
  const ifd0Entries = editor.entries(ifd0);
  const gps = ifd0Entries.find((entry) => entry.tag === GPS_IFD_POINTER);
  const exif = ifd0Entries.find((entry) => entry.tag === EXIF_IFD_POINTER);
  if (gps && gps.value !== 0) editor.zeroIfd(gps.value);
  if (exif && exif.value !== 0) editor.removeTags(exif.value, EXIF_IFD_TAGS);
  const ifd1 = editor.nextIfd(ifd0);
  editor.removeTags(ifd0, [...IFD0_TAGS, GPS_IFD_POINTER]);
  // IFD1 describes the embedded thumbnail; it can repeat the camera tags.
  if (ifd1 !== 0) editor.removeTags(ifd1, IFD0_TAGS);
};

const startsWith = (bytes: Uint8Array, at: number, prefix: number[]) => prefix.every(
  (value, i) => bytes[at + i] === value,
);

const isXmp = (bytes: Uint8Array, at: number, length: number) => XMP_PREFIXES.some((prefix) => (
  prefix.length <= length
  && startsWith(bytes, at, Array.from(prefix, (char) => char.charCodeAt(0)))
));

// Returns where a scan's image data ends: the first 0xFF that starts a marker.
// Inside the data, 0xFF 0x00 is an escaped 0xFF byte, 0xFF 0xD0-0xD7 is a
// restart marker and repeated 0xFF bytes are fill. Returns the input's length
// when the data runs to the end without a marker.
const findScanDataEnd = (bytes: Uint8Array, from: number): number => {
  let at = from;
  while (at + 1 < bytes.length) {
    if (bytes[at] === 0xff) {
      const next = bytes[at + 1];
      if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return at;
      at += next === 0xff ? 1 : 2;
    } else {
      at += 1;
    }
  }
  return bytes.length;
};

// Returns the JPEG's bytes with the metadata removed. Throws on anything that
// is not a well-formed JPEG.
export const stripJpegMetadata = (input: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(input); // edited in place, so work on a copy
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail('not a JPEG');
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let pos = 2;
  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) fail('expected a marker');
    // Fill bytes: any number of 0xFF before the marker code.
    let markerAt = pos;
    while (markerAt + 1 < bytes.length && bytes[markerAt + 1] === 0xff) markerAt += 1;
    const marker = bytes[markerAt + 1];
    if (marker === undefined) fail('truncated marker');
    const standalone = marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
    if (standalone) {
      kept.push(bytes.subarray(pos, markerAt + 2));
      pos = markerAt + 2;
    } else if (marker === 0xd9) {
      // End of image: keep the marker and drop anything appended after it.
      kept.push(bytes.subarray(pos, markerAt + 2));
      pos = bytes.length;
    } else {
      if (markerAt + 4 > bytes.length) fail('truncated segment');
      const length = (bytes[markerAt + 2] << 8) | bytes[markerAt + 3];
      if (length < 2) fail('bad segment length');
      const end = markerAt + 2 + length;
      if (end > bytes.length) fail('segment runs past the end');
      const payloadAt = markerAt + 4;
      const payloadLength = length - 2;
      if (marker === 0xda) {
        // Start of scan: keep the header and its image data, then go on parsing
        // markers, since progressive JPEGs put more segments (which may be
        // metadata) between scans.
        const dataEnd = findScanDataEnd(bytes, end);
        kept.push(bytes.subarray(pos, dataEnd));
        pos = dataEnd;
      } else if (marker === 0xe1 && payloadLength >= 6
        && startsWith(bytes, payloadAt, EXIF_HEADER)) {
        stripTiff(bytes.subarray(payloadAt + 6, end));
        kept.push(bytes.subarray(pos, end));
        pos = end;
      } else if (marker === 0xe1 && isXmp(bytes, payloadAt, payloadLength)) {
        pos = end; // drop the XMP packet
      } else if (marker === 0xed) {
        pos = end; // drop Photoshop/IPTC (APP13); it carries no image data
      } else {
        kept.push(bytes.subarray(pos, end));
        pos = end;
      }
    }
  }
  const total = kept.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  kept.forEach((part) => {
    out.set(part, at);
    at += part.length;
  });
  return out;
};

const readFileBytes = (file: File): Promise<Uint8Array> => {
  if (typeof (file as any).arrayBuffer === 'function') {
    return (file as any).arrayBuffer().then((buffer: ArrayBuffer) => new Uint8Array(buffer));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
};

// A copy of the file with its metadata removed, under the same name and type.
// Files that are not JPEGs are returned unchanged. Rejects with
// IMAGE_METADATA_STRIP_FAILED when a JPEG cannot be stripped.
export const stripImageFileMetadata = async (file: File): Promise<File> => {
  if (!isStrippableImage(file)) return file;
  try {
    const stripped = stripJpegMetadata(await readFileBytes(file));
    return new File([stripped], file.name, {
      type: file.type || 'image/jpeg',
      lastModified: file.lastModified,
    });
  } catch (err) {
    throw new Error(IMAGE_METADATA_STRIP_FAILED);
  }
};
