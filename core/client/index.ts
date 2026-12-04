/*
Copyright (c) 2022 Skyflow, Inc.
*/

// Variant-neutral HTTP client (transport), lifted to @core (Task 4.7). The two
// packages shipped byte-identical clients apart from import sourcing; the body
// wires only @core (neutral SkyflowError base, constants, logs, types). The
// sky-metadata header's SDK identity comes from this bundle's build-injected
// SDK_NAME/SDK_VERSION globals (present in every build, including the iframe),
// passed to the shared @core getMetaObject — no runtime variant registry.
import { ContentType, SKY_METADATA_HEADER } from '@core/constants';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import logs from '@core/utils/logs';
import SkyflowError from '@core/errors';
import { getMetaObject } from '@core/utils/metrics-helper';
import {
  ISkyflow, ClientMetadata, ErrorMessages, ErrorType,
} from '@core/types';

export interface IClientRequest {
  body?: Document | XMLHttpRequestBodyInit | null;
  headers?: Record<string, string>;
  requestMethod:
  | 'GET'
  | 'HEAD'
  | 'POST'
  | 'PUT'
  | 'DELETE'
  | 'CONNECT'
  | 'OPTIONS'
  | 'PATCH';
  url: string;
  // Opt-in: resolve a successful response as { body, requestId } so the caller
  // can report the x-request-id. Off by default; existing callers get the body.
  withRequestId?: boolean;
  // Opt-in: fail the request after this many milliseconds. Unset or 0 means no
  // timeout (the default for every existing caller).
  timeout?: number;
}

export interface SdkInfo {
  sdkName: string;
  sdkVersion: string;
}

export interface ClientToJSON {
  config: ISkyflow;
  metaData: ClientMetadata;
}

class Client {
  config: ISkyflow;

  #metaData: ClientMetadata;

  errorMessagesList: Partial<ErrorMessages> = {};

  constructor(config: ISkyflow, metadata: ClientMetadata) {
    this.config = config;
    this.#metaData = metadata;
  }

  setErrorMessages(messages: ErrorMessages) {
    this.errorMessagesList = {
      ...messages,
    };
  }

