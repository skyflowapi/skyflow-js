/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// flowDB skyflow-frame controller: COLLECT-container file upload
// (handleExtraCollectRequest with COLLECT_TYPES.FILE_UPLOAD). The upload itself
// is covered by tests/api-utils/file-upload; here it is mocked so the test checks
// which form elements are picked and how the result is called back.
import bus from 'framebus';

jest.mock('../../../src/api-utils/file-upload', () => ({
  __esModule: true,
  ...jest.requireActual('../../../src/api-utils/file-upload'),
  uploadFileInputElements: jest.fn(),
}));

jest.mock('@core/utils/bus-events', () => ({
  ...jest.requireActual('@core/utils/bus-events'),
  getAccessToken: jest.fn(() => Promise.resolve('access-token')),
}));

import * as busEvents from '@core/utils/bus-events';
import SkyflowFrameController from '../../../src/internal/skyflow-frame/skyflow-frame-controller';
import { FileUploadSession, uploadFileInputElements } from '../../../src/api-utils/file-upload';

const nodeCrypto = require('crypto');

Object.defineProperty(window, 'crypto', {
  configurable: true,
  value: { getRandomValues: (arr: any) => nodeCrypto.randomFillSync(arr) },
});

const flowDBClient = {
  config: { vaultID: 'vault123', vaultURL: 'https://vault.test.com' },
  toJSON: () => ({ metaData: { uuid: 'client-uuid' } }),
};

const makeController = (): any => {
  const controller: any = SkyflowFrameController.init('client-1');
  controller.client = flowDBClient;
  controller.context = { logLevel: 'ERROR' };
  controller.clientDomain = 'http://localhost';
  return controller;
};

