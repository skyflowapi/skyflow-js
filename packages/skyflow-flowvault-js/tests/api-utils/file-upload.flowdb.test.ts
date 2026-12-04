/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// flowDB file upload: POST /v2/files/upload for signed URLs, then a PUT of each
// file to its URL. The vault client is a stub keyed on the request URL; the
// signed-URL PUT goes through a fake XMLHttpRequest.
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import {
  FLOWDB_FILE_UPLOAD_ERRORS,
  FileUploadSession,
  beginUploadSession,
  cancelUploadSessions,
  endUploadSession,
  MAX_PARALLEL_UPLOADS,
  createConcurrencyLimiter,
  buildSingleFileUploadItem,
  constructFlowDBFileUploadRequest,
  getValidatedMultiFiles,
  putFileToSignedURL,
  requestSignedUploadURLs,
  settleUploadEntries,
  toFlowDBError,
  uploadFileInputElements,
  uploadFilesToFlowDB,
  uploadMultiFileElement,
} from '../../src/api-utils/file-upload';

// --- fake XMLHttpRequest for the signed-URL PUT -----------------------------
// 'hold' leaves the PUT open until the test aborts or settles it.
type PutOutcome = number | 'error' | 'timeout' | 'abort' | 'hold';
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

  ontimeout: any;

  onabort: any;

  timeout = 0;

  upload: { onprogress?: any } = {};

  aborted = false;

  open(method: string, url: string) { this.method = method; this.url = url; }

  abort() { this.aborted = true; this.onabort(); }

  setRequestHeader(key: string, value: string) { this.headers[key] = value; }

  send(body: any) {
    this.body = body;
    puts.push(this);
    const outcome = putOutcome(this.url);
    if (outcome === 'hold') return;
    setTimeout(() => {
      if (outcome === 'error') this.onerror();
      else if (outcome === 'timeout') this.ontimeout();
      else if (outcome === 'abort') this.onabort();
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

const UPLOADED = { httpCode: 200, uploadStatus: 'UPLOADED' };
const SKIPPED = { uploadStatus: 'SKIPPED' };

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

const buildClient = (handlers: { upload?: any; insert?: any } = {}) => {
  const request = jest.fn(({ url, body }) => {
    const parsed = JSON.parse(body);
    if (url.endsWith('/v2/files/upload')) {
      // The upload POST asks for the request id, so the client resolves { body, requestId }.
      const pending = handlers.upload ? handlers.upload(parsed) : Promise.resolve(okUploadResponse(parsed));
      return pending.then((body: any) => ({ body, requestId: 'req-1' }));
    }
    if (url.endsWith('/v2/records/insert')) {
      return handlers.insert(parsed);
    }
    return Promise.reject(new Error(`unexpected url ${url}`));
  });
  return { config: { vaultID: 'vault123', vaultURL: 'https://vault.test' }, request } as any;
};

// --- iframe form element stub ------------------------------------------------
const pdf = (name = 'kyc.pdf', content = 'abc') => new File([content], name, { type: 'application/pdf' });

const formElement = (overrides: Record<string, any> = {}) => {
  const { state, ...rest } = overrides;
  return {
    fieldType: 'FILE_INPUT',
    tableName: 'users',
    skyflowID: undefined,
    preserveFileName: true,
    returnFileMetadata: false,
    maxFileCount: 4,
    maxFileSize: 32_000_000,
    onFocusChange: jest.fn(),
    state: {
      value: pdf(), name: 'kyc', isRequired: false, ...state,
    },
    ...rest,
  } as any;
};

const fileList = (files: File[]) => {
  const list = Object.create(FileList.prototype);
  files.forEach((file, i) => { list[i] = file; });
  Object.defineProperty(list, 'length', { value: files.length });
  // jsdom's FileList iterator only works on real instances; Array.from uses this.
  Object.defineProperty(list, Symbol.iterator, { value: () => files[Symbol.iterator]() });
  return list;
};

describe('constructFlowDBFileUploadRequest', () => {
  test('builds one record per item, omitting empty skyflowID and fileName', () => {
    const file = pdf();
    expect(constructFlowDBFileUploadRequest([
      {
        tableName: 'users', column: 'kyc', file, skyflowID: 'id-1', fileName: 'kyc.pdf',
      },
      { tableName: 'users', column: 'photo', file },
    ], 'vault123')).toEqual({
      vaultID: 'vault123',
      records: [
        { tableName: 'users', skyflowID: 'id-1', columns: [{ column: 'kyc', fileName: 'kyc.pdf' }] },
        { tableName: 'users', columns: [{ column: 'photo' }] },
      ],
    });
  });
});

describe('requestSignedUploadURLs', () => {
  test('POSTs the body to /v2/files/upload with the bearer token', async () => {
    const client = buildClient();
    const body = { vaultID: 'vault123', records: [{ tableName: 'users', columns: [{ column: 'kyc' }] }] };
    await requestSignedUploadURLs(body, client, 'token');
    expect(client.request).toHaveBeenCalledWith({
      body: JSON.stringify(body),
      requestMethod: 'POST',
      url: 'https://vault.test/v2/files/upload',
      headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
      withRequestId: true,
    });
  });

  test('resolves the response body with the request id', async () => {
    const body = { vaultID: 'v', records: [{ tableName: 'users', columns: [{ column: 'kyc' }] }] };
    const result = await requestSignedUploadURLs(body, buildClient(), 't');
    expect(result.requestId).toBe('req-1');
    expect(result.response.records).toHaveLength(1);
  });

  test('resolves the per-record body FlowDB sends with a 400 when every record fails', async () => {
    const records = [{ skyflowID: null, tableName: 'users', error: 'invalid table: users', httpCode: 400 }];
    const client = buildClient({
      upload: () => Promise.reject({ error: { code: 400, description: { records } } }),
    });
    await expect(requestSignedUploadURLs({ vaultID: 'v', records: [] }, client, 't'))
      .resolves.toEqual({ response: { records } });
  });

  test('keeps the requestId of a 400 where every record failed', async () => {
    const records = [{ skyflowID: null, tableName: 'users', error: 'invalid table: users', httpCode: 400 }];
    const client = buildClient({
      upload: () => Promise.reject({ error: { code: 400, description: { records } }, requestId: 'req-400' }),
    });
    await expect(requestSignedUploadURLs({ vaultID: 'v', records: [] }, client, 't'))
      .resolves.toEqual({ response: { records }, requestId: 'req-400' });
  });

  test('rejects a full failure in the flowDB error shape', async () => {
    const client = buildClient({
      upload: () => Promise.reject({ error: { code: 403, description: 'denied' } }),
    });
    await expect(requestSignedUploadURLs({ vaultID: 'v', records: [] }, client, 't'))
      .rejects.toEqual({ httpCode: 403, message: 'denied' });
  });
});

describe('putFileToSignedURL', () => {
  test('PUTs the file with its content type and no auth header', async () => {
    const file = pdf();
    await putFileToSignedURL(signedURL(0), file);
    expect(puts).toHaveLength(1);
    expect(puts[0].method).toBe('PUT');
    expect(puts[0].url).toBe(signedURL(0));
    expect(puts[0].body).toBe(file);
    expect(puts[0].headers).toEqual({ 'content-type': 'application/pdf' });
  });

  test('falls back to the type for the extension, then application/octet-stream', async () => {
    await putFileToSignedURL(signedURL(0), new File(['x'], 'scan.PNG'));
    await putFileToSignedURL(signedURL(1), new File(['x'], 'blob'));
    expect(puts[0].headers).toEqual({ 'content-type': 'image/png' });
    expect(puts[1].headers).toEqual({ 'content-type': 'application/octet-stream' });
  });

  test('rejects with the HTTP status on a non-2xx response', async () => {
    putOutcome = () => 403;
    await expect(putFileToSignedURL(signedURL(0), pdf())).rejects.toEqual({
      httpCode: 403,
      message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_UPLOAD_FAILED.replace('%s1', '403'),
    });
  });

  test.each(['error', 'abort'] as PutOutcome[])('rejects on %s', async (outcome) => {
    putOutcome = () => outcome;
    await expect(putFileToSignedURL(signedURL(0), pdf())).rejects.toEqual({
      message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_NETWORK_ERROR,
    });
  });

  test('uses the session timeout and rejects with the timeout message', async () => {
    putOutcome = () => 'timeout';
    const session = new FileUploadSession({ timeoutMs: 1500 });
    await expect(putFileToSignedURL(signedURL(0), pdf(), session)).rejects.toEqual({
      message: FLOWDB_FILE_UPLOAD_ERRORS.SIGNED_URL_TIMEOUT.replace('%s1', '1500'),
    });
    expect(puts[0].timeout).toBe(1500);
  });

  test('sets no timeout without a session timeout', async () => {
    await putFileToSignedURL(signedURL(0), pdf(), new FileUploadSession());
    expect(puts[0].timeout).toBe(0);
  });

  test('reports progress from the upload events and counts the rest on success', async () => {
    putOutcome = () => 'hold';
    const onProgress = jest.fn();
    const session = new FileUploadSession({ onProgress });
    session.setTotalBytes(10);
    const file = pdf('a.pdf', '0123456789');
    const done = putFileToSignedURL(signedURL(0), file, session);
    puts[0].upload.onprogress({ loaded: 4 });
    puts[0].upload.onprogress({ loaded: 7 });
    puts[0].status = 200;
    puts[0].onload();
    await done;
    expect(onProgress.mock.calls).toEqual([[4, 10], [7, 10], [10, 10]]);
  });

  test('a failed upload takes its bytes back out of the progress', async () => {
    putOutcome = () => 'hold';
    const onProgress = jest.fn();
    const session = new FileUploadSession({ onProgress });
    session.setTotalBytes(20);
    const done = putFileToSignedURL(signedURL(0), pdf('a.pdf', '0123456789'), session);
    puts[0].upload.onprogress({ loaded: 6 });
    puts[0].onerror();
    await expect(done).rejects.toBeDefined();
    session.addUploadedBytes(10);
    expect(onProgress).toHaveBeenLastCalledWith(10, 20);
  });

  test('a throwing progress callback does not break the upload', async () => {
    const session = new FileUploadSession({ onProgress: () => { throw new Error('ui'); } });
    await expect(putFileToSignedURL(signedURL(0), pdf(), session)).resolves.toBeUndefined();
  });

  test('rejects with Upload cancelled. when the session cancels it', async () => {
    putOutcome = () => 'hold';
    const session = new FileUploadSession();
    const done = putFileToSignedURL(signedURL(0), pdf(), session);
    session.cancel();
    await expect(done).rejects.toEqual({ message: 'Upload cancelled.' });
    expect(puts[0].aborted).toBe(true);
  });
});

describe('upload sessions', () => {
  test('a cancel message reaches the running session with that id', () => {
    const session = beginUploadSession({ uploadId: 's-1', timeoutMs: 100 }, jest.fn());
    expect(session.timeoutMs).toBe(100);
    expect(session.reportsProgress).toBe(false);
    cancelUploadSessions(['s-1']);
    expect(session.isCancelled).toBe(true);
    endUploadSession({ uploadId: 's-1' });
  });

  test('a cancel that arrives first makes the upload start cancelled, once', () => {
    cancelUploadSessions(['s-2']);
    expect(beginUploadSession({ uploadId: 's-2' }, jest.fn()).isCancelled).toBe(true);
    endUploadSession({ uploadId: 's-2' });
    expect(beginUploadSession({ uploadId: 's-2' }, jest.fn()).isCancelled).toBe(false);
    endUploadSession({ uploadId: 's-2' });
  });

  test('cancelled in the wire options and progress only when asked', () => {
    const report = jest.fn();
    const session = beginUploadSession({ uploadId: 's-3', cancelled: true, reportProgress: true }, report);
    expect(session.isCancelled).toBe(true);
    expect(session.reportsProgress).toBe(true);
    endUploadSession({ uploadId: 's-3' });
    expect(beginUploadSession(undefined, report).reportsProgress).toBe(false);
  });
});

describe('uploadFilesToFlowDB', () => {
  test('returns [] and makes no request for no items', async () => {
    const client = buildClient();
    expect(await uploadFilesToFlowDB([], client, 't')).toEqual([]);
    expect(client.request).not.toHaveBeenCalled();
  });

  test('uploads each file to its own signed URL and returns its skyflowId', async () => {
    const client = buildClient();
    const a = pdf('a.pdf');
    const b = pdf('b.pdf');
    const entries = await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: a },
      {
        tableName: 'users', column: 'kyc', file: b, skyflowID: 'existing',
      },
    ], client, 't');
    expect(entries).toEqual([
      { skyflowId: 'new-0', tableName: 'users', column: 'kyc', ...UPLOADED },
      { skyflowId: 'existing', tableName: 'users', column: 'kyc', ...UPLOADED },
    ]);
    expect(puts.map((put) => [put.url, put.body])).toEqual([[signedURL(0), a], [signedURL(1), b]]);
  });

  test('adds fileMetadata built from the file when returnFileMetadata is set', async () => {
    const file = pdf('kyc.pdf', 'hello');
    const [withName] = await uploadFilesToFlowDB([{
      tableName: 'users', column: 'kyc', file, fileName: 'kyc.pdf', returnFileMetadata: true,
    }], buildClient(), 't');
    expect(withName).toEqual({
      skyflowId: 'new-0',
      tableName: 'users',
      column: 'kyc',
      ...UPLOADED,
      fileMetadata: { fileName: 'kyc.pdf', fileSize: 5, fileType: 'application/pdf' },
    });
    // fileType is the type the file was sent with, also when the browser gave none.
    const [untyped]: any[] = await uploadFilesToFlowDB([{
      tableName: 'users', column: 'kyc', file: new File(['x'], 'scan.heic'), returnFileMetadata: true,
    }], buildClient(), 't');
    expect(untyped.fileMetadata.fileType).toBe('image/heic');
    // Without a sent fileName (FlowDB generated it) the name is left out.
    const [noName] = await uploadFilesToFlowDB([{
      tableName: 'users', column: 'kyc', file, returnFileMetadata: true,
    }], buildClient(), 't');
    expect(noName).toEqual({
      skyflowId: 'new-0', tableName: 'users', column: 'kyc', ...UPLOADED, fileMetadata: { fileSize: 5, fileType: 'application/pdf' },
    });
  });

  test('gives every item the error when the signed-URL request fails', async () => {
    const client = buildClient({
      upload: () => Promise.reject({ error: { code: 401, description: 'unauthorized' } }),
    });
    const entries = await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: pdf() },
      {
        tableName: 'users', column: 'kyc', file: pdf(), skyflowID: 'id-9',
      },
    ], client, 't');
    const error = { httpCode: 401, message: 'unauthorized' };
    const ids = { tableName: 'users', column: 'kyc', fileName: 'kyc.pdf' };
    expect(entries).toEqual([
      { ...ids, ...SKIPPED, error },
      { skyflowId: 'id-9', ...ids, ...SKIPPED, error },
    ]);
    expect(puts).toHaveLength(0);
  });

  test('a 400 where every record failed gives each file its own error', async () => {
    const client = buildClient({
      upload: () => Promise.reject({
        error: {
          code: 400,
          description: {
            records: [
              { skyflowID: null, tableName: 'users', error: 'first failed', httpCode: 400 },
              { skyflowID: null, tableName: 'users', error: 'second failed', httpCode: 400 },
            ],
          },
        },
      }),
    });
    const entries: any[] = await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: pdf('a.pdf') },
      { tableName: 'users', column: 'kyc', file: pdf('b.pdf') },
    ], client, 't');
    expect(entries.map((entry) => [entry.fileName, entry.error])).toEqual([
      ['a.pdf', { httpCode: 400, message: 'first failed' }],
      ['b.pdf', { httpCode: 400, message: 'second failed' }],
    ]);
    expect(puts).toHaveLength(0);
  });

  test('sends nothing when the response record count does not match', async () => {
    const client = buildClient({ upload: () => Promise.resolve({ records: [] }) });
    const entries = await uploadFilesToFlowDB(
      [{ tableName: 'users', column: 'kyc', file: pdf() }], client, 't',
    );
    expect(entries).toEqual([{
      tableName: 'users',
      column: 'kyc',
      fileName: 'kyc.pdf',
      requestId: 'req-1',
      ...SKIPPED,
      error: { message: FLOWDB_FILE_UPLOAD_ERRORS.RESPONSE_MISMATCH },
    }]);
    expect(puts).toHaveLength(0);
  });

  test('maps a 207 per-record error and still uploads the other records', async () => {
    const client = buildClient({
      upload: () => Promise.resolve({
        records: [
          {
            skyflowID: null, tableName: 'users', data: { kyc: null }, error: 'Invalid skyflowID', httpCode: 404,
          },
          {
            skyflowID: 'new-1', tableName: 'users', data: { kyc: signedURL(1) }, error: null, httpCode: 200,
          },
        ],
      }),
    });
    const entries = await uploadFilesToFlowDB([
      {
        tableName: 'users', column: 'kyc', file: pdf(), skyflowID: 'bad',
      },
      { tableName: 'users', column: 'kyc', file: pdf() },
    ], client, 't');
    expect(entries).toEqual([
      {
        skyflowId: 'bad',
        tableName: 'users',
        column: 'kyc',
        fileName: 'kyc.pdf',
        requestId: 'req-1',
        ...SKIPPED,
        error: { httpCode: 404, message: 'Invalid skyflowID' },
      },
      { skyflowId: 'new-1', tableName: 'users', column: 'kyc', ...UPLOADED },
    ]);
    expect(puts).toHaveLength(1);
  });

  test('reports a record with no signed URL for its column', async () => {
    const client = buildClient({
      upload: () => Promise.resolve({
        records: [{ skyflowID: 'new-0', tableName: 'users', data: {} }],
      }),
    });
    const [entry] = await uploadFilesToFlowDB(
      [{ tableName: 'users', column: 'kyc', file: pdf() }], client, 't',
    );
    expect(entry).toEqual({
      skyflowId: 'new-0',
      tableName: 'users',
      column: 'kyc',
      fileName: 'kyc.pdf',
      requestId: 'req-1',
      ...SKIPPED,
      error: { message: FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SIGNED_URL.replace('%s1', 'kyc') },
    });
  });

  test('does not send a file whose returned record has another table or skyflowId', async () => {
    const client = buildClient({
      upload: () => Promise.resolve({
        records: [
          { skyflowID: 'new-0', tableName: 'other', data: { kyc: signedURL(0) } },
          { skyflowID: 'someone-else', tableName: 'users', data: { kyc: signedURL(1) } },
          { skyflowID: 'new-2', tableName: 'users', data: { kyc: signedURL(2) } },
        ],
      }),
    });
    const entries = await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: pdf() },
      {
        tableName: 'users', column: 'kyc', file: pdf(), skyflowID: 'mine',
      },
      { tableName: 'users', column: 'kyc', file: pdf() },
    ], client, 't');
    const mismatch = { message: FLOWDB_FILE_UPLOAD_ERRORS.RECORD_MISMATCH };
    expect(entries[0]).toEqual(expect.objectContaining({ ...SKIPPED, error: mismatch }));
    expect(entries[0]).not.toHaveProperty('skyflowId');
    expect(entries[1]).toEqual(expect.objectContaining({ skyflowId: 'mine', error: mismatch }));
    expect(entries[2]).toEqual({ skyflowId: 'new-2', tableName: 'users', column: 'kyc', ...UPLOADED });
    expect(puts.map((put) => put.url)).toEqual([signedURL(2)]);
  });

  test('runs at most MAX_PARALLEL_UPLOADS PUTs at a time and still uploads every file', async () => {
    // Hold every PUT open until released, to see how many start together.
    const pending: any[] = [];
    const RealSend = FakeXHR.prototype.send;
    FakeXHR.prototype.send = function send(this: any, body: any) {
      this.body = body;
      puts.push(this);
      pending.push(this);
    };
    try {
      const count = MAX_PARALLEL_UPLOADS + 3;
      const items = Array.from({ length: count }, (_, i) => ({
        tableName: 'users', column: 'kyc', file: pdf(`f${i}.pdf`),
      }));
      const done = uploadFilesToFlowDB(items, buildClient(), 't');
      const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
      await flush();
      expect(puts).toHaveLength(MAX_PARALLEL_UPLOADS);
      while (pending.length > 0) {
        const xhr = pending.shift();
        xhr.status = 200;
        xhr.onload();
        // eslint-disable-next-line no-await-in-loop
        await flush();
        expect(pending.length).toBeLessThanOrEqual(MAX_PARALLEL_UPLOADS);
      }
      const entries: any[] = await done;
      expect(puts).toHaveLength(count);
      expect(entries.every((entry) => entry.uploadStatus === 'UPLOADED')).toBe(true);
    } finally {
      FakeXHR.prototype.send = RealSend;
    }
  });

  test('progress ends with bytesUploaded equal to totalBytes when some files fail', async () => {
    putOutcome = (url) => (url === signedURL(0) ? 'error' : 200);
    const onProgress = jest.fn();
    const session = new FileUploadSession({ onProgress });
    const a = pdf('a.pdf', '0123456789');
    const b = pdf('b.pdf', 'abcde');
    session.setTotalBytes(a.size + b.size);
    await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: a },
      { tableName: 'users', column: 'kyc', file: b },
    ], buildClient(), 't', session);
    expect(onProgress).toHaveBeenLastCalledWith(5, 5);
  });

  test('passes the session timeout to the upload request', async () => {
    const client = buildClient();
    await uploadFilesToFlowDB(
      [{ tableName: 'users', column: 'kyc', file: pdf() }], client, 't',
      new FileUploadSession({ timeoutMs: 2500 }),
    );
    expect(client.request.mock.calls[0][0].timeout).toBe(2500);
  });

  test('a cancelled session makes no request and skips every file', async () => {
    const client = buildClient();
    const session = new FileUploadSession();
    session.cancel();
    const entries: any[] = await uploadFilesToFlowDB(
      [{ tableName: 'users', column: 'kyc', file: pdf() }], client, 't', session,
    );
    expect(client.request).not.toHaveBeenCalled();
    expect(entries).toEqual([expect.objectContaining({
      uploadStatus: 'SKIPPED', error: { message: 'Upload cancelled.' },
    })]);
  });

  test('cancelling during the upload request sends no file but keeps the new skyflowId', async () => {
    const session = new FileUploadSession();
    const client = buildClient({
      upload: (body: any) => {
        session.cancel();
        return Promise.resolve(okUploadResponse(body));
      },
    });
    const entries: any[] = await uploadFilesToFlowDB(
      [{ tableName: 'users', column: 'kyc', file: pdf() }], client, 't', session,
    );
    expect(puts).toHaveLength(0);
    expect(entries[0]).toEqual(expect.objectContaining({
      skyflowId: 'new-0', requestId: 'req-1', uploadStatus: 'SKIPPED', error: { message: 'Upload cancelled.' },
    }));
  });

  test('cancelling mid-upload fails the files being sent and skips the queued ones', async () => {
    putOutcome = () => 'hold';
    const session = new FileUploadSession();
    const items = Array.from({ length: MAX_PARALLEL_UPLOADS + 2 }, (_, i) => ({
      tableName: 'users', column: 'kyc', file: pdf(`f${i}.pdf`),
    }));
    const done = uploadFilesToFlowDB(items, buildClient(), 't', session);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(puts).toHaveLength(MAX_PARALLEL_UPLOADS);
    session.cancel();
    const entries: any[] = await done;
    expect(puts).toHaveLength(MAX_PARALLEL_UPLOADS);
    expect(entries.map((entry) => entry.uploadStatus)).toEqual([
      ...Array(MAX_PARALLEL_UPLOADS).fill('FAILED'), 'SKIPPED', 'SKIPPED',
    ]);
    expect(entries.every((entry) => entry.error.message === 'Upload cancelled.')).toBe(true);
  });

  test('takes httpCode from the returned record, else 200', async () => {
    const client = buildClient({
      upload: () => Promise.resolve({
        records: [
          { skyflowID: 'a', tableName: 'users', data: { kyc: signedURL(0) }, httpCode: 201 },
          { skyflowID: 'b', tableName: 'users', data: { kyc: signedURL(1) } },
          { skyflowID: 'c', tableName: 'users', data: { kyc: signedURL(2) }, httpCode: 0 },
        ],
      }),
    });
    const entries: any[] = await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: pdf() },
      { tableName: 'users', column: 'kyc', file: pdf() },
      { tableName: 'users', column: 'kyc', file: pdf() },
    ], client, 't');
    expect(entries.map((entry) => entry.httpCode)).toEqual([201, 200, 200]);
  });

  test('marks a failed PUT FAILED and a file never sent SKIPPED', async () => {
    putOutcome = () => 'error';
    const client = buildClient({
      upload: () => Promise.resolve({
        records: [
          { skyflowID: 'a', tableName: 'users', data: { kyc: signedURL(0) } },
          { tableName: 'users', error: 'denied', httpCode: 403 },
        ],
      }),
    });
    const entries: any[] = await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: pdf() },
      { tableName: 'users', column: 'kyc', file: pdf() },
    ], client, 't');
    expect(entries.map((entry) => entry.uploadStatus)).toEqual(['FAILED', 'SKIPPED']);
    expect(puts).toHaveLength(1);
  });

  test('keeps the skyflowId of a record whose PUT failed', async () => {
    putOutcome = (url) => (url === signedURL(0) ? 500 : 200);
    const entries = await uploadFilesToFlowDB([
      { tableName: 'users', column: 'kyc', file: pdf() },
      { tableName: 'users', column: 'kyc', file: pdf() },
    ], buildClient(), 't');
    expect(entries[0]).toEqual({
      skyflowId: 'new-0',
      tableName: 'users',
      column: 'kyc',
      fileName: 'kyc.pdf',
      requestId: 'req-1',
      uploadStatus: 'FAILED',
      error: expect.objectContaining({ httpCode: 500 }),
    });
    expect(entries[1]).toEqual({ skyflowId: 'new-1', tableName: 'users', column: 'kyc', ...UPLOADED });
  });
});

