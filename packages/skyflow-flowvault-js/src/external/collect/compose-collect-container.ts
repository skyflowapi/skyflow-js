/*
Copyright (c) 2025 Skyflow, Inc.
*/
// flowDB composable collect container: the shared @core CoreComposableCollectContainer
// (controller-frame bootstrap, mount/grid layout, createMultipleElement, collect(),
// on(), the bus COMPOSABLE_CONTAINER handshake and updateListeners) bound to
// flowDB's collect response type, plus the injected divergence — create() (remaps
// the client-facing tableName→table and uses flowDB's collect-input validator),
// token handling (flowDB forces tokens on and does not validate) and
// SkyflowFlowDBError error mapping, and file upload: uploadFiles() for
// FILE_INPUT elements and the per-element listener behind a MULTI_FILE_INPUT
// element's uploadMultipleFiles(). The composable frame performs both uploads
// through FlowDB signed URLs.
import CoreComposableCollectContainer from '@core/external/collect/composable-collect-container';
import { COLLECT_TYPES, ELEMENT_EVENTS_TO_IFRAME } from '@core/constants';
import properties from '@core/properties';
import SkyflowError from '@core/errors';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import logs from '@core/utils/logs';
import { VariantCollectAdapter } from '@core/types';
import {
  CollectElementInput, CollectElementOptions, ICollectOptions, MessageType,
} from '../../utils/common';
import { CollectResponse, UploadFilesResponse } from '../../internal/internal-types';
import {
  validateCollectElementInput,
  validateCollectElementOptions,
  validateFlowDBAdditionalFieldsInCollect,
  validateFlowDBUpsertOptions,
  validateInitConfig,
} from '../../utils/validators';
import { printLog, parameterizedString } from '../../utils/logs-helper';
import SkyflowFlowDBError from '../../libs/skyflow-flowdb-error';
import collectVariant from './collect-variant';

