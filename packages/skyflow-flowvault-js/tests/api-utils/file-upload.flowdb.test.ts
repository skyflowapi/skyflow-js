/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// flowDB file upload: POST /v2/files/upload for signed URLs, then a PUT of each
// file to its URL. Validation and response shape follow skyflow-js. The vault
// client is a stub keyed on the request URL; the signed-URL PUT goes through a
// fake XMLHttpRequest.
import Client from '@core/client';
import * as collectApi from '../../src/api-utils/collect';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import {
  FLOWDB_FILE_UPLOAD_ERRORS,
  buildSingleFileUploadItem,
  constructFlowDBFileUploadRequest,
  getContentType,
  putFileToSignedURL,
  requestSignedUploadURLs,
  settleUploadEntries,
  toFlowDBError,
  uploadFileInputElements,
  uploadFilesToFlowDB,
  uploadMultiFileElement,
  validateMultiFiles,
} from '../../src/api-utils/file-upload';

// --- fake XMLHttpRequest for the signed-URL PUT -----------------------------
type PutOutcome = number | 'error';
let putOutcome: (url: string) => PutOutcome = () => 200;
let puts: any[] = [];

class FakeXHR {
  method = '';

  url = '';

  headers: Record<string, string> = {};

  body: any;

  status = 0;

  onload: any;

  onerror: any;

  open(method: string, url: string) { this.method = method; this.url = url; }

  setRequestHeader(key: string, value: string) { this.headers[key] = value; }

  send(body: any) {
    this.body = body;
    puts.push(this);
    const outcome = putOutcome(this.url);
    setTimeout(() => {
      if (outcome === 'error') this.onerror();
      else { this.status = outcome; this.onload(); }
    }, 0);
  }
}

const RealXHR = window.XMLHttpRequest;
beforeAll(() => { (window as any).XMLHttpRequest = FakeXHR; });
afterAll(() => { (window as any).XMLHttpRequest = RealXHR; });
beforeEach(() => {
  puts = [];
  putOutcome = () => 200;
});
afterEach(() => jest.restoreAllMocks());

// --- vault client stub --------------------------------------------------------
const signedURL = (n: number) => `https://storage.test/upload/${n}?sig=abc`;

// Answers /v2/files/upload with one record per requested record, each with a new
// (or the requested) skyflowID and a signed URL for its column.
const okUploadResponse = (body: any) => ({
  records: body.records.map((record: any, i: number) => ({
    skyflowID: record.skyflowID || `new-${i}`,
    tableName: record.tableName,
    data: { [record.columns[0].column]: signedURL(i) },
    error: null,
    httpCode: 200,
  })),
});

// The upload-link POST goes through a copy of the client (Client.fromJSON), so
// the copy is stubbed to share the same request mock.
const buildClient = (
  handlers: { upload?: any; insert?: any } = {},
  errorMessagesList: Record<string, string> = {},
) => {
  const request = jest.fn(({ url, body }) => {
    const parsed = JSON.parse(body);
    if (url.endsWith('/v2/files/upload')) {
      return handlers.upload ? handlers.upload(parsed) : Promise.resolve(okUploadResponse(parsed));
    }
    if (url.endsWith('/v2/records/insert')) {
      return handlers.insert(parsed);
    }
    return Promise.reject(new Error(`unexpected url ${url}`));
  });
  const config = { vaultID: 'vault123', vaultURL: 'https://vault.test' };
  const linkClient: any = { config, request, errorMessagesList: {} };
  jest.spyOn(Client, 'fromJSON').mockImplementation(() => linkClient);
  return {
    client: {
      config, request, errorMessagesList, toJSON: () => ({ config, metaData: {} }),
    } as any,
    linkClient,
    request,
  };
};

// A rejection as the core Client builds it for an HTTP error.
const httpError = (code: number, description: any) => ({ error: { code, description } });

// --- iframe form element stub ------------------------------------------------
const pdf = (name = 'kyc.pdf', content = 'abc') => new File([content], name, { type: 'application/pdf' });

