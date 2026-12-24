import Client from "@core/client";
import { checkForElementMatchRule, checkForValueMatch } from "@core/helpers";
import { constructElementsInsertReq } from "@core/api-utils/collect";
import { getUpsertColumn, constructInsertRecordRequest, constructInsertRecordResponse, updateRecordsBySkyflowID, insertDataInMultipleFiles, insertDataInCollect, updateRecordsBySkyflowIDComposable, constructUpdateRecordRequest, constructUpdateRecordResponse } from "../../src/api-utils/collect";
import { ValidationRuleType } from "../../src/utils/common";
import SKYFLOW_ERROR_CODE from "@core/utils/constants";
import { parameterizedString } from "../../src/utils/logs-helper";
import { getAccessToken } from "@core/utils/bus-events";

jest.mock('@core/utils/bus-events', () => ({
    getAccessToken: jest.fn().mockResolvedValue('auth-token'),
  }));
describe("getUpsertColumn fn test", () => {
    const options = {
        upsert: [
            {
                table: 'test',
                column: 'column'
            }
        ]
    }
    test("return unique column", () => {
        const fnResponse = getUpsertColumn('test', options.upsert);
        expect(fnResponse).toStrictEqual('column');
    });
    test("return empty column", () => {
        const fnResponse = getUpsertColumn('testTwo', options.upsert);
        expect(fnResponse).toStrictEqual('');
    });
    test("upsert options as undefined", () => {
        const fnResponse = getUpsertColumn('test', undefined);
        expect(fnResponse).toStrictEqual('');
    });

});
let req = {
    'table1': {
        fields: {
            cvv: '122'
        }
    }
}
let update = {
    'table1': {
        fields: {
            cvv: '122'
        }
    }
}
let update2 = {
    'table1': {
        fields: {
            column: '122'
        }
    }
}
const options = {
    tokens: true,
    additionalFields: {
      records: [
        {
          table: "table1",
          fields: {
            name: 'name'
          },
        },
      ],
    },
  };
  const options2 = {
    tokens: true,
    additionalFields: {
      records: [
        {
          table: "table1",
          fields: {
            column: '122',
            skyflowID: 'table1'
          },
        },
      ],
    },
  };
describe("constructElementsInsertReq fn test", () => {

    test("constructElementsInsertReq error 1", () => {
         try{
            constructElementsInsertReq(req, update, options);
        }catch(err){
            expect(err.error.description).toEqual(parameterizedString(SKYFLOW_ERROR_CODE.DUPLICATE_ELEMENT_ADDITIONAL_FIELDS.description));
        }
    });
    test("constructElementsInsertReq error 2", () => {
        try{
           constructElementsInsertReq(req, update2, options);
       }catch(err){
           expect(err.error.description).toEqual(parameterizedString(SKYFLOW_ERROR_CODE.DUPLICATE_ELEMENT.description, 'name', 'table1'));
       }
   });
   test("constructElementsInsertReq error 2", () => {
    try{
       constructElementsInsertReq(req, update2, options2);
   }catch(err){
    expect(err.error.description).toEqual(parameterizedString(SKYFLOW_ERROR_CODE.DUPLICATE_ELEMENT.description));
}
});

});

class MockIFrameFormElement {
    state = { value: 'testValue' };

    isMatchEqual(index, value, rule) {
        return index % 2 === 0; 
    }
}

describe('checkForElementMatchRule', () => {
    it('should return false when validations array is null or undefined', () => {
        expect(checkForElementMatchRule(null)).toBe(false);
        expect(checkForElementMatchRule(undefined)).toBe(false);
    });

    it('should return false when validations array is empty', () => {
        expect(checkForElementMatchRule([])).toBe(false);
    });

    it('should return true when an ELEMENT_VALUE_MATCH_RULE type is found', () => {
        const validations = [
            { type: ValidationRuleType.ELEMENT_VALUE_MATCH_RULE, params: {} },
            { type: ValidationRuleType.ANOTHER_TYPE, params: {} },
        ];
        expect(checkForElementMatchRule(validations)).toBe(true);
    });

    it('should return false when no ELEMENT_VALUE_MATCH_RULE type is found', () => {
        const validations = [
            { type: ValidationRuleType.ANOTHER_TYPE, params: {} },
            { type: ValidationRuleType.DIFFERENT_TYPE, params: {} },
        ];
        expect(checkForElementMatchRule(validations)).toBe(false);
    });
});