describe('createConcurrencyLimiter', () => {
  test('starts queued tasks in order as slots free up, including after a rejection', async () => {
    const limit = createConcurrencyLimiter(2);
    const started: number[] = [];
    const resolvers: Array<(ok: boolean) => void> = [];
    const task = (n: number) => () => new Promise<number>((resolve, reject) => {
      started.push(n);
      resolvers[n] = (ok) => (ok ? resolve(n) : reject(n));
    });
    const results = [0, 1, 2, 3].map((n) => limit(task(n)).catch((e) => `rejected ${e}`));
    expect(started).toEqual([0, 1]);
    resolvers[1](false);
    await results[1];
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
    resolvers[0](true);
    resolvers[2](true);
    await Promise.all([results[0], results[2]]);
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2, 3]);
    resolvers[3](true);
    expect(await Promise.all(results)).toEqual([0, 'rejected 1', 2, 3]);
  });
});

describe('stripImageMetadata', () => {
  // A JPEG whose Exif camera make must not reach storage.
  const exifJpeg = (name = 'photo.jpg') => {
    const tiff = [
      0x49, 0x49, 42, 0, 8, 0, 0, 0, // little-endian header, IFD0 at 8
      1, 0, // one entry
      0x0f, 0x01, 2, 0, 10, 0, 0, 0, 26, 0, 0, 0, // Make, ASCII x10 at offset 26
      0, 0, 0, 0, // no next IFD
      ...Array.from('SecretCam\0', (c) => c.charCodeAt(0)),
    ];
    const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const bytes = [0xff, 0xd8, 0xff, 0xe1, 0, app1.length + 2, ...app1,
      0xff, 0xda, 0, 3, 0, 1, 2, 0xff, 0xd9];
    return new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });
  };
  const brokenJpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 9])], 'bad.jpg', { type: 'image/jpeg' });
  const sentText = (put: any) => new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String.fromCharCode(
      ...Array.from(new Uint8Array(reader.result as ArrayBuffer)),
    ));
    reader.readAsArrayBuffer(put.body);
  });

  test('sends a stripped copy of a JPEG when the option is on, and the original when off', async () => {
    await uploadFileInputElements([formElement({
      stripImageMetadata: true, state: { value: exifJpeg() },
    })], buildClient(), 't');
    expect(await sentText(puts[0])).not.toContain('SecretCam');
    expect(puts[0].body.name).toBe('photo.jpg');

    await uploadFileInputElements([formElement({ state: { value: exifJpeg() } })], buildClient(), 't');
    expect(await sentText(puts[1])).toContain('SecretCam');
  });

  test('leaves other file types alone', async () => {
    const file = pdf();
    await uploadFileInputElements([formElement({ stripImageMetadata: true, state: { value: file } })], buildClient(), 't');
    expect(puts[0].body).toBe(file);
  });

  test('fails a JPEG it cannot strip instead of sending it, and still uploads the rest', async () => {
    const client = buildClient();
    const result = await uploadFileInputElements([
      formElement({ stripImageMetadata: true, state: { value: brokenJpeg() } }),
      formElement({ state: { name: 'other' } }),
    ], client, 't');
    expect(result.response.errorResponse).toEqual([expect.objectContaining({
      fileName: 'bad.jpg',
      uploadStatus: 'SKIPPED',
      error: { httpCode: 400, message: 'Could not remove image metadata before upload.' },
    })]);
    expect(result.response.fileUploadResponse).toHaveLength(1);
    expect(puts).toHaveLength(1);
    const body = JSON.parse(client.request.mock.calls[0][0].body);
    expect(body.records).toHaveLength(1);
  });

  test('multi-file with metaData: a photo that cannot be stripped gets no record', async () => {
    const insert = jest.fn((body) => Promise.resolve({
      records: body.records.map((record: any, i: number) => ({ skyflowID: `ins-${i}`, tableName: record.tableName })),
    }));
    const element = formElement({
      fieldType: 'MULTI_FILE_INPUT',
      stripImageMetadata: true,
      state: { name: 'docs', value: fileList([brokenJpeg(), exifJpeg('ok.jpg')]) },
    });
    const result = await uploadMultiFileElement(element, buildClient({ insert }), 't', { owner: 'u1' });
    expect(insert.mock.calls[0][0].records).toHaveLength(1);
    expect(result.response.fileUploadResponse).toEqual([
      expect.objectContaining({ skyflowId: 'ins-0', uploadStatus: 'UPLOADED' }),
    ]);
    expect(result.response.errorResponse).toEqual([expect.objectContaining({ fileName: 'bad.jpg' })]);
    expect(await sentText(puts[0])).not.toContain('SecretCam');
  });
});