const fileList = (...files: File[]) => {
  const list: any = Object.create(FileList.prototype);
  files.forEach((file, i) => { list[i] = file; });
  Object.defineProperty(list, 'length', { value: files.length });
  list[Symbol.iterator] = function* iterate() { yield* files; };
  return list as FileList;
};

const formElement = (overrides: Record<string, any> = {}) => {
  const { state, ...rest } = overrides;
  return {
    fieldType: 'FILE_INPUT',
    tableName: 'users',
    skyflowID: undefined,
    preserveFileName: true,
    maxFileCount: 4,
    maxFileSize: 32_000_000,
    onFocusChange: jest.fn(),
    state: {
      value: pdf(), name: 'kyc', isRequired: false, ...state,
    },
    ...rest,
  } as any;
};

const errorOf = (code: { code: number; description: string }) => ({
  httpCode: code.code, message: code.description,
});

describe('constructFlowDBFileUploadRequest', () => {
  test('builds one record per item, omitting empty skyflowID and fileName', () => {
    const file = pdf();
    expect(constructFlowDBFileUploadRequest([
      { tableName: 'users', column: 'kyc', file, fileName: 'kyc.pdf' },
      { tableName: 'users', column: 'photo', file, skyflowID: 'id-1' },
    ], 'vault123')).toEqual({
      vaultID: 'vault123',
      records: [
        { tableName: 'users', columns: [{ column: 'kyc', fileName: 'kyc.pdf' }] },
        { tableName: 'users', skyflowID: 'id-1', columns: [{ column: 'photo' }] },
      ],
    });
  });
});

describe('requestSignedUploadURLs', () => {
  const body = { vaultID: 'vault123', records: [] };

  test('POSTs the body to /v2/files/upload with the bearer token', async () => {
    const { client, request } = buildClient({ upload: () => Promise.resolve({ records: [] }) });
    await requestSignedUploadURLs(body, client, 'token');
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      requestMethod: 'POST',
      url: 'https://vault.test/v2/files/upload',
      headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }));
  });

  test('resolves the per-record body FlowDB sends with a 400 when every record fails', async () => {
    const failed = { records: [{ error: 'bad column', httpCode: 400 }] };
    const { client } = buildClient({ upload: () => Promise.reject(httpError(400, failed)) });
    await expect(requestSignedUploadURLs(body, client, 'token')).resolves.toEqual(failed);
  });

  test('sends the request without the custom 400 message, so the per-record body survives', async () => {
    const { client, linkClient } = buildClient({}, { 400: 'Custom bad request', 500: 'Custom 500' });
    await requestSignedUploadURLs(body, client, 'token');
    expect(linkClient.errorMessagesList).toEqual({ 500: 'Custom 500' });
    expect(client.errorMessagesList).toEqual({ 400: 'Custom bad request', 500: 'Custom 500' });
  });

  test('applies the custom 400 message to a 400 that is not a per-record body', async () => {
    const { client } = buildClient(
      { upload: () => Promise.reject(httpError(400, 'Invalid vault')) },
      { 400: 'Custom bad request' },
    );
    await expect(requestSignedUploadURLs(body, client, 'token'))
      .rejects.toEqual({ httpCode: 400, message: 'Custom bad request' });
  });

  test('rejects a full failure in the flowDB error shape', async () => {
    const { client } = buildClient({ upload: () => Promise.reject(httpError(500, 'boom')) });
    await expect(requestSignedUploadURLs(body, client, 'token'))
      .rejects.toEqual({ httpCode: 500, message: 'boom' });
  });
});

describe('putFileToSignedURL', () => {
  test('PUTs the file with its content type and no auth header', async () => {
    const file = pdf();
    await putFileToSignedURL(signedURL(0), file);
    expect(puts[0].method).toBe('PUT');
    expect(puts[0].url).toBe(signedURL(0));
    expect(puts[0].headers).toEqual({ 'content-type': 'application/pdf' });
    expect(puts[0].body).toBe(file);
  });

  test('falls back to application/octet-stream when the browser reports no type', () => {
    expect(getContentType(new File(['x'], 'notes.txt'))).toBe('application/octet-stream');
  });

  test('rejects with the HTTP status on a non-2xx response', async () => {
    putOutcome = () => 403;
    await expect(putFileToSignedURL(signedURL(0), pdf())).rejects.toEqual({
      httpCode: 403,
      message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_UPLOAD_FAILED.replace('%s1', '403'),
    });
  });

  test('rejects on a network error', async () => {
    putOutcome = () => 'error';
    await expect(putFileToSignedURL(signedURL(0), pdf()))
      .rejects.toEqual({ message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_NETWORK_ERROR });
  });
});

