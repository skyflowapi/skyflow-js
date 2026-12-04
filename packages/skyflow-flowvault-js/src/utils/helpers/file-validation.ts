/*
Copyright (c) 2026 Skyflow, Inc.
*/
// flowvault file rules, matching the Android SDK's FileUploadValidator. Used for
// both the live validation of file elements (through
// FrameElementInit.getFileValidator) and the checks at upload time. skyflow-js
// keeps the shared @core rules, because its file elements are already released.
//
// Differences from the @core rules:
//   - Blocked types are checked by extension (zip, exe, rar, deb, apk) as well
//     as by MIME type, so a file the browser reports with no type is still caught.
//   - allowedFileType entries match exactly: an extension (".pdf" or "pdf")
//     against the file's extension, a MIME type ("application/pdf") against the
//     file's type, or a wildcard ("image/*") against the type's prefix.
//   - A single-file element always uses the fixed 32 MB limit (see
//     SINGLE_FILE_MAX_BYTES); only a multi-file element honors maxFileSize.
import SkyflowError from '@core/errors';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';

// Server cap for a FILE_INPUT element, and the default per-file cap for a
// MULTI_FILE_INPUT element. 32 MB decimal.
export const SINGLE_FILE_MAX_BYTES = 32_000_000;

const BLOCKED_EXTENSIONS = ['zip', 'exe', 'rar', 'deb', 'apk'];

const BLOCKED_MIME_TYPES = [
  'application/zip',
  'application/vnd.debian.binary-package',
  'application/vnd.microsoft.portable-executable',
  'application/vnd.rar',
  'application/vnd.android.package-archive',
];

// Content-Type for a signed-URL PUT when the browser reports no type.
const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

export interface FileRuleOptions {
  allowedFileType?: string[] | null;
  blockEmptyFiles?: boolean;
  // Per-file limit in bytes. Leave unset for a single-file element.
  maxFileSize?: number;
}

const isEmptyValue = (value: any) => value === undefined || value === null || value === '';

// Lower-case extension after the last dot, or '' when the name has none.
export const getFileExtension = (name: string = ''): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '';
};

// The file's own type, else the type for its extension, else octet-stream.
export const resolveContentType = (file: File): string => (
  file.type || MIME_BY_EXTENSION[getFileExtension(file.name)] || DEFAULT_CONTENT_TYPE
);

export const isBlockedFileType = (file: File): boolean => (
  BLOCKED_EXTENSIONS.includes(getFileExtension(file.name))
  || BLOCKED_MIME_TYPES.includes((file.type || '').toLowerCase())
);

export const matchesAllowedFileType = (file: File, allowedFileType: string[]): boolean => {
  const extension = getFileExtension(file.name);
  const mime = (file.type || '').trim().toLowerCase();
  return allowedFileType.some((raw) => {
    const entry = String(raw).trim().toLowerCase();
    if (!entry) return false;
    if (entry.endsWith('/*')) return mime !== '' && mime.startsWith(entry.slice(0, -1));
    if (entry.includes('/')) return mime === entry;
    return extension !== '' && extension === entry.replace(/^\.+/, '');
  });
};

// Same signature and contract as @core's fileValidation: returns true, or
// throws a SkyflowError naming the first rule the file breaks.
export const fileValidation = (
  value: any,
  required: unknown = false,
  options: FileRuleOptions = {},
): boolean => {
  if (isEmptyValue(value)) {
    if (required) throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED, [], true);
    return true;
  }
  if (isBlockedFileType(value)) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE, [], true);
  }
  const { allowedFileType } = options;
  if (Array.isArray(allowedFileType) && allowedFileType.length > 0
    && !matchesAllowedFileType(value, allowedFileType)) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE, [], true);
  }
  if (options.blockEmptyFiles && value.size === 0) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_SIZE, [], true);
  }
  const sizeLimit = typeof options.maxFileSize === 'number' ? options.maxFileSize : SINGLE_FILE_MAX_BYTES;
  if (value.size > sizeLimit) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_SIZE, [], true);
  }
  return true;
};
