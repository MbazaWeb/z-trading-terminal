import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuth,
  setSessionCookie,
} from "@/lib/auth/session";
import {
  getConnectedRpcConnection,
  provisionMetaApiAccount,
  readMetaApiConfig,
  releaseRpcConnection,
} from "@/lib/metaApiServer";
import { supabaseAdmin } from "@/lib/supabaseServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface ConnectRequest {
  login?: unknown;
  password?: unknown;
  server?: unknown;
  accountType?: unknown;
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  let session;
  try {
    session = await requireAuth();
  } catch (error) {
    const response = authErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }

  let body: ConnectRequest;
  try {
    body = (await request.json()) as ConnectRequest;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const login = typeof body.login === "string" ? body.login.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const server = typeof body.server === "string" ? body.server.trim() : "";
  if (body.accountType !== "demo") {
    return NextResponse.json(
      { error: "Only MT5 demo accounts can be connected for market data" },
      { status: 400 },
    );
  }
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(login) || server.length < 1 || server.length > 128) {
    return NextResponse.json(
      { error: "A valid MT5 demo login and server are required" },
      { status: 400 },
    );
  }
  if (password.length > 256) {
    return NextResponse.json({ error: "Invalid MT5 password" }, { status: 400 });
  }
  if (!readMetaApiConfig()) {
    return NextResponse.json(
      { error: "MetaApi is not configured. Set METAAPI_TOKEN on the server." },
      { status: 503 },
    );
  }

  const { data: existing, error: existingError } = await supabaseAdmin
    .from("broker_accounts")
    .select("id,metaapi_account_id")
    .eq("user_id", session.userId)
    .eq("broker", "mt5")
    .eq("account_number", login)
    .eq("server", server)
    .eq("account_type", "demo")
    .maybeSingle();
  if (existingError) {
    console.error("[mt5-connect] Broker account lookup failed");
    return NextResponse.json(
      { error: "Could not look up this broker account" },
      { status: 500 },
    );
  }

  let metaApiAccountId = existing?.metaapi_account_id ?? undefined;
  if (!metaApiAccountId) {
    if (!password) {
      return NextResponse.json(
        { error: "MT5 password is required for the first connection" },
        { status: 400 },
      );
    }
    try {
      const created = await provisionMetaApiAccount({
        login,
        password,
        server,
        platform: "mt5",
        name: `Z Trading MT5 ${login}`,
      });
      metaApiAccountId = created.id;
    } catch {
      console.error("[mt5-connect] MetaApi account provisioning failed");
      return NextResponse.json(
        { error: "MetaApi could not provision this MT5 demo account" },
        { status: 502 },
      );
    }
  }

  const timestamp = new Date().toISOString();
  const { data: account, error: upsertError } = await supabaseAdmin
    .from("broker_accounts")
    .upsert(
      {
        user_id: session.userId,
        broker: "mt5",
        account_number: login,
        server,
        account_type: "demo",
        connection_status: "disconnected",
        metaapi_account_id: metaApiAccountId,
        updated_at: timestamp,
      },
      { onConflict: "user_id,broker,account_number,server" },
    )
    .select("id")
    .single();
  if (upsertError) {
    console.error("[mt5-connect] Broker account persistence failed");
    return NextResponse.json(
      { error: "Could not save this broker account" },
      { status: 500 },
    );
  }
  const brokerAccountId = account.id;

  try {
    const { connection } = await getConnectedRpcConnection(metaApiAccountId);
    await releaseRpcConnection(connection);
  } catch {
    const { error: statusError } = await supabaseAdmin
      .from("broker_accounts")
      .update({
        connection_status: "error",
        updated_at: new Date().toISOString(),
      })
      .eq("id", brokerAccountId)
      .eq("user_id", session.userId);
    if (statusError) {
      console.error("[mt5-connect] Failed to record MetaApi connection failure");
    }
    return NextResponse.json(
      { error: "MetaApi created the account but could not connect it yet. Retry the connection." },
      { status: 503 },
    );
  }

  const connectedAt = new Date().toISOString();
  const { error: updateError } = await supabaseAdmin
    .from("broker_accounts")
    .update({
      connection_status: "connected",
      last_synced_at: connectedAt,
      updated_at: connectedAt,
    })
    .eq("id", brokerAccountId)
    .eq("user_id", session.userId);
  if (updateError) {
    console.error("[mt5-connect] Failed to record connected status");
    return NextResponse.json(
      { error: "MetaApi connected, but the account status could not be saved" },
      { status: 500 },
    );
  }

  const { error: auditError } = await supabaseAdmin.from("audit_logs").insert({
    user_id: session.userId,
    broker_account_id: brokerAccountId,
    action: "metaapi_market_data_connected",
    details: { broker: "mt5", account_type: "demo" },
  });
  if (auditError) {
    console.error("[mt5-connect] Failed to record connection audit event");
    return NextResponse.json(
      { error: "MetaApi connected, but the audit event could not be recorded" },
      { status: 500 },
    );
  }

  const response = NextResponse.json({
    ok: true,
    account: {
      id: brokerAccountId,
      broker: "mt5",
      account_number: login,
      server,
      account_type: "demo",
      connection_status: "connected",
    },
    readOnlyMarketData: true,
  });
  setSessionCookie(response, {
    userId: session.userId,
    provider: "metatrader",
    accountType: "demo",
    tradingMode: "demo",
    loginid: login,
    brokerAccountId,
    issuedAt: timestamp,
  });
  return response;
}
