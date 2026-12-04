/*
Copyright (c) 2025 Skyflow, Inc.
*/
// flowDB collect container: the shared @core CollectContainer base bound to
// flowDB's collect option/response types, plus the injected divergence —
// create() (remaps the client-facing tableName→table and uses flowDB's
// collect-input validator), token handling (flowDB forces tokens on and does
// not validate), SkyflowFlowDBError error mapping, and uploadFiles() for
// FILE_INPUT elements (uploaded by the skyflow-frame controller through FlowDB
// signed URLs). The element interfaces are re-exported from @core under the
// same public names (imported as './collect-container').
import bus from 'framebus';
import CoreCollectContainer, {
  ICollectElementBase,
} from '@core/external/collect/collect-container';
import { COLLECT_TYPES, ELEMENT_EVENTS_TO_IFRAME } from '@core/constants';
import properties from '@core/properties';
import SkyflowError from '@core/errors';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import logs from '@core/utils/logs';
import { VariantCollectAdapter } from '@core/types';
import {
  validateCollectContainerElementType,
  validateCollectElementInput,
  validateCollectElementOptions,
  validateFlowDBAdditionalFieldsInCollect,
  validateFlowDBUpsertOptions,
  validateInitConfig,
} from '../../utils/validators';
import {
  CollectElementInput, CollectElementOptions, CollectElementUpdateOptions, ICollectOptions,
  FILE_UPLOAD_MESSAGES, FileUploadOptions, MessageType,
} from '../../utils/common';
import { CollectResponse, UploadFilesResponse } from '../../internal/internal-types';
import { printLog, parameterizedString } from '../../utils/logs-helper';
import SkyflowFlowDBError from '../../libs/skyflow-flowdb-error';
import collectVariant from './collect-variant';
import FileUploadTracker from './file-upload-tracker';

export type {
  ElementGroupItem, ElementGroup,
} from '@core/external/collect/collect-container';

// flowDB collect-element descriptor: shared base + flowDB `tableName` key. See 2.4.
export interface ICollectElement extends ICollectElementBase {
  tableName?: string;
}

const CLASS_NAME = 'CollectContainer';
class CollectContainer extends CoreCollectContainer<
ICollectOptions, CollectResponse, CollectElementUpdateOptions,
CollectElementInput, CollectElementOptions
> {
  // flowDB collect key strategy (client-facing `skyflowId`/`tableName`); single
  // source is this package's VariantAdapter, injected into each element.
  protected collectVariant: VariantCollectAdapter = collectVariant;

  protected validateCreateInput(input: CollectElementInput): void {
    validateCollectElementInput(input, this.context.logLevel);
    validateCollectContainerElementType(input?.type);
  }

  // Map the client-facing `tableName` key onto the internal `table` name that the
  // rest of the collect pipeline consumes, and carry the file-input `accept` list.
  // `returnMockValue` reaches the element via formatOptions (which spreads all
  // options), so it is validated here — the one create() seam with flowDB
  // options — rather than folded into the fields.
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

  // Uploads every FILE_INPUT element in this container. Resolves with
  // { fileUploadResponse } when every file landed; otherwise rejects with
  // { errorResponse } (plus { fileUploadResponse } for the files that did land),
  // or with a SkyflowError when the upload could not start. `options` sets a
  // timeout and a progress callback (see FileUploadOptions).
  uploadFiles = (options?: FileUploadOptions): Promise<UploadFilesResponse> => (
    new Promise((resolve, reject) => {
      let upload: ReturnType<FileUploadTracker['begin']>;
      try {
        upload = this.fileUploads.begin(options);
      } catch (err: any) {
        printLog(`${err.message}`, MessageType.ERROR, this.context.logLevel);
        reject(err);
        return;
      }
      const send = () => {
        try {
          validateInitConfig(this.metaData.clientJSON.config);
          if (Object.keys(this.elements).length === 0) {
            throw new SkyflowError(SKYFLOW_ERROR_CODE.NO_ELEMENTS_IN_COLLECT, [], true);
          }
          this.removeStaleElements();
          Object.values(this.elements).forEach((element) => {
            if (!element.isMounted()) {
              throw new SkyflowError(SKYFLOW_ERROR_CODE.ELEMENTS_NOT_MOUNTED, [], true);
            }
            element.isValidElement();
          });
          bus.emit(
            ELEMENT_EVENTS_TO_IFRAME.COLLECT_CALL_REQUESTS + this.metaData.uuid,
            {
              type: COLLECT_TYPES.FILE_UPLOAD,
              uploadOptions: upload.wire(),
              elementIds: Object.keys(this.elements),
              containerId: this.containerId,
              errorMessages: this.customErrorMessages,
            },
            (data: any) => {
              upload.finish();
              if (!data || data?.error) {
                printLog(`${JSON.stringify(data?.error)}`, MessageType.ERROR, this.context.logLevel);
                reject(this.wrapUploadError(data?.error));
              } else {
                printLog(parameterizedString(logs.infoLogs.COLLECT_SUBMIT_SUCCESS, CLASS_NAME),
                  MessageType.LOG, this.context.logLevel);
                resolve(data);
              }
            },
          );
          printLog(parameterizedString(logs.infoLogs.EMIT_EVENT,
            CLASS_NAME, ELEMENT_EVENTS_TO_IFRAME.FILE_UPLOAD),
          MessageType.LOG, this.context.logLevel);
        } catch (err: any) {
          upload.finish();
          printLog(`${err.message}`, MessageType.ERROR, this.context.logLevel);
          reject(err);
        }
      };
      this.isSkyflowFrameReady = this.metaData.skyflowContainer.isControllerFrameReady;
      if (this.isSkyflowFrameReady) {
        send();
      } else {
        bus
          .target(properties.IFRAME_SECURE_ORIGIN)
          .on(ELEMENT_EVENTS_TO_IFRAME.SKYFLOW_FRAME_CONTROLLER_READY + this.containerId, send);
      }
    })
  );

  // Stops this container's uploads that are still running. Files already sent
  // stay uploaded; the rest come back in errorResponse with 'Upload cancelled.'.
  // Does nothing when no upload is running.
  // A vault request already in flight (upload links) is not stopped; records
  // it creates come back with their skyflowId.
  cancelFileUploads = (): void => {
    const uploadIds = this.fileUploads.cancelAll();
    if (uploadIds.length === 0 || !this.metaData.skyflowContainer.isControllerFrameReady) return;
    bus.emit(
      ELEMENT_EVENTS_TO_IFRAME.COLLECT_CALL_REQUESTS + this.metaData.uuid,
      { type: FILE_UPLOAD_MESSAGES.CANCEL, uploadIds },
      () => {},
    );
  };

  // A per-file result ({ errorResponse, fileUploadResponse? }) is returned to the
  // caller as is; any other error becomes a SkyflowFlowDBError.
  private wrapUploadError(error: any): any {
    return error?.errorResponse ? error : this.wrapCollectError(error);
  }
}
export default CollectContainer;