describe('settleUploadEntries', () => {
  test('all succeeded → success with fileUploadResponse', () => {
    expect(settleUploadEntries([{ skyflowId: 'a' }])).toEqual({
      success: true, response: { fileUploadResponse: [{ skyflowId: 'a' }] },
    });
  });

  test('all failed → failure with only errorResponse', () => {
    expect(settleUploadEntries([{ error: { message: 'x' } }])).toEqual({
      success: false, response: { errorResponse: [{ error: { message: 'x' } }] },
    });
  });

  test('mixed → failure with both lists', () => {
    expect(settleUploadEntries([{ skyflowId: 'a' }, { error: { message: 'x' } }])).toEqual({
      success: false,
      response: {
        fileUploadResponse: [{ skyflowId: 'a' }],
        errorResponse: [{ error: { message: 'x' } }],
      },
    });
  });
});

describe('toFlowDBError', () => {
  test('unwraps a SkyflowError-like { error } and normalizes it', () => {
    expect(toFlowDBError({ error: { code: 400, description: 'bad' } }))
      .toEqual({ httpCode: 400, message: 'bad' });
  });

  test('normalizes a bare error body and a string', () => {
    expect(toFlowDBError({ http_code: 500, message: 'boom' })).toEqual({ httpCode: 500, message: 'boom' });
    expect(toFlowDBError('oops')).toEqual({ message: 'oops' });
  });
});