describe('checkForValueMatch', () => {
    let element;

    beforeEach(() => {
        element = new MockIFrameFormElement();
    });

    it('should return false when validations array is null or undefined', () => {
        expect(checkForValueMatch(null, element)).toBe(false);
        expect(checkForValueMatch(undefined, element)).toBe(false);
    });

    it('should return false when validations array is empty', () => {
        expect(checkForValueMatch([], element)).toBe(false);
    });

    it('should return true when an ELEMENT_VALUE_MATCH_RULE type is found and isMatchEqual returns false', () => {
        const validations = [
            { type: ValidationRuleType.ELEMENT_VALUE_MATCH_RULE, params: {} },
        ];
        jest.spyOn(element, 'isMatchEqual').mockReturnValue(false);

        expect(checkForValueMatch(validations, element)).toBe(true);
    });

    it('should return false when an ELEMENT_VALUE_MATCH_RULE type is found but isMatchEqual returns true', () => {
        const validations = [
            { type: ValidationRuleType.ELEMENT_VALUE_MATCH_RULE, params: {} },
        ];
        jest.spyOn(element, 'isMatchEqual').mockReturnValue(true);

        expect(checkForValueMatch(validations, element)).toBe(false);
    });

    it('should return false when no ELEMENT_VALUE_MATCH_RULE type is found', () => {
        const validations = [
            { type: ValidationRuleType.ANOTHER_TYPE, params: {} },
        ];
        expect(checkForValueMatch(validations, element)).toBe(false);
    });
});

describe("constructUpdateRecordRequest", () => {
  test("should construct request with tokens true", () => {
    const updateData = {
      table: "table1",
      fields: { name: "John" },
      skyflowID: "id1",
    };
    const options = { tokens: true };
    const req = constructUpdateRecordRequest(updateData, options);
    expect(req).toEqual({
      record: { fields: { name: "John" } },
      tokenization: true,
    });
  });

  test("should construct request with tokens false", () => {
    const updateData = {
      table: "table1",
      fields: { name: "John" },
      skyflowID: "id1",
    };
    const options = { tokens: false };
    const req = constructUpdateRecordRequest(updateData, options);
    expect(req).toEqual({
      record: { fields: { name: "John" } },
      tokenization: false,
    });
  });

  test("should default tokens to false if not provided", () => {
    const updateData = {
      table: "table1",
      fields: { name: "John" },
      skyflowID: "id1",
    };
    const req = constructUpdateRecordRequest(updateData, {});
    expect(req).toEqual({
      record: { fields: { name: "John" } },
      tokenization: false,
    });
  });
});

describe("constructUpdateRecordResponse", () => {
  test("should construct response with tokens", () => {
    const responseBody = {
      skyflow_id: "id1",
      tokens: {
        name: "tok123",
        age: "tok456",
      },
    };
    const result = constructUpdateRecordResponse(responseBody, true);
    expect(result).toEqual({
      updatedField: {
        skyflowID: "id1",
        name: "tok123",
        age: "tok456",
      },
    });
  });

  test("should construct response without tokens", () => {
    const responseBody = {
      skyflow_id: "id1",
      tokens: null,
    };
    const result = constructUpdateRecordResponse(responseBody, false);
    expect(result).toEqual({
      updatedField: {
        skyflowID: "id1",
      },
    });
  });

  test("should construct response with tokens false and tokens present", () => {
    const responseBody = {
      skyflow_id: "id1",
      tokens: {
        name: "tok123",
      },
    };
    const result = constructUpdateRecordResponse(responseBody, false);
    expect(result).toEqual({
      updatedField: {
        skyflowID: "id1",
      },
    });
  });


});