describe('uploadFilesToFlowDB', () => {
  const item = (overrides: Record<string, any> = {}) => ({
    tableName: 'users', column: 'kyc', file: pdf(), ...overrides,
  });

  test('returns [] and makes no request for no items', async () => {
    const { client, request } = buildClient();
    await expect(uploadFilesToFlowDB([], client, 'token')).resolves.toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  test('uploads every file in parallel to its own signed URL', async () => {
    const { client, request } = buildClient();
    const entries = await uploadFilesToFlowDB(
      [item(), item({ column: 'photo' }), item({ skyflowID: 'id-9' })], client, 'token',
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(puts.map((put) => put.url)).toEqual([signedURL(0), signedURL(1), signedURL(2)]);
    expect(entries).toEqual([
      { skyflowId: 'new-0', httpCode: 200 },
      { skyflowId: 'new-1', httpCode: 200 },
      { skyflowId: 'id-9', httpCode: 200 },
    ]);
  });

  test('never adds fileMetadata (returnFileMetadata is not supported)', async () => {
    const { client } = buildClient();
    const [entry] = await uploadFilesToFlowDB([item({ fileName: 'kyc.pdf' })], client, 'token');
    expect(entry).toEqual({ skyflowId: 'new-0', httpCode: 200 });
    expect(entry).not.toHaveProperty('fileMetadata');
  });

  test('gives every item the error when the signed-URL request fails', async () => {
    const { client } = buildClient({ upload: () => Promise.reject(httpError(500, 'boom')) });
    const entries = await uploadFilesToFlowDB([item(), item()], client, 'token');
    expect(entries).toEqual([
      { error: { httpCode: 500, message: 'boom' } },
      { error: { httpCode: 500, message: 'boom' } },
    ]);
    expect(puts).toHaveLength(0);
  });

  test('sends nothing when the response record count does not match', async () => {
    const { client } = buildClient({ upload: () => Promise.resolve({ records: [] }) });
    const entries = await uploadFilesToFlowDB([item()], client, 'token');
    expect(entries).toEqual([{ error: { message: FLOWDB_FILE_UPLOAD_ERRORS.RESPONSE_MISMATCH } }]);
    expect(puts).toHaveLength(0);
  });

  test('maps a per-record error and still uploads the other records', async () => {
    const { client } = buildClient({
      upload: (body: any) => {
        const response = okUploadResponse(body);
        response.records[0] = { error: 'bad column', httpCode: 400 } as any;
        return Promise.resolve(response);
      },
    });
    const entries = await uploadFilesToFlowDB([item(), item()], client, 'token');
    expect(entries).toEqual([
      { error: { httpCode: 400, message: 'bad column' } },
      { skyflowId: 'new-1', httpCode: 200 },
    ]);
    expect(puts).toHaveLength(1);
  });

  test('reports a record with no signed URL for its column', async () => {
    const { client } = buildClient({
      upload: () => Promise.resolve({ records: [{ skyflowID: 'id', tableName: 'users', data: {} }] }),
    });
    const entries = await uploadFilesToFlowDB([item()], client, 'token');
    expect(entries).toEqual([{
      error: { message: FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SIGNED_URL.replace('%s1', 'kyc') },
      skyflowId: 'id',
    }]);
  });

  test('does not send a file whose returned record has another table or skyflowId', async () => {
    const { client } = buildClient({
      upload: () => Promise.resolve({
        records: [
          { skyflowID: 'id', tableName: 'other', data: { kyc: signedURL(0) } },
          { skyflowID: 'other-id', tableName: 'users', data: { kyc: signedURL(1) } },
        ],
      }),
    });
    const entries = await uploadFilesToFlowDB(
      [item(), item({ skyflowID: 'id-1' })], client, 'token',
    );
    expect(entries).toEqual([
      { error: { message: FLOWDB_FILE_UPLOAD_ERRORS.RECORD_MISMATCH } },
      { error: { message: FLOWDB_FILE_UPLOAD_ERRORS.RECORD_MISMATCH }, skyflowId: 'id-1' },
    ]);
    expect(puts).toHaveLength(0);
  });

  test('takes httpCode from the returned record, else 200', async () => {
    const { client } = buildClient({
      upload: (body: any) => {
        const response = okUploadResponse(body);
        response.records[0].httpCode = 201;
        delete (response.records[1] as any).httpCode;
        return Promise.resolve(response);
      },
    });
    const entries = await uploadFilesToFlowDB([item(), item()], client, 'token');
    expect(entries.map((entry: any) => entry.httpCode)).toEqual([201, 200]);
  });

  test('a failed PUT fails only its own file', async () => {
    putOutcome = (url) => (url === signedURL(0) ? 500 : 200);
    const { client } = buildClient();
    const entries = await uploadFilesToFlowDB([item(), item()], client, 'token');
    expect(entries).toEqual([
      {
        error: {
          httpCode: 500,
          message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_UPLOAD_FAILED.replace('%s1', '500'),
        },
        // FlowDB created the record before the PUT failed.
        skyflowId: 'new-0',
      },
      { skyflowId: 'new-1', httpCode: 200 },
    ]);
  });

  test('a PUT network error carries the record skyflowId', async () => {
    putOutcome = () => 'error';
    const { client } = buildClient();
    const entries = await uploadFilesToFlowDB([item({ skyflowID: 'id-1' })], client, 'token');
    expect(entries).toEqual([{
      error: { message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_NETWORK_ERROR },
      skyflowId: 'id-1',
    }]);
  });

  test('a failed upload-link request carries only skyflowIds the items already named', async () => {
    const { client } = buildClient({ upload: () => Promise.reject(httpError(500, 'boom')) });
    const entries = await uploadFilesToFlowDB(
      [item({ skyflowID: 'id-1' }), item()], client, 'token',
    );
    expect(entries).toEqual([
      { error: { httpCode: 500, message: 'boom' }, skyflowId: 'id-1' },
      { error: { httpCode: 500, message: 'boom' } },
    ]);
  });
});

describe('settleUploadEntries', () => {
  const ok = { skyflowId: 'id', httpCode: 200 };
  const failed = { error: { message: 'x' } };

  test('all succeeded → success with fileUploadResponse', () => {
    expect(settleUploadEntries([ok])).toEqual({
      success: true, response: { fileUploadResponse: [ok] },
    });
  });

  test('all failed → failure with only errorResponse', () => {
    expect(settleUploadEntries([failed])).toEqual({
      success: false, response: { errorResponse: [failed] },
    });
  });

  test('mixed → failure with both lists', () => {
    expect(settleUploadEntries([ok, failed])).toEqual({
      success: false, response: { fileUploadResponse: [ok], errorResponse: [failed] },
    });
  });
});

describe('toFlowDBError', () => {
  test('unwraps a SkyflowError-like { error } and normalizes it', () => {
    expect(toFlowDBError({ error: { code: 400, description: 'bad' } }))
      .toEqual({ httpCode: 400, message: 'bad' });
  });

  test('normalizes a bare error body and a string', () => {
    expect(toFlowDBError({ http_code: 500, message: 'x' })).toEqual({ httpCode: 500, message: 'x' });
    expect(toFlowDBError('oops')).toEqual({ message: 'oops' });
  });
});

describe('buildSingleFileUploadItem', () => {
  test('builds an item with the file name when preserveFileName is true', () => {
    const element = formElement({ skyflowID: 'id-1' });
    expect(buildSingleFileUploadItem(element)).toEqual({
      tableName: 'users',
      column: 'kyc',
      file: element.state.value,
      skyflowID: 'id-1',
      fileName: 'kyc.pdf',
    });
  });

  test('omits the file name when preserveFileName is false', () => {
    const item = buildSingleFileUploadItem(formElement({ preserveFileName: false }));
    expect(item).not.toHaveProperty('fileName');
  });

  test('treats a blank skyflowId as absent, as skyflow-js does', () => {
    const item = buildSingleFileUploadItem(formElement({ skyflowID: '' }));
    expect(item).not.toHaveProperty('skyflowID');
  });

  test.each([undefined, null, ''])('throws NO_FILE_SELECTED for an optional element with no file (%p)', (value) => {
    const element = formElement({ state: { value } });
    expect(() => buildSingleFileUploadItem(element))
      .toThrow(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED.description);
    expect(element.onFocusChange).not.toHaveBeenCalled();
  });

  test('throws NO_FILE_SELECTED for a required element with no file and marks it touched', () => {
    const element = formElement({ state: { value: undefined, isRequired: true } });
    expect(() => buildSingleFileUploadItem(element))
      .toThrow(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED.description);
    expect(element.onFocusChange).toHaveBeenCalledWith(false);
  });

  // create() keeps maxFileSize only for MULTI_FILE_INPUT (as in skyflow-js), so a
  // FILE_INPUT element always has the 32 MB default; the limit it has is applied.
  test('applies the element\'s maxFileSize', () => {
    const element = formElement({ maxFileSize: 2 });
    expect(() => buildSingleFileUploadItem(element))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_SIZE.description);
  });

  test('matches allowedFileType by MIME type, as skyflow-js does', () => {
    const jpeg = new File(['x'], 'photo.jpeg', { type: 'image/jpeg' });
    expect(buildSingleFileUploadItem(formElement({ allowedFileType: ['.jpg'], state: { value: jpeg } })))
      .not.toBeNull();
    expect(() => buildSingleFileUploadItem(formElement({ allowedFileType: ['.png'] })))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE.description);
  });

  test('blocks the same file types as skyflow-js', () => {
    const zip = new File(['x'], 'a.zip', { type: 'application/zip' });
    expect(() => buildSingleFileUploadItem(formElement({ state: { value: zip } })))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE.description);
    const apk = new File(['x'], 'a.apk', { type: 'application/vnd.android.package-archive' });
    expect(buildSingleFileUploadItem(formElement({ state: { value: apk } }))).not.toBeNull();
  });

  test('throws INVALID_FILE_NAME for a bad name only when the name is sent', () => {
    const value = pdf('bad name?.pdf');
    expect(() => buildSingleFileUploadItem(formElement({ state: { value } })))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME.description);
    expect(buildSingleFileUploadItem(formElement({ preserveFileName: false, state: { value } })))
      .not.toBeNull();
  });

  test('throws for an empty file when blockEmptyFiles is set', () => {
    const element = formElement({ blockEmptyFiles: true, state: { value: pdf('a.pdf', '') } });
    expect(() => buildSingleFileUploadItem(element))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_SIZE.description);
  });
});

