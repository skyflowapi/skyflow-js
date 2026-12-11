/*
Copyright (c) 2026 Skyflow, Inc.
*/
// flowDB file upload. Behaves like skyflow-js's file upload (same validation,
// options and response shape) but reaches FlowDB through its own API, in two
// steps:
//   1. POST /v2/files/upload with one record per file → a signed URL per column
//      (and a new skyflowID when the record had none).
//   2. PUT the file bytes to that signed URL, with no Authorization header.
// Validation is the shared @core fileValidation, as in skyflow-js. Runs inside
// the secure iframes (skyflow-frame controller for COLLECT, composable frame for
// COMPOSABLE).
import Client from '@core/client';
import SkyflowError from '@core/errors';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import { ErrorType } from '@core/types';
import type IFrameFormElement from '@core/internal/iframe-form';
import { normalizeFlowDBError } from '../libs/skyflow-flowdb-error';
import { fileValidation, vaildateFileName } from '../utils/helpers';
import { insertDataInCollectFlowDB } from './collect';
import {
  FileUploadError,
  FileUploadRecord,
  FlowDBFileUploadRequestBody,
  FlowDBFileUploadResponseBody,
  FlowDBFullError,
  UploadFilesResponse,
} from '../internal/internal-types';

// flowDB-only upload failure messages (no privacyDB counterpart).
export const FLOWDB_FILE_UPLOAD_ERRORS = {
  RESPONSE_MISMATCH: 'Upload failed. The upload response did not match the request, so no file was sent.',
  RECORD_MISMATCH: 'Upload failed. The upload response record did not match the requested table or skyflowId, so the file was not sent.',
  MISSING_SIGNED_URL: 'Upload failed. No signed upload URL was returned for column %s1.',
  SIGNED_URL_UPLOAD_FAILED: 'Upload failed. The file could not be sent to the signed upload URL (HTTP %s1).',
  SIGNED_URL_NETWORK_ERROR: 'Upload failed. A network error occurred while sending the file to the signed upload URL.',
  // Same text as skyflow-js.
  NO_SKYFLOW_IDS: 'No skyflow IDs returned from insert data',
  MISSING_SKYFLOW_ID_FROM_INSERT: 'Upload failed. Inserting the record for this file returned no skyflowId.',
};

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

const withArg = (message: string, arg: string | number) => message.replace('%s1', String(arg));

// One file to upload, already validated.
export interface FileUploadItem {
  tableName: string;
  column: string;
  file: File;
  skyflowID?: string;
  // Sent to FlowDB only when the element preserves the file name.
  fileName?: string;
}

// Per-file outcome, in the same order as the items or elements it came from.
export type FileUploadEntry = FileUploadRecord | FileUploadError;

const isUploadError = (entry: FileUploadEntry): entry is FileUploadError => 'error' in entry;

// Any rejection (SkyflowError, flowDB error body, string) → the flowDB error shape.
export const toFlowDBError = (err: any): FlowDBFullError => normalizeFlowDBError(
  err?.error !== undefined ? err.error : err,
);

// `skyflowId` is set when the file's record exists although its file was not
// stored, so the caller can delete or reuse that record.
const errorEntry = (err: any, skyflowId?: string): FileUploadError => ({
  error: toFlowDBError(err),
  ...(skyflowId ? { skyflowId } : {}),
});

// The Content-Type of the signed-URL PUT: the file's own type, else octet-stream.
export const getContentType = (file: File): string => file.type || DEFAULT_CONTENT_TYPE;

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

// Step 1. Resolves with the body on 200 and 207 (per-record errors). When every
// record fails, FlowDB answers 400 with the same per-record body, which is
// resolved as a per-record response too. The request is sent without the
// container's custom 400 message, which would otherwise replace that body; the
// custom message is applied here when the 400 is not a per-record body. Any
// other failure rejects with the flowDB error shape.
export const requestSignedUploadURLs = (
  requestBody: FlowDBFileUploadRequestBody,
  client: Client,
  authToken: string,
): Promise<FlowDBFileUploadResponseBody> => new Promise((resolve, reject) => {
  const linkClient = Client.fromJSON(client.toJSON());
  const {
    [ErrorType.BAD_REQUEST]: custom400, ...otherMessages
  } = client.errorMessagesList ?? {};
  linkClient.errorMessagesList = otherMessages;
  linkClient.request({
    body: JSON.stringify(requestBody),
    requestMethod: 'POST',
    url: `${client.config.vaultURL}/v2/files/upload`,
    headers: {
      authorization: `Bearer ${authToken}`,
      'content-type': 'application/json',
    },
  })
    .then((response: any) => resolve(response as FlowDBFileUploadResponseBody))
    .catch((error: any) => {
      const body = error?.error?.description;
      if (body && typeof body === 'object' && Array.isArray(body.records)) {
        resolve(body as FlowDBFileUploadResponseBody);
        return;
      }
      if (error?.error?.code === 400 && custom400) {
        reject(toFlowDBError({ ...error.error, description: custom400 }));
        return;
      }
      reject(toFlowDBError(error));
    });
});

