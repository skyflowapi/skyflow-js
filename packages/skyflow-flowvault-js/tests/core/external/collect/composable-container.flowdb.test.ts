/*
  Copyright (c) 2025 Skyflow, Inc.
*/
// flowDB composable collect container tests. The shared collect()/mount()/create()
// mechanics are covered by the @core suite (skyflow-js tests/core); here we assert
// the flowDB divergence: create() accepts the client-facing tableName, a full API
// failure is wrapped as SkyflowFlowDBError, and the factory returns the container.
import {
  ELEMENT_EVENTS_TO_IFRAME,
  BaseElementType, FileElementType,
} from '@core/constants';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import SkyflowError from '@core/errors';
import logs from '@core/utils/logs';
import EventEmitter from '@core/event-emitter';
import CollectElement from '@core/external/collect/collect-element';
import properties from '@core/properties';
import {
  LogLevel,
  Env,
  ValidationRuleType,
  CollectElementInput,
  Context,
  ICollectOptions,
} from '../../../../src/utils/common';
import { CollectResponse } from '../../../../src/internal/internal-types';
import ComposableContainer from '../../../../src/external/collect/compose-collect-container';
import ComposableElement from '../../../../src/external/collect/compose-collect-element';
import SkyflowFlowDBError from '../../../../src/libs/skyflow-flowdb-error';
import { ContainerType } from '../../../../src/skyflow';
import { Metadata } from '../../../../src/internal/internal-types';

global.ResizeObserver = jest.fn(() => ({
  observe: jest.fn(),
  disconnect: jest.fn(),
  unobserve: jest.fn(),
}));

const bus = require('framebus');

jest.mock('@core/iframe-libs/iframer', () => {
  const actualModule = jest.requireActual('@core/iframe-libs/iframer');
  const mockedModule = { ...actualModule };
  mockedModule.__esModule = true;
  mockedModule.getIframeSrc = jest.fn(() => 'https://google.com');
  return mockedModule;
});

const getBearerToken = jest.fn().mockImplementation(() => Promise.resolve('token'));

const mockUuid = '1234';
jest.mock('@core/libs/uuid', () => ({
  __esModule: true,
  default: jest.fn(() => mockUuid),
}));

const mockUnmount = jest.fn();
const updateMock = jest.fn();
jest.mock('@core/external/collect/collect-element');

(CollectElement as unknown as jest.Mock).mockImplementation(
  (_, tempElements) => {
    tempElements.rows[0].elements.forEach((element) => {
      element.isMounted = true;
    });
    return {
      isMounted: () => true,
      mount: jest.fn(),
      isValidElement: () => true,
      unmount: mockUnmount,
      updateElement: updateMock,
    };
  },
);

jest.mock('@core/event-emitter');
const emitMock = jest.fn();

let emitterSpy: Function;
(EventEmitter as unknown as jest.Mock).mockImplementation(() => ({
  on: jest.fn().mockImplementation((name, cb) => {
    emitterSpy = cb;
  }),
  _emit: emitMock,
}));

const metaData: Metadata = {
  uuid: '123',
  sdkVersion: '',
  sessionId: '1234',
  clientDomain: 'http://abc.com',
  containerType: ContainerType.COMPOSABLE,
  clientJSON: {
    config: {
      vaultID: 'vault123',
      vaultURL: 'https://sb.vault.dev',
      getBearerToken,
    },
    metaData: {
      uuid: '123',
      clientDomain: 'http://abc.com',
    },
  },
  getSkyflowBearerToken: getBearerToken,
  skyflowContainer: {
    isControllerFrameReady: true,
  } as any,
};

const collectStylesOptions = {
  inputStyles: {
    cardIcon: {
      position: 'absolute',
      left: '8px',
      top: 'calc(50% - 10px)',
    },
  },
};

// flowDB input uses the client-facing `tableName` key (remapped to `table`).
const cvvElementInput: CollectElementInput = {
  tableName: 'pii_fields',
  column: 'primary_card.cvv',
  placeholder: 'cvv',
  label: 'cvv',
  type: BaseElementType.CVV,
  validations: [
    {
      type: ValidationRuleType.LENGTH_MATCH_RULE,
      params: { min: 2, max: 4, error: 'Error' },
    },
  ],
  ...collectStylesOptions,
} as any;

const cardNumberElement: CollectElementInput = {
  tableName: 'pii_fields',
  column: 'primary_card.card_number',
  type: BaseElementType.CARD_NUMBER,
  ...collectStylesOptions,
} as any;