describe('validateMultiFiles', () => {
  test('checks the count first', () => {
    const element = formElement({ maxFileCount: 1 });
    expect(() => validateMultiFiles([pdf(), pdf()], element))
      .toThrow(SKYFLOW_ERROR_CODE.FILE_COUNT_EXCEEDED.description.replace('%s1', '1'));
  });

  test('then each file: type before size, as skyflow-js does', () => {
    const element = formElement({ allowedFileType: ['.png'], maxFileSize: 1 });
    expect(() => validateMultiFiles([pdf()], element))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE.description);
  });

  test('checks the name only when it is sent', () => {
    expect(() => validateMultiFiles([pdf('bad name?.pdf')], formElement()))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME.description);
    expect(() => validateMultiFiles([pdf('bad name?.pdf')], formElement({ preserveFileName: false })))
      .not.toThrow();
  });
});

describe('uploadFileInputElements', () => {
  test('rejects NO_FILE_ELEMENT_FOUND when there is no file element', async () => {
    const { client } = buildClient();
    await expect(uploadFileInputElements([], client, 'token'))
      .rejects.toThrow(SKYFLOW_ERROR_CODE.NO_FILE_ELEMENT_FOUND.description);
  });

  test('uploads all elements in one request and succeeds', async () => {
    const { client, request } = buildClient();
    const result = await uploadFileInputElements(
      [formElement(), formElement({ state: { name: 'photo' } })], client, 'token',
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      success: true,
      response: {
        fileUploadResponse: [
          { skyflowId: 'new-0', httpCode: 200 },
          { skyflowId: 'new-1', httpCode: 200 },
        ],
      },
    });
  });

  test('gives an optional element with no file a NO_FILE_SELECTED entry and uploads the rest', async () => {
    const { client } = buildClient();
    const result = await uploadFileInputElements(
      [formElement({ state: { value: '' } }), formElement()], client, 'token',
    );
    expect(result).toEqual({
      success: false,
      response: {
        fileUploadResponse: [{ skyflowId: 'new-0', httpCode: 200 }],
        errorResponse: [{ error: errorOf(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED) }],
      },
    });
  });

  test('keeps element order when one element fails validation', async () => {
    const { client } = buildClient();
    const result = await uploadFileInputElements(
      [formElement({ state: { value: pdf('bad name?.pdf') } }), formElement()], client, 'token',
    );
    expect(result).toEqual({
      success: false,
      response: {
        fileUploadResponse: [{ skyflowId: 'new-0', httpCode: 200 }],
        errorResponse: [{ error: errorOf(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME) }],
      },
    });
  });

  test('makes no request when every element fails validation', async () => {
    const { client, request } = buildClient();
    const result = await uploadFileInputElements(
      [formElement({ state: { value: undefined, isRequired: true } })], client, 'token',
    );
    expect(request).not.toHaveBeenCalled();
    expect(result.response).toEqual({
      errorResponse: [{ error: errorOf(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED) }],
    });
  });
});

