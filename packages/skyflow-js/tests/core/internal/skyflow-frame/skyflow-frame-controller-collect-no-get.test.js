/*
Copyright (c) 2026 Skyflow, Inc.
*/
// Element collect (container.collect) request contract: one batch call whose ops
// are all POST, with `tokenization: true` when tokens are requested (no key
// otherwise), no follow-up GET op, and the tokens read from the POST response. Kept in its own file so no timers left by
// other suites fire while these tests wait for the collect callback.
import bus from 'framebus';
import { ELEMENT_EVENTS_TO_IFRAME } from '@core/constants';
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
const toJson = jest.fn(() => ({ config: {}, metaData: { uuid: '' } }));

const element = (name, tableName, extra = {}) => ({
  iFrameFormElement: {
    fieldType: 'TEXT_INPUT',
    state: {
      value: `${name}-value`,
      isFocused: false,
      isValid: true,
      isEmpty: false,
      isComplete: true,
      name,
      isRequired: true,
      isTouched: false,
    },
    tableName,
    onFocusChange: jest.fn(),
    getUnformattedValue: jest.fn(() => `${name}-raw`),
    ...extra,
  },
});

describe('element collect: batch insert without the follow-up GET op', () => {
  let emitSpy;
  let windowSpy;

  beforeEach(() => {
    emitSpy = jest.spyOn(bus, 'emit');
    jest.spyOn(bus, 'target').mockReturnValue({ on, emit: emitSpy });
    windowSpy = jest.spyOn(window, 'parent', 'get');
    busEvents.getAccessToken = jest.fn(() => Promise.resolve('access token'));
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  // Mounts the given elements, fires one COLLECT and resolves with
  // { requests, response } once the collect callback has been called.
  const runCollect = (frames, collectOptions, clientReq) => new Promise((resolve) => {
    windowSpy.mockImplementation(() => ({
      frames: Object.fromEntries(Object.entries(frames).map(([frameId, value]) => [
        `${frameId}:containerId:ERROR:`, { document: { getElementById: jest.fn(() => value) } },
      ])),
    }));
    jest.spyOn(clientModule, 'fromJSON').mockImplementation(() => ({
      ...clientData.client, request: clientReq, toJSON: toJson,
    }));

    SkyflowFrameController.init();
    const readyEvent = emitSpy.mock.calls[1][0];
    expect(readyEvent).toBe(ELEMENT_EVENTS_TO_IFRAME.SKYFLOW_FRAME_CONTROLLER_READY);
    emitSpy.mock.calls[1][2](clientData);
    const onCollect = on.mock.calls[1][1];

    onCollect({
      containerId: 'containerId',
      type: 'COLLECT',
      elementIds: Object.keys(frames).map((frameId) => ({ frameId, elementId: frameId })),
      ...collectOptions,
    }, (response) => resolve({
      requests: clientReq.mock.calls.map(([arg]) => arg),
      response,
    }));
  });

  const batchOps = (requests) => {
    const batch = requests.filter((r) => r.requestMethod === 'POST' && r.url === `${vaultURL}/v1/vaults/${vaultID}`);
    expect(batch).toHaveLength(1);
    return JSON.parse(batch[0].body).records;
  };

  test('tokens true: POST op with tokenization true, no GET, tokens from the POST response', async () => {
    const clientReq = jest.fn(() => Promise.resolve({
      responses: [{ records: [{ skyflow_id: 'id-1', tokens: { card_number: 'tok-card' } }] }],
    }));
    const { requests, response } = await runCollect(
      { frameA: element('card_number', 'cards') }, { tokens: true }, clientReq,
    );

    expect(batchOps(requests)).toStrictEqual([{
      method: 'POST', quorum: true, tableName: 'cards', fields: { card_number: 'card_number-raw' }, tokenization: true,
    }]);
    expect(requests.some((r) => r.requestMethod === 'GET')).toBe(false);
    expect(response).toStrictEqual({
      records: [{ table: 'cards', fields: { skyflow_id: 'id-1', card_number: 'tok-card' } }],
    });
  });

  test('tokens false: body unchanged (no tokenization key), skyflow_id only in response', async () => {
    const clientReq = jest.fn(() => Promise.resolve({
      responses: [{ records: [{ skyflow_id: 'id-1' }] }],
    }));
    const { requests, response } = await runCollect(
      { frameA: element('card_number', 'cards') }, { tokens: false }, clientReq,
    );

    expect(batchOps(requests)).toStrictEqual([{
      method: 'POST', quorum: true, tableName: 'cards', fields: { card_number: 'card_number-raw' },
    }]);
    expect(response).toStrictEqual({ records: [{ table: 'cards', skyflow_id: 'id-1' }] });
  });

  test('two tables via additionalFields with upsert: one POST op per table, in order, no GET', async () => {
    const clientReq = jest.fn(() => Promise.resolve({
      responses: [
        { records: [{ skyflow_id: 'id-cards', tokens: { card_number: 'tok-card' } }] },
        { records: [{ skyflow_id: 'id-cust', tokens: { email: 'tok-email' } }] },
      ],
    }));
    const { requests, response } = await runCollect(
      { frameA: element('card_number', 'cards') },
      {
        tokens: true,
        additionalFields: { records: [{ table: 'customers', fields: { email: 'a@x.io' } }] },
        upsert: [{ table: 'customers', column: 'email' }],
      },
      clientReq,
    );

    expect(batchOps(requests)).toStrictEqual([
      {
        method: 'POST', quorum: true, tableName: 'cards', fields: { card_number: 'card_number-raw' }, tokenization: true, upsert: '',
      },
      {
        method: 'POST', quorum: true, tableName: 'customers', fields: { email: 'a@x.io' }, tokenization: true, upsert: 'email',
      },
    ]);
    expect(requests.some((r) => r.requestMethod === 'GET')).toBe(false);
    expect(response).toStrictEqual({
      records: [
        { table: 'cards', fields: { skyflow_id: 'id-cards', card_number: 'tok-card' } },
        { table: 'customers', fields: { skyflow_id: 'id-cust', email: 'tok-email' } },
      ],
    });
  });

  test.each([
    ['empty records', { responses: [{ records: [] }] }],
    ['tokens null', { responses: [{ records: [{ skyflow_id: 'id-1', tokens: null }] }] }],
    ['HTML body', '<html>gateway</html>'],
  ])('bad 200 (%s): collect is rejected, not reported as success', async (_label, body) => {
    const clientReq = jest.fn(() => Promise.resolve(body));
    const { response } = await runCollect({ frameA: element('card_number', 'cards') }, { tokens: true }, clientReq);
    expect(response.records).toBeUndefined();
    expect(response.error).toBeDefined();
  });

  test('additionalFields for the same table (expiry) are merged into that record: one POST op, all tokens back', async () => {
    const clientReq = jest.fn(() => Promise.resolve({
      responses: [{ records: [{ skyflow_id: 'id-1', tokens: { card_number: 'tok-c', expiry_month: 'tok-m', expiry_year: 'tok-y' } }] }],
    }));
    const { requests, response } = await runCollect(
      { frameA: element('card_number', 'cards') },
      { tokens: true, additionalFields: { records: [{ table: 'cards', fields: { expiry_month: '12', expiry_year: '2030' } }] } },
      clientReq,
    );

    expect(batchOps(requests)).toStrictEqual([{
      method: 'POST', quorum: true, tableName: 'cards',
      fields: { card_number: 'card_number-raw', expiry_month: '12', expiry_year: '2030' }, tokenization: true,
    }]);
    expect(response).toStrictEqual({
      records: [{ table: 'cards', fields: { skyflow_id: 'id-1', card_number: 'tok-c', expiry_month: 'tok-m', expiry_year: 'tok-y' } }],
    });
  });

  test('vault 403 on the insert: collect is rejected with the vault error, nothing reported as saved', async () => {
    const vaultError = { error: { code: 403, description: 'Insert failed. Insufficient permissions.', type: 'FORBIDDEN' } };
    const clientReq = jest.fn(() => Promise.reject(vaultError));
    const { requests, response } = await runCollect({ frameA: element('card_number', 'cards') }, { tokens: true }, clientReq);

    expect(batchOps(requests)[0].tokenization).toBe(true);
    expect(requests.some((r) => r.requestMethod === 'GET')).toBe(false);
    expect(response.records).toBeUndefined();
    expect(response.error).toStrictEqual(vaultError);
  });

  test('insert succeeds but the update uses a wrong skyflow_id: both the insert record and the update error come back', async () => {
    const updateError = { error: { code: 404, description: 'Record not found', type: 'NOT_FOUND' } };
    const clientReq = jest.fn((arg) => (arg.requestMethod === 'PUT'
      ? Promise.reject(updateError)
      : Promise.resolve({ responses: [{ records: [{ skyflow_id: 'id-new', tokens: { card_number: 'tok-card' } }] }] })));
    const { requests, response } = await runCollect(
      {
        frameA: element('card_number', 'cards'),
        frameB: element('cardholder_name', 'cards', { skyflowID: 'wrong-id' }),
      },
      { tokens: true },
      clientReq,
    );

    expect(requests.filter((r) => r.requestMethod === 'PUT')).toHaveLength(1);
    expect(requests.some((r) => r.requestMethod === 'GET')).toBe(false);
    expect(response.error.records).toStrictEqual([
      { table: 'cards', fields: { skyflow_id: 'id-new', card_number: 'tok-card' } },
    ]);
    expect(response.error.errors).toStrictEqual([updateError]);
  });

  test('insert plus skyflowID update: batch POST for the insert, PUT for the update, no GET', async () => {
    const clientReq = jest.fn((arg) => Promise.resolve(arg.requestMethod === 'PUT'
      ? { skyflow_id: 'id-existing', tokens: { cardholder_name: 'tok-name' } }
      : { responses: [{ records: [{ skyflow_id: 'id-new', tokens: { card_number: 'tok-card' } }] }] }));
    const { requests, response } = await runCollect(
      {
        frameA: element('card_number', 'cards'),
        frameB: element('cardholder_name', 'cards', { skyflowID: 'id-existing' }),
      },
      { tokens: true },
      clientReq,
    );

    expect(batchOps(requests).map((op) => [op.method, op.tokenization])).toStrictEqual([['POST', true]]);
    const put = requests.filter((r) => r.requestMethod === 'PUT');
    expect(put).toHaveLength(1);
    expect(JSON.parse(put[0].body).tokenization).toBe(true);
    expect(requests.some((r) => r.requestMethod === 'GET')).toBe(false);
    expect(response.records).toEqual(expect.arrayContaining([
      { table: 'cards', fields: { skyflow_id: 'id-new', card_number: 'tok-card' } },
      { table: 'cards', fields: { skyflow_id: 'id-existing', cardholder_name: 'tok-name' } },
    ]));
  });
});
