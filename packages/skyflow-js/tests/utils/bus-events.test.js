/*
Copyright (c) 2022 Skyflow, Inc.
*/
import { getAccessToken } from "@core/utils/bus-events";
import { updateElementState } from "@core/utils/bus-events";
import bus from 'framebus';
import { ELEMENT_EVENTS_TO_IFRAME, FRAME_ELEMENT } from "@core/constants";
import logs from "@core/utils/logs";
const on = jest.fn();
const emit = jest.fn()
describe("Utils/Bus Events",()=>{
    let emitSpy;
    let targetSpy;
    beforeEach(() => {
      jest.clearAllMocks();
      emitSpy = jest.spyOn(bus, 'emit');
      targetSpy = jest.spyOn(bus, 'target');
      targetSpy.mockReturnValue({
        on,
        emit
      });
    });

    const CLIENT_DOMAIN = 'https://merchant.example.com';

    test("GetAccessToken Fn valid token,",(done)=>{
        const response = getAccessToken('', CLIENT_DOMAIN);
        // Only the merchant page may receive the request and answer it.
        expect(targetSpy).toHaveBeenCalledWith(CLIENT_DOMAIN);
        expect(emitSpy).not.toHaveBeenCalled();
        const emitEventName = emit.mock.calls[0][0];
        const emitCb = emit.mock.calls[0][2];
        expect(emitEventName).toBe(ELEMENT_EVENTS_TO_IFRAME.GET_BEARER_TOKEN);
        emitCb({authToken:"access_Token"});
        response.then((data)=>{
            expect(data).toEqual("access_Token");
            done();
        }).catch((err)=>{
           expect(err).toBeUndefined();
            done();
        });
    });
    test("GetAccessToken Fn Invalid token",(done)=>{
        const response = getAccessToken('', CLIENT_DOMAIN);
        const emitEventName = emit.mock.calls[0][0];
        const emitCb = emit.mock.calls[0][2];
        expect(emitEventName).toBe(ELEMENT_EVENTS_TO_IFRAME.GET_BEARER_TOKEN);
        emitCb({error:"invalid_token"});
        response.then((data)=>{
            expect(data).toBeUndefined();
            done();
        }).catch((err)=>{
           expect(err).toEqual("invalid_token");
            done();
        });
    });
    test("GetAccessToken rejects without a client domain and sends nothing", async () => {
        await expect(getAccessToken('client-id', undefined))
          .rejects.toThrow(logs.errorLogs.CLIENT_DOMAIN_MISSING);
        expect(targetSpy).not.toHaveBeenCalled();
        expect(emit).not.toHaveBeenCalled();
        expect(emitSpy).not.toHaveBeenCalled();
    });

});

describe("Utils/Bus Events - updateElementState", () => {
    let targetSpy;
  
    beforeEach(() => {
      jest.clearAllMocks();
      targetSpy = jest.spyOn(bus, "target");
      targetSpy.mockReturnValue({
        emit,
      });
    });
  
    test("updateElementState should emit event when frameName starts with FRAME_ELEMENT", () => {
      const frameName = `${FRAME_ELEMENT}:testFrame`;
      const value = "testValue";
  
      updateElementState(frameName, value, 'https://frames.example.com');
  
      expect(targetSpy).toHaveBeenCalledWith('https://frames.example.com');

      expect(emit).toHaveBeenCalledWith(
        ELEMENT_EVENTS_TO_IFRAME.SET_VALUE + frameName,
        {
          name: frameName,
          options: {
            value,
          },
          isSingleElementAPI: true,
        }
      );
    });
  
    test("updateElementState should not emit event when frameName does not start with FRAME_ELEMENT", () => {
      const frameName = "invalidFrame";
      const value = "testValue";
  
      updateElementState(frameName, value, 'https://frames.example.com');
  
      expect(targetSpy).not.toHaveBeenCalled();

      expect(emit).not.toHaveBeenCalled();
    });
  });