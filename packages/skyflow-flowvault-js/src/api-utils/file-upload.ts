/*
Copyright (c) 2026 Skyflow, Inc.
*/
// flowDB file upload. A file reaches FlowDB in two steps:
//   1. POST /v2/files/upload with one record per file → a signed URL per column
//      (and a new skyflowID when the record had none).
//   2. PUT the file bytes to that signed URL, with no Authorization header.
// Validation follows flowvault's file rules (utils/helpers/file-validation),
// which match the Android SDK. Runs inside the secure iframes (skyflow-frame
// controller for COLLECT, composable frame for COMPOSABLE).
//
// An upload can carry a FileUploadSession (the Android SDK's FileUploadOptions
// plus cancelFileUploads): a timeout for every request, byte progress across
// all files, and cancellation of the requests in flight.
import Client from '@core/client';
import SkyflowError from '@core/errors';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import type IFrameFormElement from '@core/internal/iframe-form';
import { normalizeFlowDBError } from '../libs/skyflow-flowdb-error';
import {
  fileValidation,
  IMAGE_METADATA_STRIP_FAILED,
  isStrippableImage,
  resolveContentType,
  stripImageFileMetadata,
  vaildateFileName,
  FileRuleOptions,
} from '../utils/helpers';
import { insertDataInCollectFlowDB } from './collect';
import { FileUploadWireOptions } from '../utils/common';
import {
  FileUploadError,
  FileUploadRecord,
  FlowDBFileUploadRequestBody,
  FlowDBFileUploadResponseBody,
  FileUploadStatus,
  FlowDBFullError,
  UploadFilesResponse,
} from '../internal/internal-types';

// flowDB-only upload failure messages (no privacyDB counterpart).
export const FLOWDB_FILE_UPLOAD_ERRORS = {
  MISSING_TABLE_NAME: "Validation error. Missing 'tableName' in file element. Provide a valid 'tableName'.",
  MISSING_COLUMN: "Validation error. Missing 'column' in file element. Provide a valid 'column'.",
  EMPTY_SKYFLOW_ID: "Validation error. 'skyflowId' in file element is empty. Provide a valid 'skyflowId', or omit it to create a new record.",
  RESPONSE_MISMATCH: 'Upload failed. The upload response did not match the request, so no file was sent.',
  RECORD_MISMATCH: 'Upload failed. The upload response record did not match the requested table or skyflowId, so the file was not sent.',
  MISSING_SIGNED_URL: 'Upload failed. No signed upload URL was returned for column %s1.',
  SIGNED_URL_UPLOAD_FAILED: 'Upload failed. The file could not be sent to the signed upload URL (HTTP %s1).',
  SIGNED_URL_NETWORK_ERROR: 'Upload failed. A network error occurred while sending the file to the signed upload URL.',
  MISSING_SKYFLOW_ID_FROM_INSERT: 'Upload failed. Inserting the record for this file returned no skyflowId.',
  // Same text as the Android SDK.
  CANCELLED: 'Upload cancelled.',
  SIGNED_URL_TIMEOUT: 'Upload failed. Sending the file to the signed upload URL took longer than %s1 ms.',
};

const CANCELLED_ERROR = { message: FLOWDB_FILE_UPLOAD_ERRORS.CANCELLED };

// One upload call's timeout, progress and cancellation.
export class FileUploadSession {
  readonly timeoutMs: number;

  private cancelled: boolean;

  private readonly requests = new Set<XMLHttpRequest>();

  private readonly onProgress?: (bytesUploaded: number, totalBytes: number) => void;

  private totalBytes = 0;

  private bytesUploaded = 0;

  constructor(options: {
    timeoutMs?: number;
    onProgress?: (bytesUploaded: number, totalBytes: number) => void;
    cancelled?: boolean;
  } = {}) {
    this.timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 0;
    this.onProgress = options.onProgress;
    this.cancelled = !!options.cancelled;
  }

