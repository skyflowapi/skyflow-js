/*
Copyright (c) 2025 Skyflow, Inc.
*/
// flowvault (flowDB) shared type surface.
//
// Variant-neutral types (enums, element/style/config/option interfaces) are
// REUSED from `@core/types` — re-exported here, never redefined — so flowvault
// and skyflow-js stay structurally aligned on the shared pieces. Only the
// flowDB-specific public input types (upsert / reveal input / reveal options)
// and the `UpdateType` enum are defined locally; the flowDB request/response
// bodies live in ../../internal/internal-types.

// Internal @core element enums — projected into flowDB's public ElementType
// below. Not re-exported (only the derived ElementType is public).
import { BaseElementType, FileElementType } from '@core/constants';

export {
  ErrorType,
  RedactionType,
  EventName,
  LogLevel,
  Env,
  MessageType,
  ValidationRuleType,
  ContainerType,
} from '@core/types';

// flowDB public element-type surface: the shared @core base plus the file
// elements (FILE_INPUT / MULTI_FILE_INPUT), uploaded through FlowDB signed URLs.
// Same surface as privacyDB (enums can't be extended in TS, so the enums are
// merged here). Runtime value + type share one name (legal in TS).
// BaseElementType / FileElementType stay internal to @core, never public.
export const ElementType = { ...BaseElementType, ...FileElementType };
// eslint-disable-next-line @typescript-eslint/no-redeclare
export type ElementType = BaseElementType | FileElementType;
export type {
  IRevealElementOptions,
  ErrorMessages,
  IValidationRule,
  Style,
  ContainerOptions,
  ErrorTextStyles,
  LabelStyles,
  InputStyles,
  FormattedCollectElementOptions,
  CardMetadata,
  MetaData,
  EventConfig,
  SkyflowConfigOptions,
  ISkyflow,
  Context,
  ElementInfo,
  ContainerProps,
  RevealContainerProps,
  InternalState,
  ClientMetadata,
  BatchInsertRequestBody,
  MeticsObjectType,
  SharedMeticsObjectType,
  IRevealRecord,
  IRevealRecordComposable,
  IRevealResponseType,
  IInsertRecordInput,
  IDetokenizeInput,
  IGetInput,
  IGetOptions,
  IGetByIdInput,
  IDeleteRecordInput,
  IUpdateRequest,
  IUpdateOptions,
} from '@core/types';

// Type-only imports used by the flowDB definitions below.
// eslint-disable-next-line import/first
import type {
  ICollectOptionsBase,
  ICollectElementOptionsBase,
  ICollectElementUpdateOptionsBase,
  IElementStateBase,
  CollectElementInput as ICoreCollectElementInput,
} from '@core/types';

// flowDB collect element options: shared base + the file-element options + the
// flowDB-only `returnMockValue`. See 2.3.
export interface CollectElementOptions extends ICollectElementOptionsBase {
  returnMockValue?: boolean;
  // File elements. With `preserveFileName: false` the name is not sent and
  // FlowDB generates one. `returnFileMetadata` adds `fileMetadata` (built from
  // the selected file) to each upload response entry.
  preserveFileName?: boolean;
  // FILE_INPUT only: upload the file under this name instead of its own. Takes
  // precedence over preserveFileName. Same character rule as file names.
  fileName?: string;
  // Remove location, capture dates and camera details from JPEG photos before
  // upload, as on Android. Off by default.
  stripImageMetadata?: boolean;
  returnFileMetadata?: boolean;
  allowedFileType?: string[];
  blockEmptyFiles?: boolean;
  maxFileSize?: number;
  maxFileCount?: number;
}

// Options for uploadFiles() and uploadMultipleFiles(), like the Android SDK's
// FileUploadOptions.
//   timeoutMs   fail any upload request that takes longer than this. 0 or unset
//               means no timeout.
//   onProgress  called as bytes are sent, with the bytes sent so far and the
//               total across all files in this upload.
export interface FileUploadOptions {
  timeoutMs?: number;
  onProgress?: (bytesUploaded: number, totalBytes: number) => void;
}

