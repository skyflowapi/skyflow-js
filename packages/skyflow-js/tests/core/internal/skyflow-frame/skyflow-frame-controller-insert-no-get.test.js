/*
Copyright (c) 2026 Skyflow, Inc.
*/
// Plain-JS insert (skyflow.insert) request contract, through the frame controller's
// PUREJS INSERT handler: one batch call whose ops are all POST, with
// `tokenization: true` when tokens are requested (no key otherwise), no follow-up
// GET op, and the tokens read from the POST response.
import bus from 'framebus';
import { ELEMENT_EVENTS_TO_IFRAME, PUREJS_TYPES } from '@core/constants';
import clientModule from '@core/client';
import * as busEvents from '@core/utils/bus-events';
import { LogLevel, Env } from '../../../../src/utils/common';
import SkyflowFrameController from '../../../../src/internal/skyflow-frame/skyflow-frame-controller';

const on = jest.fn();
jest.mock('@core/libs/uuid', () => ({
  __esModule: true,
  default: jest.fn(() => (mockUuid)),
}));
const mockUuid = '1244';
const vaultID = 'e20afc3ae1b54f0199f24130e51e0c11';
const vaultURL = 'https://testurl.com';
const clientData = {
  client: { config: { vaultID, vaultURL, getBearerToken: jest.fn() }, metadata: { uuid: mockUuid } },
  context: { logLevel: LogLevel.ERROR, env: Env.PROD },
};

const records = {
  records: [
    { table: 'cards', fields: { card_number: '4111111111111111', email: 'a@x.io' } },
    { table: 'cards', fields: { cardholder_name: 'Jane', email: 'b@x.io' } },
    { table: 'customers', fields: { email: 'c@x.io' } },
  ],
};
const tokenizedResponse = {
  vaultID,
  responses: [
    { records: [{ skyflow_id: 'id-1', tokens: { card_number: 'tok-1', email: 'tok-e1' } }] },
    { records: [{ skyflow_id: 'id-2', tokens: { cardholder_name: 'tok-2', email: 'tok-e2' } }] },
    { records: [{ skyflow_id: 'id-3', tokens: { email: 'tok-e3' } }] },
  ],
};
const plainResponse = {
  vaultID,
  responses: [
    { records: [{ skyflow_id: 'id-1' }] },
    { records: [{ skyflow_id: 'id-2' }] },
    { records: [{ skyflow_id: 'id-3' }] },
  ],
};