  get isCancelled() {
    return this.cancelled;
  }

  get reportsProgress() {
    return this.onProgress !== undefined;
  }

  // Stops every request in flight; files not yet sent are skipped.
  cancel() {
    this.cancelled = true;
    this.requests.forEach((request) => request.abort());
    this.requests.clear();
  }

  track(request: XMLHttpRequest) {
    this.requests.add(request);
  }

  untrack(request: XMLHttpRequest) {
    this.requests.delete(request);
  }

  // The bytes of every file this upload will try to send.
  setTotalBytes(totalBytes: number) {
    this.totalBytes = totalBytes;
  }

  addUploadedBytes(bytes: number) {
    if (!this.onProgress || bytes <= 0) return;
    this.bytesUploaded += bytes;
    this.report();
  }

  // Bytes of a file whose upload then failed: they did not reach storage.
  discardUploadedBytes(bytes: number) {
    if (bytes > 0) this.bytesUploaded = Math.max(0, this.bytesUploaded - bytes);
  }

  // Files that will not reach storage leave the total, so progress still ends
  // with bytesUploaded equal to totalBytes.
  dropFromTotal(bytes: number) {
    if (!this.onProgress || bytes <= 0) return;
    this.totalBytes = Math.max(0, this.totalBytes - bytes);
    this.report();
  }

  private report() {
    try {
      this.onProgress?.(this.bytesUploaded, this.totalBytes);
    } catch (err) {
      // A failing progress callback must not break the upload.
    }
  }
}

// Sessions of the uploads running in this iframe, by uploadId, so a cancel
// message can reach them. A cancel that arrives before its upload is kept, so
// the upload starts cancelled.
const activeSessions = new Map<string, FileUploadSession>();
const cancelledBeforeStart = new Set<string>();
const MAX_EARLY_CANCELS = 100;

export const beginUploadSession = (
  wire: FileUploadWireOptions | undefined,
  reportProgress: (bytesUploaded: number, totalBytes: number) => void,
): FileUploadSession => {
  const uploadId = wire?.uploadId;
  const cancelledEarly = !!uploadId && cancelledBeforeStart.delete(uploadId);
  const session = new FileUploadSession({
    timeoutMs: wire?.timeoutMs,
    onProgress: wire?.reportProgress ? reportProgress : undefined,
    cancelled: !!wire?.cancelled || cancelledEarly,
  });
  if (uploadId) activeSessions.set(uploadId, session);
  return session;
};

export const endUploadSession = (wire: FileUploadWireOptions | undefined) => {
  if (wire?.uploadId) activeSessions.delete(wire.uploadId);
};

export const cancelUploadSessions = (uploadIds: string[] = []) => {
  uploadIds.forEach((uploadId) => {
    const session = activeSessions.get(uploadId);
    if (session) {
      session.cancel();
      return;
    }
    if (cancelledBeforeStart.size >= MAX_EARLY_CANCELS) {
      cancelledBeforeStart.delete(cancelledBeforeStart.values().next().value as string);
    }
    cancelledBeforeStart.add(uploadId);
  });
};

const withArg = (message: string, arg: string | number) => message.replace('%s1', String(arg));

// Most signed-URL uploads in flight at once, as in the Java SDK.
export const MAX_PARALLEL_UPLOADS = 5;

// Runs the tasks it is given with at most `limit` running at a time, starting
// the rest in the order they were queued.
export const createConcurrencyLimiter = (limit: number) => {
  let running = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (running >= limit || queue.length === 0) return;
    running += 1;
    (queue.shift() as () => void)();
  };
  return <T>(task: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    queue.push(() => {
      task().then(resolve, reject).finally(() => {
        running -= 1;
        next();
      });
    });
    next();
  });
};

// One file to upload, already validated.
export interface FileUploadItem {
  tableName: string;
  column: string;
  file: File;
  skyflowID?: string;
  // Sent to FlowDB only when the element preserves the file name.
  fileName?: string;
  returnFileMetadata?: boolean;
  // Remove JPEG metadata before upload (the element's stripImageMetadata).
  stripImageMetadata?: boolean;
}

