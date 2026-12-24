/*
Copyright (c) 2026 Skyflow, Inc.
*/
// Composable collect request contract, through the real FrameElementInit
// dispatchCollectRequest (only the network client is mocked): one batch POST whose
// ops are all POST, with `tokenization: true` when tokens are requested (no key
// otherwise), no follow-up GET op, tokens read from the POST response, and the
// skyflowID update sent as a PUT.
jest.mock('@core/client', () => {
  const mockClientRequest = jest.fn();
  class Client {
    constructor(config, meta) {
      this.config = config;
      this.meta = meta;
      this.request = mockClientRequest;
    }

    // eslint-disable-next-line class-methods-use-this
    setErrorMessages() {}

    static fromJSON(json) { return new Client(json.config || json, {}); }

    toJSON() { return { config: this.config, metaData: this.meta }; }
  }
  return { __esModule: true, default: Client, mockClientRequest };
});

import { mockClientRequest } from '@core/client';
import FrameElementInit from '../../../src/internal/frame-element-init';

const clientConfig = { vaultID: 'v1', vaultURL: 'https://vault.test', authToken: 'token' };
const BATCH_URL = 'https://vault.test/v1/vaults/v1';
const dispatch = (insertObj, updateObj, options) => FrameElementInit.prototype.dispatchCollectRequest
  .call({}, insertObj, updateObj, {}, options, clientConfig);
const calls = () => mockClientRequest.mock.calls.map(([arg]) => arg);
const batchOps = () => {
  const batch = calls().filter((c) => c.requestMethod === 'POST' && c.url === BATCH_URL);
  expect(batch).toHaveLength(1);
  return JSON.parse(batch[0].body).records;
};
const settle = (p) => p.then((v) => ({ resolved: v }), (e) => ({ rejected: e }));

