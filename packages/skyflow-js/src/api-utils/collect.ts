/*
Copyright (c) 2022 Skyflow, Inc.
*/
import omit from 'lodash/omit';
import { getAccessToken } from '@core/utils/bus-events';
import Client from '@core/client';
import {
  IFileUploadRecord,
  IInsertRecordInput, IInsertRecord,
  MessageType, LogLevel,
  InsertResponse,
  IUpdateRequest,
  IUpdateOptions,
  UpdateResponse,
  UpdateResponseType,
} from '../utils/common';
import { printLog } from '../utils/logs-helper';
import { BatchInsertRequestBody } from '../internal/internal-types';

export interface IUpsertOptions{
  table: string,
  column:string,
}

export const getUpsertColumn = (tableName: string, options:Array<IUpsertOptions> | undefined) => {
  let uniqueColumn = '';
  if (options) {
    options.forEach((upsertOptions) => {
      if (tableName === upsertOptions.table) {
        uniqueColumn = upsertOptions.column;
      }
    });
  }

  return uniqueColumn;
};
// One POST op per record. When tokens are requested the op carries
// `tokenization: true`, so the POST itself returns the tokens and no follow-up
// GET op is needed. When they are not, the op is unchanged (no `tokenization`
// key). "Tokens requested" keeps the previous rule: a truthy `tokens`, or null
// options; omitted options default to `{ tokens: true }`.
export const constructInsertRecordRequest = (
  records: IInsertRecordInput,
  options: Record<string, any> = { tokens: true },
): Array<BatchInsertRequestBody> => {
  const withTokens = Boolean(options?.tokens) || options === null;
  return records.records.map((record) => ({
    method: 'POST',
    quorum: true,
    tableName: record.table,
    fields: record.fields,
    ...(withTokens ? { tokenization: true } : {}),
    ...(options?.upsert ? { upsert: getUpsertColumn(record.table, options.upsert) } : {}),
  }));
};

// The vault returns one responses[] entry per POST op, in request order, so
// record i is read from responses[i].records[0]. With tokenization that entry
// carries `tokens` (possibly nested), which are returned under `fields` next to
// `skyflow_id`, as the GET result used to be.
export const constructInsertRecordResponse = (
  responseBody: any,
  tokens: boolean,
  records: IInsertRecord[],
): InsertResponse => {
  const inputRecords = records || [];
  const responses = responseBody?.responses;
  if (!Array.isArray(responses)) {
    throw new TypeError("Invalid insert response: no 'responses' array");
  }
  // Cast keeps the public InsertResponse type untouched: as before, the
  // tokens=false shape ({ table, skyflow_id }) has no `fields`.
  return {
    records: inputRecords.map((inputRecord, index): any => {
      const record = responses[index]?.records?.[0];
      if (!record) {
        throw new TypeError(`Invalid insert response: no record for index ${index}`);
      }
      if (tokens) {
        const recordTokens = record.tokens;
        if (recordTokens === null || recordTokens === undefined) {
          throw new TypeError(`Invalid insert response: no tokens for record ${index}`);
        }
        return {
          table: inputRecord.table,
          fields: {
            skyflow_id: record.skyflow_id,
            ...omit(recordTokens, '*'),
          },
        };
      }
      return {
        table: inputRecord.table,
        skyflow_id: record.skyflow_id,
      };
    }),
  };
};

export const constructUpdateRecordRequest = (
  updateData: IUpdateRequest,
  options: IUpdateOptions = { tokens: true },
) => {
  const tokenization = options?.tokens ?? false;

  return {
    record: {
      fields: updateData.fields,
    },
    tokenization,
  };
};

export const constructUpdateRecordResponse = (
  responseBody: any,
  tokenization: boolean,
): UpdateResponse => {
  const result: UpdateResponseType = {
    skyflowID: responseBody.skyflow_id,
  };

  if (tokenization && responseBody.tokens) {
    Object.entries(responseBody.tokens).forEach(([key, value]) => {
      result[key] = value;
    });
  }

  return {
    updatedField: result,
  };
};

