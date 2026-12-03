/*
Copyright (c) 2023 Skyflow, Inc.
*/
// Shared composable collect element (the object returned by ComposableContainer's
// create()). Variant-agnostic: it only relays element-option updates and the
// per-element on()/uploadMultipleFiles() wiring through the event bus, so both
// privacyDB and flowDB use it unchanged. uploadMultipleFiles throws for any
// non-MULTI_FILE_INPUT element.
import EventEmitter from '@core/event-emitter';
import SKYFLOW_ERROR_CODE from '@core/utils/constants';
import {
  ELEMENT_EVENTS_TO_CLIENT,
  ELEMENT_EVENTS_TO_IFRAME,
  BaseElementType,
  FileElementType,
  AnyElementType,
} from '@core/constants';
import logs from '@core/utils/logs';
import properties from '@core/properties';
import SkyflowError from '@core/errors';
import { formatValidations } from '@core/libs/element-options';
import {
  ICollectElementUpdateOptionsBase, EventName, MessageType, MetaData, ContainerType, Context,
} from '@core/types';
import { printLog } from '@core/utils/logs-helper';
import type { VariantCollectAdapter } from '@core/types';

// Numbers uploadMultipleFiles() calls so each reply can be matched to its call.
// Only needs to be unique within the page.
let uploadRequestCount = 0;

// Generic over the update-options type so each package binds its own identity
// keys (privacyDB `table`/`skyflowID` vs flowDB `tableName`/`skyflowId`) onto
// update(). Defaults to the identity-neutral @core base, so any unparameterized
// use (and the @core internals) are unchanged.
class ComposableElement<
  TUpdateOptions extends ICollectElementUpdateOptionsBase = ICollectElementUpdateOptionsBase,