// Per-file outcome, in the same order as the items or elements it came from.
export type FileUploadEntry = FileUploadRecord | FileUploadError;

const isUploadError = (entry: FileUploadEntry): entry is FileUploadError => 'error' in entry;

// Any rejection (SkyflowError, flowDB error body, string) → the flowDB error shape.
export const toFlowDBError = (err: any): FlowDBFullError => normalizeFlowDBError(
  err?.error !== undefined ? err.error : err,
);

// The error entry for one upload item. `failed` marks an upload to the signed
// URL that was attempted; every other error means no upload was attempted.
const itemErrorEntry = (
  item: FileUploadItem,
  error: FlowDBFullError,
  extra: { skyflowId?: string; requestId?: string; failed?: boolean } = {},
): FileUploadError => ({
  ...(extra.skyflowId ? { skyflowId: extra.skyflowId } : {}),
  tableName: item.tableName,
  column: item.column,
  fileName: item.file.name,
  ...(extra.requestId ? { requestId: extra.requestId } : {}),
  uploadStatus: extra.failed ? FileUploadStatus.FAILED : FileUploadStatus.SKIPPED,
  error,
});

export const constructFlowDBFileUploadRequest = (
  items: FileUploadItem[],
  vaultID: string | undefined,
): FlowDBFileUploadRequestBody => ({
  vaultID,
  records: items.map((item) => ({
    tableName: item.tableName,
    ...(item.skyflowID ? { skyflowID: item.skyflowID } : {}),
    columns: [{
      column: item.column,
      ...(item.fileName ? { fileName: item.fileName } : {}),
    }],
  })),
});

export interface SignedUploadURLsResult {
  response: FlowDBFileUploadResponseBody;
  requestId?: string;
}

// Step 1. Resolves with the body (and the request id) on 200 and 207 (per-record
// errors). When every record fails, FlowDB answers 400 with the same
// per-record body; the client rejects with that body as the error description,
// so it is resolved as a per-record response too. Any other failure rejects
// with the flowDB error shape.
export const requestSignedUploadURLs = (
  requestBody: FlowDBFileUploadRequestBody,
  client: Client,
  authToken: string,
  timeout?: number,
): Promise<SignedUploadURLsResult> => new Promise((resolve, reject) => {
  client.request({
    ...(timeout ? { timeout } : {}),
    body: JSON.stringify(requestBody),
    requestMethod: 'POST',
    url: `${client.config.vaultURL}/v2/files/upload`,
    headers: {
      authorization: `Bearer ${authToken}`,
      'content-type': 'application/json',
    },
    withRequestId: true,
  })
    .then((result: any) => resolve({
      response: result?.body as FlowDBFileUploadResponseBody,
      ...(result?.requestId ? { requestId: result.requestId } : {}),
    }))
    .catch((error: any) => {
      const body = error?.error?.description;
      if (body && typeof body === 'object' && Array.isArray(body.records)) {
        resolve({
          response: body as FlowDBFileUploadResponseBody,
          ...(error?.requestId ? { requestId: error.requestId } : {}),
        });
        return;
      }
      reject(toFlowDBError(error));
    });
});

