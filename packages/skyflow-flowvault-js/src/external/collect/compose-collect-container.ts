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
import { getElements } from '@core/libs/element-options';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import logs from '@core/utils/logs';
import { VariantCollectAdapter } from '@core/types';
import {
  CollectElementInput, CollectElementOptions, CollectElementUpdateOptions,
  FILE_UPLOAD_MESSAGES, FileUploadOptions, ICollectOptions, MessageType,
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
import FileUploadTracker from './file-upload-tracker';

const CLASS_NAME = 'ComposableContainer';
class ComposableContainer extends CoreComposableCollectContainer<
ICollectOptions, CollectResponse, CollectElementInput, CollectElementOptions,
CollectElementUpdateOptions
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
    validateCollectElementOptions(options, input.type);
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

  private fileUploads = new FileUploadTracker();

  // Run from the base mount(): forwards each element's uploadMultipleFiles()
  // request to the composable frame with a fresh bearer token. The element's
  // second argument (timeout, progress) arrives as `uploadOptions`.
  protected registerElementListeners(): void {
    this.elementsList.forEach((element) => {
      const eventName = `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES}:${element.elementName}`;
      const responseType = `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES_RESPONSE}:${element.elementName}`;
      this.eventEmitter.on(eventName, (data, callback) => {
        let upload: ReturnType<FileUploadTracker['begin']>;
        try {
          upload = this.fileUploads.begin(data?.uploadOptions);
        } catch (err: any) {
          printLog(`${err?.message}`, MessageType.ERROR, this.context.logLevel);
          // A SkyflowError has a truthy `error`, so the element rejects with it.
          callback(err);
          return;
        }
        const requestId = data?.requestId;
        // Stop tracking once the frame answers this call.
        const onResponse = (event: MessageEvent) => {
          if (event?.origin !== properties.IFRAME_SECURE_ORIGIN
            || event.data?.type !== responseType
            || event.data?.requestId !== requestId) return;
          window.removeEventListener('message', onResponse);
          upload.finish();
        };
        window.addEventListener('message', onResponse);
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
            requestId,
            uploadOptions: upload.wire(),
            errorMessages: this.customErrorMessages,
          });
        }).catch((err: any) => {
          window.removeEventListener('message', onResponse);
          upload.finish();
          printLog(`${err?.message}`, MessageType.ERROR, this.context.logLevel);
          // SkyflowFlowDBError has a truthy `error`, so the element rejects with it.
          callback(this.wrapCollectError(err));
        });
      });
    });
  }

  // Uploads every FILE_INPUT element in this container. Resolves with
  // { fileUploadResponse } when every file landed; otherwise rejects with
  // { errorResponse } (plus { fileUploadResponse } for the files that did land),
  // or with a SkyflowError when the upload could not start. `options` sets a
  // timeout and a progress callback (see FileUploadOptions).
  uploadFiles = (options?: FileUploadOptions): Promise<UploadFilesResponse> => (
    new Promise((resolve, reject) => {
      let upload: ReturnType<FileUploadTracker['begin']>;
      try {
        validateInitConfig(this.metaData.clientJSON.config);
        if (!this.elementsList || this.elementsList.length === 0) {
          throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_ELEMENTS_IN_COMPOSABLE, [], true);
        }
        if (!this.isMounted) {
          throw new SkyflowError(SKYFLOW_ERROR_CODE.COMPOSABLE_CONTAINER_NOT_MOUNTED, [], true);
        }
        // As in collect(): the iframe must be ready, or the request is lost.
        getElements(this.tempElements).forEach((element: any) => {
          if (!element?.isMounted) {
            throw new SkyflowError(SKYFLOW_ERROR_CODE.ELEMENTS_NOT_MOUNTED, [], true);
          }
        });
        upload = this.fileUploads.begin(options);
      } catch (err: any) {
        printLog(`${err.message}`, MessageType.ERROR, this.context.logLevel);
        reject(err);
        return;
      }
      const responseType = ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_FILE_CALL_RESPONSE
        + this.containerId;
      const onResponse = (event: MessageEvent) => {
        // Another uploadFiles() call on this container gets its own reply.
        if (event?.origin !== properties.IFRAME_SECURE_ORIGIN
          || event.data?.type !== responseType
          || event.data?.uploadId !== upload.uploadId) return;
        window.removeEventListener('message', onResponse);
        upload.finish();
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
            uploadOptions: upload.wire(),
            containerId: this.containerId,
          },
          clientConfig: this.getUploadClientConfig(authToken),
          errorMessages: this.customErrorMessages,
        });
      }).catch((err: any) => {
        upload.finish();
        printLog(`${err?.message}`, MessageType.ERROR, this.context.logLevel);
        reject(this.wrapCollectError(err));
      });
    })
  );

  // Stops this container's uploads that are still running, from uploadFiles()
  // and from its elements' uploadMultipleFiles(). Files already sent stay
  // uploaded; the rest come back in errorResponse with 'Upload cancelled.'.
  // Does nothing when no upload is running.
  // A vault request already in flight (upload links, metaData insert) is not
  // stopped; records it creates come back with their skyflowId.
  cancelFileUploads = (): void => {
    const uploadIds = this.fileUploads.cancelAll();
    if (uploadIds.length === 0) return;
    this.emitEvent(ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_CALL_REQUESTS + this.containerId, {
      data: { type: FILE_UPLOAD_MESSAGES.CANCEL, uploadIds },
    });
  };

  private getUploadClientConfig(authToken: string) {
    return {
      vaultURL: this.metaData?.clientJSON?.config?.vaultURL,
      vaultID: this.metaData?.clientJSON?.config?.vaultID,
      authToken,
    };
  }
}
export default ComposableContainer;
