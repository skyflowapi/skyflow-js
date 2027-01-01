/*
Copyright (c) 2026 Skyflow, Inc.
*/
// SK-3348 regression tests. A third-party frame on the merchant page must not
// receive SDK messages, and must not be able to spoof the messages the SDK acts
// on. Messages are sent only to the instance's frame origin, and listeners
// ignore any other origin.
import bus from 'framebus';
import CollectElement from '@core/external/collect/collect-element';
import EventEmitter from '@core/event-emitter';
import { pushEvent, initalizeMetricObject } from '@core/metrics';
import { ELEMENT_EVENTS_TO_CLIENT, ELEMENT_EVENTS_TO_IFRAME } from '@core/constants';
import { ComposableRevealContainer } from '../../src/index-node';
import { LogLevel, Env } from '../../src/utils/common';
import { ContainerType } from '../../src/skyflow';

jest.mock('@core/libs/uuid', () => ({
  __esModule: true,
  default: jest.fn(() => 'uuid-1234'),
}));

global.ResizeObserver = jest.fn(() => ({
  observe: jest.fn(),
  disconnect: jest.fn(),
}));

const FRAME_ORIGIN = 'https://frames.example.com';
const FOREIGN_ORIGIN = 'https://third-party.example.net';
const iframeTarget = { origin: FRAME_ORIGIN, site: `${FRAME_ORIGIN}/elements/index.html` };
const context = { logLevel: LogLevel.ERROR, env: Env.PROD };

const postFrom = (origin, data) => {
  window.dispatchEvent(new MessageEvent('message', { origin, data }));
};

describe('pushEvent (metrics)', () => {
  afterEach(() => jest.restoreAllMocks());

  test('is sent only to the given frame origin', () => {
    const emit = jest.fn();
    const targetSpy = jest.spyOn(bus, 'target').mockReturnValue({ emit, on: jest.fn() });
    const untargetedEmit = jest.spyOn(bus, 'emit');
    initalizeMetricObject({
      uuid: 'container-1',
      clientJSON: { config: { vaultID: 'vault', vaultURL: 'https://vault.example.com' } },
    }, 'metric-element');

    pushEvent('metric-element', FRAME_ORIGIN);

    expect(targetSpy).toHaveBeenCalledWith(FRAME_ORIGIN);
    expect(emit).toHaveBeenCalledWith(
      ELEMENT_EVENTS_TO_IFRAME.PUSH_EVENT + 'container-1',
      expect.any(Object),
    );
    expect(untargetedEmit).not.toHaveBeenCalled();
  });
});

describe('CollectElement (composable) INPUT_EVENT listener', () => {
  const elementName = 'element:CVV:cGlpX2ZpZWxkcy5wcmltYXJ5X2NhcmQuY3Z2';
  const rows = [{
    elements: [{
      elementName,
      elementType: 'CVV',
      name: 'primary_card.cvv',
      table: 'pii_fields',
      column: 'primary_card.cvv',
      type: 'CVV',
      label: 'cvv',
    }],
  }];

  // In a composable container the element reports `CHANGE:<name>` on the
  // container's group emitter.
  const createElement = (groupEmitter = new EventEmitter()) => new CollectElement(
    'element-id',
    { elementName, rows },
    { containerType: ContainerType.COMPOSABLE, clientDomain: 'https://merchant.example.com', iframeTarget },
    { type: ContainerType.COMPOSABLE, containerId: 'container-1', isMounted: false },
    false,
    jest.fn(),
    jest.fn(),
    context,
    { normalizeUpdateOptions: () => {}, skyflowIdKey: 'skyflowID' },
    groupEmitter,
  );

  const changeMessage = () => ({
    type: ELEMENT_EVENTS_TO_IFRAME.INPUT_EVENT + elementName,
    data: {
      name: elementName,
      event: ELEMENT_EVENTS_TO_CLIENT.CHANGE,
      value: {
        isValid: true, isComplete: true, isEmpty: false, isFocused: false, value: '',
      },
    },
  });

  test('ignores a forged INPUT_EVENT from another origin', () => {
    const groupEmitter = new EventEmitter();
    createElement(groupEmitter);
    const onChange = jest.fn();
    groupEmitter.on(`${ELEMENT_EVENTS_TO_CLIENT.CHANGE}:${elementName}`, onChange);

    postFrom(FOREIGN_ORIGIN, changeMessage());
    expect(onChange).not.toHaveBeenCalled();
  });

  test('accepts the INPUT_EVENT from its own frame origin', () => {
    const groupEmitter = new EventEmitter();
    createElement(groupEmitter);
    const onChange = jest.fn();
    groupEmitter.on(`${ELEMENT_EVENTS_TO_CLIENT.CHANGE}:${elementName}`, onChange);

    postFrom(FRAME_ORIGIN, changeMessage());
    expect(onChange).toHaveBeenCalled();
  });

  test('its own framebus listeners and emits target only the frame origin', () => {
    const targetSpy = jest.spyOn(bus, 'target');
    createElement();
    const origins = new Set(targetSpy.mock.calls.map(([origin]) => origin));
    expect(origins.has(FRAME_ORIGIN)).toBe(true);
    expect(origins.has('*')).toBe(false);
    expect(origins.has(undefined)).toBe(false);
    targetSpy.mockRestore();
  });
});

describe('ComposableRevealContainer ready signal', () => {
  const metaData = {
    uuid: 'uuid-1234',
    clientDomain: 'https://merchant.example.com',
    skyflowContainer: { isControllerFrameReady: true },
    getSkyflowBearerToken: jest.fn(() => Promise.resolve('token')),
    clientJSON: {
      config: { vaultID: 'vault', vaultURL: 'https://vault.example.com', getBearerToken: jest.fn() },
      metaData: { uuid: 'uuid-1234' },
    },
    iframeTarget,
  };

  test('a forged MOUNTED from another origin does not mark the frame ready', () => {
    const container = new ComposableRevealContainer(metaData, context);
    postFrom(FOREIGN_ORIGIN, { type: ELEMENT_EVENTS_TO_CLIENT.MOUNTED + container.containerId });
    expect(container.isComposableFrameReady).toBe(false);

    postFrom(FRAME_ORIGIN, { type: ELEMENT_EVENTS_TO_CLIENT.MOUNTED + container.containerId });
    expect(container.isComposableFrameReady).toBe(true);
  });
});
