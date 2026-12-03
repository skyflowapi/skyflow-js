/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// flowvault file rules (Android parity). skyflow-js keeps the @core rules.
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import {
  fileValidation,
  getFileExtension,
  isBlockedFileType,
  matchesAllowedFileType,
  resolveContentType,
} from '../../src/utils/helpers';

const file = (name: string, type = '', size = 3) => {
  const f = new File(['abc'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe('getFileExtension', () => {
  test.each([
    ['kyc.PDF', 'pdf'],
    ['archive.tar.gz', 'gz'],
    ['noext', ''],
    ['.hidden', ''],
    ['trailing.', ''],
  ])('%s → %s', (name, ext) => {
    expect(getFileExtension(name)).toBe(ext);
  });
});

describe('matchesAllowedFileType', () => {
  test('an extension entry matches the extension exactly, with or without the dot', () => {
    expect(matchesAllowedFileType(file('a.pdf', 'application/pdf'), ['.pdf'])).toBe(true);
    expect(matchesAllowedFileType(file('a.PDF'), ['pdf'])).toBe(true);
    // The old substring match accepted these; exact matching does not.
    expect(matchesAllowedFileType(file('a.png', 'image/png'), ['.pn'])).toBe(false);
    expect(matchesAllowedFileType(file('a.txt', 'text/plain'), ['.plain'])).toBe(false);
    expect(matchesAllowedFileType(file('noext', 'application/pdf'), ['.pdf'])).toBe(false);
  });

  test('a MIME entry matches the type exactly', () => {
    expect(matchesAllowedFileType(file('a.pdf', 'application/pdf'), ['application/pdf'])).toBe(true);
    expect(matchesAllowedFileType(file('a.pdf', 'application/pdfx'), ['application/pdf'])).toBe(false);
    expect(matchesAllowedFileType(file('a.pdf'), ['application/pdf'])).toBe(false);
  });

  test('a wildcard entry matches the type prefix', () => {
    expect(matchesAllowedFileType(file('a.jpg', 'image/jpeg'), ['image/*'])).toBe(true);
    expect(matchesAllowedFileType(file('a.pdf', 'application/pdf'), ['image/*'])).toBe(false);
    expect(matchesAllowedFileType(file('a.jpg'), ['image/*'])).toBe(false);
  });

  test('ignores blank entries and matches any entry', () => {
    expect(matchesAllowedFileType(file('a.png', 'image/png'), ['', ' .PNG '])).toBe(true);
  });
});

describe('isBlockedFileType', () => {
  test.each(['a.zip', 'a.exe', 'a.rar', 'a.deb', 'a.apk', 'A.ZIP'])('blocks %s by extension even with no type', (name) => {
    expect(isBlockedFileType(file(name))).toBe(true);
  });

  test('blocks by MIME type too', () => {
    expect(isBlockedFileType(file('renamed.pdf', 'application/zip'))).toBe(true);
  });

  test('allows ordinary files', () => {
    expect(isBlockedFileType(file('a.pdf', 'application/pdf'))).toBe(false);
  });
});

describe('resolveContentType', () => {
  test('uses the file type, then the extension, then octet-stream', () => {
    expect(resolveContentType(file('a.bin', 'application/x-custom'))).toBe('application/x-custom');
    expect(resolveContentType(file('a.JPG'))).toBe('image/jpeg');
    expect(resolveContentType(file('a.unknown'))).toBe('application/octet-stream');
  });
});

describe('fileValidation', () => {
  const invalidType = SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE.description;
  const invalidSize = SKYFLOW_ERROR_CODE.INVALID_FILE_SIZE.description;

  test('requires a file only when required', () => {
    expect(() => fileValidation(undefined, true)).toThrow(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED.description);
    expect(fileValidation('', false)).toBe(true);
  });

  test('rejects a blocked type even when allowedFileType lists it', () => {
    expect(() => fileValidation(file('a.zip'), false, { allowedFileType: ['.zip'] })).toThrow(invalidType);
  });

  test('applies allowedFileType', () => {
    expect(fileValidation(file('a.pdf', 'application/pdf'), false, { allowedFileType: ['.pdf'] })).toBe(true);
    expect(() => fileValidation(file('a.png', 'image/png'), false, { allowedFileType: ['.pdf'] })).toThrow(invalidType);
  });

  test('rejects an empty file only with blockEmptyFiles', () => {
    expect(fileValidation(file('a.pdf', '', 0), false, {})).toBe(true);
    expect(() => fileValidation(file('a.pdf', '', 0), false, { blockEmptyFiles: true })).toThrow(invalidSize);
  });

  test('uses 32 MB without maxFileSize, and maxFileSize when given', () => {
    expect(fileValidation(file('a.pdf', '', 32_000_000), false, {})).toBe(true);
    expect(() => fileValidation(file('a.pdf', '', 32_000_001), false, {})).toThrow(invalidSize);
    expect(() => fileValidation(file('a.pdf', '', 11), false, { maxFileSize: 10 })).toThrow(invalidSize);
  });
});