const context: Context = { logLevel: LogLevel.ERROR, env: Env.PROD };

const collectResponse: CollectResponse = {
  records: [
    {
      table: 'table',
      fields: {
        primary_card: {
          card_number: 'token2',
          cvv: 'token3',
        },
      },
    },
  ],
} as any;

describe('flowDB composable collect container', () => {
  let emitSpy: jest.SpyInstance;
  let targetSpy: jest.SpyInstance;
  const on = jest.fn();

  beforeEach(() => {
    emitSpy = jest.spyOn(bus, 'emit');
    targetSpy = jest.spyOn(bus, 'target');
    jest.spyOn(bus, 'on');
    targetSpy.mockReturnValue({ on, off: jest.fn(), emit: emitSpy });
  });

  it('constructs a ComposableContainer', () => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    expect(container).toBeInstanceOf(ComposableContainer);
  });

  // The controller-frame emit (frame-element-init) no longer passes a reply
  // callback, so the ready listener must not assume `callback` is a function —
  // otherwise it throws "callback is not a function" on init.
  it('registerReadyListener: tolerates a controller emit with no reply callback', () => {
    const onSpy = jest.spyOn(bus, 'on');
    // uuid is mocked to a constant, so all test containers share the event name;
    // clear so mock.calls only holds this container's registrations.
    onSpy.mockClear();
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    const readyEvent = `COMPOSABLE_CONTAINER${(container as any).containerId}`;
    const readyCall = onSpy.mock.calls.find(([event]) => event === readyEvent);
    expect(readyCall).toBeDefined();
    const readyHandler = readyCall![1];
    // 3rd arg (reply callback) omitted by the emitter -> callback is undefined
    expect(() => readyHandler({}, undefined)).not.toThrow();
    expect((container as any).isComposableFrameReady).toBe(true);
  });

  // The composable collect base keeps the default "Creating Collect container" log
  // (only composable reveal overrides it).
  it('getCreateContainerLog returns the collect message', () => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    expect((container as any).getCreateContainerLog()).toBe(logs.infoLogs.CREATE_COLLECT_CONTAINER);
  });

  it('create() returns a ComposableElement for a flowDB (tableName) input', () => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    const element = container.create(cvvElementInput);
    expect(element).toBeInstanceOf(ComposableElement);
  });

  // File elements upload through FlowDB signed URLs, so create() accepts them.
  it('create() accepts FILE_INPUT / MULTI_FILE_INPUT element types', () => {
    const container = new ComposableContainer(metaData, context, { layout: [2] });
    expect(container.create({
      tableName: 'cards', column: 'file', type: FileElementType.FILE_INPUT,
    } as any)).toBeInstanceOf(ComposableElement);
    expect(container.create({
      tableName: 'cards', column: 'files', type: FileElementType.MULTI_FILE_INPUT,
    } as any, { allowedFileType: ['.pdf'], maxFileCount: 2 } as any)).toBeInstanceOf(ComposableElement);
  });

  it('buildCreateElementFields: maps tableName to table and allowedFileType to accept', () => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    const fields = (container as any).buildCreateElementFields(
      { tableName: 'cards', column: 'file', type: FileElementType.FILE_INPUT },
      { allowedFileType: ['.pdf'] },
    );
    expect(fields).toEqual({ table: 'cards', accept: ['.pdf'] });
  });

  // The documented identity key is `tableName`; a client-supplied `table` is
  // rejected so the composable path matches the collect path (previously `table`
  // silently broke here because of the spread order).
  it('create() rejects a client-supplied `table` key', () => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    expect(() => container.create({
      table: 'cards', column: 'cvv', type: BaseElementType.CVV,
    } as any)).toThrow(SkyflowError);
  });

  it('collect() rejects a @core SkyflowError when no elements are added', (done) => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    container.collect().catch((err) => {
      expect(err).toBeInstanceOf(SkyflowError);
      expect(err.error.code).toBe(SKYFLOW_ERROR_CODE.NO_ELEMENTS_IN_COMPOSABLE.code);
      done();
    });
  });

  it('collect() rejects COMPOSABLE_CONTAINER_NOT_MOUNTED before mount', (done) => {
    const container = new ComposableContainer(metaData, context, {
      layout: [2], styles: { base: { width: '100px' } },
    });
    container.create(cvvElementInput);
    container.create(cardNumberElement);
    container.collect().catch((err) => {
      expect(err.error.code).toBe(SKYFLOW_ERROR_CODE.COMPOSABLE_CONTAINER_NOT_MOUNTED.code);
      done();
    });
  });

  it('collect() resolves the unified { records } response on success', async () => {
    const div = document.createElement('div');
    div.id = 'composable';
    document.body.append(div);
    const container = new ComposableContainer(metaData, context, {
      layout: [2], styles: { base: { width: '100px' } },
    });
    container.create(cvvElementInput);
    container.create(cardNumberElement);
    container.mount('#composable');

    const options: ICollectOptions = { tokens: true } as any;
    const success = container.collect(options);
    window.dispatchEvent(new MessageEvent('message', {
      origin: properties.IFRAME_SECURE_ORIGIN,
      data: {
        type: ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_CALL_RESPONSE + '1234',
        data: { ...collectResponse },
      },
    }));
    await expect(success).resolves.toEqual(collectResponse);
  });

  it('collect() wraps a full API failure as SkyflowFlowDBError', async () => {
    const div = document.createElement('div');
    div.id = 'composable';
    document.body.append(div);
    const container = new ComposableContainer(metaData, context, {
      layout: [2], styles: { base: { width: '100px' } },
    });
    container.create(cvvElementInput);
    container.create(cardNumberElement);
    container.mount('#composable');

    const failure = container.collect({ tokens: true } as any);
    window.dispatchEvent(new MessageEvent('message', {
      origin: properties.IFRAME_SECURE_ORIGIN,
      data: {
        type: ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_CALL_RESPONSE + '1234',
        data: { error: { http_code: 500, message: 'boom' } },
      },
    }));
    await expect(failure).rejects.toBeInstanceOf(SkyflowFlowDBError);
  });

  describe('uploadFiles()', () => {
    const fileElementInput = {
      tableName: 'users', column: 'kyc', type: FileElementType.FILE_INPUT,
    } as any;
    const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
    const mountContainer = () => {
      const div = document.createElement('div');
      div.id = 'composable';
      document.body.append(div);
      const container = new ComposableContainer(metaData, context, { layout: [1] });
      container.create(fileElementInput);
      container.mount('#composable');
      return container;
    };
    // The frame echoes the uploadId (uuid is mocked to '1234').
    const respond = (data: any, origin = properties.IFRAME_SECURE_ORIGIN, uploadId = mockUuid) => {
      window.dispatchEvent(new MessageEvent('message', {
        origin,
        data: { type: ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_FILE_CALL_RESPONSE + '1234', uploadId, data },
      }));
    };

    it('ignores a reply meant for another upload', async () => {
      const container = mountContainer();
      const result = container.uploadFiles();
      await flush();
      respond({ errorResponse: [{ error: { message: 'other upload' } }] }, properties.IFRAME_SECURE_ORIGIN, 'other-id');
      const response = { fileUploadResponse: [{ skyflowId: 'id-1' }] };
      respond(response);
      await expect(result).resolves.toEqual(response);
    });

    it('rejects NO_ELEMENTS_IN_COMPOSABLE when no elements are added', async () => {
      const container = new ComposableContainer(metaData, context, { layout: [1] });
      const err: any = await container.uploadFiles().catch((e) => e);
      expect(err).toBeInstanceOf(SkyflowError);
      expect(err.error.code).toBe(SKYFLOW_ERROR_CODE.NO_ELEMENTS_IN_COMPOSABLE.code);
    });

    it('rejects COMPOSABLE_CONTAINER_NOT_MOUNTED before mount', async () => {
      const container = new ComposableContainer(metaData, context, { layout: [1] });
      container.create(fileElementInput);
      const err: any = await container.uploadFiles().catch((e) => e);
      expect(err.error.code).toBe(SKYFLOW_ERROR_CODE.COMPOSABLE_CONTAINER_NOT_MOUNTED.code);
    });

    it('rejects ELEMENTS_NOT_MOUNTED while the iframe is not ready, as collect() does', async () => {
      const container = mountContainer();
      (container as any).tempElements.rows[0].elements[0].isMounted = false;
      const err: any = await container.uploadFiles().catch((e) => e);
      expect(err.error.code).toBe(SKYFLOW_ERROR_CODE.ELEMENTS_NOT_MOUNTED.code);
    });

    it('resolves { fileUploadResponse } when every file landed', async () => {
      const container = mountContainer();
      const result = container.uploadFiles();
      await flush();
      const response = { fileUploadResponse: [{ skyflowId: 'id-1' }] };
      respond(response);
      await expect(result).resolves.toEqual(response);
    });

    it('ignores messages from other origins', async () => {
      const container = mountContainer();
      const result = container.uploadFiles();
      await flush();
      respond({ errorResponse: [{ error: { message: 'spoofed' } }] }, 'https://evil.example');
      const response = { fileUploadResponse: [{ skyflowId: 'id-1' }] };
      respond(response);
      await expect(result).resolves.toEqual(response);
    });

    it('rejects a partial result as is ({ fileUploadResponse, errorResponse })', async () => {
      const container = mountContainer();
      const result = container.uploadFiles();
      await flush();
      const response = {
        fileUploadResponse: [{ skyflowId: 'id-1' }],
        errorResponse: [{ error: { httpCode: 403, message: 'denied' } }],
      };
      respond(response);
      await expect(result).rejects.toEqual(response);
    });

    it('wraps an { error } response as SkyflowFlowDBError', async () => {
      const container = mountContainer();
      const result = container.uploadFiles();
      await flush();
      respond({ error: { httpCode: 400, message: 'No file element found' } });
      await expect(result).rejects.toBeInstanceOf(SkyflowFlowDBError);
    });

    it('rejects when the bearer token cannot be resolved', async () => {
      const container = mountContainer();
      getBearerToken.mockImplementationOnce(() => Promise.reject(new Error('no token')));
      await expect(container.uploadFiles()).rejects.toBeInstanceOf(SkyflowFlowDBError);
    });

    const requestsNamed = (spy: jest.SpyInstance, name: string) => spy.mock.calls
      .filter(([eventName]) => eventName === name).map(([, payload]) => payload);
    const CALL_REQUESTS = `${ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_CALL_REQUESTS}1234`;

    it('sends the upload options and feeds onProgress from progress messages', async () => {
      const container = mountContainer();
      const emitEventSpy = jest.spyOn(container as any, 'emitEvent');
      const onProgress = jest.fn();
      const result = container.uploadFiles({ timeoutMs: 1000, onProgress });
      await flush();
      expect(requestsNamed(emitEventSpy, CALL_REQUESTS)[0].data.uploadOptions).toEqual({
        uploadId: mockUuid, timeoutMs: 1000, reportProgress: true,
      });
      window.dispatchEvent(new MessageEvent('message', {
        origin: properties.IFRAME_SECURE_ORIGIN,
        data: {
          type: 'FLOWVAULT_FILE_UPLOAD_PROGRESS', uploadId: mockUuid, bytesUploaded: 1, totalBytes: 2,
        },
      }));
      expect(onProgress).toHaveBeenCalledWith(1, 2);
      respond({ fileUploadResponse: [] });
      await result;
    });

    it('rejects invalid upload options', async () => {
      const container = mountContainer();
      await expect(container.uploadFiles({ timeoutMs: 'soon' } as any)).rejects.toBeInstanceOf(SkyflowError);
    });

    it('cancelFileUploads() sends a cancel naming the running upload, and nothing when idle', async () => {
      const container = mountContainer();
      const emitEventSpy = jest.spyOn(container as any, 'emitEvent');
      container.cancelFileUploads();
      expect(requestsNamed(emitEventSpy, CALL_REQUESTS)).toHaveLength(0);
      const result = container.uploadFiles();
      await flush();
      container.cancelFileUploads();
      expect(requestsNamed(emitEventSpy, CALL_REQUESTS)[1]).toEqual(expect.objectContaining({
        data: { type: 'FLOWVAULT_FILE_UPLOAD_CANCEL', uploadIds: [mockUuid] },
      }));
      respond({ fileUploadResponse: [] });
      await result;
    });
  });

  describe('registerElementListeners (uploadMultipleFiles)', () => {
    it('forwards an element upload request to the frame with the bearer token', async () => {
      const div = document.createElement('div');
      div.id = 'composable';
      document.body.append(div);
      const container = new ComposableContainer(metaData, context, { layout: [1] });
      container.create({
        tableName: 'users', column: 'docs', type: FileElementType.MULTI_FILE_INPUT,
      } as any);
      const emitEventSpy = jest.spyOn(container as any, 'emitEvent');
      container.mount('#composable');
      // emitterSpy holds the last listener registered on the mocked EventEmitter,
      // which is the MULTIPLE_UPLOAD_FILES listener for the only element.
      emitterSpy({ options: { owner: 'u1' } }, jest.fn());
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      const call = emitEventSpy.mock.calls.find(
        ([name]) => String(name).startsWith(`${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES}:`),
      );
      expect(call).toBeDefined();
      expect(call![1]).toEqual(expect.objectContaining({
        clientConfig: { vaultURL: 'https://sb.vault.dev', vaultID: 'vault123', authToken: 'token' },
        options: { owner: 'u1' },
      }));
    });

    it('carries the element\'s upload options and rejects invalid ones', async () => {
      const div = document.createElement('div');
      div.id = 'composable';
      document.body.append(div);
      const container = new ComposableContainer(metaData, context, { layout: [1] });
      container.create({
        tableName: 'users', column: 'docs', type: FileElementType.MULTI_FILE_INPUT,
      } as any);
      const emitEventSpy = jest.spyOn(container as any, 'emitEvent');
      container.mount('#composable');
      emitterSpy({
        options: {}, requestId: 'req-7', uploadOptions: { timeoutMs: 700, onProgress: () => {} },
      }, jest.fn());
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      const call = emitEventSpy.mock.calls.find(
        ([name]) => String(name).startsWith(`${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES}:`),
      );
      expect(call![1].uploadOptions).toEqual({ uploadId: mockUuid, timeoutMs: 700, reportProgress: true });
      expect(call![1].requestId).toBe('req-7');

      const callback = jest.fn();
      emitterSpy({ uploadOptions: { timeoutMs: -5 } }, callback);
      // The SkyflowError itself, so the element rejects with it.
      expect(callback).toHaveBeenCalledWith(expect.any(SkyflowError));
    });

    it('calls back { error } when the bearer token cannot be resolved', async () => {
      const div = document.createElement('div');
      div.id = 'composable';
      document.body.append(div);
      const container = new ComposableContainer(metaData, context, { layout: [1] });
      container.create({
        tableName: 'users', column: 'docs', type: FileElementType.MULTI_FILE_INPUT,
      } as any);
      container.mount('#composable');
      getBearerToken.mockImplementationOnce(() => Promise.reject(new Error('no token')));
      const callback = jest.fn();
      emitterSpy({}, callback);
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(callback).toHaveBeenCalledWith(expect.any(SkyflowFlowDBError));
    });
  });

  it('unmount() delegates to the mounted container element', () => {
    const div = document.createElement('div');
    div.id = 'composable';
    document.body.append(div);
    const container = new ComposableContainer(metaData, context, { layout: [2] });
    container.create(cvvElementInput);
    container.create(cardNumberElement);
    container.mount('#composable');
    container.unmount();
    expect(mockUnmount).toBeCalled();
  });

  // validateCollectOptions is the seam that previously delegated to @core's
  // privacyDB-shaped validators. These assert the container now validates against
  // the flowDB shapes (and forces tokens on) — proving the B1/B2 wiring, not just
  // the standalone validators.
  describe('validateCollectOptions (flowDB shapes)', () => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    const validate = (options: any) => (container as any).validateCollectOptions(options);

    it('B1: accepts a flowDB upsert ({ tableName, uniqueColumns }) and forces tokens on', () => {
      const options = { upsert: [{ tableName: 'cards', uniqueColumns: ['card_number'] }] };
      expect(() => validate(options)).not.toThrow();
      expect(validate(options)).toEqual({ ...options, tokens: true });
    });

    it('B2: accepts a flowDB additionalFields ({ tableName, data })', () => {
      const options = { additionalFields: { records: [{ tableName: 'cards', data: { cvv: '123' } }] } };
      expect(() => validate(options)).not.toThrow();
      expect(validate(options).tokens).toBe(true);
    });

    it('rejects the privacyDB upsert shape ({ table, column })', () => {
      expect(() => validate({ upsert: [{ table: 'cards', column: 'card_number' }] }))
        .toThrow(SkyflowError);
    });

    it('rejects the privacyDB additionalFields shape ({ table, fields })', () => {
      expect(() => validate({ additionalFields: { records: [{ table: 'cards', fields: { cvv: '1' } }] } }))
        .toThrow(SkyflowError);
    });
  });

  // wrapCollectError maps a truthy error to SkyflowFlowDBError; a falsy error
  // (the deferred/no-error path) passes through unchanged.
  describe('wrapCollectError', () => {
    const container = new ComposableContainer(metaData, context, { layout: [1] });
    const wrap = (err: any) => (container as any).wrapCollectError(err);

    it('wraps a truthy error as SkyflowFlowDBError', () => {
      expect(wrap({ http_code: 500, message: 'boom' })).toBeInstanceOf(SkyflowFlowDBError);
    });

    it('passes a falsy error through unchanged', () => {
      expect(wrap(null)).toBeNull();
      expect(wrap(undefined)).toBeUndefined();
    });
  });
});