describe("updateRecordsBySkyflowIDComposable", () => {

const buildClient = () => Client.fromJSON({config: { vaultID: 'vault123', vaultURL: 'https://vaulturl.com' } });

const buildUpdateRecords = (overrides = {}) => ({
    updateRecords: [
      {
        table: 'table1',
        fields: { table: 'table1', name: 'John', ...(overrides.fields || {}) },
        skyflowID: 'id1',
      },
    ],
  });

  test("resolves with tokenized fields when options.tokens=true", async () => {
    const mockClient = buildClient();
    jest.spyOn(mockClient, 'request').mockResolvedValue({
      skyflow_id: 'id1',
      tokens: { name: 'tok123' },
    });
    const skyflowRecords = buildUpdateRecords();
    await expect(updateRecordsBySkyflowIDComposable(skyflowRecords, mockClient, { tokens: true }, 'auth-token'))
      .resolves.toEqual({
        records: [
          {
            table: 'table1',
            fields: { skyflow_id: 'id1', name: 'tok123' },
          },
        ],
      });
  });

  test("resolves with non-tokenized fields when options.tokens=false", async () => {
    const mockClient = buildClient();
    jest.spyOn(mockClient, 'request').mockResolvedValue({ skyflow_id: 'id1' });
    const skyflowRecords = buildUpdateRecords();
    await expect(updateRecordsBySkyflowIDComposable(skyflowRecords, mockClient, { tokens: false }, 'auth-token'))
      .resolves.toEqual({
        records: [
          {
            table: 'table1',
            skyflow_id: 'id1',
          },
        ],
      });
  });

  test("rejects with errors array when single record fails", async () => {
    const mockClient = buildClient();
    jest.spyOn(mockClient, 'request').mockRejectedValue({ error: { code: 500, description: 'update failed' } });
    const skyflowRecords = buildUpdateRecords();
    await expect(updateRecordsBySkyflowIDComposable(skyflowRecords, mockClient, { tokens: true }, 'auth-token'))
      .rejects.toEqual({
        errors: [
          {
            error: { code: 500, description: 'update failed' },
          },
        ],
      });
  });

  test("rejects with mixed records & errors when partial failure occurs", async () => {
    const mockClient = buildClient();
    // First call succeeds, second fails
    jest.spyOn(mockClient, 'request')
      .mockResolvedValueOnce({ skyflow_id: 'id1', tokens: { name: 'tok123' } })
      .mockRejectedValueOnce({ error: { code: 400, description: 'bad request' } });
    const skyflowRecords = {
      updateRecords: [
        { table: 'table1', fields: { table: 'table1', name: 'John' }, skyflowID: 'id1' },
        { table: 'table1', fields: { table: 'table1', name: 'Jane' }, skyflowID: 'id2' },
      ],
    };
    await expect(updateRecordsBySkyflowIDComposable(skyflowRecords, mockClient, { tokens: true }, 'auth-token'))
      .rejects.toEqual({
        records: [
          { table: 'table1', fields: { skyflow_id: 'id1', name: 'tok123' } },
        ],
        errors: [
          { error: { code: 400, description: 'bad request' } },
        ],
      });
  });
});

describe('updateRecordsBySkyflowID', () => {
  const buildClient = () => ({
    config: { vaultID: 'vault123', vaultURL: 'https://vaulturl.com' },
    request: jest.fn(),
    toJSON: () => ({ metaData: { uuid: 'client-uuid' } }),
  });

  const buildUpdateRecords = (overrides = {}) => ({
    updateRecords: [
      {
        table: 'table1',
        fields: { table: 'table1', name: 'John', ...(overrides.fields || {}) },
        skyflowID: 'id1',
      },
    ],
  });

  beforeEach(() => {
    jest.clearAllMocks();
    getAccessToken.mockResolvedValue('auth-token');
  });

  test('resolves with tokenized records when tokens=true and all succeed', async () => {
    const client = buildClient();
    client.request.mockResolvedValue({ skyflow_id: 'id1', tokens: { name: 'tok123' } });
    const skyflowRecords = buildUpdateRecords();
    await expect(updateRecordsBySkyflowID(skyflowRecords, client, { tokens: true }))
      .resolves.toEqual([
        { table: 'table1', fields: { skyflow_id: 'id1', name: 'tok123' } },
      ]);
    expect(client.request).toHaveBeenCalledWith(expect.objectContaining({
      requestMethod: 'PUT',
      url: 'https://vaulturl.com/v1/vaults/vault123/table1/id1',
    }));
  });

  test('resolves with non-tokenized records when tokens=false and all succeed', async () => {
    const client = buildClient();
    client.request.mockResolvedValue({ skyflow_id: 'id1' });
    const skyflowRecords = buildUpdateRecords();
    await expect(updateRecordsBySkyflowID(skyflowRecords, client, { tokens: false }))
      .resolves.toEqual([
        { table: 'table1', skyflow_id: 'id1' },
      ]);
  });

  test('rejects with errors array when all fail', async () => {
    const client = buildClient();
    client.request.mockRejectedValue({ error: { code: 500, description: 'update failed' } });
    const skyflowRecords = buildUpdateRecords();
    await expect(updateRecordsBySkyflowID(skyflowRecords, client, { tokens: true }))
      .rejects.toEqual({
        errors: [
          { error: { code: 500, description: 'update failed' } },
        ],
      });
  });

  test('rejects with mixed records & errors when partial failure occurs', async () => {
    const client = buildClient();
    client.request
      .mockResolvedValueOnce({ skyflow_id: 'id1', tokens: { name: 'tok123' } })
      .mockRejectedValueOnce({ error: { code: 400, description: 'bad request' } });
    const skyflowRecords = {
      updateRecords: [
        { table: 'table1', fields: { table: 'table1', name: 'John' }, skyflowID: 'id1' },
        { table: 'table1', fields: { table: 'table1', name: 'Jane' }, skyflowID: 'id2' },
      ],
    };
    await expect(updateRecordsBySkyflowID(skyflowRecords, client, { tokens: true }))
      .rejects.toEqual({
        records: [
          { table: 'table1', fields: { skyflow_id: 'id1', name: 'tok123' } },
        ],
        errors: [
          { error: { code: 400, description: 'bad request' } },
        ],
      });
  });
});