describe('buildSingleFileUploadItem', () => {
  test('builds an item with the file name when preserveFileName is true', () => {
    const element = formElement({ skyflowID: 'id-1', returnFileMetadata: true });
    expect(buildSingleFileUploadItem(element)).toEqual({
      tableName: 'users',
      column: 'kyc',
      file: element.state.value,
      skyflowID: 'id-1',
      fileName: 'kyc.pdf',
      returnFileMetadata: true,
    });
  });

  test('omits the file name when preserveFileName is false', () => {
    const item = buildSingleFileUploadItem(formElement({ preserveFileName: false }));
    expect(item).not.toHaveProperty('fileName');
    expect(item).not.toHaveProperty('skyflowID');
  });

  test('returns null for an optional element with no file', () => {
    expect(buildSingleFileUploadItem(formElement({ state: { value: undefined } }))).toBeNull();
  });

  test('throws NO_FILE_SELECTED for a required element with no file and marks it touched', () => {
    const element = formElement({ state: { value: '', isRequired: true } });
    expect(() => buildSingleFileUploadItem(element))
      .toThrow(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED.description);
    expect(element.onFocusChange).toHaveBeenCalledWith(false);
  });

  test('throws when tableName or column is missing', () => {
    expect(() => buildSingleFileUploadItem(formElement({ tableName: undefined })))
      .toThrow(FLOWDB_FILE_UPLOAD_ERRORS.MISSING_TABLE_NAME);
    expect(() => buildSingleFileUploadItem(formElement({ state: { name: '' } })))
      .toThrow(FLOWDB_FILE_UPLOAD_ERRORS.MISSING_COLUMN);
  });

  test('sends the fileName option instead of the file name, even with preserveFileName false', () => {
    expect(buildSingleFileUploadItem(formElement({ customFileName: 'passport-front.pdf' })))
      .toEqual(expect.objectContaining({ fileName: 'passport-front.pdf' }));
    expect(buildSingleFileUploadItem(formElement({
      customFileName: 'passport-front.pdf', preserveFileName: false,
    }))).toEqual(expect.objectContaining({ fileName: 'passport-front.pdf' }));
  });

  test('with a fileName option, does not check the file\'s own name', () => {
    expect(buildSingleFileUploadItem(formElement({
      customFileName: 'ok.pdf', state: { value: pdf('bad<name>.pdf') },
    }))).toEqual(expect.objectContaining({ fileName: 'ok.pdf' }));
  });

  test('throws INVALID_FILE_NAME for a fileName option that breaks the name rule', () => {
    expect(() => buildSingleFileUploadItem(formElement({ customFileName: 'bad name.pdf' })))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME.description);
  });

  test('ignores fileName on a multi-file element', async () => {
    const client = buildClient();
    await uploadMultiFileElement(formElement({
      fieldType: 'MULTI_FILE_INPUT',
      customFileName: 'one-name.pdf',
      state: { name: 'docs', value: fileList([pdf('a.pdf'), pdf('b.pdf')]) },
    }), client, 't');
    const body = JSON.parse(client.request.mock.calls[0][0].body);
    expect(body.records.map((r: any) => r.columns[0].fileName)).toEqual(['a.pdf', 'b.pdf']);
  });

  test('throws for a blank skyflowId instead of creating a new record', () => {
    expect(() => buildSingleFileUploadItem(formElement({ skyflowID: '  ' })))
      .toThrow(FLOWDB_FILE_UPLOAD_ERRORS.EMPTY_SKYFLOW_ID);
  });

  test('ignores maxFileSize: a single-file element always allows up to 32 MB', () => {
    const file = pdf();
    Object.defineProperty(file, 'size', { value: 1_000 });
    expect(buildSingleFileUploadItem(formElement({ maxFileSize: 10, state: { value: file } })))
      .not.toBeNull();
    const big = pdf('big.pdf');
    Object.defineProperty(big, 'size', { value: 32_000_001 });
    expect(() => buildSingleFileUploadItem(formElement({ maxFileSize: 64_000_000, state: { value: big } })))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_SIZE.description);
  });

  test('throws INVALID_FILE_TYPE for a type outside allowedFileType', () => {
    expect(() => buildSingleFileUploadItem(formElement({ allowedFileType: ['.png'] })))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE.description);
  });

  test('throws INVALID_FILE_NAME for a bad name only when the name is sent', () => {
    const badName = pdf('bad<name>.pdf');
    expect(() => buildSingleFileUploadItem(formElement({ state: { value: badName } })))
      .toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME.description);
    expect(buildSingleFileUploadItem(formElement({
      preserveFileName: false, state: { value: badName },
    }))).not.toBeNull();
  });

  test('throws for an empty file when blockEmptyFiles is set', () => {
    expect(() => buildSingleFileUploadItem(formElement({
      blockEmptyFiles: true, state: { value: pdf('empty.pdf', '') },
    }))).toThrow();
  });
});