export const constructFinalUpdateRecordResponse = (
  responseBody: any,
  tokens: boolean,
  records: any,
) => {
  if (tokens) {
    return {
      table: records.table,
      fields: {
        skyflow_id: records.skyflowID,
        ...responseBody.tokens,
      },
    };
  }
  return {
    table: records.table,
    skyflow_id: responseBody.skyflow_id,
  };
};

// Shapes the vault's file upload response for the client. `fileMetadata` is returned
// by the vault when the request carries `returnFileMetadata: true`, which every upload
// path sets; it is passed through untouched ({ fileName, fileSize, fileType }).
export const constructUploadResponse = (response): IFileUploadRecord => {
  const data = typeof response === 'string' ? JSON.parse(response) : response;
  // Returns a plain object: a stringified entry would reach the caller with escaped
  // quotes inside `fileUploadResponse` and force a second JSON.parse.
  return {
    skyflow_id: data.skyflowID,
    ...(data.fileMetadata ? { fileMetadata: data.fileMetadata } : {}),
  };
};

// keyify / checkDuplicateColumns / constructElementsInsertReq moved to
// @core/api-utils/collect (variant-neutral request assembly).

const updateRecordsInVault = (
  skyflowIdRecord: IInsertRecord,
  client: Client,
  authToken: string,
  options,
) => {
  const table = skyflowIdRecord.fields.table;
  const skyflowID = skyflowIdRecord?.skyflowID;
  skyflowIdRecord.fields = omit(skyflowIdRecord.fields, 'table');
  skyflowIdRecord.fields = omit(skyflowIdRecord.fields, 'skyflowID');
  return client.request({
    body: JSON.stringify({
      record: {
        fields: { ...skyflowIdRecord.fields },
      },
      tokenization: options?.tokens !== undefined ? options.tokens : true,
    }),
    requestMethod: 'PUT',
    url: `${client.config.vaultURL}/v1/vaults/${client.config.vaultID}/${table}/${skyflowID}`,
    headers: {
      authorization: `Bearer ${authToken}`,
      'content-type': 'application/json',
    },
  });
};

export const updateRecordsBySkyflowID = async (
  skyflowIdRecords,
  client: Client,
  options,
) => new Promise((rootResolve, rootReject) => {
  let updateResponseSet: Promise<any>[];
  const clientId = client.toJSON()?.metaData?.uuid || '';
  getAccessToken(clientId).then((authToken) => {
    updateResponseSet = skyflowIdRecords.updateRecords.map(
      (skyflowIdRecord: IInsertRecord) => new Promise((resolve, reject) => {
        updateRecordsInVault(skyflowIdRecord, client, authToken as string, options)
          .then((resolvedResult: any) => {
            const resp = constructFinalUpdateRecordResponse(
              resolvedResult, options?.tokens, skyflowIdRecord,
            );
            resolve(resp);
          },
          (rejectedResult) => {
            let errorResponse = rejectedResult;
            if (rejectedResult && rejectedResult.error) {
              errorResponse = {
                error: {
                  code: rejectedResult?.error?.code,
                  description: rejectedResult?.error?.description,
                  type: rejectedResult?.error?.type,
                },
              };
            }
            printLog(rejectedResult.error?.description || '', MessageType.ERROR, LogLevel.ERROR);
            reject(errorResponse);
          }).catch((error) => {
            reject(error);
          });
      }),
    );
    Promise.allSettled(updateResponseSet).then((resultSet: any) => {
      const recordsResponse: any[] = [];
      const errorsResponse: any[] = [];
      resultSet.forEach((result: { status: string; value: any; reason?: any; }) => {
        if (result.status === 'fulfilled') {
          recordsResponse.push(result.value);
        } else {
          errorsResponse.push(result.reason);
        }
      });

      if (errorsResponse.length === 0) {
        rootResolve(recordsResponse);
      } else if (recordsResponse.length === 0) rootReject({ errors: errorsResponse });
      else rootReject({ records: recordsResponse, errors: errorsResponse });
    });
  }).catch((err) => {
    rootReject(err);
  });
});