> {
  #elementName: string;

  #eventEmitter: EventEmitter;

  #iframeName: string;

  type: string = ContainerType.COMPOSABLE;

  #isMounted = false;

  #isUpdateCalled = false;

  #metaData: any;

  #context: Context;

  #elementType: AnyElementType;

  #collectVariant?: VariantCollectAdapter;

  constructor(name, eventEmitter, iframeName, metaData, collectVariant?: VariantCollectAdapter) {
    this.#collectVariant = collectVariant;
    this.#elementName = name;
    this.#iframeName = iframeName;
    this.#eventEmitter = eventEmitter;

    this.#eventEmitter.on(`${EventName.READY}:${this.#elementName}`, () => {
      this.#isMounted = true;
    });
    this.#metaData = metaData;
    this.#context = {
      logLevel: this.#metaData?.clientJSON?.config?.options?.logLevel,
      env: this.#metaData?.clientJSON?.config?.options?.env,
    };
    this.#elementType = this.#metaData?.type as AnyElementType;
  }

  on(eventName: string, handler: Function) {
    if (!Object.values(ELEMENT_EVENTS_TO_CLIENT).includes(eventName)) {
      throw new SkyflowError(
        SKYFLOW_ERROR_CODE.INVALID_EVENT_LISTENER,
        [],
        true,
      );
    }
    if (!handler) {
      throw new SkyflowError(
        SKYFLOW_ERROR_CODE.MISSING_HANDLER_IN_EVENT_LISTENER,
        [],
        true,
      );
    }
    if (typeof handler !== 'function') {
      throw new SkyflowError(
        SKYFLOW_ERROR_CODE.INVALID_HANDLER_IN_EVENT_LISTENER,
        [],
        true,
      );
    }

    this.#eventEmitter.on(`${eventName}:${this.#elementName}`, (data) => {
      if (data.value === undefined) {
        data.value = '';
      }

      if (data.elementType !== BaseElementType.CARD_NUMBER) delete data.selectedCardScheme;

      delete data.isComplete;
      delete data.name;
      handler(data);
    });
  }

  iframeName(): string {
    return this.#iframeName;
  }

  getID(): string {
    return this.#elementName;
  }

  update = (options: TUpdateOptions) => {
    this.#collectVariant?.validateUpdateOptions?.(
      options as Record<string, any>, this.#elementType,
    );
    this.#isUpdateCalled = true;
    if (this.#isMounted) {
      options.validations = formatValidations(options.validations);
      // eslint-disable-next-line no-underscore-dangle
      this.#eventEmitter
        ._emit(ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_UPDATE_OPTIONS, {
          elementName: this.#elementName,
          elementOptions: options,
        });
      this.#isUpdateCalled = false;
    } else if (this.#isUpdateCalled) {
      this.#eventEmitter.on(`${EventName.READY}:${this.#elementName}`, () => {
        options.validations = formatValidations(options.validations);
        // eslint-disable-next-line no-underscore-dangle
        this.#eventEmitter
          ._emit(ELEMENT_EVENTS_TO_IFRAME.COMPOSABLE_UPDATE_OPTIONS, {
            elementName: this.#elementName,
            elementOptions: options,
          });
        this.#isMounted = true;
        this.#isUpdateCalled = false;
      });
    }
  };

  // `uploadOptions` (timeout, progress) is read by flowvault's container only;
  // skyflow-js ignores it. Each call carries a `requestId`; a reply that echoes
  // a different one belongs to another call and is ignored (a reply without
  // one, as from skyflow-js, is accepted as before). The reply listener is
  // removed once the call settles.
  uploadMultipleFiles = (
    metaData?: MetaData,
    uploadOptions?: Record<string, any>,
  ) => new Promise((resolve, reject) => {
    uploadRequestCount += 1;
    const requestId = `${this.#elementName}:${uploadRequestCount}`;
    const responseType = `${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES_RESPONSE}:${
      this.#elementName}`;
    let onMessage: ((event: MessageEvent) => void) | undefined;
    const settle = (settler: (value: any) => void, value: any) => {
      if (onMessage) window.removeEventListener('message', onMessage);
      settler(value);
    };
    try {
      if (this.#elementType !== FileElementType.MULTI_FILE_INPUT) {
        throw new SkyflowError(
          SKYFLOW_ERROR_CODE.MULTI_FILE_NOT_SUPPORTED,
          [],
          true,
        );
      }
      onMessage = (event: MessageEvent) => {
        if (event?.origin !== properties.IFRAME_SECURE_ORIGIN
          || event?.data?.type !== responseType) return;
        const replyId = event?.data?.requestId;
        if (replyId !== undefined && replyId !== requestId) return;
        const data = event?.data?.data;
        if (data?.errorResponse || data?.error) {
          printLog(`${data.errorResponse || data.error}`, MessageType.ERROR, this.#context.logLevel);
          const wrap = this.#collectVariant?.wrapUploadError;
          settle(reject, !data.errorResponse && wrap ? wrap(data.error) : data);
        } else if (data?.fileUploadResponse) {
          printLog(logs.infoLogs.MULTI_UPLOAD_FILES_SUCCESS,
            MessageType.LOG, this.#context.logLevel);
          settle(resolve, data);
        } else {
          printLog(`${data}`, MessageType.ERROR, this.#context.logLevel);
          settle(reject, data);
        }
      };
      window.addEventListener('message', onMessage);
      // eslint-disable-next-line no-underscore-dangle
      this.#eventEmitter._emit(`${ELEMENT_EVENTS_TO_IFRAME.MULTIPLE_UPLOAD_FILES}:${this.#elementName}`, {
        options: metaData,
        requestId,
        ...(uploadOptions !== undefined ? { uploadOptions } : {}),
      }, (response: any) => {
        if (response.error) {
          settle(reject, response);
        }
      });
    } catch (error) {
      printLog(`${error}`, MessageType.ERROR, this.#context.logLevel);
      settle(reject, error);
    }
  });
}
export default ComposableElement;
