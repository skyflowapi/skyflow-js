/*
Copyright (c) 2025 Skyflow, Inc.
*/
// flowDB composable-collect controller-frame init: the shared @core base
// (validation, request-object assembly, DOM/grid build, message handling) plus the
// injected divergence — dispatchCollectRequest(), which builds the flowDB /v2
// insert/update requests, dispatches them, aggregates the response and masks CVV
// tokens — and the two file-message hooks, which upload through FlowDB signed
// URLs (api-utils/file-upload): handleFileUploadRequest for the container's
// uploadFiles() and handleMultiFileMessages for a MULTI_FILE_INPUT element's
// uploadMultipleFiles().
import CoreFrameElementInit from '@core/internal/frame-element-init';
import Client from '@core/client';
import { COLLECT_TYPES, ELEMENT_EVENTS_TO_IFRAME, ELEMENTS } from '@core/constants';
import { CVVMap, ErrorType } from '@core/types';
import {
  constructElementsInsertReq,
  constructFlowDBInsertRequest,
  constructFlowDBUpdateRequest,
  insertDataInCollectFlowDB,
  updateDataInCollectFlowDB,
  replaceCVVTokensInResponse,
} from '../api-utils/collect';
import {
  beginUploadSession,
  cancelUploadSessions,
  endUploadSession,
  toFlowDBError,
  uploadFileInputElements,
  uploadMultiFileElement,
} from '../api-utils/file-upload';
import { FILE_UPLOAD_MESSAGES, FileUploadWireOptions } from '../utils/common';
import { fileValidation } from '../utils/helpers';

// A per-request client from the clientConfig the container sends with each
// file message, carrying the container's custom error messages.
const createRequestClient = (clientConfig: any, errorMessages?: Record<ErrorType, string>) => {
  const client = new Client(clientConfig, { uuid: '', clientDomain: '' });
  if (errorMessages) {
    client.setErrorMessages(errorMessages);
  }
  return client;
};

export default class FrameElementInit extends CoreFrameElementInit {
  private static frameEle?: FrameElementInit;

  // flowDB captures CVV values into `cvvMap` for response masking (privacyDB does not).
  protected collectsCVV = true;

  static startFrameElement = () => {
    FrameElementInit.frameEle = new FrameElementInit();
  };

  // flowvault's file rules (Android parity) for the live validation of file
  // elements; skyflow-js keeps the shared core rules.
  // eslint-disable-next-line class-methods-use-this
  protected getFileValidator() {
    return fileValidation;
  }

  // flowvault supports the `fileName` option on FILE_INPUT elements.
  // eslint-disable-next-line class-methods-use-this
  protected allowsCustomFileName() {
    return true;
  }

  // eslint-disable-next-line class-methods-use-this
  protected dispatchCollectRequest(
    insertRequestObject: any,
    updateRequestObject: any,
    cvvMap: CVVMap,
    options: any,
    clientConfig: any,
    errorMessages?: Record<ErrorType, string>,
  ): Promise<any> {
    let finalInsertRequest;
    let finalInsertRecords;
    let finalUpdateRecords;
    let finalUpdateRequest;
    try {
      [finalInsertRecords, finalUpdateRecords] = constructElementsInsertReq(
        insertRequestObject, updateRequestObject, options,
      );
      finalInsertRequest = constructFlowDBInsertRequest(
        finalInsertRecords, options, clientConfig.vaultID,
      );
      finalUpdateRequest = constructFlowDBUpdateRequest(
        finalUpdateRecords, options, clientConfig.vaultID,
      );
    } catch (error:any) {
      return Promise.reject({
        error: error?.message,
      });
    }
    const client = new Client(clientConfig, {
      uuid: '',
      clientDomain: '',
    });
    if (errorMessages && client) {
      client.setErrorMessages(errorMessages);
    }
    const sendRequest = () => new Promise((rootResolve, rootReject) => {
      const insertPromiseSet: Promise<any>[] = [];

      if (finalInsertRecords.records.length !== 0) {
        insertPromiseSet.push(
          insertDataInCollectFlowDB(
            finalInsertRequest, client, clientConfig.authToken as string,
          ),
        );
      }
      if (finalUpdateRecords.updateRecords.length !== 0) {
        insertPromiseSet.push(
          updateDataInCollectFlowDB(
            finalUpdateRequest, client, clientConfig.authToken as string,
          ),
        );
      }
      if (insertPromiseSet.length !== 0) {
        Promise.all(insertPromiseSet).then((responses: any[]) => {
          const failure = responses.find((response) => response?.error !== undefined);
          if (failure) {
            rootReject(failure);
            return;
          }
          const records = responses.reduce(
            (acc, response) => acc.concat(response?.records || []),
            [] as any[],
          );
          replaceCVVTokensInResponse(records, cvvMap);
          rootResolve({ records });
        });
      }
    });

    return sendRequest();
  }

