/*
Copyright (c) 2022 Skyflow, Inc.
*/
// Origin-pinned framebus wrapper that tracks its listeners so they can be torn
// down. Every message goes through `bus.target(origin)`: emits are posted only
// to windows of that origin, and listeners only fire for messages from it.
// An un-targeted framebus call uses origin "*", which broadcasts to (and
// accepts messages from) every frame on the page.

import bus from 'framebus';
import {
  FramebusOnHandler,
  FramebusReplyHandler,
} from 'framebus/dist/lib/types';

type Listener = {
  eventName: string;
  callback: FramebusOnHandler;
  origin: string;
};

class Bus {
  listeners: Listener[];

  isDestroyed: boolean;

  readonly origin: string;

  // `origin` is the default target and expected sender for this bus. A single
  // call can pass a different origin, such as the page's own origin for an
  // event the page sends to itself.
  constructor(origin: string) {
    this.listeners = [];
    this.isDestroyed = false;
    this.origin = origin;
  }

  on(eventName: string, callback: FramebusOnHandler, origin: string = this.origin) {
    bus.target(origin).on(eventName, callback);

    this.listeners.push({
      eventName,
      callback,
      origin,
    });
  }

  off(eventName: string, callback: FramebusOnHandler, origin: string = this.origin) {
    bus.target(origin).off(eventName, callback);

    const indexOfListener = this.listeners.findIndex(
      (obj) => obj.eventName === eventName
        && obj.callback === callback
        && obj.origin === origin,
    );

    if (indexOfListener !== -1) {
      this.listeners.splice(indexOfListener, 1);
    }
  }

  emit(
    eventName: string,
    data: Record<string, unknown> | undefined,
    callback: FramebusReplyHandler | undefined = undefined,
    origin: string = this.origin,
  ) {
    bus.target(origin).emit(eventName, data, callback);
  }

  hasListener(eventName: string): boolean {
    const indexOfListener = this.listeners.findIndex(
      (obj) => obj.eventName === eventName,
    );

    return indexOfListener !== -1;
  }

  teardown() {
    this.listeners.forEach((listener) => {
      bus.target(listener.origin).off(listener.eventName, listener.callback);
    });

    this.listeners = [];
  }
}

export default Bus;