const CLASS_NAME = 'ComposableContainer';
class ComposableContainer extends CoreComposableCollectContainer<
ICollectOptions, CollectResponse, CollectElementInput, CollectElementOptions
> {
  // flowDB collect key strategy (`skyflowId`/`tableName`); injected into each element.
  protected collectVariant: VariantCollectAdapter = collectVariant;

  protected validateCreateInput(input: CollectElementInput): void {
    validateCollectElementInput(input, this.context.logLevel);
  }

  // Map the client-facing `tableName` key onto the internal `table` name that the
  // rest of the collect pipeline consumes, and carry the file-input `accept`
  // list. `returnMockValue` reaches the element
  // via formatOptions (which spreads all options), so it is validated here — the
  // one create() seam with flowDB options — rather than folded into the fields.
  // eslint-disable-next-line class-methods-use-this
  protected buildCreateElementFields(
    input: CollectElementInput,
    options: CollectElementOptions,
  ): Record<string, unknown> {
    validateCollectElementOptions(options);
    return { table: input.tableName, accept: options?.allowedFileType };
  }

  // flowDB validates additionalFields/upsert against the flowDB key shapes
  // (tableName/uniqueColumns/data), then forces tokens on (flowDB has no
  // client-facing `tokens`). It does NOT delegate to the @core base validator,
  // whose upsert/additionalFields checks are privacyDB-shaped (table/column/fields).
  // eslint-disable-next-line class-methods-use-this
  protected validateCollectOptions(options: ICollectOptions): ICollectOptions {
    if (options?.additionalFields) {
      validateFlowDBAdditionalFieldsInCollect(options.additionalFields);
    }
    if (options?.upsert) {
      validateFlowDBUpsertOptions(options.upsert);
    }
    return { ...options, tokens: true } as ICollectOptions;
  }

  // eslint-disable-next-line class-methods-use-this
  protected wrapCollectError(err: any): any {
    return err ? new SkyflowFlowDBError(err) : err;
  }

  // Run from the base mount(): forwards each element's uploadMultipleFiles()
  // request to the composable frame with a fresh bearer token, as skyflow-js
  // does.
  protected registerElementListeners(): void {
    this.elementsList.forEach((element) => {
      const eventName = `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES}:${element.elementName}`;
      this.eventEmitter.on(eventName, (data, callback) => {
        this.getSkyflowBearerToken()?.then((authToken) => {
          printLog(parameterizedString(logs.infoLogs.BEARER_TOKEN_RESOLVED, CLASS_NAME),
            MessageType.LOG, this.context.logLevel);
          this.emitEvent(eventName, {
            elementName: element.name,
            data: {
              type: COLLECT_TYPES.FILE_UPLOAD,
              containerId: this.containerId,
            },
            clientConfig: this.getUploadClientConfig(authToken),
            options: { ...data?.options },
            errorMessages: this.customErrorMessages,
          });
        }).catch((err: any) => {
          printLog(`${err?.message}`, MessageType.ERROR, this.context.logLevel);
          // SkyflowFlowDBError has a truthy `error`, so the element rejects with it.
          callback(this.wrapCollectError(err));
        });
      });
    });
  }

  // Uploads every FILE_INPUT element in this container, as skyflow-js does.
  // Resolves with { fileUploadResponse } when every file landed; otherwise
  // rejects with { errorResponse } (plus { fileUploadResponse } for the files
  // that did land), or with a SkyflowError when the upload could not start.
  // `options` is accepted for the same signature as skyflow-js and is not used.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  uploadFiles = (options?: ICollectOptions): Promise<UploadFilesResponse> => (
    new Promise((resolve, reject) => {
      try {
        validateInitConfig(this.metaData.clientJSON.config);
        if (!this.elementsList || this.elementsList.length === 0) {
          throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_ELEMENTS_IN_COMPOSABLE, [], true);
        }
        if (!this.isMounted) {
          throw new SkyflowError(SKYFLOW_ERROR_CODE.COMPOSABLE_CONTAINER_NOT_MOUNTED, [], true);
        }
      } catch (err: any) {
        printLog(`${err.message}`, MessageType.ERROR, this.context.logLevel);
        reject(err);
        return;
      }
      const responseType = ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_FILE_CALL_RESPONSE
        + this.containerId;
      const onResponse = (event: MessageEvent) => {
        if (event?.origin !== properties.IFRAME_SECURE_ORIGIN
          || event.data?.type !== responseType) return;
        window.removeEventListener('message', onResponse);
        const data = event.data.data;
        if (data?.fileUploadResponse && !data?.errorResponse) {
          printLog(parameterizedString(logs.infoLogs.COLLECT_SUBMIT_SUCCESS, CLASS_NAME),
            MessageType.LOG, this.context.logLevel);
          resolve(data);
        } else {
          printLog(`${JSON.stringify(data?.errorResponse ?? data?.error ?? data)}`,
            MessageType.ERROR, this.context.logLevel);
          reject(data?.errorResponse ? data : this.wrapCollectError(data?.error ?? data));
        }
      };
      this.getSkyflowBearerToken()?.then((authToken) => {
        printLog(parameterizedString(logs.infoLogs.BEARER_TOKEN_RESOLVED, CLASS_NAME),
          MessageType.LOG, this.context.logLevel);
        window.addEventListener('message', onResponse);
        this.emitEvent(ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_CALL_REQUESTS + this.containerId, {
          data: {
            type: COLLECT_TYPES.FILE_UPLOAD,
            containerId: this.containerId,
          },
          clientConfig: this.getUploadClientConfig(authToken),
          errorMessages: this.customErrorMessages,
        });
      }).catch((err: any) => {
        printLog(`${err?.message}`, MessageType.ERROR, this.context.logLevel);
        reject(this.wrapCollectError(err));
      });
    })
  );

  private getUploadClientConfig(authToken: string) {
    return {
      vaultURL: this.metaData?.clientJSON?.config?.vaultURL,
      vaultID: this.metaData?.clientJSON?.config?.vaultID,
      authToken,
    };
  }
}
export default ComposableContainer;