describe('uploadMultiFileElement', () => {
  const multiElement = (overrides: Record<string, any> = {}) => formElement({
    fieldType: 'MULTI_FILE_INPUT',
    ...overrides,
    state: { value: fileList(pdf('a.pdf'), pdf('b.pdf')), ...overrides.state },
  });

  test('without metaData, lets FlowDB create one record per file', async () => {
    const { client, request } = buildClient();
    const response = await uploadMultiFileElement(multiElement(), client, 'token');
    expect(JSON.parse(request.mock.calls[0][0].body).records).toEqual([
      { tableName: 'users', columns: [{ column: 'kyc', fileName: 'a.pdf' }] },
      { tableName: 'users', columns: [{ column: 'kyc', fileName: 'b.pdf' }] },
    ]);
    expect(response).toEqual({
      fileUploadResponse: [
        { skyflowId: 'new-0', httpCode: 200 },
        { skyflowId: 'new-1', httpCode: 200 },
      ],
    });
  });

  test.each([undefined, null, ''])('rejects NO_FILE_SELECTED for no file (%p), required or not', async (value) => {
    const { client, request } = buildClient();
    await expect(uploadMultiFileElement(multiElement({ state: { value } }), client, 'token'))
      .rejects.toEqual({ errorResponse: [{ error: errorOf(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED) }] });
    expect(request).not.toHaveBeenCalled();
  });

  test('rejects a validation failure as an errorResponse without any request', async () => {
    const { client, request } = buildClient();
    await expect(uploadMultiFileElement(multiElement({ maxFileCount: 1 }), client, 'token'))
      .rejects.toEqual({
        errorResponse: [{
          error: {
            httpCode: 400,
            message: SKYFLOW_ERROR_CODE.FILE_COUNT_EXCEEDED.description.replace('%s1', '1'),
          },
        }],
      });
    expect(request).not.toHaveBeenCalled();
  });

  test('rejects with both lists when some files fail', async () => {
    putOutcome = (url) => (url === signedURL(1) ? 500 : 200);
    const { client } = buildClient();
    await expect(uploadMultiFileElement(multiElement(), client, 'token')).rejects.toEqual({
      fileUploadResponse: [{ skyflowId: 'new-0', httpCode: 200 }],
      errorResponse: [{
        error: {
          httpCode: 500,
          message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_UPLOAD_FAILED.replace('%s1', '500'),
        },
        skyflowId: 'new-1',
      }],
    });
  });

  test('with metaData, a failed PUT carries the inserted record skyflowId', async () => {
    putOutcome = (url) => (url === signedURL(0) ? 500 : 200);
    const insert = jest.fn(() => Promise.resolve({
      records: [
        { skyflowID: 'm-1', tableName: 'users', httpCode: 200 },
        { skyflowID: 'm-2', tableName: 'users', httpCode: 200 },
      ],
    }));
    const { client } = buildClient({ insert });
    await expect(uploadMultiFileElement(multiElement(), client, 'token', { owner: 'x' }))
      .rejects.toMatchObject({
        fileUploadResponse: [{ skyflowId: 'm-2' }],
        errorResponse: [{ error: { httpCode: 500 }, skyflowId: 'm-1' }],
      });
  });

  test('with metaData, inserts a record per file and uploads into it', async () => {
    const insert = jest.fn(() => Promise.resolve({
      records: [
        { skyflowID: 'm-1', tableName: 'users', httpCode: 200 },
        { skyflowID: 'm-2', tableName: 'users', httpCode: 200 },
      ],
    }));
    const { client, request } = buildClient({ insert });
    const response = await uploadMultiFileElement(multiElement(), client, 'token', { owner: 'x' });
    expect(insert).toHaveBeenCalledWith({
      vaultID: 'vault123',
      records: [
        { tableName: 'users', data: { owner: 'x' } },
        { tableName: 'users', data: { owner: 'x' } },
      ],
    });
    expect(JSON.parse(request.mock.calls[1][0].body).records.map((r: any) => r.skyflowID))
      .toEqual(['m-1', 'm-2']);
    expect(response).toEqual({
      fileUploadResponse: [
        { skyflowId: 'm-1', httpCode: 200 },
        { skyflowId: 'm-2', httpCode: 200 },
      ],
    });
  });

  test('with metaData, a full insert failure rejects once with { error }', async () => {
    const { client } = buildClient({ insert: () => Promise.reject(httpError(403, 'denied')) });
    await expect(uploadMultiFileElement(multiElement(), client, 'token', { owner: 'x' }))
      .rejects.toEqual({ error: { httpCode: 403, message: 'denied' } });
    expect(puts).toHaveLength(0);
  });

  test('with metaData, an insert that returns no skyflowIds rejects once with { error }', async () => {
    const { client } = buildClient({
      insert: () => Promise.resolve({ records: [{ error: 'x', httpCode: 400, tableName: 'users' }] }),
    });
    await expect(uploadMultiFileElement(multiElement(), client, 'token', { owner: 'x' }))
      .rejects.toEqual({ error: { message: FLOWDB_FILE_UPLOAD_ERRORS.NO_SKYFLOW_IDS } });
  });

  test('with metaData, a failed insert record fails only its file', async () => {
    const { client } = buildClient({
      insert: () => Promise.resolve({
        records: [
          { error: 'bad data', httpCode: 400, tableName: 'users' },
          { skyflowID: 'm-2', tableName: 'users', httpCode: 200 },
        ],
      }),
    });
    await expect(uploadMultiFileElement(multiElement(), client, 'token', { owner: 'x' }))
      .rejects.toEqual({
        fileUploadResponse: [{ skyflowId: 'm-2', httpCode: 200 }],
        errorResponse: [{ error: { httpCode: 400, message: 'bad data' } }],
      });
    expect(puts).toHaveLength(1);
  });
});