  // eslint-disable-next-line class-methods-use-this
  #getErrorTypeKey(value: number): ErrorType | string {
    const valStr = String(value);
    const key = (Object.keys(ErrorType) as Array<keyof typeof ErrorType>)
      .find((keys) => ErrorType[keys] === valStr);
    return key ? ErrorType[key] : String(value);
  }

  toJSON(): ClientToJSON {
    return {
      config: this.config,
      metaData: this.#metaData,
    };
  }

  static fromJSON(json: ClientToJSON) {
    return new Client(json.config, json.metaData);
  }

  request = (request: IClientRequest) => new Promise((resolve, reject) => {
    const httpRequest = new XMLHttpRequest();
    if (!httpRequest) {
      reject(new SkyflowError(SKYFLOW_ERROR_CODE.CONNECTION_ERROR, [], true));
      return;
    }

    httpRequest.open(request.requestMethod, request.url);
    // The existing ontimeout handler below rejects with the TIMEOUT error.
    if (request.timeout && request.timeout > 0) {
      httpRequest.timeout = request.timeout;
    }

    if (request.headers) {
      const metaDataObject = getMetaObject(
        { name: SDK_NAME, version: SDK_VERSION },
        this.#metaData,
        navigator,
      );
      request.headers[SKY_METADATA_HEADER] = JSON.stringify(metaDataObject);
      const headers = request.headers;
      Object.keys(request.headers).forEach((key) => {
        if (!(key === 'content-type' && headers[key] && headers[key].includes(ContentType.FORMDATA))) {
          httpRequest.setRequestHeader(key, headers[key]);
        }
      });
    }

    if (request.headers?.['content-type']?.includes(ContentType.FORMURLENCODED)
      || request.headers?.['content-type']?.includes(ContentType.FORMDATA)) {
      httpRequest.send(request.body);
    } else {
      /* Earlier we were stringifying here, but due to TS, we're stringifying
        at the point where we are creating the request. Since the body parameter
        doesn't accept JSON object.
      */
      httpRequest.send(request.body);
    }

    httpRequest.onload = () => {
      const responseHeaders = httpRequest.getAllResponseHeaders();
      const headersList = responseHeaders.trim().split(/[\r\n]+/);
      const headerMap = {};
      headersList.forEach((line) => {
        const parts = line.split(': ');
        const header = parts.shift() || '';
        const value = parts.join(': ');
        headerMap[header] = value;
      });
      const contentType = headerMap['content-type'];
      const requestId = headerMap['x-request-id'];
      // Opt-in: also carry the x-request-id on the rejected error.
      const rejectWith = (error: SkyflowError) => {
        if (request.withRequestId && requestId) {
          (error as SkyflowError & { requestId?: string }).requestId = requestId;
        }
        reject(error);
      };
      if (httpRequest.status < 200 || httpRequest.status >= 400) {
        const overrideCodes = [400, 401, 403, 404, 429, 500, 502, 503];
        if (contentType && contentType.includes('application/json')) {
          let description = JSON.parse(httpRequest.response);
          if (description?.error?.message) {
            description = requestId ? `${description?.error?.message} - requestId: ${requestId}` : description?.error?.message;
          }
          if (overrideCodes.includes(httpRequest.status)) {
            description = this.errorMessagesList[httpRequest.status] ?? description;
          }
          rejectWith(new SkyflowError({
            code: httpRequest.status,
            description,
            type: this.#getErrorTypeKey(httpRequest.status),
          }, [], true));
        } else if (contentType && contentType.includes('text/plain')) {
          let description = requestId ? `${httpRequest.response} - requestId: ${requestId}` : httpRequest.response;
          if (overrideCodes.includes(httpRequest.status)) {
            description = this.errorMessagesList[httpRequest.status] ?? description;
          }
          rejectWith(new SkyflowError({
            code: httpRequest.status,
            description,
            type: this.#getErrorTypeKey(httpRequest.status),
          }, [], true));
        } else {
          let description = requestId ? `${logs.errorLogs.ERROR_OCCURED} - requestId: ${requestId}` : logs.errorLogs.ERROR_OCCURED;
          if (overrideCodes.includes(httpRequest.status)) {
            description = this.errorMessagesList[httpRequest.status] ?? description;
          }
          rejectWith(new SkyflowError({
            code: httpRequest.status,
            description,
            type: this.#getErrorTypeKey(httpRequest.status),
          }, [], true));
        }
      }
      const body = contentType && contentType.includes('application/json')
        ? JSON.parse(httpRequest.response)
        : httpRequest.response;
      resolve(request.withRequestId ? { body, requestId } : body);
    };

    httpRequest.onerror = () => {
      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      if (isOffline) {
        reject(new SkyflowError({
          code: httpRequest.status,
          description: this.errorMessagesList.OFFLINE
             ?? SKYFLOW_ERROR_CODE.OFFLINE_ERROR.description,
          type: ErrorType.OFFLINE,
        }, [], true));
        return;
      }
      if (httpRequest.status === 0) {
        reject(new SkyflowError({
          code: httpRequest.status,
          description: this.errorMessagesList.NETWORK_GENERIC
             ?? SKYFLOW_ERROR_CODE.GENERIC_ERROR.description,
          type: ErrorType.NETWORK_GENERIC,
        }, [], true));
        return;
      }
      reject(new SkyflowError({
        code: httpRequest.status,
        description: this.errorMessagesList.NETWORK_GENERIC
             ?? SKYFLOW_ERROR_CODE.GENERIC_ERROR.description,
        type: ErrorType.NETWORK_GENERIC,
      }, [], true));
    };

    httpRequest.ontimeout = () => {
      reject(new SkyflowError({
        code: httpRequest.status,
        description: this.errorMessagesList.TIMEOUT
             ?? SKYFLOW_ERROR_CODE.TIMEOUT_ERROR.description,
        type: ErrorType.TIMEOUT,
      }, [], true));
    };

    httpRequest.onabort = () => {
      reject(new SkyflowError({
        code: httpRequest.status,
        description: this.errorMessagesList.ABORT
             ?? SKYFLOW_ERROR_CODE.ABORT_ERROR.description,
        type: ErrorType.ABORT,
      }, [], true));
    };
  });
}

export default Client;