// Step 2. Sent with a bare XMLHttpRequest rather than Client.request: the signed
// URL carries its own credentials, so the request must not include the bearer
// token or the sky-metadata header that Client.request adds.
export const putFileToSignedURL = (
  signedURL: string,
  file: File,
): Promise<void> => new Promise((resolve, reject) => {
  const httpRequest = new XMLHttpRequest();
  httpRequest.open('PUT', signedURL);
  httpRequest.setRequestHeader('content-type', getContentType(file));
  httpRequest.onload = () => {
    if (httpRequest.status >= 200 && httpRequest.status < 300) {
      resolve();
    } else {
      reject({
        httpCode: httpRequest.status,
        message: withArg(FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_UPLOAD_FAILED, httpRequest.status),
      });
    }
  };
  httpRequest.onerror = () => reject({
    message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_NETWORK_ERROR,
  });
  httpRequest.send(file);
});

// A file that reached storage.
const buildFileUploadRecord = (
  skyflowId: string,
  httpCode: number,
): FileUploadRecord => ({ skyflowId, httpCode });

// A returned record belongs to its requested record only when the table
// matches and, when a skyflowID was sent, the skyflowID matches too.
const recordMatchesItem = (record: any, item: FileUploadItem): boolean => (
  record?.tableName === item.tableName
  && (!item.skyflowID || record?.skyflowID === item.skyflowID)
);

// Runs both steps for a batch of files: one POST for the whole batch, then one
// PUT per file, all in parallel. Never rejects; each item gets its own entry,
// so one failed file does not hide the others.
export const uploadFilesToFlowDB = async (
  items: FileUploadItem[],
  client: Client,
  authToken: string,
): Promise<FileUploadEntry[]> => {
  if (items.length === 0) return [];

  let response: FlowDBFileUploadResponseBody;
  try {
    response = await requestSignedUploadURLs(
      constructFlowDBFileUploadRequest(items, client.config.vaultID),
      client,
      authToken,
    );
  } catch (error: any) {
    // No upload link was issued. A record exists only when the item already
    // named one (an existing record, or one inserted for metaData).
    return items.map((item) => errorEntry(error, item.skyflowID));
  }

  // FlowDB returns the records in request order. If the counts differ, no
  // position can be trusted, so nothing is sent rather than risk putting a file
  // into another record. As above, a failed entry carries the skyflowId only
  // when its item already named the record.
  const returned = Array.isArray(response?.records) ? response.records : [];
  if (returned.length !== items.length) {
    return items.map((item) => errorEntry(
      { message: FLOWDB_FILE_UPLOAD_ERRORS.RESPONSE_MISMATCH }, item.skyflowID,
    ));
  }

  return Promise.all(items.map(async (item, index): Promise<FileUploadEntry> => {
    const record = returned[index];
    if (record?.error) {
      return errorEntry({
        ...(typeof record.httpCode === 'number' ? { httpCode: record.httpCode } : {}),
        message: record.error,
      }, item.skyflowID);
    }
    if (!recordMatchesItem(record, item)) {
      return errorEntry({ message: FLOWDB_FILE_UPLOAD_ERRORS.RECORD_MISMATCH }, item.skyflowID);
    }
    const skyflowId = record?.skyflowID || item.skyflowID || undefined;
    const signedURL = record?.data?.[item.column];
    if (!signedURL || !skyflowId) {
      return errorEntry({
        message: withArg(FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SIGNED_URL, item.column),
      }, skyflowId);
    }
    try {
      await putFileToSignedURL(signedURL, item.file);
    } catch (error: any) {
      // FlowDB created (or reused) the record in step 1, but the file is not stored.
      return errorEntry(error, skyflowId);
    }
    // The record's own code, else 200.
    const httpCode = typeof record?.httpCode === 'number' && record.httpCode !== 0
      ? record.httpCode : 200;
    return buildFileUploadRecord(skyflowId, httpCode);
  }));
};

const isUploadItem = (slot: any): slot is FileUploadItem => !!slot && 'file' in slot;

// Uploads the items among `slots` in one batch and returns every slot's entry,
// in the same order.
const uploadSlots = async (
  slots: Array<FileUploadItem | FileUploadEntry>,
  client: Client,
  authToken: string,
): Promise<FileUploadEntry[]> => {
  const uploaded = await uploadFilesToFlowDB(slots.filter(isUploadItem), client, authToken);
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

const isEmptyFileValue = (value: any) => value === undefined || value === null || value === '';

// FILE_INPUT → one upload item, validated as in skyflow-js's uploadFiles(): the
// @core file rules (type, size, empty file), then the name rule when the file's
// own name is sent. Throws on invalid input, and NO_FILE_SELECTED when no file
// is selected, required or not: there are no bytes to send to a signed URL.
export const buildSingleFileUploadItem = (
  fileElement: IFrameFormElement,
): FileUploadItem => {
  const {
    state, tableName, skyflowID, onFocusChange, preserveFileName,
  } = fileElement;
  if (state.isRequired) {
    onFocusChange(false);
  }
  if (isEmptyFileValue(state.value)) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED, [], true);
  }
  fileValidation(state.value, state.isRequired, fileElement);
  const file = state.value as File;
  if (preserveFileName && !vaildateFileName(file.name)) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME, [], true);
  }
  return {
    tableName: tableName as string,
    column: state.name,
    file,
    ...(skyflowID ? { skyflowID } : {}),
    ...(preserveFileName ? { fileName: file.name } : {}),
  };
};