// Copy of the released (POST + GET) request builder and response parser, kept
// here only to prove the new ones send the same POST ops and give customers the
// same output.
const legacyGetUpsertColumn = (tableName, upsert) => {
  let column = '';
  (upsert || []).forEach((o) => { if (o.table === tableName) column = o.column; });
  return column;
};
const legacyConstructInsertRecordRequest = (records, options = { tokens: true }) => {
  const requestBody = [];
  if (options?.tokens || options === null) {
    records.records.forEach((record, index) => {
      requestBody.push({
        method: 'POST', quorum: true, tableName: record.table, fields: record.fields,
        ...(options?.upsert ? { upsert: legacyGetUpsertColumn(record.table, options.upsert) } : {}),
      });
      requestBody.push({
        method: 'GET', tableName: record.table, ID: `$responses.${2 * index}.records.0.skyflow_id`, tokenization: true,
      });
    });
  } else {
    records.records.forEach((record) => {
      requestBody.push({
        method: 'POST', quorum: true, tableName: record.table, fields: record.fields,
        ...(options?.upsert ? { upsert: legacyGetUpsertColumn(record.table, options.upsert) } : {}),
      });
    });
  }
  return requestBody;
};
const legacyConstructInsertRecordResponse = (responseBody, tokens, records) => {
  if (tokens) {
    return {
      records: responseBody.responses
        .map((res, index) => {
          if (index % 2 !== 0) {
            const skyflowId = responseBody.responses[index - 1].records[0].skyflow_id;
            delete res.fields['*'];
            return { table: records[Math.floor(index / 2)].table, fields: { skyflow_id: skyflowId, ...res.fields } };
          }
          return res;
        }).filter((res, index) => index % 2 !== 0),
    };
  }
  return {
    records: responseBody.responses.map((res, index) => ({ table: records[index].table, skyflow_id: res.records[0].skyflow_id })),
  };
};

describe('constructInsertRecordRequest (no follow-up GET op)', () => {
  const records = {
    records: [
      { table: 'cards', fields: { card_number: '4111111111111111', email: 'a@x.io' } },
      { table: 'cards', fields: { cardholder_name: 'Jane' } },
      { table: 'customers', fields: { email: 'c@x.io' } },
    ],
  };

  test('tokens=true: one POST op per record with tokenization=true, no GET or ID ops', () => {
    const body = constructInsertRecordRequest(records, { tokens: true });
    expect(body).toStrictEqual([
      { method: 'POST', quorum: true, tableName: 'cards', fields: records.records[0].fields, tokenization: true },
      { method: 'POST', quorum: true, tableName: 'cards', fields: records.records[1].fields, tokenization: true },
      { method: 'POST', quorum: true, tableName: 'customers', fields: records.records[2].fields, tokenization: true },
    ]);
    body.forEach((op) => expect(op).not.toHaveProperty('ID'));
    expect(JSON.stringify(body)).not.toContain('$responses');
  });

  test('tokens=false: body unchanged from before, no tokenization key', () => {
    const body = constructInsertRecordRequest(records, { tokens: false });
    expect(body).toStrictEqual(legacyConstructInsertRecordRequest(records, { tokens: false }));
    body.forEach((op) => expect(op).not.toHaveProperty('tokenization'));
  });

  test('tokens=true: the POST ops are the old POST ops plus tokenization=true', () => {
    const options = { tokens: true, upsert: [{ table: 'cards', column: 'email' }] };
    const oldPostOps = legacyConstructInsertRecordRequest(records, options).filter((op) => op.method === 'POST');
    expect(constructInsertRecordRequest(records, options))
      .toStrictEqual(oldPostOps.map((op) => ({ ...op, tokenization: true })));
  });

  test.each([
    ['options omitted (default)', undefined, true],
    ['options null', null, true],
    ['tokens unset in options', {}, false],
    ['tokens false', { tokens: false }, false],
  ])('%s: tokens requested follows the previous rule', (_label, options, withTokens) => {
    const body = constructInsertRecordRequest(records, options);
    const hadGet = legacyConstructInsertRecordRequest(records, options).some((op) => op.method === 'GET');
    expect(hadGet).toBe(withTokens);
    body.forEach((op) => {
      if (withTokens) expect(op.tokenization).toBe(true);
      else expect(op).not.toHaveProperty('tokenization');
    });
  });

  test('tokens=true with upsert: upsert column per table, empty for tables not listed, tokenization kept', () => {
    const body = constructInsertRecordRequest(records, {
      tokens: true,
      upsert: [{ table: 'customers', column: 'email' }],
    });
    expect(body.map((op) => [op.method, op.upsert, op.tokenization])).toStrictEqual([
      ['POST', '', true], ['POST', '', true], ['POST', 'email', true],
    ]);
  });

  test('tokens=false with upsert: upsert kept, no tokenization key', () => {
    const body = constructInsertRecordRequest(records, { tokens: false, upsert: [{ table: 'cards', column: 'email' }] });
    expect(body.map((op) => op.upsert)).toStrictEqual(['email', 'email', '']);
    body.forEach((op) => expect(op).not.toHaveProperty('tokenization'));
  });

  test('no upsert key when the upsert option is absent', () => {
    constructInsertRecordRequest(records, { tokens: true }).forEach((op) => expect(op).not.toHaveProperty('upsert'));
  });
});