// Step 2. Sent with a bare XMLHttpRequest rather than Client.request: the signed
// URL carries its own credentials, so the request must not include the bearer
// token or the sky-metadata header that Client.request adds. A Content-Type is
// always sent: the file's type, else the type for its extension, else
// application/octet-stream. With a session, the request uses its timeout,
// reports its progress and can be cancelled.
export const putFileToSignedURL = (
  signedURL: string,
  file: File,
  session?: FileUploadSession,
): Promise<void> => new Promise((resolve, reject) => {
  const httpRequest = new XMLHttpRequest();
  httpRequest.open('PUT', signedURL);
  httpRequest.setRequestHeader('content-type', resolveContentType(file));
  let sentBytes = 0;
  if (session) {
    if (session.timeoutMs > 0) httpRequest.timeout = session.timeoutMs;
    if (session.reportsProgress && httpRequest.upload) {
      httpRequest.upload.onprogress = (event: ProgressEvent) => {
        session.addUploadedBytes(event.loaded - sentBytes);
        sentBytes = Math.max(sentBytes, event.loaded);
      };
    }
    session.track(httpRequest);
  }
  const settle = () => session?.untrack(httpRequest);
  // A failed upload's bytes did not reach storage, so they leave the progress.
  const fail = (error: any) => {
    settle();
    session?.discardUploadedBytes(sentBytes);
    reject(error);
  };
  httpRequest.onload = () => {
    if (httpRequest.status >= 200 && httpRequest.status < 300) {
      settle();
      // Count any bytes the browser sent without a final progress event.
      session?.addUploadedBytes(file.size - sentBytes);
      resolve();
    } else {
      fail({
        httpCode: httpRequest.status,
        message: withArg(FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_UPLOAD_FAILED, httpRequest.status),
      });
    }
  };
  httpRequest.onerror = () => fail({ message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_NETWORK_ERROR });
  httpRequest.ontimeout = () => fail({
    message: withArg(FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_TIMEOUT, httpRequest.timeout),
  });
  httpRequest.onabort = () => fail(session?.isCancelled
    ? CANCELLED_ERROR
    : { message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_NETWORK_ERROR });
  httpRequest.send(file);
});

const buildFileUploadRecord = (
  item: FileUploadItem,
  skyflowId: string,
  httpCode: number,
): FileUploadRecord => ({
  skyflowId,
  tableName: item.tableName,
  column: item.column,
  httpCode,
  uploadStatus: FileUploadStatus.UPLOADED,
  ...(item.returnFileMetadata ? {
    fileMetadata: {
      ...(item.fileName ? { fileName: item.fileName } : {}),
      fileSize: item.file.size,
      // The type the upload was sent with, also when the browser reported none.
      fileType: resolveContentType(item.file),
    },
  } : {}),
});

// Like the Java SDK: a returned record belongs to its requested record only when
// the table matches and, when a skyflowID was sent, the skyflowID matches too.
const recordMatchesItem = (record: any, item: FileUploadItem): boolean => (
  record?.tableName === item.tableName
  && (!item.skyflowID || record?.skyflowID === item.skyflowID)
);

