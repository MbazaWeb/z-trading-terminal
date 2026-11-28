import { describe,it,expect } from "vitest";
import { signalIdentity } from "./signalIdentity";
const base = {userId:"owner",accountId:"123",provider:"metatrader" as const,symbol:"XAUUSD",candleTime:1700000000000};
describe("signal identity",()=>{
 it("is stable across repeated scans",()=>expect(signalIdentity(base)).toBe(signalIdentity({...base})));
 it("isolates accounts and markets",()=>{
  expect(signalIdentity(base)).not.toBe(signalIdentity({...base,accountId:"456"}));
  expect(signalIdentity(base)).not.toBe(signalIdentity({...base,symbol:"EURUSD"}));
 });
 it("distinguishes closed candles",()=>expect(signalIdentity(base)).not.toBe(signalIdentity({...base,candleTime:base.candleTime+60000})));
 it("rejects invalid or open candles",()=>{
  expect(()=>signalIdentity({...base,candleTime:Date.now()})).toThrow();
  expect(()=>signalIdentity({...base,candleTime:NaN})).toThrow();
 });
});
