/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// The shared composable element's uploadMultipleFiles() and update(): replies
// are matched to their call, the reply listener is removed once the call
// settles, and flowvault's adapter wraps errors and checks update() options.
import properties from '@core/properties';
import { ELEMENT_EVENTS_TO_IFRAME, FileElementType } from '@core/constants';
import SkyflowError from '@core/errors';
import ComposableElement from '@core/external/collect/composable-collect-element';
import collectVariant from '../../../../src/external/collect/collect-variant';
import SkyflowFlowDBError from '../../../../src/libs/skyflow-flowdb-error';


const RESPONSE = `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES_RESPONSE}:docs`;
const reply = (data: any, requestId?: string) => window.dispatchEvent(new MessageEvent('message', {
  origin: properties.IFRAME_SECURE_ORIGIN,
  data: { type: RESPONSE, ...(requestId !== undefined ? { requestId } : {}), data },
}));

const makeElement = (adapter?: any, type = FileElementType.MULTI_FILE_INPUT) => {
  const emitter = { on: jest.fn(), _emit: jest.fn() };
  const element = new ComposableElement('docs', emitter, 'frame', { type }, adapter);
  // The requestId of the most recent call.
  const lastId = () => emitter._emit.mock.calls[emitter._emit.mock.calls.length - 1][1].requestId;
  return { element, emitter, lastId };
};

afterEach(() => jest.restoreAllMocks());

describe('uploadMultipleFiles()', () => {
  test('sends a requestId and settles only on the reply that echoes it', async () => {
    const { element, lastId } = makeElement(collectVariant);
    const first = element.uploadMultipleFiles({ owner: 'a' });
    const firstId = lastId();
    const second = element.uploadMultipleFiles({ owner: 'b' });
    const secondId = lastId();
    expect(firstId).not.toBe(secondId);
    reply({ fileUploadResponse: [{ skyflowId: 'two' }] }, secondId);
    reply({ fileUploadResponse: [{ skyflowId: 'one' }] }, firstId);
    await expect(first).resolves.toEqual({ fileUploadResponse: [{ skyflowId: 'one' }] });
    await expect(second).resolves.toEqual({ fileUploadResponse: [{ skyflowId: 'two' }] });
  });

  test('accepts a reply without a requestId, as skyflow-js sends', async () => {
    const { element } = makeElement();
    const pending = element.uploadMultipleFiles();
    reply({ fileUploadResponse: [] });
    await expect(pending).resolves.toEqual({ fileUploadResponse: [] });
  });

  test('removes its listener once settled', async () => {
    const remove = jest.spyOn(window, 'removeEventListener');
    const { element, lastId } = makeElement();
    const pending = element.uploadMultipleFiles();
    reply({ fileUploadResponse: [] }, lastId());
    await pending;
    expect(remove).toHaveBeenCalledWith('message', expect.any(Function));
  });

  test('removes its listener when the container calls back an error', async () => {
    const remove = jest.spyOn(window, 'removeEventListener');
    const { element, emitter } = makeElement();
    emitter._emit.mockImplementation((_name, _payload, callback) => callback({ error: { message: 'x' } }));
    await expect(element.uploadMultipleFiles()).rejects.toEqual({ error: { message: 'x' } });
    expect(remove).toHaveBeenCalledWith('message', expect.any(Function));
  });

  test('with flowvault\'s adapter, an { error } reply rejects as SkyflowFlowDBError', async () => {
    const { element, lastId } = makeElement(collectVariant);
    const pending = element.uploadMultipleFiles();
    reply({ error: { httpCode: 500, message: 'boom' } }, lastId());
    const err: any = await pending.catch((e) => e);
    expect(err).toBeInstanceOf(SkyflowFlowDBError);
    expect(err.httpCode).toBe(500);
  });

  test('without an adapter (skyflow-js), an { error } reply rejects as is', async () => {
    const { element, lastId } = makeElement();
    const pending = element.uploadMultipleFiles();
    reply({ error: { message: 'boom' } }, lastId());
    await expect(pending).rejects.toEqual({ error: { message: 'boom' } });
  });

  test('a per-file result rejects as is, with or without the adapter', async () => {
    const { element, lastId } = makeElement(collectVariant);
    const pending = element.uploadMultipleFiles();
    const partial = { errorResponse: [{ error: { message: 'denied' } }] };
    reply(partial, lastId());
    await expect(pending).rejects.toEqual(partial);
  });
});

describe('update() with flowvault\'s adapter', () => {
  test('rejects fileName on a multi-file element, as create() does', () => {
    const { element } = makeElement(collectVariant);
    expect(() => element.update({ fileName: 'a.pdf' } as any)).toThrow(SkyflowError);
  });

  test('accepts fileName and stripImageMetadata on a single-file element', () => {
    const { element } = makeElement(collectVariant, FileElementType.FILE_INPUT);
    expect(() => element.update({ fileName: 'a.pdf', stripImageMetadata: true } as any)).not.toThrow();
  });

  test('rejects an invalid stripImageMetadata', () => {
    const { element } = makeElement(collectVariant, FileElementType.FILE_INPUT);
    expect(() => element.update({ stripImageMetadata: 'yes' } as any)).toThrow(SkyflowError);
  });

  test('checks nothing without an adapter (skyflow-js)', () => {
    const { element } = makeElement(undefined, FileElementType.MULTI_FILE_INPUT);
    expect(() => element.update({ fileName: 'a.pdf' } as any)).not.toThrow();
  });
});
