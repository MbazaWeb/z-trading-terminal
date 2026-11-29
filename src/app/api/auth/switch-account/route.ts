import { NextResponse } from "next/server";
import { getSession, setSessionCookie } from "@/lib/auth/session";
import { supabaseAdmin } from "@/lib/supabaseServer";

export async function POST(request: Request) {
  const session = await getSession();

  if (!session) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401 }
    );
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (!parsed || typeof parsed !== "object") {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  const body = parsed as { accountId?: unknown; accountType?: unknown };
  if (
    typeof body.accountId !== "string" ||
    typeof body.accountType !== "string" ||
    !["demo", "real"].includes(body.accountType)
  ) {
    return NextResponse.json(
      { error: "A valid broker accountId and accountType are required" },
      { status: 400 },
    );
  }

  const { data: account, error } = await supabaseAdmin
    .from("broker_accounts")
    .select("id,broker,account_number,server,account_type")
    .eq("id", body.accountId)
    .eq("user_id", session.userId)
    .eq("connection_status", "connected")
    .maybeSingle();
  if (error) {
    console.error("[switch-account] Broker account lookup failed");
    return NextResponse.json(
      { error: "Could not look up this broker account" },
      { status: 500 },
    );
  }
  if (!account) {
    return NextResponse.json({ error: "Invalid broker account" }, { status: 404 });
  }
  if (account.account_type !== body.accountType) {
    return NextResponse.json({ error: "Account type mismatch" }, { status: 409 });
  }

  const response = NextResponse.json({
    ok: true,
    accountType: account.account_type,
    tradingMode: account.account_type === "demo" ? "demo" : "real",
    realTradingEnabled: false,
  });
  setSessionCookie(response, {
    userId: session.userId,
    provider: account.broker === "mt5" ? "metatrader" : "deriv",
    accountType: account.account_type,
    tradingMode: account.account_type === "demo" ? "demo" : "real",
    loginid: account.account_number,
    brokerAccountId: account.broker === "mt5" ? account.id : undefined,
    issuedAt: new Date().toISOString(),
  });
  return response;
}