describe('getValidatedMultiFiles', () => {
  test('returns the files of a FileList', () => {
    const files = [pdf('a.pdf'), pdf('b.pdf')];
    expect(getValidatedMultiFiles(formElement({ state: { value: fileList(files) } })))
      .toEqual(files);
  });

  test('returns [] for an optional element with no file selected', () => {
    expect(getValidatedMultiFiles(formElement({ state: { value: undefined } }))).toEqual([]);
    expect(getValidatedMultiFiles(formElement({ state: { value: fileList([]) } }))).toEqual([]);
  });

  test('throws NO_FILE_SELECTED for a required element with no file selected', () => {
    expect(() => getValidatedMultiFiles(formElement({ state: { value: undefined, isRequired: true } })))
      .toThrow(SKYFLOW_ERROR_CODE.NO_FILE_SELECTED.description);
  });

  test('throws FILE_COUNT_EXCEEDED above maxFileCount', () => {
    expect(() => getValidatedMultiFiles(formElement({
      maxFileCount: 1, state: { value: fileList([pdf('a.pdf'), pdf('b.pdf')]) },
    }))).toThrow('You can upload up to 1 files. Remove file(s) to add more');
  });

  test('throws the combined error when there are too many files and one is too large', () => {
    const big = pdf('big.pdf');
    Object.defineProperty(big, 'size', { value: 2_000_001 });
    expect(() => getValidatedMultiFiles(formElement({
      maxFileCount: 1, maxFileSize: 2_000_000, state: { value: fileList([pdf('a.pdf'), big]) },
    }))).toThrow('You can upload up to 1 files, each under 2 MB');
  });

  test('names the oversized files', () => {
    const big = pdf('big.pdf');
    Object.defineProperty(big, 'size', { value: 2_000_001 });
    expect(() => getValidatedMultiFiles(formElement({
      maxFileSize: 2_000_000, state: { value: fileList([pdf('a.pdf'), big]) },
    }))).toThrow('big.pdf exceeds the 2 MB size limit. Remove it or choose a smaller file');
  });

  test('validates each file (type and name)', () => {
    expect(() => getValidatedMultiFiles(formElement({
      allowedFileType: ['.png'], state: { value: fileList([pdf('a.pdf')]) },
    }))).toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE.description);
    expect(() => getValidatedMultiFiles(formElement({
      state: { value: fileList([pdf('bad<name>.pdf')]) },
    }))).toThrow(SKYFLOW_ERROR_CODE.INVALID_FILE_NAME.description);
  });
});