const uploadBatch = async (
  items: FileUploadItem[],
  client: Client,
  authToken: string,
  session?: FileUploadSession,
): Promise<FileUploadEntry[]> => {
  if (items.length === 0) return [];
  if (session?.isCancelled) {
    return items.map((item) => itemErrorEntry(
      item, CANCELLED_ERROR, { skyflowId: item.skyflowID },
    ));
  }

  let result: SignedUploadURLsResult;
  try {
    result = await requestSignedUploadURLs(
      constructFlowDBFileUploadRequest(items, client.config.vaultID),
      client,
      authToken,
      session?.timeoutMs,
    );
  } catch (error: any) {
    return items.map((item) => itemErrorEntry(item, error, { skyflowId: item.skyflowID }));
  }
  const { response, requestId } = result;

  // FlowDB returns the records in request order. If the counts differ, no
  // position can be trusted, so nothing is sent rather than risk putting a file
  // into another record.
  const returned = Array.isArray(response?.records) ? response.records : [];
  if (returned.length !== items.length) {
    return items.map((item) => itemErrorEntry(
      item,
      { message: FLOWDB_FILE_UPLOAD_ERRORS.RESPONSE_MISMATCH },
      { skyflowId: item.skyflowID, requestId },
    ));
  }

  // All signed URLs are issued together, so the uploads run in parallel, but no
  // more than MAX_PARALLEL_UPLOADS at a time.
  const limit = createConcurrencyLimiter(MAX_PARALLEL_UPLOADS);
  return Promise.all(items.map(async (item, index): Promise<FileUploadEntry> => {
    const record = returned[index];
    if (session?.isCancelled) {
      return itemErrorEntry(
        item,
        CANCELLED_ERROR,
        { skyflowId: record?.skyflowID || item.skyflowID, requestId },
      );
    }
    if (record?.error) {
      return itemErrorEntry(item, {
        ...(typeof record.httpCode === 'number' ? { httpCode: record.httpCode } : {}),
        message: record.error,
      }, { skyflowId: record?.skyflowID || item.skyflowID, requestId });
    }
    if (!recordMatchesItem(record, item)) {
      return itemErrorEntry(
        item,
        { message: FLOWDB_FILE_UPLOAD_ERRORS.RECORD_MISMATCH },
        { skyflowId: item.skyflowID, requestId },
      );
    }
    const skyflowId = record?.skyflowID || item.skyflowID || undefined;
    const signedURL = record?.data?.[item.column];
    if (!signedURL || !skyflowId) {
      return itemErrorEntry(
        item,
        { message: withArg(FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SIGNED_URL, item.column) },
        { skyflowId, requestId },
      );
    }
    // A file still waiting for a slot when the upload is cancelled is never sent.
    let sent = false;
    try {
      await limit(() => {
        if (session?.isCancelled) return Promise.reject(CANCELLED_ERROR);
        sent = true;
        return putFileToSignedURL(signedURL, item.file, session);
      });
    } catch (error: any) {
      return itemErrorEntry(item, error, { skyflowId, requestId, failed: sent });
    }
    // Like the Java SDK: the record's own code, else 200.
    const httpCode = typeof record?.httpCode === 'number' && record.httpCode !== 0
      ? record.httpCode : 200;
    return buildFileUploadRecord(item, skyflowId, httpCode);
  }));
};

// Runs both steps for a batch of files: one POST for the whole batch, then one
// PUT per file, at most MAX_PARALLEL_UPLOADS at a time. Never rejects; each
// item gets its own entry, so one failed file does not hide the others. Files
// that did not reach storage leave the progress total.
export const uploadFilesToFlowDB = async (
  items: FileUploadItem[],
  client: Client,
  authToken: string,
  session?: FileUploadSession,
): Promise<FileUploadEntry[]> => {
  const entries = await uploadBatch(items, client, authToken, session);
  const failedBytes = entries.reduce(
    (sum, entry, index) => (isUploadError(entry) ? sum + items[index].file.size : sum),
    0,
  );
  session?.dropFromTotal(failedBytes);
  return entries;
};

const isUploadItem = (slot: any): slot is FileUploadItem => !!slot && 'file' in slot;

// With stripImageMetadata, swaps the file for a copy without its metadata. A
// JPEG that cannot be stripped becomes an error entry instead of being sent
// with its metadata (fail-closed, as on Android).
const stripItemMetadata = async (
  item: FileUploadItem,
): Promise<FileUploadItem | FileUploadError> => {
  if (!item.stripImageMetadata || !isStrippableImage(item.file)) return item;
  try {
    return { ...item, file: await stripImageFileMetadata(item.file) };
  } catch (err) {
    return itemErrorEntry(item, { httpCode: 400, message: IMAGE_METADATA_STRIP_FAILED });
  }
};

// Uploads the items among `slots` in one batch and returns every slot's entry,
// in the same order. The progress total is the size of the files to send.
const uploadSlots = async (
  slots: Array<FileUploadItem | FileUploadEntry>,
  client: Client,
  authToken: string,
  session?: FileUploadSession,
): Promise<FileUploadEntry[]> => {
  const items = slots.filter(isUploadItem);
  session?.setTotalBytes(items.reduce((sum, item) => sum + item.file.size, 0));
  const uploaded = await uploadFilesToFlowDB(items, client, authToken, session);
  let next = 0;
  return slots.map((slot) => {
    if (!isUploadItem(slot)) return slot;
    next += 1;
    return uploaded[next - 1];
  });
};

