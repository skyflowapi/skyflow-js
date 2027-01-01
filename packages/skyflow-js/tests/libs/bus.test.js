/*
Copyright (c) 2022 Skyflow, Inc.
*/
import bus from 'framebus';
import Bus from '@core/libs/bus';

describe('bus test', () => {
  const busObj = new Bus('https://frames.example.com');
  const focusOutHandler = () => {
    console.log('focusOut Event');
  };
  busObj.on('onChange', () => {
    console.log('onChange Event');
  });
  busObj.on('focusin', () => {
    console.log('focusin Event');
  });
  busObj.on('focusOut', focusOutHandler);

  /**
   * test onChange event using hasListener()
   */
  test('test onChange event ', () => {
    expect(busObj.hasListener('onChange')).toBe(true);
  });

  /**
   * remove event focusOut
   */
  test('test off() event method ', () => {
    busObj.off('focusOut', () => {});
    // a different callback is not removed
    expect(busObj.hasListener('focusOut')).toBe(true);
    busObj.off('focusOut', focusOutHandler);
    expect(busObj.hasListener('focusOut')).toBe(false);
  });

  /**
   * emit method testing
   */
  jest.spyOn(busObj, 'emit');
  test('event emitter test', () => {
    busObj.emit('event2');
    expect(busObj.emit).toHaveBeenCalledTimes(1);
  });

  /**
   * teardown all events
   */
  test('should remove all the events from the  event Object', () => {
    const busEventObj = new Bus('https://frames.example.com');
    busEventObj.on(
      'Ready',
      () => {
        console.log('Ready event');
      },
    );
    busEventObj.teardown();
    expect(busEventObj.hasListener('Ready')).toBe(false);
  });

  test('emits only to the bus origin, or to the origin passed for one call', () => {
    const emit = jest.fn();
    const targetSpy = jest.spyOn(bus, 'target').mockReturnValue({ emit, on: jest.fn(), off: jest.fn() });
    const pinned = new Bus('https://frames.example.com');
    pinned.emit('evt', { a: 1 });
    expect(targetSpy).toHaveBeenLastCalledWith('https://frames.example.com');
    expect(emit).toHaveBeenLastCalledWith('evt', { a: 1 }, undefined);
    pinned.emit('self', {}, undefined, 'https://merchant.example.com');
    expect(targetSpy).toHaveBeenLastCalledWith('https://merchant.example.com');
    targetSpy.mockRestore();
  });

  test('listeners fire only for messages from the bus origin', () => {
    const on = jest.fn();
    const targetSpy = jest.spyOn(bus, 'target').mockReturnValue({ emit: jest.fn(), on, off: jest.fn() });
    const handler = jest.fn();
    new Bus('https://frames.example.com').on('evt', handler);
    expect(targetSpy).toHaveBeenCalledWith('https://frames.example.com');
    expect(on).toHaveBeenCalledWith('evt', handler);
    targetSpy.mockRestore();
  });

  test('teardown removes each listener with its own callback and origin', () => {
    const off = jest.fn();
    const targetSpy = jest.spyOn(bus, 'target').mockReturnValue({ emit: jest.fn(), on: jest.fn(), off });
    const pinned = new Bus('https://frames.example.com');
    const a = jest.fn();
    const b = jest.fn();
    pinned.on('a', a);
    pinned.on('b', b, 'https://merchant.example.com');
    pinned.teardown();
    expect(off).toHaveBeenCalledWith('a', a);
    expect(off).toHaveBeenCalledWith('b', b);
    expect(targetSpy).toHaveBeenCalledWith('https://merchant.example.com');
    expect(pinned.listeners).toEqual([]);
    targetSpy.mockRestore();
  });
});