describe('constructInsertRecordResponse (tokens on the POST op)', () => {
  const records = [
    { table: 'cards', fields: {} },
    { table: 'cards', fields: {} },
    { table: 'customers', fields: {} },
  ];

  test('several records across two tables: tokens mapped to the right record by index', () => {
    const response = {
      vaultID: 'v1',
      responses: [
        { records: [{ skyflow_id: 'id-1', tokens: { card_number: 'tok-1', cardholder_name: 'tok-2' } }] },
        { records: [{ skyflow_id: 'id-2', tokens: { card_number: 'tok-3' } }] },
        { records: [{ skyflow_id: 'id-3', tokens: { email: 'tok-4' } }] },
      ],
    };
    expect(constructInsertRecordResponse(response, true, records)).toStrictEqual({
      records: [
        { table: 'cards', fields: { skyflow_id: 'id-1', card_number: 'tok-1', cardholder_name: 'tok-2' } },
        { table: 'cards', fields: { skyflow_id: 'id-2', card_number: 'tok-3' } },
        { table: 'customers', fields: { skyflow_id: 'id-3', email: 'tok-4' } },
      ],
    });
  });

  test('nested token objects stay nested', () => {
    const response = {
      responses: [{ records: [{ skyflow_id: 'id-1', tokens: { first_name: 'tok-f', primary_card: { card_number: 'tok-c', cvv: 'tok-v' } } }] }],
    };
    expect(constructInsertRecordResponse(response, true, [records[0]])).toStrictEqual({
      records: [{ table: 'cards', fields: { skyflow_id: 'id-1', first_name: 'tok-f', primary_card: { card_number: 'tok-c', cvv: 'tok-v' } } }],
    });
  });

  test('tokens=false: table + skyflow_id, as before', () => {
    const response = {
      responses: [
        { records: [{ skyflow_id: 'id-1' }] },
        { records: [{ skyflow_id: 'id-2' }] },
        { records: [{ skyflow_id: 'id-3' }] },
      ],
    };
    expect(constructInsertRecordResponse(response, false, records)).toStrictEqual({
      records: [
        { table: 'cards', skyflow_id: 'id-1' },
        { table: 'cards', skyflow_id: 'id-2' },
        { table: 'customers', skyflow_id: 'id-3' },
      ],
    });
  });

  // Bad 200s: the new parser must give the caller what the previous version gave for
  // the same bad response in its own POST + GET shape. Each case: [name, tokens, new body, previous body].
  const GET_OK = { fields: { skyflow_id: 'id-1', card_number: 't' } };
  const BAD_200 = [
    ['HTML body', true, '<html>gateway</html>', '<html>gateway</html>'],
    ['no responses key', true, {}, {}],
    ['null body', true, null, null],
    ['null entry', true, { responses: [null] }, { responses: [null, GET_OK] }],
    ['empty records', true, { responses: [{ records: [] }] }, { responses: [{ records: [] }, GET_OK] }],
    ['tokens null / GET without fields', true, { responses: [{ records: [{ skyflow_id: 'id-1', tokens: null }] }] }, { responses: [{ records: [{ skyflow_id: 'id-1' }] }, {}] }],
    ['tokens missing / GET without fields', true, { responses: [{ records: [{ skyflow_id: 'id-1' }] }] }, { responses: [{ records: [{ skyflow_id: 'id-1' }] }, {}] }],
    ['record without skyflow_id', true, { responses: [{ records: [{ tokens: { card_number: 't' } }] }] }, { responses: [{ records: [{}] }, { fields: { card_number: 't' } }] }],
    ['no tokenized column: tokens {} / GET only skyflow_id', true, { responses: [{ records: [{ skyflow_id: 'id-1', tokens: {} }] }] }, { responses: [{ records: [{ skyflow_id: 'id-1' }] }, { fields: { skyflow_id: 'id-1' } }] }],
    ['tokens false: null entry', false, { responses: [null] }, { responses: [null] }],
    ['tokens false: empty records', false, { responses: [{ records: [] }] }, { responses: [{ records: [] }] }],
    ['tokens false: record without skyflow_id', false, { responses: [{ records: [{}] }] }, { responses: [{ records: [{}] }] }],
    ['tokens false: tokens null is ignored', false, { responses: [{ records: [{ skyflow_id: 'id-1', tokens: null }] }] }, { responses: [{ records: [{ skyflow_id: 'id-1' }] }] }],
  ];
  const outcome = (fn) => {
    try { return { resolved: fn() }; } catch (e) { return { rejected: e.constructor.name }; }
  };

  test.each(BAD_200)('bad 200 (%s, tokens=%s): same outcome as the previous version', (_name, tokens, newBody, oldBody) => {
    const clone = (b) => JSON.parse(JSON.stringify(b));
    const before = outcome(() => legacyConstructInsertRecordResponse(clone(oldBody), tokens, [records[0]]));
    const after = outcome(() => constructInsertRecordResponse(clone(newBody), tokens, [records[0]]));
    expect(after).toStrictEqual(before);
  });

  test('bad 200 outcomes: the rejecting cases reject with a TypeError, as in the previous version', () => {
    const rejecting = BAD_200.filter(([name]) => !/skyflow_id|no tokenized|tokens null is ignored/.test(name));
    rejecting.forEach(([, tokens, newBody]) => {
      expect(() => constructInsertRecordResponse(JSON.parse(JSON.stringify(newBody)), tokens, [records[0]])).toThrow(TypeError);
    });
  });

  test('tokens=true with tokens: {} (record has no tokenized column): success, skyflow_id only in fields', () => {
    const response = { responses: [{ records: [{ skyflow_id: 'id-1', tokens: {} }] }] };
    expect(constructInsertRecordResponse(response, true, [records[0]])).toStrictEqual({
      records: [{ table: 'cards', fields: { skyflow_id: 'id-1' } }],
    });
  });

  test("'*' key in tokens is not returned, as the previous version removed it from the GET fields", () => {
    const vaultTokens = { '*': 'id-1', card_number: 'tok-1', primary_card: { cvv: 'tok-v' } };
    const response = { responses: [{ records: [{ skyflow_id: 'id-1', tokens: vaultTokens }] }] };
    const after = constructInsertRecordResponse(response, true, [records[0]]);
    expect(after).toStrictEqual({
      records: [{ table: 'cards', fields: { skyflow_id: 'id-1', card_number: 'tok-1', primary_card: { cvv: 'tok-v' } } }],
    });
    // same output as the previous version for its POST + GET response carrying '*'
    const before = legacyConstructInsertRecordResponse({
      responses: [{ records: [{ skyflow_id: 'id-1' }] }, { fields: { '*': 'id-1', skyflow_id: 'id-1', card_number: 'tok-1', primary_card: { cvv: 'tok-v' } } }],
    }, true, [records[0]]);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
    // the vault response itself is not modified
    expect(vaultTokens).toHaveProperty('*', 'id-1');
  });

  test('more entries than records: the extra entries are ignored', () => {
    const response = { responses: [{ records: [{ skyflow_id: 'id-1', tokens: {} }] }, { records: [{ skyflow_id: 'extra', tokens: {} }] }] };
    expect(constructInsertRecordResponse(response, true, [records[0]]).records).toHaveLength(1);
  });

  test('upsert onto a saved card sending card_number + name: only those tokens come back, no expiry', () => {
    const response = { responses: [{ records: [{ skyflow_id: 'id-saved', tokens: { card_number: 'tok-c', cardholder_name: 'tok-n', email: 'tok-e' } }] }] };
    expect(constructInsertRecordResponse(response, true, [records[0]])).toStrictEqual({
      records: [{ table: 'cards', fields: { skyflow_id: 'id-saved', card_number: 'tok-c', cardholder_name: 'tok-n', email: 'tok-e' } }],
    });
  });

  test('upsert of a new card and a saved card in one call: each record gets its own token set, in order', () => {
    const response = {
      responses: [
        { records: [{ skyflow_id: 'id-new', tokens: { card_number: 't1', cardholder_name: 't2', expiry_month: 't3', expiry_year: 't4', email: 't5' } }] },
        { records: [{ skyflow_id: 'id-saved', tokens: { card_number: 't6', cardholder_name: 't7', email: 't8' } }] },
      ],
    };
    const out = constructInsertRecordResponse(response, true, records.slice(0, 2));
    expect(out.records.map((r) => [r.fields.skyflow_id, Object.keys(r.fields).sort()])).toStrictEqual([
      ['id-new', ['card_number', 'cardholder_name', 'email', 'expiry_month', 'expiry_year', 'skyflow_id']],
      ['id-saved', ['card_number', 'cardholder_name', 'email', 'skyflow_id']],
    ]);
  });

  test('upsert of a saved card with the same values: tokens for every column sent', () => {
    const tokensSent = { card_number: 't1', cardholder_name: 't2', expiry_month: 't3', expiry_year: 't4', email: 't5' };
    const response = { responses: [{ records: [{ skyflow_id: 'id-saved', tokens: tokensSent }] }] };
    expect(constructInsertRecordResponse(response, true, [records[0]]).records[0].fields)
      .toStrictEqual({ skyflow_id: 'id-saved', ...tokensSent });
  });

  test('customer-facing output identical to before, tokens=true (old POST+GET response vs new POST response)', () => {
    const oldResponse = {
      vaultID: 'v1',
      responses: [
        { records: [{ skyflow_id: 'id-1' }] },
        { fields: { '*': 'id-1', skyflow_id: 'id-1', card_number: 'tok-1', primary_card: { cvv: 'tok-v' } } },
        { records: [{ skyflow_id: 'id-2' }] },
        { fields: { '*': 'id-2', skyflow_id: 'id-2', email: 'tok-4' } },
      ],
    };
    const newResponse = {
      vaultID: 'v1',
      responses: [
        { records: [{ skyflow_id: 'id-1', tokens: { card_number: 'tok-1', primary_card: { cvv: 'tok-v' } } }] },
        { records: [{ skyflow_id: 'id-2', tokens: { email: 'tok-4' } }] },
      ],
    };
    const twoRecords = [records[0], records[2]];
    const before = legacyConstructInsertRecordResponse(oldResponse, true, twoRecords);
    const after = constructInsertRecordResponse(newResponse, true, twoRecords);
    expect(after).toStrictEqual(before);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });

  test('customer-facing output identical to before, tokens=false (same response both ways)', () => {
    const response = { vaultID: 'v1', responses: [{ records: [{ skyflow_id: 'id-1' }] }, { records: [{ skyflow_id: 'id-3' }] }] };
    const twoRecords = [records[0], records[2]];
    const before = legacyConstructInsertRecordResponse(JSON.parse(JSON.stringify(response)), false, twoRecords);
    const after = constructInsertRecordResponse(response, false, twoRecords);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });
});

