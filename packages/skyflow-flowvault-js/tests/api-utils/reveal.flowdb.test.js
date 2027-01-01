/*
Copyright (c) 2022 Skyflow, Inc.
*/
import {
  constructFlowDBDetokenizeRequest,
  constructFlowDBDetokenizeResponse,
  constructFlowDBDetokenizeError,
  formatRecordsForClientFlowDB,
  formatRecordsForClientComposableFlowDB,
  fetchRecordsByTokenIdFlowDB,
  fetchRecordsByTokenIdComposableFlowDB,
} from '../../src/api-utils/reveal';
import { Env, LogLevel, RedactionType } from '../../src/utils/common';
import Client from '@core/client';
import { getAccessToken } from '@core/utils/bus-events';

// flowvault's reveal data layer imports getAccessToken from @core/utils/bus-events
// (jest applies moduleNameMapper to jest.mock paths, so mock the @core path).
jest.mock('@core/utils/bus-events', () => ({
  getAccessToken: jest.fn(() => Promise.resolve('mockAccessToken')),
}));

afterEach(() => {
  getAccessToken.mockClear();
  getAccessToken.mockImplementation(() => Promise.resolve('mockAccessToken'));
});

const skyflowConfig = {
  vaultID: 'vault123',
  vaultURL: 'https://testurl.com',
  getBearerToken: jest.fn(),
};

const clientJSON = {
  context: { logLevel: LogLevel.ERROR, env: Env.PROD },
  config: { ...skyflowConfig, getBearerToken: jest.fn().toString() },
  metaData: { uuid: 'id' },
};

const makeClient = () => Client.fromJSON(clientJSON);

describe('constructFlowDBDetokenizeRequest', () => {
  it('sends only vaultID and tokens when no redaction info is present', () => {
    const records = [{ token: 'token1' }, { token: 'token2' }];
    const req = constructFlowDBDetokenizeRequest(records, 'vault123');
    expect(req).toEqual({ vaultID: 'vault123', tokens: ['token1', 'token2'] });
    expect(req.tokenGroupRedactions).toBeUndefined();
  });

  it('uses tokenGroupRedactions from reveal options when provided', () => {
    const records = [{ token: 'token1' }];
    const tokenGroupRedactions = [
      { tokenGroupName: 'det_reg_rtf', redaction: RedactionType.PLAIN_TEXT },
    ];
    const req = constructFlowDBDetokenizeRequest(records, 'vault123', { tokenGroupRedactions });
    expect(req).toEqual({ vaultID: 'vault123', tokens: ['token1'], tokenGroupRedactions });
  });

  it('forwards multiple tokenGroupRedactions entries verbatim from options', () => {
    const records = [{ token: 'token1' }, { token: 'token2' }];
    const tokenGroupRedactions = [
      { tokenGroupName: 'grp1', redaction: RedactionType.MASKED },
      { tokenGroupName: 'grp2', redaction: 'CUSTOM_REDACTION' },
    ];
    const req = constructFlowDBDetokenizeRequest(records, 'vault123', { tokenGroupRedactions });
    expect(req.tokens).toEqual(['token1', 'token2']);
    expect(req.tokenGroupRedactions).toEqual(tokenGroupRedactions);
  });

  it('ignores element-level tokenGroupName/redaction (no longer a request source)', () => {
    const records = [
      { token: 'token1', tokenGroupName: 'grp1', redaction: RedactionType.MASKED },
    ];
    const req = constructFlowDBDetokenizeRequest(records, 'vault123');
    expect(req).toEqual({ vaultID: 'vault123', tokens: ['token1'] });
    expect(req.tokenGroupRedactions).toBeUndefined();
  });

  it('omits tokenGroupRedactions when options provide an empty array', () => {
    const records = [{ token: 'token1' }];
    const req = constructFlowDBDetokenizeRequest(records, 'vault123', { tokenGroupRedactions: [] });
    expect(req).toEqual({ vaultID: 'vault123', tokens: ['token1'] });
    expect(req.tokenGroupRedactions).toBeUndefined();
  });
});

