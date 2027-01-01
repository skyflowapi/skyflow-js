/*
Copyright (c) 2026 Skyflow, Inc.
*/
// SK-3373: the element-frame location and trusted origin are per Skyflow
// instance. A `customElementsURL` on one init must not change the frames or the
// trusted origin of any other instance, and must not mutate shared state.
import bus from 'framebus';
import properties from '@core/properties';
import {
  resolveIframeTarget, getIframeOrigin, getIframeSite,
} from '@core/helpers';
import { getIframeSrc } from '@core/iframe-libs/iframer';
import logs from '@core/utils/logs';
import Skyflow, { ContainerType } from '../../src/skyflow';
import { LogLevel } from '../../src/utils/common';

jest.mock('@core/utils/jwt-utils', () => ({
  __esModule: true,
  default: jest.fn(() => true),
}));
jest.mock('@core/libs/uuid', () => {
  let count = 0;
  return {
    __esModule: true,
    default: jest.fn(() => {
      count += 1;
      return `uuid-${count}`;
    }),
  };
});

const CUSTOM_SITE = 'https://elements.example.com:8443/v1/elements/index.html';
const CUSTOM_ORIGIN = 'https://elements.example.com:8443';
const DEFAULT_TARGET = {
  origin: properties.IFRAME_SECURE_ORIGIN,
  site: properties.IFRAME_SECURE_SITE,
};

const initConfig = (options) => ({
  vaultID: 'vault_id',
  vaultURL: 'https://vault.test.com',
  getBearerToken: jest.fn(),
  ...(options ? { options } : {}),
});

describe('resolveIframeTarget', () => {
  test('keeps a non-default port in the origin', () => {
    expect(resolveIframeTarget(initConfig({ customElementsURL: CUSTOM_SITE }))).toEqual({
      origin: CUSTOM_ORIGIN,
      site: CUSTOM_SITE,
    });
  });

  test('returns the default target without customElementsURL', () => {
    expect(resolveIframeTarget(initConfig())).toEqual(DEFAULT_TARGET);
    expect(resolveIframeTarget(undefined)).toEqual(DEFAULT_TARGET);
  });

  test('returns the default target for a non-https customElementsURL', () => {
    expect(resolveIframeTarget(initConfig({ customElementsURL: 'http://elements.example.com' })))
      .toEqual(DEFAULT_TARGET);
  });
});

describe('getIframeOrigin / getIframeSite / getIframeSrc', () => {
  test('read the target from metadata', () => {
    const metaData = { iframeTarget: { origin: CUSTOM_ORIGIN, site: CUSTOM_SITE } };
    expect(getIframeOrigin(metaData)).toBe(CUSTOM_ORIGIN);
    expect(getIframeSite(metaData)).toBe(CUSTOM_SITE);
    expect(getIframeSrc(CUSTOM_SITE)).toBe(CUSTOM_SITE);
  });

  test('fall back to the build-time default', () => {
    expect(getIframeOrigin({})).toBe(DEFAULT_TARGET.origin);
    expect(getIframeSite(undefined)).toBe(DEFAULT_TARGET.site);
    expect(getIframeSrc()).toBe(DEFAULT_TARGET.site);
  });
});

describe('Skyflow.init keeps the iframe target per instance', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('does not change the shared default properties', () => {
    Skyflow.init(initConfig({ customElementsURL: CUSTOM_SITE }));
    expect(properties.IFRAME_SECURE_ORIGIN).toBe(DEFAULT_TARGET.origin);
    expect(properties.IFRAME_SECURE_SITE).toBe(DEFAULT_TARGET.site);
  });

  test('a later init does not change an earlier instance, and vice versa', () => {
    const custom = Skyflow.init(initConfig({ customElementsURL: CUSTOM_SITE }));
    const plain = Skyflow.init(initConfig());

    const customContainer = custom.container(ContainerType.COLLECT);
    const plainContainer = plain.container(ContainerType.COLLECT);

    expect(customContainer.metaData.iframeTarget).toEqual({ origin: CUSTOM_ORIGIN, site: CUSTOM_SITE });
    expect(plainContainer.metaData.iframeTarget).toEqual(DEFAULT_TARGET);

  });

  test('frames of each instance load from that instance\'s site', () => {
    const custom = Skyflow.init(initConfig({ customElementsURL: CUSTOM_SITE }));
    const plain = Skyflow.init(initConfig());
    custom.container(ContainerType.COLLECT);
    plain.container(ContainerType.COLLECT);

    const srcs = Array.from(document.querySelectorAll('iframe')).map((f) => f.getAttribute('src'));
    expect(srcs).toContain(CUSTOM_SITE);
    expect(srcs).toContain(DEFAULT_TARGET.site);
  });

  test('the bearer-token listener of each instance targets its own origin', () => {
    const targetSpy = jest.spyOn(bus, 'target');
    Skyflow.init(initConfig({ customElementsURL: CUSTOM_SITE }));
    Skyflow.init(initConfig());
    const origins = targetSpy.mock.calls.map(([origin]) => origin);
    expect(origins).toContain(CUSTOM_ORIGIN);
    expect(origins).toContain(DEFAULT_TARGET.origin);
  });
});

describe('customElementsURL warning', () => {
  test('warns when a later init leaves out customElementsURL', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line global-require
      const IsolatedSkyflow = require('../../src/skyflow').default;
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

      IsolatedSkyflow.init(initConfig({ customElementsURL: CUSTOM_SITE, logLevel: LogLevel.WARN }));
      expect(warnSpy).not.toHaveBeenCalled();

      IsolatedSkyflow.init(initConfig({ logLevel: LogLevel.WARN }));
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain('customElementsURL is not set on this init');

      warnSpy.mockRestore();
    });
  });

  test('does not warn when no init set customElementsURL', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line global-require
      const IsolatedSkyflow = require('../../src/skyflow').default;
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      IsolatedSkyflow.init(initConfig({ logLevel: LogLevel.WARN }));
      IsolatedSkyflow.init(initConfig({ logLevel: LogLevel.WARN }));
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  test('the warning message exists', () => {
    expect(logs.warnLogs.CUSTOM_ELEMENTS_URL_NOT_SET).toBeDefined();
  });
});
