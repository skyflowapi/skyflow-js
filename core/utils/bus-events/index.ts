/*
Copyright (c) 2022 Skyflow, Inc.
*/
import bus from 'framebus';
import { ELEMENT_EVENTS_TO_IFRAME, FRAME_ELEMENT } from '@core/constants';
import logs from '@core/utils/logs';

// `clientDomain` is the merchant page's origin. The request goes only to that
// page, and only a reply from that page is accepted. An un-targeted emit would
// accept a forged bearer token from any frame on the page.
export function getAccessToken(clientId: string, clientDomain: string) {
  return new Promise((resolve, reject) => {
    if (!clientDomain) {
      reject(new Error(logs.errorLogs.CLIENT_DOMAIN_MISSING));
      return;
    }
    // The bearer-token channel is namespaced per Skyflow instance by `clientId`
    // (the parent's uuid) so concurrent SDK instances on one page don't clash.
    // The listener lives on `GET_BEARER_TOKEN + uuid` (base-skyflow); there is no
    // un-namespaced listener, so only this suffixed emit is dispatched.
    bus
      .target(clientDomain)
      .emit(ELEMENT_EVENTS_TO_IFRAME.GET_BEARER_TOKEN + clientId, {},
        (data:any) => {
          if (data?.error) {
            reject(data.error);
          }
          resolve(data.authToken);
        });
  });
}

// Sent from the page to its own element frames; `origin` is their origin.
export function updateElementState(frameName: string, value: any, origin: string) {
  if (frameName.startsWith(`${FRAME_ELEMENT}:`)) {
    bus.target(origin).emit(ELEMENT_EVENTS_TO_IFRAME.SET_VALUE
      + frameName, {
      name: frameName,
      options: {
        value,
      },
      isSingleElementAPI: true,
    });
  }
}