describe('constructFlowDBDetokenizeResponse', () => {
  it('splits response into records (with tokenGroupName + httpCode) and inline errors', () => {
    const responseBody = {
      response: [
        { token: 'token1', value: 'Bata Gali', tokenGroupName: 'nondet_reg', error: null, httpCode: 200 },
        { token: 'dummy', value: null, tokenGroupName: null, error: 'token not found', httpCode: 500 },
      ],
    };
    const result = constructFlowDBDetokenizeResponse(responseBody);
    expect(result.records).toEqual([
      { token: 'token1', value: 'Bata Gali', tokenGroupName: 'nondet_reg', httpCode: 200 },
    ]);
    expect(result.records[0].valueType).toBeUndefined();
    expect(result.errors).toEqual([
      { token: 'dummy', error: { code: 500, description: 'token not found' } },
    ]);
  });

  it('omits tokenGroupName when it is null/absent', () => {
    const responseBody = {
      response: [
        { token: 't1', value: 'a', tokenGroupName: null, httpCode: 200 },
        { token: 't2', value: 'b', httpCode: 200 },
      ],
    };
    const result = constructFlowDBDetokenizeResponse(responseBody);
    expect(result.records[0].tokenGroupName).toBeUndefined();
    expect(result.records[1].tokenGroupName).toBeUndefined();
  });

  it('preserves non-string values', () => {
    const responseBody = {
      response: [{ token: 't', value: [9087, 6543], error: null, httpCode: 200 }],
    };
    const result = constructFlowDBDetokenizeResponse(responseBody);
    expect(result.records[0].value).toEqual([9087, 6543]);
  });

  it('includes metadata only when it is a non-empty object', () => {
    const responseBody = {
      response: [
        { token: 't1', value: 'a', metadata: { table: 'persons', skyflowID: 'id1' }, httpCode: 200 },
        { token: 't2', value: 'b', metadata: {}, httpCode: 200 },
        { token: 't3', value: 'c', httpCode: 200 },
      ],
    };
    const result = constructFlowDBDetokenizeResponse(responseBody);
    expect(result.records[0].metadata).toEqual({ table: 'persons', skyflowID: 'id1' });
    expect(result.records[1].metadata).toBeUndefined();
    expect(result.records[2].metadata).toBeUndefined();
  });

  it('handles an empty/absent response array', () => {
    expect(constructFlowDBDetokenizeResponse({})).toEqual({ records: [], errors: [] });
    expect(constructFlowDBDetokenizeResponse({ response: [] })).toEqual({ records: [], errors: [] });
  });
});

describe('constructFlowDBDetokenizeError', () => {
  it('passes the raw API error body through when present on error.data', () => {
    const err = {
      data: {
        error: {
          grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
        },
      },
      error: { code: 404, description: 'Vault not found.' },
    };
    expect(constructFlowDBDetokenizeError(err).error).toEqual({
      grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
    });
  });

  it('normalizes a snake_case API error body to camelCase', () => {
    const err = {
      data: {
        error: {
          grpc_code: 5,
          http_code: 404,
          message: 'Vault not found.',
          http_status: 'Not Found',
          details: [],
        },
      },
      error: { code: 404, description: 'Vault not found.' },
    };
    expect(constructFlowDBDetokenizeError(err).error).toEqual({
      grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
    });
  });

  it('falls back to httpCode/message from SkyflowError when no raw body', () => {
    const err = { error: { code: 500, description: 'network error' } };
    const out = constructFlowDBDetokenizeError(err);
    expect(out.error).toEqual({ httpCode: 500, message: 'network error' });
    expect(out.errors).toEqual([{ token: '', error: { code: 500, description: 'network error' } }]);
  });

  it('normalizes error.data itself when data carries no nested error key', () => {
    const err = {
      data: {
        grpc_code: 5, http_code: 500, message: 'raw body, no error key',
      },
      error: { code: 500, description: 'raw body, no error key' },
    };
    expect(constructFlowDBDetokenizeError(err).error).toEqual({
      grpcCode: 5, httpCode: 500, message: 'raw body, no error key',
    });
  });
});