// Registers a same-origin element frame the controller can reach through
// window.parent.frames, holding a form element of the given type.
const frameNames: string[] = [];
const addElementFrame = (elementId: string, containerId: string, fieldType: string) => {
  const formElement = { fieldType, state: { name: elementId } };
  const frameName = `${elementId}:${containerId}:ERROR:${btoa('http://localhost')}`;
  (window as any)[frameName] = {
    document: {
      getElementById: (id: string) => (id === elementId ? { iFrameFormElement: formElement } : null),
    },
  };
  frameNames.push(frameName);
  return formElement;
};

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('flowDB SkyflowFrameController — file upload', () => {
  beforeEach(() => {
    window.name = 'controller:frameId:Y2xpZW50RG9tYWlu:true';
    jest.spyOn(bus, 'target').mockReturnValue({ on: jest.fn(), emit: jest.fn() } as any);
    jest.spyOn(bus, 'on').mockReturnValue(bus as any);
    (busEvents.getAccessToken as jest.Mock).mockImplementation(() => Promise.resolve('access-token'));
  });

  afterEach(() => {
    frameNames.splice(0).forEach((name) => { delete (window as any)[name]; });
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it('ignores requests that are not FILE_UPLOAD', () => {
    const callback = jest.fn();
    makeController().handleExtraCollectRequest({ type: 'COLLECT' }, callback);
    expect(uploadFileInputElements).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
  });

  it('uploads only the FILE_INPUT elements of the container and calls back the response', async () => {
    const fileElement = addElementFrame('el-file', 'c1', 'FILE_INPUT');
    addElementFrame('el-card', 'c1', 'CARD_NUMBER');
    const response = { fileUploadResponse: [{ skyflowId: 'id-1' }] };
    (uploadFileInputElements as jest.Mock).mockResolvedValue({ success: true, response });
    const callback = jest.fn();

    makeController().handleExtraCollectRequest({
      type: 'FILE_UPLOAD', elementIds: ['el-file', 'el-card', 'el-missing'], containerId: 'c1',
    }, callback);
    await flush();

    expect(busEvents.getAccessToken).toHaveBeenCalledWith('client-uuid');
    expect(uploadFileInputElements).toHaveBeenCalledWith(
      [fileElement], flowDBClient, 'access-token', expect.any(FileUploadSession),
    );
    expect(callback).toHaveBeenCalledWith(response);
  });

  it('calls back a partial result under { error }', async () => {
    const response = {
      fileUploadResponse: [{ skyflowId: 'id-1' }],
      errorResponse: [{ error: { message: 'denied' } }],
    };
    (uploadFileInputElements as jest.Mock).mockResolvedValue({ success: false, response });
    const callback = jest.fn();
    makeController().handleExtraCollectRequest({ type: 'FILE_UPLOAD', containerId: 'c1' }, callback);
    await flush();
    expect(callback).toHaveBeenCalledWith({ error: response });
  });

  it('calls back { error } in the flowDB shape when the upload cannot start', async () => {
    (uploadFileInputElements as jest.Mock).mockRejectedValue({
      error: { code: 400, description: 'No FILE_INPUT element found in the container.' },
    });
    const callback = jest.fn();
    makeController().handleExtraCollectRequest({ type: 'FILE_UPLOAD', containerId: 'c1' }, callback);
    await flush();
    expect(callback).toHaveBeenCalledWith({
      error: { httpCode: 400, message: 'No FILE_INPUT element found in the container.' },
    });
  });

  it('gives the upload a session with the timeout and posts its progress', async () => {
    (uploadFileInputElements as jest.Mock).mockImplementation(
      async (_elements, _client, _token, session: FileUploadSession) => {
        session.setTotalBytes(10);
        session.addUploadedBytes(4);
        return { success: true, response: { fileUploadResponse: [] } };
      },
    );
    const postMessage = jest.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    makeController().handleExtraCollectRequest({
      type: 'FILE_UPLOAD',
      containerId: 'c1',
      uploadOptions: { uploadId: 'up-1', timeoutMs: 5000, reportProgress: true },
    }, jest.fn());
    await flush();
    const session = (uploadFileInputElements as jest.Mock).mock.calls[0][3];
    expect(session.timeoutMs).toBe(5000);
    expect(postMessage).toHaveBeenCalledWith({
      type: 'FLOWVAULT_FILE_UPLOAD_PROGRESS', uploadId: 'up-1', bytesUploaded: 4, totalBytes: 10,
    }, 'http://localhost');
  });

  it('cancels a running upload by its id', async () => {
    let session: FileUploadSession | undefined;
    (uploadFileInputElements as jest.Mock).mockImplementation(
      (_elements, _client, _token, s: FileUploadSession) => {
        session = s;
        return new Promise(() => {});
      },
    );
    const controller = makeController();
    controller.handleExtraCollectRequest({
      type: 'FILE_UPLOAD', containerId: 'c1', uploadOptions: { uploadId: 'up-2' },
    }, jest.fn());
    await flush();
    const callback = jest.fn();
    controller.handleExtraCollectRequest({ type: 'FLOWVAULT_FILE_UPLOAD_CANCEL', uploadIds: ['up-2'] }, callback);
    expect(session?.isCancelled).toBe(true);
    expect(callback).toHaveBeenCalledWith({});
  });

  it('starts an upload cancelled when its cancel arrived first', async () => {
    (uploadFileInputElements as jest.Mock).mockResolvedValue({ success: true, response: {} });
    const controller = makeController();
    controller.handleExtraCollectRequest({ type: 'FLOWVAULT_FILE_UPLOAD_CANCEL', uploadIds: ['up-3'] }, jest.fn());
    controller.handleExtraCollectRequest({
      type: 'FILE_UPLOAD', containerId: 'c1', uploadOptions: { uploadId: 'up-3' },
    }, jest.fn());
    await flush();
    expect((uploadFileInputElements as jest.Mock).mock.calls[0][3].isCancelled).toBe(true);
  });

  it('calls back { error } when the access token cannot be fetched', async () => {
    (busEvents.getAccessToken as jest.Mock).mockImplementationOnce(
      () => Promise.reject(new Error('token-fail')),
    );
    const callback = jest.fn();
    makeController().handleExtraCollectRequest({ type: 'FILE_UPLOAD', containerId: 'c1' }, callback);
    await flush();
    expect(uploadFileInputElements).not.toHaveBeenCalled();
    expect(callback).toHaveBeenCalledWith({ error: expect.any(Object) });
  });
});