  // Container uploadFiles() (COLLECT_TYPES.FILE_UPLOAD): uploads every FILE_INPUT
  // element in this composable frame and posts the result back. A partial or
  // full failure is posted as is (it carries errorResponse); an error thrown
  // before any upload is posted as { error }.
  protected handleFileUploadRequest(event: MessageEvent): void {
    // The container's cancelFileUploads(): stop the uploads it names.
    if (event?.data?.data?.type === FILE_UPLOAD_MESSAGES.CANCEL) {
      cancelUploadSessions(event.data.data.uploadIds);
      return;
    }
    if (event?.data?.data?.type !== COLLECT_TYPES.FILE_UPLOAD) return;
    const { clientConfig, errorMessages } = event.data;
    const wire: FileUploadWireOptions | undefined = event.data.data.uploadOptions;
    const session = beginUploadSession(wire, this.progressReporter(wire));
    const fileElements = this.iframeFormList.filter(
      (element) => element && element.fieldType === ELEMENTS.FILE_INPUT.name,
    );
    const post = (data: any) => window?.parent.postMessage({
      type: ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_FILE_CALL_RESPONSE + this.containerId,
      uploadId: wire?.uploadId,
      data,
    }, this.clientMetaData?.clientDomain);
    Promise.resolve()
      .then(() => uploadFileInputElements(
        fileElements,
        createRequestClient(clientConfig, errorMessages),
        clientConfig?.authToken as string,
        session,
      ))
      .then(({ response }) => post(response))
      .catch((error: any) => post({ error: toFlowDBError(error) }))
      .finally(() => endUploadSession(wire));
  }

  // Posts an upload's progress to the page, tagged with its uploadId.
  private progressReporter(wire?: FileUploadWireOptions) {
    return (bytesUploaded: number, totalBytes: number) => window?.parent.postMessage({
      type: FILE_UPLOAD_MESSAGES.PROGRESS,
      uploadId: wire?.uploadId,
      bytesUploaded,
      totalBytes,
    }, this.clientMetaData?.clientDomain);
  }

  // Element uploadMultipleFiles() (MULTIPLE_UPLOAD_FILES:<element>): uploads the
  // files of the addressed MULTI_FILE_INPUT element. `options` is the optional
  // metaData inserted as a record per file before its upload.
  protected handleMultiFileMessages(event: MessageEvent): void {
    this.iframeFormList.forEach((inputElement) => {
      if (!inputElement || inputElement.fieldType !== ELEMENTS.MULTI_FILE_INPUT.name) return;
      const messageName = `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES}:${inputElement.iFrameName}`;
      if (event?.data?.name !== messageName) return;
      const { clientConfig, options, errorMessages } = event.data;
      const wire: FileUploadWireOptions | undefined = event.data.uploadOptions;
      const session = beginUploadSession(wire, this.progressReporter(wire));
      const post = (data: any) => window?.parent.postMessage({
        type: `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES_RESPONSE}:${inputElement.iFrameName}`,
        requestId: event.data.requestId,
        data,
      }, this.clientMetaData?.clientDomain);
      uploadMultiFileElement(
        inputElement,
        createRequestClient(clientConfig, errorMessages),
        clientConfig?.authToken as string,
        options,
        session,
      )
        .then(({ response }) => post(response))
        .catch((error: any) => post({ error: toFlowDBError(error) }))
        .finally(() => endUploadSession(wire));
    });
  }
}