describe('formatRecordsForClientFlowDB', () => {
  it('builds unified records: success carries token/tokenGroupName/metadata/httpCode, no value', () => {
    const response = {
      records: [
        { token: 't1', value: 'a', httpCode: 200 },
        {
          token: 't2', value: 'b', tokenGroupName: 'nondet_reg', metadata: { table: 'persons', skyflowID: 'id1' }, httpCode: 200,
        },
      ],
    };
    expect(formatRecordsForClientFlowDB(response)).toEqual({
      records: [
        { token: 't1', httpCode: 200 },
        {
          token: 't2', tokenGroupName: 'nondet_reg', metadata: { tableName: 'persons', skyflowId: 'id1' }, httpCode: 200,
        },
      ],
    });
  });

  it('inlines per-record errors into records as { error, token, httpCode }', () => {
    const response = {
      records: [{ token: 'ok', value: 'v', httpCode: 200 }],
      errors: [{ token: 'bad', error: { code: 404, description: 'invalid token' } }],
    };
    expect(formatRecordsForClientFlowDB(response)).toEqual({
      records: [
        { token: 'ok', httpCode: 200 },
        { error: 'invalid token', token: 'bad', httpCode: 404 },
      ],
    });
  });

  it('passes a full-failure raw body through as a top-level { error }', () => {
    const response = {
      error: {
        grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
      },
    };
    expect(formatRecordsForClientFlowDB(response)).toEqual({
      error: {
        grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
      },
    });
  });

  it('handles a response with only inline errors (no records key)', () => {
    const response = { errors: [{ token: 'bad', error: { code: 404, description: 'nf' } }] };
    expect(formatRecordsForClientFlowDB(response)).toEqual({
      records: [{ error: 'nf', token: 'bad', httpCode: 404 }],
    });
  });

  it('uses the raw error when an inline error carries no description', () => {
    const response = { records: [], errors: [{ token: 'bad', error: 'flat error string' }] };
    expect(formatRecordsForClientFlowDB(response).records[0].error).toBe('flat error string');
  });

  it('keeps a tokenGroupName-only record and skips empty metadata', () => {
    const response = {
      records: [
        { token: 't1', tokenGroupName: 'grp', metadata: {}, httpCode: 200 },
      ],
    };
    expect(formatRecordsForClientFlowDB(response)).toEqual({
      records: [{ token: 't1', tokenGroupName: 'grp', httpCode: 200 }],
    });
  });

  it('normalizes metadata that lacks table/skyflowID (leaves other keys intact)', () => {
    const response = {
      records: [{ token: 't1', metadata: { region: 'us' }, httpCode: 200 }],
    };
    expect(formatRecordsForClientFlowDB(response)).toEqual({
      records: [{ token: 't1', metadata: { region: 'us' }, httpCode: 200 }],
    });
  });
});

describe('formatRecordsForClientComposableFlowDB', () => {
  it('builds unified records from index-0 shape with httpCode, no value', () => {
    const response = { records: [{ 0: { token: 't1', value: 'a', httpCode: 200 }, frameId: 'f1' }] };
    expect(formatRecordsForClientComposableFlowDB(response)).toEqual({
      records: [{ token: 't1', httpCode: 200 }],
    });
  });

  it('inlines errors into records and keeps successes', () => {
    const response = {
      records: [{ 0: { token: 't1', value: 'a', httpCode: 200 }, frameId: 'f1' }],
      errors: [{ token: 't2', error: { code: 404, description: 'nf' }, frameId: 'f2' }],
    };
    expect(formatRecordsForClientComposableFlowDB(response)).toEqual({
      records: [
        { token: 't1', httpCode: 200 },
        { error: 'nf', token: 't2', httpCode: 404 },
      ],
    });
  });

  it('normalizes metadata keys (table -> tableName, skyflowID -> skyflowId)', () => {
    const response = {
      records: [{
        0: {
          token: 't1', value: 'a', metadata: { table: 'persons', skyflowID: 'id1' }, httpCode: 200,
        },
        frameId: 'f1',
      }],
    };
    expect(formatRecordsForClientComposableFlowDB(response)).toEqual({
      records: [{ token: 't1', metadata: { tableName: 'persons', skyflowId: 'id1' }, httpCode: 200 }],
    });
  });

  it('passes a full-failure raw body through as a top-level { error }', () => {
    const response = { error: { httpCode: 404, message: 'Vault not found.' } };
    expect(formatRecordsForClientComposableFlowDB(response)).toEqual({
      error: { httpCode: 404, message: 'Vault not found.' },
    });
  });

  it('handles a response with only errors (no records key) and flat error strings', () => {
    const response = { errors: [{ error: 'flat error' }] };
    expect(formatRecordsForClientComposableFlowDB(response)).toEqual({
      records: [{ error: 'flat error', token: '', httpCode: undefined }],
    });
  });

  it('defaults token to empty string when a record has no index-0 payload', () => {
    const response = { records: [{ frameId: 'f1' }] };
    expect(formatRecordsForClientComposableFlowDB(response)).toEqual({
      records: [{ token: '', httpCode: undefined }],
    });
  });

  it('keeps a tokenGroupName-only record and skips empty metadata', () => {
    const response = {
      records: [{ 0: { token: 't1', tokenGroupName: 'grp', metadata: {}, httpCode: 200 }, frameId: 'f1' }],
    };
    expect(formatRecordsForClientComposableFlowDB(response)).toEqual({
      records: [{ token: 't1', tokenGroupName: 'grp', httpCode: 200 }],
    });
  });
});