// Shapes the entries like skyflow-js: all succeeded → resolve
// { fileUploadResponse }; otherwise reject with { errorResponse } plus
// { fileUploadResponse } when some files did land.
export const settleUploadEntries = (
  entries: FileUploadEntry[],
): { success: boolean; response: UploadFilesResponse } => {
  const fileUploadResponse = entries.filter((entry) => !isUploadError(entry)) as FileUploadRecord[];
  const errorResponse = entries.filter(isUploadError);
  if (errorResponse.length === 0) {
    return { success: true, response: { fileUploadResponse } };
  }
  return {
    success: false,
    response: {
      ...(fileUploadResponse.length > 0 ? { fileUploadResponse } : {}),
      errorResponse,
    },
  };
};

const validationError = (description: string) => new SkyflowError(
  { code: 400, description }, [], true,
);

// A validation failure of one element, carrying the name of the file that
// broke the rule when there is one.
export class FileElementValidationError extends Error {
  readonly reason: any;

  readonly fileName?: string;

  constructor(reason: any, fileName?: string) {
    super(reason?.message ?? reason?.error?.description);
    this.reason = reason;
    this.fileName = fileName;
  }
}

// Error entry for an element that failed validation.
export const elementErrorEntry = (
  fileElement: IFrameFormElement,
  err: any,
): FileUploadError => {
  const cause = err instanceof FileElementValidationError ? err.reason : err;
  const fileName = err instanceof FileElementValidationError ? err.fileName : undefined;
  return {
    ...(fileElement.tableName ? { tableName: fileElement.tableName } : {}),
    ...(fileElement.state?.name ? { column: fileElement.state.name } : {}),
    ...(fileName ? { fileName } : {}),
    uploadStatus: FileUploadStatus.SKIPPED,
    error: toFlowDBError(cause),
  };
};

const requireIdentity = (fileElement: IFrameFormElement) => {
  if (!fileElement.tableName) {
    throw validationError(FLOWDB_FILE_UPLOAD_ERRORS.MISSING_TABLE_NAME);
  }
  if (!fileElement.state?.name) {
    throw validationError(FLOWDB_FILE_UPLOAD_ERRORS.MISSING_COLUMN);
  }
  // Like the Java SDK: a blank skyflowId is rejected rather than treated as
  // absent, so it never creates a new record by accident.
  const { skyflowID } = fileElement;
  if (typeof skyflowID === 'string' && skyflowID.trim() === '') {
    throw validationError(FLOWDB_FILE_UPLOAD_ERRORS.EMPTY_SKYFLOW_ID);
  }
};

const isEmptyFileValue = (value: any) => value === undefined || value === null || value === ''
  || (value instanceof FileList && value.length === 0);

// Checks one file against the element's rules and, when its own name is sent
// to FlowDB, the name rule. Throws FileElementValidationError naming the file.
const validateOneFile = (
  file: File,
  fileElement: IFrameFormElement,
  rules: FileRuleOptions,
  checkOwnName: boolean = true,
) => {
  try {
    fileValidation(file, fileElement.state.isRequired, rules);
  } catch (err: any) {
    throw new FileElementValidationError(err, file.name);
  }
  if (checkOwnName && fileElement.preserveFileName && !vaildateFileName(file.name)) {
    throw new FileElementValidationError(
      new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME, [], true), file.name,
    );
  }
};

const sizeDisplay = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