export const updateRecordsBySkyflowIDComposable = async (
  skyflowIdRecords,
  client: Client,
  options,
  authToken: string,
) => new Promise((rootResolve, rootReject) => {
  let updateResponseSet: Promise<any>[];
  // eslint-disable-next-line prefer-const
  updateResponseSet = skyflowIdRecords?.updateRecords?.map(
    (skyflowIdRecord: IInsertRecord) => new Promise((resolve, reject) => {
      updateRecordsInVault(skyflowIdRecord, client, authToken, options)
        ?.then((resolvedResult: any) => {
          const resp = constructFinalUpdateRecordResponse(
            resolvedResult,
            options?.tokens,
            skyflowIdRecord,
          );
          resolve(resp);
        },
        (rejectedResult) => {
          let errorResponse = rejectedResult;
          if (rejectedResult?.error) {
            errorResponse = {
              error: {
                code: rejectedResult?.error?.code,
                description: rejectedResult?.error?.description,
                type: rejectedResult?.error?.type,
              },
            };
          }
          printLog(rejectedResult?.error?.description ?? '', MessageType.ERROR, LogLevel.ERROR);
          reject(errorResponse);
        })?.catch((error) => {
          reject(error);
        });
    }),
  );
  Promise.allSettled(updateResponseSet)?.then((resultSet: any) => {
    const recordsResponse: any[] = [];
    const errorsResponse: any[] = [];
    resultSet?.forEach((result: { status: string; value: any; reason?: any; }) => {
      if (result?.status === 'fulfilled') {
        recordsResponse?.push(result?.value);
      } else {
        errorsResponse?.push(result?.reason);
      }
    });

    if (errorsResponse?.length === 0) {
      rootResolve({ records: recordsResponse });
    } else if (recordsResponse?.length === 0) {
      rootReject({ errors: errorsResponse });
    } else {
      rootReject({ records: recordsResponse, errors: errorsResponse });
    }
  });
});

export const insertDataInCollect = async (
  records,
  client: Client,
  options,
  finalInsertRecords,
  authToken: string,
) => new Promise((resolve) => {
  let insertResponse: any;
  let insertErrorResponse: any;
  client
    ?.request({
      body: JSON.stringify({
        records,
      }),
      requestMethod: 'POST',
      url: `${client.config.vaultURL}/v1/vaults/${client.config.vaultID}`,
      headers: {
        authorization: `Bearer ${authToken}`,
        'content-type': 'application/json',
      },
    })
    ?.then((response: any) => {
      insertResponse = constructInsertRecordResponse(
        response,
        options?.tokens,
        finalInsertRecords?.records,
      );
      resolve(insertResponse);
    })
    ?.catch((error) => {
      insertErrorResponse = {
        errors: [
          {
            error: {
              code: error?.error?.code,
              description: error?.error?.description,
              type: error?.error?.type,
            },
          },
        ],
      };
      resolve(insertErrorResponse);
    });
});

export const insertDataInMultipleFiles = async (
  records,
  client: Client,
  options,
  finalInsertRecords,
  authToken: string,
) => new Promise((resolve) => {
  let insertResponse: any;
  let insertErrorResponse: any;
  client
    ?.request({
      body: JSON.stringify({
        records,
      }),
      requestMethod: 'POST',
      url: `${client.config.vaultURL}/v1/vaults/${client.config.vaultID}`,
      headers: {
        authorization: `Bearer ${authToken}`,
        'content-type': 'application/json',
      },
    })
    ?.then((response: any) => {
      insertResponse = constructInsertRecordResponse(
        response,
        options?.tokens,
        finalInsertRecords?.records,
      );
      resolve(insertResponse);
    })
    ?.catch((error) => {
      insertErrorResponse = {
        errors: [
          {
            error: {
              code: error?.error?.code,
              description: error?.error?.description,
              type: error?.error?.type,
            },
          },
        ],
      };
      resolve(insertErrorResponse);
    });
});

// checkForElementMatchRule / checkForValueMatch moved to @core/helpers
// (variant-neutral frame leaf-helpers). Frame code imports them from @core.
