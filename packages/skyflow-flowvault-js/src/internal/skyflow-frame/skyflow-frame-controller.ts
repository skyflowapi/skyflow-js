/*
Copyright (c) 2025 Skyflow, Inc.
*/
// flowDB skyflow-frame controller. Elements-only: Collect + Reveal (+ composable),
// no file operations and no pure-JS data methods. It extends the shared @core base
// (CoreSkyflowFrameController) and supplies only the flowDB API-call divergence —
// the flowDB collect send path (sendCollectRequest: /v2 insert + update in one
// Promise.all, with CVV token re-mapping) and the flowDB reveal fetch/format.
// Telemetry identity + the error-envelope shape are injected via
// getSdkNameAndVersion/wrapCallbackError. Because it never overrides
// registerDataAccessListeners, the base leaves it without the PUREJS_REQUEST /
// PUREJS_FRAME_READY channel. handleExtraCollectRequest handles COLLECT-container
// file upload (COLLECT_TYPES.FILE_UPLOAD) through FlowDB signed URLs; the reveal
// hook stays a no-op (no file render in FlowVault yet).
import { getAccessToken } from '@core/utils/bus-events';
import { COLLECT_TYPES, ELEMENT_EVENTS_TO_IFRAME, ELEMENTS } from '@core/constants';
import logs from '@core/utils/logs';
import type IFrameFormElement from '@core/internal/iframe-form';
import { injectCoralogixTrackingScript } from '@core/helpers';
import { SdkInfo } from '@core/client';
import { ICollectedElementsData } from '@core/internal/skyflow-frame/collect-elements';
import CoreSkyflowFrameController from '@core/internal/skyflow-frame/skyflow-frame-controller-base';
import {
  constructElementsInsertReq,
  constructFlowDBInsertRequest,
  constructFlowDBUpdateRequest,
  insertDataInCollectFlowDB,
  updateDataInCollectFlowDB,
  mergeFlowDBCollectResponses,
} from '../../api-utils/collect';
import {
  fetchRecordsByTokenIdFlowDB,
  formatRecordsForClientFlowDB,
} from '../../api-utils/reveal';
import {
  beginUploadSession,
  cancelUploadSessions,
  endUploadSession,
  uploadFileInputElements,
  toFlowDBError,
} from '../../api-utils/file-upload';
import {
  FILE_UPLOAD_MESSAGES, FileUploadWireOptions, IRevealRecord, MessageType,
} from '../../utils/common';
import { getSDKNameAndVersion } from '../../utils/helpers';
import { printLog, parameterizedString } from '../../utils/logs-helper';
import {
  FlowDBInsertRequestBody, FlowDBUpdateRequestBody,
  TokenizeDataInput, CollectResponse, RevealResponse, RevealError,
} from '../internal-types';

// flowDB reveal result: a normal response or a full-failure error body (the
// base's revealData rejects with the latter). Aliased to keep the class header
// within line length.
type FlowDBRevealResult = RevealResponse | RevealError;

const CLASS_NAME = 'SkyflowFrameController';