describe('insertDataInCollect', () => {
  const buildClient = () => ({
    config: { vaultID: 'vault123', vaultURL: 'https://vaulturl.com' },
    request: jest.fn(),
  });

  const finalInsertRecords = { records: [ { table: 'table1', fields: { cvv: '122' } } ] };

  test('success path with tokens=true constructs tokenized response', async () => {
    const client = buildClient();
    const options = { tokens: true };
    const recordsPayload = { records: [{ table: 'table1', fields: { cvv: '122' } }] };
    // One POST response per record; tokens come on the POST (no GET op).
    client.request.mockResolvedValue({
      responses: [
        { records: [{ skyflow_id: 'sky123', tokens: { cvv: 'tok-cvv-999' } }] },
      ],
    });
  const result = await insertDataInCollect(recordsPayload.records, client, options, finalInsertRecords, 'auth-token');
    expect(result).toEqual({
      records: [
        {
          table: 'table1',
          fields: { skyflow_id: 'sky123', cvv: 'tok-cvv-999' },
        },
      ],
    });
    // Ensure request invoked with proper vault path/method
    expect(client.request).toHaveBeenCalledWith(expect.objectContaining({
      requestMethod: 'POST',
      url: 'https://vaulturl.com/v1/vaults/vault123',
    }));
  });

  test('success path with tokens=false constructs non-tokenized response', async () => {
    const client = buildClient();
    const options = { tokens: false };
    const recordsPayload = { records: [{ table: 'table1', fields: { cvv: '122' } }] };
    client.request.mockResolvedValue({
      responses: [
        { records: [{ skyflow_id: 'sky123' }] },
      ],
    });
  const result = await insertDataInCollect(recordsPayload.records, client, options, finalInsertRecords, 'auth-token');
    expect(result).toEqual({
      records: [
        { table: 'table1', skyflow_id: 'sky123' },
      ],
    });
  });

  test('error path returns wrapped errors array', async () => {
    const client = buildClient();
    const options = { tokens: true };
    const recordsPayload = { records: [{ table: 'table1', fields: { cvv: '122' } }] };
    client.request.mockRejectedValue({ error: { code: 500, description: 'insert failed' } });
  const result = await insertDataInCollect(recordsPayload.records, client, options, finalInsertRecords, 'auth-token');
    expect(result).toEqual({
      errors: [
        { error: { code: 500, description: 'insert failed' } },
      ],
    });
  });
});