describe('uploadFileInputElements', () => {
  test('rejects NO_FILE_ELEMENT_FOUND when there is no file element', async () => {
    await expect(uploadFileInputElements([], buildClient(), 't'))
      .rejects.toThrow(SKYFLOW_ERROR_CODE.NO_FILE_ELEMENT_FOUND.description);
  });

  test('uploads all elements in one request and succeeds', async () => {
    const client = buildClient();
    const result = await uploadFileInputElements(
      [formElement(), formElement({ state: { name: 'photo' } })], client, 't',
    );
    expect(result).toEqual({
      success: true,
      response: {
        fileUploadResponse: [
          { skyflowId: 'new-0', tableName: 'users', column: 'kyc', ...UPLOADED },
          { skyflowId: 'new-1', tableName: 'users', column: 'photo', ...UPLOADED },
        ],
      },
    });
    expect(client.request).toHaveBeenCalledTimes(1);
  });

  test('skips an optional empty element', async () => {
    const result = await uploadFileInputElements(
      [formElement({ state: { value: undefined } }), formElement()], buildClient(), 't',
    );
    expect(result.response).toEqual({
      fileUploadResponse: [{ skyflowId: 'new-0', tableName: 'users', column: 'kyc', ...UPLOADED }],
    });
  });

  test('keeps element order when one element fails validation', async () => {
    const result = await uploadFileInputElements([
      formElement({ allowedFileType: ['.png'] }),
      formElement(),
    ], buildClient(), 't');
    expect(result.success).toBe(false);
    expect(result.response.fileUploadResponse).toEqual([
      { skyflowId: 'new-0', tableName: 'users', column: 'kyc', ...UPLOADED },
    ]);
    expect(result.response.errorResponse).toEqual([{
      tableName: 'users',
      column: 'kyc',
      fileName: 'kyc.pdf',
      ...SKIPPED,
      error: { httpCode: 400, message: SKYFLOW_ERROR_CODE.INVALID_FILE_TYPE.description },
    }]);
  });

  test('makes no request when every element fails validation', async () => {
    const client = buildClient();
    const result = await uploadFileInputElements(
      [formElement({ tableName: undefined })], client, 't',
    );
    expect(result.success).toBe(false);
    expect(client.request).not.toHaveBeenCalled();
  });
});

