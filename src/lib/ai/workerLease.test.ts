import {describe,it,expect,vi} from "vitest";
import type {PrismaClient} from "@prisma/client";
import {claimWorkerLease,renewWorkerLease,releaseWorkerLease} from "./workerLease";
describe("worker lease",()=>{
 const user="00000000-0000-4000-8000-000000000001";
 const instance="00000000-0000-4000-8000-000000000002";
 it("rejects unavailable ownership",async()=>{
  const db={$queryRaw:vi.fn().mockResolvedValue([])} as unknown as PrismaClient;
  expect(await claimWorkerLease(db,user,instance)).toBeNull();
 });
 it("returns generation",async()=>{
  const db={$queryRaw:vi.fn().mockResolvedValue([{generation:BigInt(2)}])} as unknown as PrismaClient;
  expect(await claimWorkerLease(db,user,instance)).toBe("2");
 });
 it("detects lost ownership and releases conditionally",async()=>{
  const execute=vi.fn().mockResolvedValue(0);
  const db={$executeRaw:execute} as unknown as PrismaClient;
  expect(await renewWorkerLease(db,user,instance,"2")).toBe(false);
  await releaseWorkerLease(db,user,instance,"2");
  expect(execute).toHaveBeenCalledTimes(2);
 });
});
