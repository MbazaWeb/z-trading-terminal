import "server-only";
import { mkdir, writeFile, rename, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";

const directory = () => join(tmpdir(), "zt-worker-"+createHash("sha256").update(process.cwd()).digest("hex").slice(0,24), "worker-telemetry");
export async function publishAdvisorTelemetry(userId:string, accountId:string, status:unknown) {
  const dir = directory();
  await mkdir(dir,{recursive:true});
  const temp = join(dir,randomUUID()+".tmp");
  await writeFile(temp,JSON.stringify({userId,accountId,updatedAt:Date.now(),status}),{mode:0o600});
  await rename(temp,join(dir,"latest.json"));
}
export async function readAdvisorTelemetry(userId:string, accountId:string) {
  try {
    const data = JSON.parse(await readFile(join(directory(),"latest.json"),"utf8"));
    if(data.userId!==userId || data.accountId!==accountId || !Number.isFinite(data.updatedAt)) return null;
    return {updatedAt:data.updatedAt,stale:Date.now()-data.updatedAt>120000,status:data.status};
  } catch { return null; }
}