describe('composable collect: batch insert without the follow-up GET op', () => {
  beforeEach(() => { mockClientRequest.mockReset(); });

  test('tokens true: POST op with tokenization true, no GET, tokens from the POST response', async () => {
    mockClientRequest.mockResolvedValue({ responses: [{ records: [{ skyflow_id: 'id-1', tokens: { card_number: 'tok-c', cardholder_name: 'tok-n' } }] }] });
    const out = await settle(dispatch({ cards: { card_number: '4111', cardholder_name: 'John' } }, {}, { tokens: true }));

    expect(batchOps()).toStrictEqual([{
      method: 'POST', quorum: true, tableName: 'cards', fields: { card_number: '4111', cardholder_name: 'John' }, tokenization: true,
    }]);
    expect(calls().some((c) => c.requestMethod === 'GET')).toBe(false);
    expect(out).toStrictEqual({ resolved: { records: [{ table: 'cards', fields: { skyflow_id: 'id-1', card_number: 'tok-c', cardholder_name: 'tok-n' } }] } });
  });

  test('tokens false: body unchanged (no tokenization key), skyflow_id only', async () => {
    mockClientRequest.mockResolvedValue({ responses: [{ records: [{ skyflow_id: 'id-1' }] }] });
    const out = await settle(dispatch({ cards: { card_number: '4111' } }, {}, { tokens: false }));

    expect(batchOps()).toStrictEqual([{ method: 'POST', quorum: true, tableName: 'cards', fields: { card_number: '4111' } }]);
    expect(out).toStrictEqual({ resolved: { records: [{ table: 'cards', skyflow_id: 'id-1' }] } });
  });

  test('additionalFields (same table and another table) with upsert: one POST op per table, tokens per record', async () => {
    mockClientRequest.mockResolvedValue({
      responses: [
        { records: [{ skyflow_id: 'id-c', tokens: { card_number: 'tok-c', expiry_month: 'tok-m', email: 'tok-e' } }] },
        { records: [{ skyflow_id: 'id-p', tokens: { email: 'tok-pe' } }] },
      ],
    });
    const out = await settle(dispatch({ cards: { card_number: '4111' } }, {}, {
      tokens: true,
      upsert: [{ table: 'people', column: 'email' }],
      additionalFields: { records: [
        { table: 'cards', fields: { expiry_month: '12', email: 'a@x.io' } },
        { table: 'people', fields: { email: 'a@x.io' } },
      ] },
    }));

    expect(batchOps()).toStrictEqual([
      { method: 'POST', quorum: true, tableName: 'cards', fields: { expiry_month: '12', email: 'a@x.io', card_number: '4111' }, tokenization: true, upsert: '' },
      { method: 'POST', quorum: true, tableName: 'people', fields: { email: 'a@x.io' }, tokenization: true, upsert: 'email' },
    ]);
    expect(out.resolved.records).toStrictEqual([
      { table: 'cards', fields: { skyflow_id: 'id-c', card_number: 'tok-c', expiry_month: 'tok-m', email: 'tok-e' } },
      { table: 'people', fields: { skyflow_id: 'id-p', email: 'tok-pe' } },
    ]);
  });

  test('insert plus skyflowID update: batch POST for the insert, PUT for the update, both tokenized, no GET', async () => {
    mockClientRequest.mockImplementation((arg) => Promise.resolve(arg.requestMethod === 'PUT'
      ? { skyflow_id: 'id-old', tokens: { cardholder_name: 'tok-n' } }
      : { responses: [{ records: [{ skyflow_id: 'id-new', tokens: { card_number: 'tok-c' } }] }] }));
    const out = await settle(dispatch(
      { cards: { card_number: '4111' } },
      { 'id-old': { cardholder_name: 'Jane', table: 'cards' } },
      { tokens: true },
    ));

    expect(batchOps().map((op) => [op.method, op.tokenization])).toStrictEqual([['POST', true]]);
    const put = calls().filter((c) => c.requestMethod === 'PUT');
    expect(put).toHaveLength(1);
    expect(JSON.parse(put[0].body).tokenization).toBe(true);
    expect(calls().some((c) => c.requestMethod === 'GET')).toBe(false);
    expect(out.resolved.records).toEqual(expect.arrayContaining([
      { table: 'cards', fields: { skyflow_id: 'id-new', card_number: 'tok-c' } },
      { table: 'cards', fields: { skyflow_id: 'id-old', cardholder_name: 'tok-n' } },
    ]));
  });

  test('vault 403 on the insert: rejected with the vault error, no records', async () => {
    mockClientRequest.mockRejectedValue({ error: { code: 403, description: 'Insufficient permissions', type: 'FORBIDDEN' } });
    const out = await settle(dispatch({ cards: { card_number: '4111' } }, {}, { tokens: true }));

    expect(batchOps()[0].tokenization).toBe(true);
    expect(out).toStrictEqual({ rejected: { errors: [{ error: { code: 403, description: 'Insufficient permissions', type: 'FORBIDDEN' } }] } });
  });

  test('insert succeeds but the update uses a wrong skyflow_id: both the insert record and the update error come back', async () => {
    mockClientRequest.mockImplementation((arg) => (arg.requestMethod === 'PUT'
      ? Promise.reject({ error: { code: 404, description: 'Record not found', type: 'NOT_FOUND' } })
      : Promise.resolve({ responses: [{ records: [{ skyflow_id: 'id-new', tokens: { card_number: 'tok-c' } }] }] })));
    const out = await settle(dispatch(
      { cards: { card_number: '4111' } },
      { 'wrong-id': { cardholder_name: 'Jane', table: 'cards' } },
      { tokens: true },
    ));

    expect(out.rejected.records).toStrictEqual([{ table: 'cards', fields: { skyflow_id: 'id-new', card_number: 'tok-c' } }]);
    expect(out.rejected.errors).toStrictEqual([{ error: { code: 404, description: 'Record not found', type: 'NOT_FOUND' } }]);
  });
});
