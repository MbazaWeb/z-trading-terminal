import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
const mocks = vi.hoisted(() => ({
  controls: vi.fn(), reserve: vi.fn(), transition: vi.fn()
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/controlStore", () => ({getAIControls:mocks.controls}));
vi.mock("./orderReservation", () => ({reserveWorkerOrder:mocks.reserve,transitionOrder:mocks.transition}));
import { submitReservedDemoOrder } from "./submissionEngine";

const db = {} as PrismaClient;
const scope = {userId:"owner",provider:"metatrader" as const,accountId:"123"};
const fence = {instanceId:"worker",generation:"1",controlsRevision:"1",
  order:{symbol:"EURUSD",side:"buy" as const,volume:0.01,stopLoss:1,takeProfit:2}};
const signalKey = "a".repeat(64);
const authorize = vi.fn();
const transport = vi.fn();

describe("fenced demo submission", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("REAL_TRADING_ENABLED","false");
    vi.stubEnv("MT5_DEMO_EXECUTION","true");
    vi.stubEnv("ZT_OWNER_USER_ID",scope.userId);
    vi.stubEnv("MT5_LOGIN",scope.accountId);
    mocks.controls.mockResolvedValue({running:true,emergencyStop:false,revision:1});
    mocks.reserve.mockResolvedValue("reservation");
    transport.mockResolvedValue({status:"confirmed",brokerOrderId:"456"});
  });
  afterEach(() => vi.unstubAllEnvs());
  const submit = () => submitReservedDemoOrder(db,scope,signalKey,transport,authorize,fence);
  it("blocks real execution", async () => {
    vi.stubEnv("REAL_TRADING_ENABLED","true");
    await expect(submit()).rejects.toThrow();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
  it("blocks stopped controls", async () => {
    mocks.controls.mockResolvedValue({running:false,emergencyStop:false,revision:1});
    await expect(submit()).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });
  it("blocks denied authorization", async () => {
    authorize.mockRejectedValue(new Error("Lease lost"));
    await expect(submit()).rejects.toThrow();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it("does not submit duplicate reservations", async () => {
    mocks.reserve.mockRejectedValue(new Error("Duplicate"));
    await expect(submit()).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });
  it("records broker confirmation", async () => {
    await expect(submit()).resolves.toEqual({id:"reservation",status:"confirmed",brokerOrderId:"456"});
    expect(transport).toHaveBeenCalledExactlyOnceWith("reservation");
    expect(mocks.transition).toHaveBeenLastCalledWith(db,scope,"reservation","submitting","confirmed","456");
  });
  it("records lost broker response as unknown without retry", async () => {
    transport.mockRejectedValue(new Error("Timeout"));
    await expect(submit()).resolves.toEqual({id:"reservation",status:"unknown"});
    expect(transport).toHaveBeenCalledTimes(1);
    expect(mocks.transition).toHaveBeenLastCalledWith(db,scope,"reservation","submitting","unknown");
  });
  it("blocks transport after final authorization loss", async () => {
    authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Lease lost"));
    await expect(submit()).resolves.toEqual({id:"reservation",status:"unknown"});
    expect(transport).not.toHaveBeenCalled();
  });
});