// The serializable form of FileUploadOptions sent to the iframe with an upload.
export interface FileUploadWireOptions {
  uploadId: string;
  timeoutMs?: number;
  reportProgress?: boolean;
  // Set when cancelFileUploads() ran before the request reached the iframe.
  cancelled?: boolean;
}

// Message types between the page and the iframes for an upload in progress.
export const FILE_UPLOAD_MESSAGES = {
  // iframe → page: { type, uploadId, bytesUploaded, totalBytes }
  PROGRESS: 'FLOWVAULT_FILE_UPLOAD_PROGRESS',
  // page → iframe, as a collect request type: { type, uploadIds }
  CANCEL: 'FLOWVAULT_FILE_UPLOAD_CANCEL',
};

// flowDB element state: shared base + `value` including `Blob` (file elements).
// See Decision 2.5.
export interface ElementState extends IElementStateBase {
  value: string | Object | Blob | undefined;
}

// flowDB collect element input. Extends the neutral input with the flowDB
// client-facing keys `tableName` / `skyflowId` (mapped internally to the
// pipeline's `table` / `skyflowID`).
export interface CollectElementInput extends ICoreCollectElementInput {
  tableName?: string;
  skyflowId?: string;
}

// flowDB collect-element update options: shared base + flowDB client-facing identity
// keys. Binds `CollectElement`/`CollectContainer`'s `TUpdateOptions` so
// `element.update()` is typed to flowDB naming (`tableName`/`skyflowId`). See 2.1.
export interface CollectElementUpdateOptions extends ICollectElementUpdateOptionsBase {
  tableName?: string;
  skyflowId?: string;
  // FILE_INPUT only: change the upload name; null clears it.
  fileName?: string | null;
  // FILE_INPUT and MULTI_FILE_INPUT only: strip JPEG metadata before upload.
  stripImageMetadata?: boolean;
}

// --- flowDB-specific update semantics ---
export enum UpdateType {
  UPDATE = 'UPDATE',
  REPLACE = 'REPLACE',
}

// --- flowDB public input types ---

// Upsert config for a flowDB collect insert (per table). PDB's upsert is
// { table, column }; flowDB's is { tableName, uniqueColumns, updateType } —
// intentionally different (see package-split decisions).
export interface IFlowDBUpsertOptions {
  tableName: string;
  uniqueColumns: string[];
  updateType?: UpdateType;
}

// flowDB additionalFields input. Non-PCI data inserted/updated alongside the
// collected elements, in flowDB naming (`tableName`/`data`/`skyflowId`) —
// intentionally distinct from privacyDB's `{ table, fields }` record shape.
// `skyflowId` targets an existing record for update; omit it to insert.
export interface AdditionalFieldsRecord {
  tableName: string;
  data: Record<string, any>;
  skyflowId?: string;
}

export interface AdditionalFields {
  records: AdditionalFieldsRecord[];
}

// flowDB reveal element input — token-based only (no redaction / skyflowID /
// table / column / file-render keys). Redaction is supplied via reveal options.
export interface IFlowDBRevealElementInput {
  token?: string;
  inputStyles?: object;
  label?: string;
  labelStyles?: object;
  altText?: string;
  errorTextStyles?: object;
}

// Per-token-group redaction supplied through flowDB reveal options.
export interface TokenGroupRedaction {
  tokenGroupName: string;
  redaction: string;
}

export interface IRevealOptions {
  tokenGroupRedactions?: TokenGroupRedaction[];
}

// flowDB collect options. Extends the @core marker. No `tokens` (flowDB forces
// tokens on). `upsert` uses the flowDB upsert shape (IFlowDBUpsertOptions), whose
// per-table `updateType` drives the update variant — there is no top-level
// `updateType`.
export interface ICollectOptions extends ICollectOptionsBase {
  additionalFields?: AdditionalFields;
  upsert?: Array<IFlowDBUpsertOptions>;
}