class SkyflowFrameController
  extends CoreSkyflowFrameController<TokenizeDataInput, CollectResponse, FlowDBRevealResult> {
  // flowDB captures CVV values into cvvMap for post-response token re-mapping.
  protected collectsCVV = true;

  // flowDB resolves a partial reveal failure ({ records, errors }) as success.
  protected revealResolvesPartialFailure = true;

  static init(clientId: string = ''): SkyflowFrameController {
    injectCoralogixTrackingScript();
    return new SkyflowFrameController(clientId);
  }

  // flowDB telemetry identity (deliberate loose-coupling duplication: each
  // package owns its telemetry helper).
  // eslint-disable-next-line class-methods-use-this
  protected getSdkNameAndVersion(metaData?: string): SdkInfo {
    return getSDKNameAndVersion(metaData);
  }

  // flowDB error envelope: forward an already-enveloped body as-is (avoids
  // double-nesting the flowDB error), otherwise wrap.
  // eslint-disable-next-line class-methods-use-this
  protected wrapCallbackError(error: any): any {
    return error?.error !== undefined ? error : { error };
  }

  // COLLECT-container file upload. Success calls back the response; any failure
  // (validation, FlowDB, signed-URL PUT, or a partial result) calls back
  // { error }, which the container rejects with — same contract as skyflow-js.
  protected handleExtraCollectRequest(data: any, callback: (response: any) => void): void {
    // The container's cancelFileUploads(): stop the uploads it names.
    if (data?.type === FILE_UPLOAD_MESSAGES.CANCEL) {
      cancelUploadSessions(data.uploadIds);
      callback({});
      return;
    }
    if (data?.type !== COLLECT_TYPES.FILE_UPLOAD) return;
    const wire: FileUploadWireOptions | undefined = data.uploadOptions;
    const session = beginUploadSession(wire, (bytesUploaded, totalBytes) => {
      window.parent.postMessage({
        type: FILE_UPLOAD_MESSAGES.PROGRESS,
        uploadId: wire?.uploadId,
        bytesUploaded,
        totalBytes,
      }, this.clientDomain);
    });
    printLog(parameterizedString(logs.infoLogs.CAPTURE_EVENT,
      CLASS_NAME, ELEMENT_EVENTS_TO_IFRAME.FILE_UPLOAD),
    MessageType.LOG, this.context.logLevel);
    const client = this.client;
    const clientId = client.toJSON()?.metaData?.uuid || '';
    getAccessToken(clientId)
      .then((authToken) => uploadFileInputElements(
        this.getFileInputElements(data.elementIds || [], data.containerId),
        client,
        authToken as string,
        session,
      ))
      .then(({ success, response }) => {
        callback(success ? response : { error: response });
      })
      .catch((error: any) => {
        callback({ error: toFlowDBError(error) });
      })
      .finally(() => endUploadSession(wire));
  }

  // The FILE_INPUT form elements of a COLLECT container. Each element lives in its
  // own same-origin iframe next to this controller, found by its frame name.
  private getFileInputElements(elementIds: string[], containerId: string): IFrameFormElement[] {
    const fileElements: IFrameFormElement[] = [];
    elementIds.forEach((elementId) => {
      const frameName = `${elementId}:${containerId}:${this.context.logLevel}:${btoa(this.clientDomain)}`;
      const frame: any = (window.parent.frames as any)[frameName];
      const formElement = frame?.document?.getElementById(elementId)?.iFrameFormElement;
      if (formElement?.fieldType === ELEMENTS.FILE_INPUT.name) {
        fileElements.push(formElement);
      }
    });
    return fileElements;
  }

  protected fetchRevealRecords(
    revealRecords: IRevealRecord[],
    options?: Record<string, any>,
  ): Promise<any> {
    return fetchRecordsByTokenIdFlowDB(revealRecords, this.client, options);
  }

  // eslint-disable-next-line class-methods-use-this
  protected formatRevealForClient(result: any): FlowDBRevealResult {
    return formatRecordsForClientFlowDB(result);
  }

  // flowDB collect send path: build the flowDB /v2 insert + update requests, fire
  // them together, merge records, and re-map CVV tokens in the response.
  protected sendCollectRequest(
    built: ICollectedElementsData,
    options: TokenizeDataInput,
  ): Promise<CollectResponse> {
    const { insertResponseObject, updateResponseObject, cvvMap } = built;
    let finalInsertRequest: FlowDBInsertRequestBody;
    let finalUpdateRequest: FlowDBUpdateRequestBody;
    let finalInsertRecords;
    let finalUpdateRecords;
    try {
      [finalInsertRecords, finalUpdateRecords] = constructElementsInsertReq(
        insertResponseObject, updateResponseObject, options,
      );
      finalInsertRequest = constructFlowDBInsertRequest(
        finalInsertRecords, options, this.client.config.vaultID,
      );
      finalUpdateRequest = constructFlowDBUpdateRequest(
        finalUpdateRecords, options, this.client.config.vaultID,
      );
    } catch (error:any) {
      return Promise.reject({
        error: error?.message,
      });
    }
    const client = this.client;
    const sendRequest = (): Promise<CollectResponse> => new Promise((rootResolve, rootReject) => {
      const clientId = client.toJSON()?.metaData?.uuid || '';
      getAccessToken(clientId).then((authToken) => {
        const requests: Promise<any>[] = [];
        if (finalInsertRecords.records.length !== 0) {
          requests.push(insertDataInCollectFlowDB(
            finalInsertRequest,
            client,
            authToken as string,
          ));
        }
        if (finalUpdateRecords.updateRecords.length !== 0) {
          requests.push(updateDataInCollectFlowDB(
            finalUpdateRequest,
            client,
            authToken as string,
          ));
        }
        if (requests.length === 0) {
          rootResolve({ records: [] });
          return;
        }
        Promise.all(requests).then((responses: any[]) => {
          // A mixed outcome (one endpoint fully fails, the other returns records)
          // resolves with the surviving records + an inline error record; only a
          // total failure (nothing landed) rejects. See mergeFlowDBCollectResponses.
          const merged = mergeFlowDBCollectResponses(responses, cvvMap);
          if ('records' in merged) {
            rootResolve(merged);
          } else {
            rootReject(merged);
          }
        });
      }).catch((err) => {
        rootReject(err);
      });
    });

    return sendRequest();
  }
}
export default SkyflowFrameController;