describe('uploadMultiFileElement', () => {
  const multi = (files: File[], overrides: Record<string, any> = {}) => formElement({
    fieldType: 'MULTI_FILE_INPUT', ...overrides, state: { name: 'docs', value: fileList(files) },
  });

  test('without metaData, lets FlowDB create one record per file', async () => {
    const client = buildClient();
    const result = await uploadMultiFileElement(multi([pdf('a.pdf'), pdf('b.pdf')]), client, 't');
    expect(result).toEqual({
      success: true,
      response: {
        fileUploadResponse: [
          { skyflowId: 'new-0', tableName: 'users', column: 'docs', ...UPLOADED },
          { skyflowId: 'new-1', tableName: 'users', column: 'docs', ...UPLOADED },
        ],
      },
    });
    const body = JSON.parse(client.request.mock.calls[0][0].body);
    expect(body.records).toEqual([
      { tableName: 'users', columns: [{ column: 'docs', fileName: 'a.pdf' }] },
      { tableName: 'users', columns: [{ column: 'docs', fileName: 'b.pdf' }] },
    ]);
  });

  test('returns a validation failure as an errorResponse without any request', async () => {
    const client = buildClient();
    const result = await uploadMultiFileElement(
      multi([pdf('a.pdf'), pdf('b.pdf')], { maxFileCount: 1 }), client, 't',
    );
    expect(result.success).toBe(false);
    expect(result.response.errorResponse).toHaveLength(1);
    expect(client.request).not.toHaveBeenCalled();
  });

  test('resolves with an empty fileUploadResponse for an optional empty element', async () => {
    const client = buildClient();
    const result = await uploadMultiFileElement(multi([]), client, 't', { owner: 'u1' });
    expect(result).toEqual({ success: true, response: { fileUploadResponse: [] } });
    expect(client.request).not.toHaveBeenCalled();
  });

  test('sets the progress total to the size of every selected file', async () => {
    const onProgress = jest.fn();
    await uploadMultiFileElement(
      multi([pdf('a.pdf', 'abc'), pdf('b.pdf', 'hello')]), buildClient(), 't', undefined,
      new FileUploadSession({ onProgress }),
    );
    expect(onProgress).toHaveBeenLastCalledWith(8, 8);
  });

  test('with metaData, a cancelled session inserts nothing', async () => {
    const insert = jest.fn();
    const session = new FileUploadSession();
    session.cancel();
    const result = await uploadMultiFileElement(
      multi([pdf('a.pdf')]), buildClient({ insert }), 't', { owner: 'u1' }, session,
    );
    expect(insert).not.toHaveBeenCalled();
    expect(result.response.errorResponse).toEqual([expect.objectContaining({
      uploadStatus: 'SKIPPED', error: { message: 'Upload cancelled.' },
    })]);
  });

  test('with metaData, passes the session timeout to the insert', async () => {
    const client = buildClient({
      insert: () => Promise.resolve({ records: [{ skyflowId: 'ins-0', tableName: 'users' }] }),
    });
    await uploadMultiFileElement(
      multi([pdf('a.pdf')]), client, 't', { owner: 'u1' }, new FileUploadSession({ timeoutMs: 900 }),
    );
    const insertCall = client.request.mock.calls.find(([req]: any) => req.url.endsWith('/v2/records/insert'));
    expect(insertCall[0].timeout).toBe(900);
  });

  test('with metaData, inserts a record per file and uploads into it', async () => {
    const insert = jest.fn((body) => Promise.resolve({
      records: body.records.map((record: any, i: number) => ({
        skyflowID: `ins-${i}`, tableName: record.tableName, tokens: {}, httpCode: 200,
      })),
    }));
    const client = buildClient({ insert });
    const result = await uploadMultiFileElement(
      multi([pdf('a.pdf'), pdf('b.pdf')]), client, 't', { owner: 'u1' },
    );
    expect(insert.mock.calls[0][0]).toEqual({
      vaultID: 'vault123',
      records: [
        { tableName: 'users', data: { owner: 'u1' } },
        { tableName: 'users', data: { owner: 'u1' } },
      ],
    });
    expect(result.response).toEqual({
      fileUploadResponse: [
        { skyflowId: 'ins-0', tableName: 'users', column: 'docs', ...UPLOADED },
        { skyflowId: 'ins-1', tableName: 'users', column: 'docs', ...UPLOADED },
      ],
    });
  });

  test('with metaData, a failed insert record fails only its file', async () => {
    const insert = () => Promise.resolve({
      records: [
        {
          skyflowID: null, tableName: 'users', error: 'denied', httpCode: 403,
        },
        {
          skyflowID: 'ins-1', tableName: 'users', tokens: {}, httpCode: 200,
        },
      ],
    });
    const result = await uploadMultiFileElement(
      multi([pdf('a.pdf'), pdf('b.pdf')]), buildClient({ insert }), 't', { owner: 'u1' },
    );
    expect(result).toEqual({
      success: false,
      response: {
        fileUploadResponse: [{ skyflowId: 'ins-1', tableName: 'users', column: 'docs', ...UPLOADED }],
        errorResponse: [{
          tableName: 'users',
          column: 'docs',
          fileName: 'a.pdf',
          ...SKIPPED,
          error: { httpCode: 403, message: 'denied' },
        }],
      },
    });
  });

  test('with metaData, an insert record without an id fails its file', async () => {
    const insert = () => Promise.resolve({
      records: [{ tableName: 'users', tokens: {}, httpCode: 200 }],
    });
    const result = await uploadMultiFileElement(
      multi([pdf('a.pdf')]), buildClient({ insert }), 't', { owner: 'u1' },
    );
    expect(result.response.errorResponse).toEqual([{
      tableName: 'users',
      column: 'docs',
      fileName: 'a.pdf',
      ...SKIPPED,
      error: { message: FLOWDB_FILE_UPLOAD_ERRORS.MISSING_SKYFLOW_ID_FROM_INSERT },
    }]);
  });

  test('with metaData, a full insert failure fails every file', async () => {
    const insert = () => Promise.reject({ error: { code: 500, description: 'down' } });
    const result = await uploadMultiFileElement(
      multi([pdf('a.pdf'), pdf('b.pdf')]), buildClient({ insert }), 't', { owner: 'u1' },
    );
    expect(result.success).toBe(false);
    const ids = { tableName: 'users', column: 'docs', ...SKIPPED };
    expect(result.response.errorResponse).toEqual([
      { ...ids, fileName: 'a.pdf', error: { httpCode: 500, message: 'down' } },
      { ...ids, fileName: 'b.pdf', error: { httpCode: 500, message: 'down' } },
    ]);
    expect(puts).toHaveLength(0);
  });
});