describe('edge cases', () => {
  const item = (overrides: Record<string, any> = {}) => ({
    tableName: 'users', column: 'kyc', file: pdf(), ...overrides,
  });

  test('requestSignedUploadURLs works when the client has no custom error messages', async () => {
    const { client, linkClient } = buildClient({ upload: () => Promise.resolve({ records: [] }) });
    client.errorMessagesList = undefined;
    await expect(requestSignedUploadURLs({ vaultID: 'vault123', records: [] }, client, 'token'))
      .resolves.toEqual({ records: [] });
    expect(linkClient.errorMessagesList).toEqual({});
  });

  test('sends nothing when the response has no records array', async () => {
    const { client } = buildClient({ upload: () => Promise.resolve({}) });
    const entries = await uploadFilesToFlowDB([item()], client, 'token');
    expect(entries).toEqual([{ error: { message: FLOWDB_FILE_UPLOAD_ERRORS.RESPONSE_MISMATCH } }]);
    expect(puts).toHaveLength(0);
  });

  test('reports a record with a signed URL but no skyflowId, without a skyflowId', async () => {
    const { client } = buildClient({
      upload: () => Promise.resolve({ records: [{ tableName: 'users', data: { kyc: signedURL(0) } }] }),
    });
    const entries = await uploadFilesToFlowDB([item()], client, 'token');
    expect(entries).toEqual([{
      error: { message: FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SIGNED_URL.replace('%s1', 'kyc') },
    }]);
    expect(puts).toHaveLength(0);
  });

  test('a response count mismatch carries only skyflowIds the items already named', async () => {
    const { client } = buildClient({ upload: () => Promise.resolve({ records: [] }) });
    const entries = await uploadFilesToFlowDB([item(), item({ skyflowID: 'id-1' })], client, 'token');
    expect(entries).toEqual([
      { error: { message: FLOWDB_FILE_UPLOAD_ERRORS.RESPONSE_MISMATCH } },
      { error: { message: FLOWDB_FILE_UPLOAD_ERRORS.RESPONSE_MISMATCH }, skyflowId: 'id-1' },
    ]);
  });

  test('a per-record error carries the skyflowId the item already named', async () => {
    const { client } = buildClient({
      upload: () => Promise.resolve({
        records: [{ error: 'bad column', httpCode: 400 }, { error: 'bad column', httpCode: 400 }],
      }),
    });
    const entries = await uploadFilesToFlowDB([item(), item({ skyflowID: 'id-1' })], client, 'token');
    expect(entries).toEqual([
      { error: { httpCode: 400, message: 'bad column' } },
      { error: { httpCode: 400, message: 'bad column' }, skyflowId: 'id-1' },
    ]);
  });

  test('with metaData, a per-record upload-link error carries the inserted record skyflowId', async () => {
    const insert = jest.fn(() => Promise.resolve({
      records: [
        { skyflowID: 'm-1', tableName: 'users', httpCode: 200 },
        { skyflowID: 'm-2', tableName: 'users', httpCode: 200 },
      ],
    }));
    const { client } = buildClient({
      insert,
      upload: (body: any) => {
        const response = okUploadResponse(body);
        response.records[1] = { error: 'bad column', httpCode: 400 } as any;
        return Promise.resolve(response);
      },
    });
    const element = formElement({
      fieldType: 'MULTI_FILE_INPUT', state: { value: fileList(pdf('a.pdf'), pdf('b.pdf')) },
    });
    await expect(uploadMultiFileElement(element, client, 'token', { owner: 'x' })).rejects.toEqual({
      fileUploadResponse: [{ skyflowId: 'm-1', httpCode: 200 }],
      errorResponse: [{ error: { httpCode: 400, message: 'bad column' }, skyflowId: 'm-2' }],
    });
  });

  test('uploadMultiFileElement marks a required element touched and accepts a single File', async () => {
    const { client } = buildClient();
    const element = formElement({ fieldType: 'MULTI_FILE_INPUT', state: { value: pdf('a.pdf'), isRequired: true } });
    await expect(uploadMultiFileElement(element, client, 'token')).resolves.toEqual({
      fileUploadResponse: [{ skyflowId: 'new-0', httpCode: 200 }],
    });
    expect(element.onFocusChange).toHaveBeenCalledWith(false);
  });

  test('uploadMultiFileElement rejects NO_SKYFLOW_IDS when the insert result has no records array', async () => {
    jest.spyOn(collectApi, 'insertDataInCollectFlowDB').mockResolvedValue({});
    const { client } = buildClient();
    const element = formElement({ fieldType: 'MULTI_FILE_INPUT', state: { value: fileList(pdf('a.pdf')) } });
    await expect(uploadMultiFileElement(element, client, 'token', { owner: 'x' }))
      .rejects.toEqual({ error: { message: FLOWDB_FILE_UPLOAD_ERRORS.NO_SKYFLOW_IDS } });
    expect(puts).toHaveLength(0);
  });
});
