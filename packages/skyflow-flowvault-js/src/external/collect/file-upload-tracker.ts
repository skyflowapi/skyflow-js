/*
Copyright (c) 2026 Skyflow, Inc.
*/
// Page-side bookkeeping for a container's file uploads: each upload gets an id,
// its onProgress callback is fed from the iframe's progress messages, and
// cancelFileUploads() can name every upload that is still running. The
// callback itself never leaves the page; the iframe only learns whether to
// report progress.
import uuid from '@core/libs/uuid';
import properties from '@core/properties';
import { FILE_UPLOAD_MESSAGES, FileUploadOptions, FileUploadWireOptions } from '../../utils/common';
import { validateFileUploadOptions } from '../../utils/validators';

export interface TrackedUpload {
  // Sent with the request and echoed in the iframe's reply.
  uploadId: string;
  // What to send to the iframe with the upload request.
  wire: () => FileUploadWireOptions;
  // Call once the upload has settled.
  finish: () => void;
}

interface ActiveUpload {
  cancelled: boolean;
  finish: () => void;
}

export default class FileUploadTracker {
  private readonly active: Map<string, ActiveUpload> = new Map();

  // Validates the options (throws SkyflowError) and starts tracking an upload.
  begin(options?: FileUploadOptions): TrackedUpload {
    validateFileUploadOptions(options);
    const uploadId = uuid();
    const onProgress = options?.onProgress;
    const onMessage = (event: MessageEvent) => {
      if (event?.origin !== properties.IFRAME_SECURE_ORIGIN) return;
      const data = event?.data;
      if (data?.type !== FILE_UPLOAD_MESSAGES.PROGRESS || data?.uploadId !== uploadId) return;
      try {
        onProgress?.(data.bytesUploaded, data.totalBytes);
      } catch (err) {
        // A failing progress callback must not break the upload.
      }
    };
    if (onProgress) window.addEventListener('message', onMessage);
    const finish = () => {
      if (onProgress) window.removeEventListener('message', onMessage);
      this.active.delete(uploadId);
    };
    const entry: ActiveUpload = { cancelled: false, finish };
    this.active.set(uploadId, entry);
    return {
      uploadId,
      wire: () => ({
        uploadId,
        ...(options?.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
        ...(onProgress ? { reportProgress: true } : {}),
        ...(entry.cancelled ? { cancelled: true } : {}),
      }),
      finish,
    };
  }

  // Marks every running upload cancelled and returns their ids, for the
  // container to send to the iframe. An upload whose request has not been
  // sent yet starts cancelled.
  cancelAll(): string[] {
    const ids: string[] = [];
    this.active.forEach((entry, uploadId) => {
      entry.cancelled = true;
      ids.push(uploadId);
    });
    return ids;
  }
}