describe('fetchRecordsByTokenIdFlowDB', () => {
  it('issues a single batch POST to /v2/tokens/detokenize and resolves records', async () => {
    const client = makeClient();
    const requestSpy = jest.spyOn(client, 'request').mockResolvedValue({
      response: [
        { token: 'token1', value: 'val1', tokenGroupName: 'nondet_reg', httpCode: 200 },
        { token: 'token2', value: 'val2', httpCode: 200 },
      ],
    });

    const result = await fetchRecordsByTokenIdFlowDB(
      [{ token: 'token1' }, { token: 'token2' }], client,
    );

    expect(requestSpy).toHaveBeenCalledTimes(1);
    const call = requestSpy.mock.calls[0][0];
    expect(call.requestMethod).toBe('POST');
    expect(call.url).toBe('https://testurl.com/v2/tokens/detokenize');
    expect(JSON.parse(call.body)).toEqual({ vaultID: 'vault123', tokens: ['token1', 'token2'] });
    expect(result).toEqual({
      records: [
        { token: 'token1', value: 'val1', tokenGroupName: 'nondet_reg', httpCode: 200 },
        { token: 'token2', value: 'val2', httpCode: 200 },
      ],
    });
  });

  it('rejects with only errors when every token fails inline', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [{ token: 'token1', value: null, error: 'not found', httpCode: 404 }],
    });

    await expect(fetchRecordsByTokenIdFlowDB([{ token: 'token1' }], client))
      .rejects.toEqual({
        errors: [{ token: 'token1', error: { code: 404, description: 'not found' } }],
      });
  });

  it('rejects with records and errors on partial success', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [
        { token: 'ok', value: 'v', httpCode: 200 },
        { token: 'bad', value: null, error: 'not found', httpCode: 404 },
      ],
    });

    await expect(
      fetchRecordsByTokenIdFlowDB([{ token: 'ok' }, { token: 'bad' }], client),
    ).rejects.toEqual({
      records: [{ token: 'ok', value: 'v', httpCode: 200 }],
      errors: [{ token: 'bad', error: { code: 404, description: 'not found' } }],
    });
  });

  it('rejects a request-level failure (no body) as a top-level { error }', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockRejectedValue({
      error: { code: 500, description: 'network error' },
    });

    await expect(fetchRecordsByTokenIdFlowDB([{ token: 'token1' }], client))
      .rejects.toEqual({
        error: { httpCode: 500, message: 'network error' },
      });
  });

  it('keeps httpCode on resolved success records', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [{ token: 'token1', value: 'val1', httpCode: 200 }],
    });

    const result = await fetchRecordsByTokenIdFlowDB([{ token: 'token1' }], client);
    expect(result).toEqual({ records: [{ token: 'token1', value: 'val1', httpCode: 200 }] });
  });

  it('rejects a full failure as a top-level { error }', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockRejectedValue({
      data: {
        error: {
          grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
        },
      },
      error: { code: 404, description: 'Vault not found.' },
    });

    await expect(fetchRecordsByTokenIdFlowDB([{ token: 'token1' }], client))
      .rejects.toEqual({
        error: {
          grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
        },
      });
  });

  it('routes a rejected body carrying a response array through the per-token success path', async () => {
    const client = makeClient();
    // Non-2xx status but the body still has a `response` array (partial failure):
    // per-token results/errors must flow to the client, not the top-level error.
    jest.spyOn(client, 'request').mockRejectedValue({
      error: { code: 400, description: 'partial failure' },
      data: {
        response: [
          { token: 'ok', value: 'v', httpCode: 200 },
          { token: 'bad', value: null, error: 'not found', httpCode: 404 },
        ],
      },
    });

    await expect(fetchRecordsByTokenIdFlowDB([{ token: 'ok' }, { token: 'bad' }], client))
      .rejects.toEqual({
        records: [{ token: 'ok', value: 'v', httpCode: 200 }],
        errors: [{ token: 'bad', error: { code: 404, description: 'not found' } }],
      });
  });

  it('rejects with a top-level { error } when the request throws synchronously', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockImplementation(() => { throw new Error('sync boom'); });

    await expect(fetchRecordsByTokenIdFlowDB([{ token: 'token1' }], client))
      .rejects.toHaveProperty('error');
  });

  it('rejects when the access-token fetch fails', async () => {
    const client = makeClient();
    const tokenError = { error: { code: 401, description: 'token fetch failed' } };
    getAccessToken.mockImplementationOnce(() => Promise.reject(tokenError));

    await expect(fetchRecordsByTokenIdFlowDB([{ token: 'token1' }], client))
      .rejects.toEqual(tokenError);
  });

  it('falls back to an empty clientId when the client carries no uuid', async () => {
    const client = Client.fromJSON({ ...clientJSON, metaData: {} });
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [{ token: 'token1', value: 'val1', httpCode: 200 }],
    });

    const result = await fetchRecordsByTokenIdFlowDB([{ token: 'token1' }], client);
    // No uuid and no clientDomain in metaData: both are passed through as given.
    expect(getAccessToken).toHaveBeenCalledWith('', undefined);
    expect(result).toEqual({ records: [{ token: 'token1', value: 'val1', httpCode: 200 }] });
  });
});

