/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// flowDB composable frame: the two file-message hooks.
//   handleFileUploadRequest — container uploadFiles() (COLLECT_TYPES.FILE_UPLOAD)
//   handleMultiFileMessages — element uploadMultipleFiles() (MULTIPLE_UPLOAD_FILES)
// The upload itself is covered by tests/api-utils/file-upload; here it is mocked
// so the test checks element selection, the client config and the posted reply.
jest.mock('../../../src/api-utils/file-upload', () => ({
  __esModule: true,
  ...jest.requireActual('../../../src/api-utils/file-upload'),
  uploadFileInputElements: jest.fn(),
  uploadMultiFileElement: jest.fn(),
}));

import { ELEMENT_EVENTS_TO_IFRAME } from '@core/constants';
import FrameElementInit from '../../../src/internal/frame-element-init';
import { uploadFileInputElements, uploadMultiFileElement } from '../../../src/api-utils/file-upload';

const nodeCrypto = require('crypto');

Object.defineProperty(window, 'crypto', {
  configurable: true,
  value: { getRandomValues: (arr) => nodeCrypto.randomFillSync(arr) },
});

const clientConfig = { vaultURL: 'https://vault.url', vaultID: 'vault123', authToken: 'token123' };
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

let postMessage;
beforeEach(() => {
  postMessage = jest.fn();
  const payload = { record: { rows: [] }, metaData: { clientDomain: 'http://localhost.com', clientJSON: { config: { options: {} } } }, containerId: 'group' };
  jest.spyOn(global, 'window', 'get').mockReturnValue({
    name: 'FRAME_ELEMENT:group:123:ERROR:',
    location: { href: `http://localhost/?${btoa(JSON.stringify(payload))}` },
    parent: { postMessage },
    addEventListener: jest.fn(),
  });
});

afterEach(() => {
  jest.clearAllMocks();
});

const fileElement = { fieldType: 'FILE_INPUT', iFrameName: 'el-file' };
const multiElement = { fieldType: 'MULTI_FILE_INPUT', iFrameName: 'el-multi' };
const cardElement = { fieldType: 'CARD_NUMBER', iFrameName: 'el-card' };

// The frame base also posts its own messages (e.g. height) to the parent, so
// pick out the reply by its message type.
const replyData = (type) => postMessage.mock.calls.find(([message]) => message.type === type)?.[0].data;
const FILE_REPLY = `${ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_FILE_CALL_RESPONSE}c1`;
const MULTI_REPLY = `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES_RESPONSE}:el-multi`;

const makeInstance = () => {
  const instance = new FrameElementInit();
  instance.containerId = 'c1';
  instance.clientMetaData = { clientDomain: 'http://localhost.com' };
  instance.iframeFormList = [fileElement, cardElement, multiElement];
  return instance;
};

describe('handleFileUploadRequest', () => {
  const uploadEvent = (data = { type: 'FILE_UPLOAD' }) => ({
    data: { data, clientConfig, errorMessages: { 400: 'custom' } },
  });

  test('ignores a non FILE_UPLOAD request', () => {
    makeInstance().handleFileUploadRequest(uploadEvent({ type: 'COLLECT' }));
    expect(uploadFileInputElements).not.toHaveBeenCalled();
  });

  test('uploads the FILE_INPUT elements and posts the response', async () => {
    const response = { fileUploadResponse: [{ skyflowId: 'id-1' }] };
    uploadFileInputElements.mockResolvedValue({ success: true, response });
    makeInstance().handleFileUploadRequest(uploadEvent());
    await flush();

    const [elements, client, authToken] = uploadFileInputElements.mock.calls[0];
    expect(elements).toEqual([fileElement]);
    expect(client.config).toEqual(clientConfig);
    expect(client.errorMessagesList).toEqual({ 400: 'custom' });
    expect(authToken).toBe('token123');
    expect(postMessage).toHaveBeenCalledWith({
      type: `${ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_FILE_CALL_RESPONSE}c1`,
      data: response,
    }, 'http://localhost.com');
  });

  test('posts a partial result as is', async () => {
    const response = { errorResponse: [{ error: { message: 'denied' } }] };
    uploadFileInputElements.mockResolvedValue({ success: false, response });
    makeInstance().handleFileUploadRequest(uploadEvent());
    await flush();
    expect(replyData(FILE_REPLY)).toEqual(response);
  });

  test('posts { error } as a plain flowDB error when the upload cannot start', async () => {
    uploadFileInputElements.mockRejectedValue({ error: { code: 400, description: 'none' } });
    makeInstance().handleFileUploadRequest(uploadEvent());
    await flush();
    expect(replyData(FILE_REPLY)).toEqual({ error: { httpCode: 400, message: 'none' } });
  });
});

describe('handleMultiFileMessages', () => {
  const multiEvent = (iFrameName, options) => ({
    data: {
      name: `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES}:${iFrameName}`,
      clientConfig,
      options,
    },
  });

  test('ignores messages not addressed to a MULTI_FILE_INPUT element', () => {
    const instance = makeInstance();
    instance.handleMultiFileMessages(multiEvent('el-file'));
    instance.handleMultiFileMessages({ data: { name: 'OTHER' } });
    expect(uploadMultiFileElement).not.toHaveBeenCalled();
  });

  test('uploads the addressed element with its metaData and posts the response', async () => {
    const response = { fileUploadResponse: [{ skyflowId: 'id-1', httpCode: 200 }] };
    uploadMultiFileElement.mockResolvedValue(response);
    makeInstance().handleMultiFileMessages(multiEvent('el-multi', { owner: 'u1' }));
    await flush();

    const [element, client, authToken, metaData] = uploadMultiFileElement.mock.calls[0];
    expect(element).toBe(multiElement);
    expect(client.config).toEqual(clientConfig);
    expect(authToken).toBe('token123');
    expect(metaData).toEqual({ owner: 'u1' });
    expect(postMessage).toHaveBeenCalledWith({
      type: `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES_RESPONSE}:el-multi`,
      data: response,
    }, 'http://localhost.com');
  });

  test('posts a rejected { errorResponse } or { error } as is', async () => {
    const rejected = { errorResponse: [{ error: { httpCode: 400, message: 'No file selected' } }] };
    uploadMultiFileElement.mockRejectedValue(rejected);
    makeInstance().handleMultiFileMessages(multiEvent('el-multi'));
    await flush();
    expect(replyData(MULTI_REPLY)).toEqual(rejected);
  });

  test('posts a rejected { error } as is', async () => {
    const rejected = { error: { httpCode: 403, message: 'denied' } };
    uploadMultiFileElement.mockRejectedValue(rejected);
    makeInstance().handleMultiFileMessages(multiEvent('el-multi'));
    await flush();
    expect(replyData(MULTI_REPLY)).toEqual(rejected);
  });

  test('wraps a rejected value of no known shape as { error }', async () => {
    uploadMultiFileElement.mockRejectedValue('boom');
    makeInstance().handleMultiFileMessages(multiEvent('el-multi'));
    await flush();
    expect(replyData(MULTI_REPLY)).toEqual({ error: { message: 'boom' } });
  });

  test('posts { error } when the upload rejects', async () => {
    uploadMultiFileElement.mockRejectedValue(new Error('boom'));
    makeInstance().handleMultiFileMessages(multiEvent('el-multi'));
    await flush();
    expect(replyData(MULTI_REPLY)).toEqual({ error: { message: 'boom' } });
  });
});