describe('insertDataInCollect with a bad 200 response', () => {
  test.each([
    ['empty records', { responses: [{ records: [] }] }],
    ['tokens null', { responses: [{ records: [{ skyflow_id: 'sky123', tokens: null }] }] }],
    ['HTML body', '<html>oops</html>'],
  ])('%s: resolves with an errors entry (as the previous version did), not a record', async (_label, body) => {
    const client = { config: { vaultID: 'vault123', vaultURL: 'https://vaulturl.com' }, request: jest.fn().mockResolvedValue(body) };
    const finalInsertRecords = { records: [{ table: 'table1', fields: { cvv: '122' } }] };
    const result = await insertDataInCollect(finalInsertRecords.records, client, { tokens: true }, finalInsertRecords, 'auth-token');
    expect(result).toStrictEqual({ errors: [{ error: { code: undefined, description: undefined, type: undefined } }] });
  });
});

describe('insertDataInMultipleFiles', () => {
  const buildClient = () => ({
    config: { vaultID: 'vault123', vaultURL: 'https://vaulturl.com' },
    request: jest.fn(),
  });

  const finalInsertRecords = { records: [ { table: 'files_table', fields: { file_ref: 'ref1' } } ] };

  test('success path tokens=true aggregates tokenized file fields', async () => {
    const client = buildClient();
    const options = { tokens: true };
    const recordsPayload = { records: [{ table: 'files_table', fields: { file_ref: 'ref1' } }] };
    client.request.mockResolvedValue({
      responses: [
        { records: [{ skyflow_id: 'file123', tokens: { file_ref: 'tok-file-abc' } }] },
      ],
    });
  const result = await insertDataInMultipleFiles(recordsPayload.records, client, options, finalInsertRecords, 'auth-token');
    expect(result).toEqual({
      records: [
        {
          table: 'files_table',
          fields: { skyflow_id: 'file123', file_ref: 'tok-file-abc' },
        },
      ],
    });
  });

  test('success path tokens=false returns skyflow_id only', async () => {
    const client = buildClient();
    const options = { tokens: false };
    const recordsPayload = { records: [{ table: 'files_table', fields: { file_ref: 'ref1' } }] };
    client.request.mockResolvedValue({
      responses: [
        { records: [{ skyflow_id: 'file123' }] },
      ],
    });
  const result = await insertDataInMultipleFiles(recordsPayload.records, client, options, finalInsertRecords, 'auth-token');
    expect(result).toEqual({
      records: [
        { table: 'files_table', skyflow_id: 'file123' },
      ],
    });
  });

  test('error path returns wrapped errors array (multiple files)', async () => {
    const client = buildClient();
    const options = { tokens: true };
    const recordsPayload = { records: [{ table: 'files_table', fields: { file_ref: 'ref1' } }] };
    client.request.mockRejectedValue({ error: { code: 400, description: 'file upload failed' } });
  const result = await insertDataInMultipleFiles(recordsPayload.records, client, options, finalInsertRecords, 'auth-token');
    expect(result).toEqual({
      errors: [
        { error: { code: 400, description: 'file upload failed' } },
      ],
    });
  });
});