// FILE_INPUT → one upload item. Returns null for an optional element with no
// file selected (nothing to upload). Throws on invalid input.
export const buildSingleFileUploadItem = (
  fileElement: IFrameFormElement,
): FileUploadItem | null => {
  const {
    state, tableName, skyflowID, onFocusChange, preserveFileName, returnFileMetadata,
    customFileName,
  } = fileElement;
  if (state.isRequired) {
    onFocusChange(false);
  }
  if (isEmptyFileValue(state.value)) {
    if (state.isRequired) {
      throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED, [], true);
    }
    return null;
  }
  requireIdentity(fileElement);
  const file = state.value as File;
  // A single-file element always uses the fixed 32 MB limit, so maxFileSize is
  // not passed. With a `fileName` option, that name is sent instead of the
  // file's own, so only that name has to pass the name rule.
  const hasCustomName = typeof customFileName === 'string' && customFileName !== '';
  validateOneFile(file, fileElement, {
    allowedFileType: fileElement.allowedFileType,
    blockEmptyFiles: fileElement.blockEmptyFiles,
  }, !hasCustomName);
  if (hasCustomName && !vaildateFileName(customFileName as string)) {
    throw new FileElementValidationError(
      new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME, [], true), file.name,
    );
  }
  let uploadName: string | undefined;
  if (hasCustomName) uploadName = customFileName;
  else if (preserveFileName) uploadName = file.name;
  return {
    tableName: tableName as string,
    column: state.name,
    file,
    ...(skyflowID ? { skyflowID } : {}),
    ...(uploadName ? { fileName: uploadName } : {}),
    returnFileMetadata,
    stripImageMetadata: fileElement.stripImageMetadata,
  };
};

// MULTI_FILE_INPUT → the selected files, validated as a set (count and size)
// and then one by one, in the same order as the Android SDK. Returns [] for an
// optional element with no file selected. Throws on invalid input.
export const getValidatedMultiFiles = (fileElement: IFrameFormElement): File[] => {
  const { state, onFocusChange } = fileElement;
  if (state.isRequired) {
    onFocusChange(false);
  }
  if (isEmptyFileValue(state.value)) {
    if (state.isRequired) {
      throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED, [], true);
    }
    return [];
  }
  requireIdentity(fileElement);
  const files: File[] = state.value instanceof FileList
    ? Array.from(state.value) : [state.value as File];
  const { maxFileCount, maxFileSize } = fileElement;
  const oversized = files.filter((file) => file.size > maxFileSize);
  if (files.length > maxFileCount) {
    throw oversized.length > 0
      ? new SkyflowError(
        SKYFLOW_ERROR_CODE.FILE_COUNT_AND_SIZE_EXCEEDED,
        [String(maxFileCount), sizeDisplay(maxFileSize)],
        true,
      )
      : new SkyflowError(SKYFLOW_ERROR_CODE.FILE_COUNT_EXCEEDED, [String(maxFileCount)], true);
  }
  if (oversized.length > 0) {
    const names = oversized.map((file) => file.name);
    throw new FileElementValidationError(
      files.length === 1
        ? new SkyflowError(
          SKYFLOW_ERROR_CODE.FILE_SIZE_EXCEEDED_SINGLE, [sizeDisplay(maxFileSize)], true,
        )
        : new SkyflowError(
          SKYFLOW_ERROR_CODE.FILE_SIZE_EXCEEDED_WITH_NAME,
          [names.join(', '), sizeDisplay(maxFileSize)],
          true,
        ),
      names.length === 1 ? names[0] : undefined,
    );
  }
  files.forEach((file) => validateOneFile(file, fileElement, {
    allowedFileType: fileElement.allowedFileType,
    blockEmptyFiles: fileElement.blockEmptyFiles,
    maxFileSize,
  }));
  return files;
};

