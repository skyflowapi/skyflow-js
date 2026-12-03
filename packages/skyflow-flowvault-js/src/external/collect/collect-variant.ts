/*
Copyright (c) 2023 Skyflow, Inc.
*/
// flowDB collect-side key normalization, bound onto the shared @core collect
// containers' `collectVariant` protected field. flowDB accepts the client-facing
// `skyflowId`/`tableName` and remaps them onto the internal `skyflowID`/`table`
// the SET_VALUE handler consumes; it carries the id as `skyflowId`. It also
// checks update() options the same way create() does, and wraps an { error }
// reply to an element's uploadMultipleFiles() as SkyflowFlowDBError.
import { VariantCollectAdapter } from '@core/types';
import { validateCollectElementOptions } from '../../utils/validators';
import SkyflowFlowDBError from '../../libs/skyflow-flowdb-error';

const collectVariant: VariantCollectAdapter = {
  validateUpdateOptions: (options, elementType) => {
    validateCollectElementOptions(options, elementType);
  },
  wrapUploadError: (error) => new SkyflowFlowDBError(error),
  normalizeUpdateOptions: (options) => {
    if (Object.prototype.hasOwnProperty.call(options, 'skyflowId')) {
      options.skyflowID = options.skyflowId;
      delete options.skyflowId;
    }
    if (Object.prototype.hasOwnProperty.call(options, 'tableName')) {
      options.table = options.tableName;
      delete options.tableName;
    }
  },
  skyflowIdKey: 'skyflowId',
};

export default collectVariant;