// Uploads every FILE_INPUT element of a container (COLLECT or COMPOSABLE).
// An element that fails validation gets an error entry; the rest still upload.
// Rejects only when the container has no file element at all.
export const uploadFileInputElements = async (
  fileElements: IFrameFormElement[],
  client: Client,
  authToken: string,
): Promise<{ success: boolean; response: UploadFilesResponse }> => {
  if (fileElements.length === 0) {
    throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_FILE_ELEMENT_FOUND, [], true);
  }
  // Keep one slot per element so the entries stay in element order.
  const slots: Array<FileUploadEntry | FileUploadItem> = fileElements.map((element) => {
    try {
      return buildSingleFileUploadItem(element);
    } catch (err: any) {
      return errorEntry(err);
    }
  });
  return settleUploadEntries(await uploadSlots(slots, client, authToken));
};

// MULTI_FILE_INPUT validation, as in skyflow-js's validateFiles(): the count
// first, then each file in order against the @core file rules and, when the
// file's own name is sent, the name rule.
export const validateMultiFiles = (files: File[], fileElement: IFrameFormElement) => {
  if (files.length > fileElement.maxFileCount) {
    throw new SkyflowError(
      SKYFLOW_ERROR_CODE.FILE_COUNT_EXCEEDED, [String(fileElement.maxFileCount)], true,
    );
  }
  files.forEach((file) => {
    fileValidation(file, fileElement.state.isRequired, fileElement);
    if (fileElement.preserveFileName && !vaildateFileName(file.name)) {
      throw new SkyflowError(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME, [], true);
    }
  });
};

// Uploads the files of one MULTI_FILE_INPUT element, one record per file, like
// skyflow-js's uploadMultipleFiles(). With `metaData`, a record holding that
// data is inserted for each file first and the file goes into it; without it,
// FlowDB creates each record itself.
// Resolves with { fileUploadResponse } when every file landed. Rejects with
// { errorResponse } (plus { fileUploadResponse } for the files that landed)
// when a file failed or did not pass validation, and with { error } when the
// metaData insert failed or returned no skyflowIds.
export const uploadMultiFileElement = async (
  fileElement: IFrameFormElement,
  client: Client,
  authToken: string,
  metaData?: Record<string, any>,
): Promise<UploadFilesResponse> => {
  const {
    state, tableName, onFocusChange, preserveFileName,
  } = fileElement;
  if (state.isRequired) {
    onFocusChange(false);
  }
  if (isEmptyFileValue(state.value)) {
    return Promise.reject({
      errorResponse: [errorEntry(new SkyflowError(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED, [], true))],
    });
  }
  const files: File[] = state.value instanceof FileList
    ? Array.from(state.value) : [state.value as File];
  try {
    validateMultiFiles(files, fileElement);
  } catch (err: any) {
    return Promise.reject({ errorResponse: [errorEntry(err)] });
  }

  const items: FileUploadItem[] = files.map((file) => ({
    tableName: tableName as string,
    column: state.name,
    file,
    ...(preserveFileName ? { fileName: file.name } : {}),
  }));

  let slots: Array<FileUploadItem | FileUploadEntry> = items;
  if (metaData && Object.keys(metaData).length > 0) {
    const inserted: any = await insertDataInCollectFlowDB(
      {
        vaultID: client.config.vaultID,
        records: items.map(() => ({ tableName: tableName as string, data: { ...metaData } })),
      },
      client,
      authToken,
    );
    if (inserted?.error !== undefined) {
      return Promise.reject({ error: toFlowDBError(inserted.error) });
    }
    const records: any[] = Array.isArray(inserted?.records) ? inserted.records : [];
    if (!records.some((record) => record?.skyflowId)) {
      return Promise.reject({ error: toFlowDBError(FLOWDB_FILE_UPLOAD_ERRORS.NO_SKYFLOW_IDS) });
    }
    // Each file goes into the record inserted for it. FlowDB can fail single
    // records (207); a file whose record failed is not uploaded.
    slots = items.map((item, index): FileUploadItem | FileUploadEntry => {
      const record = records[index];
      if (record?.skyflowId) return { ...item, skyflowID: record.skyflowId };
      return errorEntry({
        ...(typeof record?.httpCode === 'number' ? { httpCode: record.httpCode } : {}),
        message: record?.error || FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SKYFLOW_ID_FROM_INSERT,
      });
    });
  }

  const { success, response } = settleUploadEntries(await uploadSlots(slots, client, authToken));
  return success ? response : Promise.reject(response);
};