// Uploads every FILE_INPUT element of a container (COLLECT or COMPOSABLE).
// An element that fails validation gets an error entry; the rest still upload.
// Rejects only when the container has no file element at all.
export const uploadFileInputElements = async (
  fileElements: IFrameFormElement[],
  client: Client,
  authToken: string,
  session?: FileUploadSession,
): Promise<{ success: boolean; response: UploadFilesResponse }> => {
  if (fileElements.length === 0) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_FILE_ELEMENT_FOUND, [], true);
  }
  // Keep one slot per element so the entries stay in element order.
  const slots: Array<FileUploadEntry | FileUploadItem | null> = await Promise.all(
    fileElements.map(async (element) => {
      try {
        const item = buildSingleFileUploadItem(element);
        return item ? await stripItemMetadata(item) : null;
      } catch (err: any) {
        return elementErrorEntry(element, err);
      }
    }),
  );
  const filled = slots.filter((slot): slot is FileUploadEntry | FileUploadItem => slot !== null);
  return settleUploadEntries(await uploadSlots(filled, client, authToken, session));
};

// Uploads the files of one MULTI_FILE_INPUT element, one record per file. With
// `metaData`, a record holding that data is inserted for each file first and
// the file goes into it; without it, FlowDB creates each record itself. An
// optional element with no file selected uploads nothing and resolves with an
// empty fileUploadResponse.
export const uploadMultiFileElement = async (
  fileElement: IFrameFormElement,
  client: Client,
  authToken: string,
  metaData?: Record<string, any>,
  session?: FileUploadSession,
): Promise<{ success: boolean; response: UploadFilesResponse }> => {
  let files: File[];
  try {
    files = getValidatedMultiFiles(fileElement);
  } catch (err: any) {
    return settleUploadEntries([elementErrorEntry(fileElement, err)]);
  }
  if (files.length === 0) {
    return settleUploadEntries([]);
  }
  const {
    state, tableName, preserveFileName, returnFileMetadata, stripImageMetadata,
  } = fileElement;
  // Stripping happens first, so a photo that cannot be stripped never gets a
  // metaData record.
  const slots: Array<FileUploadItem | FileUploadEntry> = await Promise.all(
    files.map((file) => stripItemMetadata({
      tableName: tableName as string,
      column: state.name,
      file,
      ...(preserveFileName ? { fileName: file.name } : {}),
      returnFileMetadata,
      stripImageMetadata,
    })),
  );

  if (!metaData || Object.keys(metaData).length === 0) {
    return settleUploadEntries(await uploadSlots(slots, client, authToken, session));
  }
  const pending = slots.filter(isUploadItem);
  if (pending.length === 0) return settleUploadEntries(slots as FileUploadEntry[]);
  if (session?.isCancelled) {
    return settleUploadEntries(slots.map((slot) => (
      isUploadItem(slot) ? itemErrorEntry(slot, CANCELLED_ERROR) : slot
    )));
  }

  const inserted: any = await insertDataInCollectFlowDB(
    {
      vaultID: client.config.vaultID,
      records: pending.map(() => ({ tableName: tableName as string, data: { ...metaData } })),
    },
    client,
    authToken,
    session?.timeoutMs,
  );
  if (inserted?.error !== undefined) {
    const error = toFlowDBError(inserted.error);
    return settleUploadEntries(slots.map((slot) => (
      isUploadItem(slot) ? itemErrorEntry(slot, error) : slot
    )));
  }
  const insertedRecords: any[] = Array.isArray(inserted?.records) ? inserted.records : [];
  // Each pending file takes the record inserted for it, in order.
  let nextRecord = 0;
  const withRecords = slots.map((slot): FileUploadItem | FileUploadEntry => {
    if (!isUploadItem(slot)) return slot;
    const record = insertedRecords[nextRecord];
    nextRecord += 1;
    if (record?.error) {
      return itemErrorEntry(slot, {
        ...(typeof record.httpCode === 'number' ? { httpCode: record.httpCode } : {}),
        message: record.error,
      });
    }
    if (!record?.skyflowId) {
      return itemErrorEntry(
        slot, { message: FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SKYFLOW_ID_FROM_INSERT },
      );
    }
    return { ...slot, skyflowID: record.skyflowId };
  });
  return settleUploadEntries(await uploadSlots(withRecords, client, authToken, session));
};