describe('plain-JS insert: batch insert without the follow-up GET op', () => {
  let emitSpy;

  beforeEach(() => {
    emitSpy = jest.spyOn(bus, 'emit');
    jest.spyOn(bus, 'target').mockReturnValue({ on, emit: emitSpy });
    busEvents.getAccessToken = jest.fn(() => Promise.resolve('access token'));
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  // Sends one PUREJS INSERT and resolves with { requests, result } once the
  // handler has called back (success value or { error }).
  const runInsert = (insertOptions, clientReq) => new Promise((resolve) => {
    jest.spyOn(clientModule, 'fromJSON').mockImplementation(() => ({
      ...clientData.client, request: clientReq,
    }));
    SkyflowFrameController.init(mockUuid);
    expect(emitSpy.mock.calls[0][0]).toBe(ELEMENT_EVENTS_TO_IFRAME.PUREJS_FRAME_READY + mockUuid);
    emitSpy.mock.calls[0][2](clientData);
    const onPureJs = on.mock.calls[0][1];
    onPureJs({ type: PUREJS_TYPES.INSERT, records, options: insertOptions }, (result) => resolve({
      requests: clientReq.mock.calls.map(([arg]) => arg),
      result,
    }));
  });

  const singleBatch = (requests) => {
    expect(requests).toHaveLength(1);
    expect(requests[0].requestMethod).toBe('POST');
    expect(requests[0].url).toBe(`${vaultURL}/v1/vaults/${vaultID}`);
    return JSON.parse(requests[0].body).records;
  };

  test('tokens true: one POST op per record with tokenization true, no GET, tokens mapped in order', async () => {
    const clientReq = jest.fn(() => Promise.resolve(tokenizedResponse));
    const { requests, result } = await runInsert({ tokens: true }, clientReq);

    expect(singleBatch(requests)).toStrictEqual(records.records.map((r) => ({
      method: 'POST', quorum: true, tableName: r.table, fields: r.fields, tokenization: true,
    })));
    expect(result).toStrictEqual({
      records: [
        { table: 'cards', fields: { skyflow_id: 'id-1', card_number: 'tok-1', email: 'tok-e1' } },
        { table: 'cards', fields: { skyflow_id: 'id-2', cardholder_name: 'tok-2', email: 'tok-e2' } },
        { table: 'customers', fields: { skyflow_id: 'id-3', email: 'tok-e3' } },
      ],
    });
  });

  test('tokens false: body unchanged (POST ops, no tokenization key), skyflow_id only in result', async () => {
    const clientReq = jest.fn(() => Promise.resolve(plainResponse));
    const { requests, result } = await runInsert({ tokens: false }, clientReq);

    expect(singleBatch(requests)).toStrictEqual(records.records.map((r) => ({
      method: 'POST', quorum: true, tableName: r.table, fields: r.fields,
    })));
    expect(result).toStrictEqual({
      records: [
        { table: 'cards', skyflow_id: 'id-1' },
        { table: 'cards', skyflow_id: 'id-2' },
        { table: 'customers', skyflow_id: 'id-3' },
      ],
    });
  });

  test('options not passed to the handler: defaults to tokenization true', async () => {
    const clientReq = jest.fn(() => Promise.resolve(tokenizedResponse));
    const { requests, result } = await runInsert(undefined, clientReq);

    expect(singleBatch(requests).every((op) => op.tokenization === true)).toBe(true);
    expect(result.records[0].fields).toStrictEqual({ skyflow_id: 'id-1', card_number: 'tok-1', email: 'tok-e1' });
  });

  test('upsert on both tables: upsert column per op, tokenization kept, no GET', async () => {
    const clientReq = jest.fn(() => Promise.resolve(tokenizedResponse));
    const { requests } = await runInsert({
      tokens: true,
      upsert: [{ table: 'cards', column: 'email' }, { table: 'customers', column: 'email' }],
    }, clientReq);

    expect(singleBatch(requests).map((op) => [op.method, op.tableName, op.upsert, op.tokenization])).toStrictEqual([
      ['POST', 'cards', 'email', true],
      ['POST', 'cards', 'email', true],
      ['POST', 'customers', 'email', true],
    ]);
  });

  test('upsert with tokens false: upsert kept, no tokenization key, skyflow_id only in result', async () => {
    const clientReq = jest.fn(() => Promise.resolve(plainResponse));
    const { requests, result } = await runInsert({
      tokens: false,
      upsert: [{ table: 'cards', column: 'email' }, { table: 'customers', column: 'email' }],
    }, clientReq);

    expect(singleBatch(requests)).toStrictEqual(records.records.map((r) => ({
      method: 'POST', quorum: true, tableName: r.table, fields: r.fields, upsert: 'email',
    })));
    expect(result).toStrictEqual({
      records: [
        { table: 'cards', skyflow_id: 'id-1' },
        { table: 'cards', skyflow_id: 'id-2' },
        { table: 'customers', skyflow_id: 'id-3' },
      ],
    });
  });

  test('upsert listing one table: empty upsert on the other table, as before', async () => {
    const clientReq = jest.fn(() => Promise.resolve(tokenizedResponse));
    const { requests } = await runInsert({
      tokens: true,
      upsert: [{ table: 'customers', column: 'email' }],
    }, clientReq);

    expect(singleBatch(requests).map((op) => op.upsert)).toStrictEqual(['', '', 'email']);
  });

  test.each([
    ['empty records', { responses: [{ records: [] }, { records: [] }, { records: [] }] }],
    ['tokens null', { responses: tokenizedResponse.responses.map((r) => ({ records: [{ skyflow_id: r.records[0].skyflow_id, tokens: null }] })) }],
    ['HTML body', '<html>gateway</html>'],
  ])('bad 200 (%s): rejected, not reported as success', async (_label, body) => {
    const clientReq = jest.fn(() => Promise.resolve(body));
    const { result } = await runInsert({ tokens: true }, clientReq);
    expect(result.records).toBeUndefined();
    expect(result.error).toBeInstanceOf(TypeError);
  });

  test('tokens: {} from the vault (no tokenized column): success with skyflow_id in fields', async () => {
    const clientReq = jest.fn(() => Promise.resolve({
      responses: tokenizedResponse.responses.map((r) => ({ records: [{ skyflow_id: r.records[0].skyflow_id, tokens: {} }] })),
    }));
    const { result } = await runInsert({ tokens: true }, clientReq);
    expect(result.records.map((r) => r.fields)).toStrictEqual([
      { skyflow_id: 'id-1' }, { skyflow_id: 'id-2' }, { skyflow_id: 'id-3' },
    ]);
  });

  test('vault error: passed back as { error: { code, description } }, no retry or GET', async () => {
    const clientReq = jest.fn(() => Promise.reject({
      error: { code: 400, description: 'Insert failed. Column no_such_column is invalid.', type: 'BAD_REQUEST' },
    }));
    const { requests, result } = await runInsert({ tokens: true }, clientReq);

    expect(requests).toHaveLength(1);
    expect(result).toStrictEqual({
      error: { error: { code: 400, description: 'Insert failed. Column no_such_column is invalid.' } },
    });
  });
});
