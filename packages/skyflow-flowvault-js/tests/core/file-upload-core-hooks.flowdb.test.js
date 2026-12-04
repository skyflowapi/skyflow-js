/*
  Copyright (c) 2026 Skyflow, Inc.
*/
// The two opt-in core hooks flowvault's file upload relies on. Their defaults
// keep skyflow-js (released file elements) unchanged.
//   - Client.request({ withRequestId }) resolves { body, requestId }.
//   - FrameElementInit.getFileValidator() sets each element's fileValidator.
import Client from '@core/client';
import CoreFrameElementInit from '@core/internal/frame-element-init';
import { fileValidation as coreFileValidation } from '@core/helpers';
import FrameElementInit from '../../src/internal/frame-element-init';
import { fileValidation as flowvaultFileValidation } from '../../src/utils/helpers';

describe('Client.request withRequestId', () => {
  const mockXHR = () => {
    const xhr = {
      open: jest.fn(),
      send: jest.fn(),
      setRequestHeader: jest.fn(),
      status: 200,
      response: JSON.stringify({ records: [] }),
      getAllResponseHeaders: () => 'content-type: application/json\r\nx-request-id: req-42',
    };
    jest.spyOn(window, 'XMLHttpRequest').mockImplementation(() => xhr);
    return xhr;
  };
  const send = (extra) => {
    const xhr = mockXHR();
    const pending = new Client({}, {}).request({
      requestMethod: 'POST', url: 'https://vault.test', headers: {}, body: '{}', ...extra,
    });
    xhr.onload();
    return pending;
  };

  afterEach(() => jest.restoreAllMocks());

  test('resolves the parsed body by default', async () => {
    await expect(send({})).resolves.toEqual({ records: [] });
  });

  test('sets no timeout by default', () => {
    const xhr = mockXHR();
    new Client({}, {}).request({ requestMethod: 'POST', url: 'https://vault.test', headers: {} });
    expect(xhr.timeout).toBeUndefined();
  });

  test('with a timeout, rejects when the request times out', async () => {
    const xhr = mockXHR();
    const pending = new Client({}, {}).request({
      requestMethod: 'POST', url: 'https://vault.test', headers: {}, timeout: 1200,
    });
    expect(xhr.timeout).toBe(1200);
    xhr.ontimeout();
    await expect(pending).rejects.toMatchObject({ error: { type: 'TIMEOUT' } });
  });

  test('resolves { body, requestId } when asked', async () => {
    await expect(send({ withRequestId: true }))
      .resolves.toEqual({ body: { records: [] }, requestId: 'req-42' });
  });

  const fail = (extra) => {
    const xhr = mockXHR();
    xhr.status = 400;
    const pending = new Client({}, {}).request({
      requestMethod: 'POST', url: 'https://vault.test', headers: {}, ...extra,
    });
    xhr.onload();
    return pending.catch((error) => error);
  };

  test('puts the requestId on a rejected error when asked', async () => {
    const error = await fail({ withRequestId: true });
    expect(error.requestId).toBe('req-42');
    expect(error.error.description).toEqual({ records: [] });
  });

  test('leaves a rejected error unchanged by default (skyflow-js behavior)', async () => {
    const error = await fail({});
    expect(error).not.toHaveProperty('requestId');
  });
});

describe('file validator hook', () => {
  test('the core frame supplies the core rules (skyflow-js behavior)', () => {
    expect(CoreFrameElementInit.prototype.getFileValidator.call({})).toBe(coreFileValidation);
  });

  test('only the flowvault frame allows a custom file name', () => {
    expect(CoreFrameElementInit.prototype.allowsCustomFileName.call({})).toBe(false);
    expect(FrameElementInit.prototype.allowsCustomFileName.call({})).toBe(true);
  });

  test('the flowvault frame supplies the flowvault rules', () => {
    expect(FrameElementInit.prototype.getFileValidator.call({})).toBe(flowvaultFileValidation);
    expect(flowvaultFileValidation).not.toBe(coreFileValidation);
  });
});