describe('fetchRecordsByTokenIdComposableFlowDB', () => {
  it('re-attaches frameId per token and reshapes to index-0 records', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [
        { token: 'token1', value: 'val1', httpCode: 200 },
        { token: 'token2', value: 'val2', metadata: { table: 't' }, httpCode: 200 },
      ],
    });

    const records = [
      { token: 'token1', iframeName: 'frame1' },
      { token: 'token2', iframeName: 'frame2' },
    ];
    const result = await fetchRecordsByTokenIdComposableFlowDB(records, client, 'mockToken');

    expect(client.request).toHaveBeenCalledTimes(1);
    expect(result.records).toEqual([
      { 0: { token: 'token1', value: 'val1', httpCode: 200 }, frameId: 'frame1' },
      {
        0: {
          token: 'token2', value: 'val2', metadata: { table: 't' }, httpCode: 200,
        },
        frameId: 'frame2',
      },
    ]);
  });

  it('rejects with errors carrying frameId when all tokens fail', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [{ token: 'token1', error: 'not found', httpCode: 404 }],
    });

    await expect(
      fetchRecordsByTokenIdComposableFlowDB([{ token: 'token1', iframeName: 'frame1' }], client, 'mockToken'),
    ).rejects.toEqual({
      errors: [expect.objectContaining({ token: 'token1', frameId: 'frame1' })],
    });
  });

  it('rejects with both records and errors on partial success', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [
        { token: 'ok', value: 'v', httpCode: 200 },
        { token: 'bad', error: 'not found', httpCode: 404 },
      ],
    });

    const records = [
      { token: 'ok', iframeName: 'frame1' },
      { token: 'bad', iframeName: 'frame2' },
    ];
    await expect(fetchRecordsByTokenIdComposableFlowDB(records, client, 'mockToken'))
      .rejects.toEqual({
        records: [{ 0: { token: 'ok', value: 'v', httpCode: 200 }, frameId: 'frame1' }],
        errors: [expect.objectContaining({ token: 'bad', frameId: 'frame2' })],
      });
  });

  it('rejects with a top-level { error } raw body on a request-level failure', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockRejectedValue({
      data: {
        error: {
          grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
        },
      },
      error: { code: 404, description: 'Vault not found.' },
    });

    await expect(
      fetchRecordsByTokenIdComposableFlowDB([{ token: 'token1', iframeName: 'frame1' }], client, 'mockToken'),
    ).rejects.toEqual({
      error: {
        grpcCode: 5, httpCode: 404, message: 'Vault not found.', httpStatus: 'Not Found', details: [],
      },
    });
  });

  it('carries tokenGroupName through and defaults frameId to empty for an unmapped token', () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [{ token: 'unmapped', value: 'v', tokenGroupName: 'grp', httpCode: 200 }],
    });

    return fetchRecordsByTokenIdComposableFlowDB(
      [{ token: 'token1', iframeName: 'frame1' }], client, 'mockToken',
    ).then((result) => {
      expect(result.records).toEqual([
        {
          0: {
            token: 'unmapped', value: 'v', tokenGroupName: 'grp', httpCode: 200,
          },
          frameId: '',
        },
      ]);
    });
  });

  it('defaults token/iframeName keys to empty string in the frameId map', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [{ token: 't', value: 'v', httpCode: 200 }],
    });

    // Records with neither token nor iframeName exercise the `?? ''` fallbacks
    // while the frame map is built.
    const result = await fetchRecordsByTokenIdComposableFlowDB([{}], client, 'mockToken');
    expect(result.records[0].frameId).toBe('');
  });

  it('defaults an error record frameId to empty for an unmapped token', async () => {
    const client = makeClient();
    jest.spyOn(client, 'request').mockResolvedValue({
      response: [{ token: 'unmapped-err', value: null, error: 'not found', httpCode: 404 }],
    });

    await expect(
      fetchRecordsByTokenIdComposableFlowDB([{ token: 'token1', iframeName: 'frame1' }], client, 'mockToken'),
    ).rejects.toEqual({
      errors: [expect.objectContaining({ token: 'unmapped-err', frameId: '' })],
    });
  });
});
