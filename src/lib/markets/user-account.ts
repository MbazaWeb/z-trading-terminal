import "server-only";
import { requireAuth } from "@/lib/auth/session";
import type { SessionData } from "@/lib/auth/session";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { MarketDataError } from "./errors";
import type { MarketProviderContext } from "./types";

export async function getMetaApiMarketContext(
  authenticatedSession?: SessionData,
): Promise<MarketProviderContext> {
  const session = authenticatedSession ?? (await requireAuth());
  if (
    session.provider !== "metatrader" ||
    session.accountType !== "demo"
  ) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      "Select a connected MetaApi MT5 demo account for this market",
    );
  }

  let query = supabaseAdmin
    .from("broker_accounts")
    .select("metaapi_account_id")
    .eq("user_id", session.userId)
    .eq("broker", "mt5")
    .eq("account_type", "demo")
    .eq("connection_status", "connected");

  if (session.brokerAccountId) {
    query = query.eq("id", session.brokerAccountId);
  } else {
    const accountNumber = session.loginid?.replace(/^MT5-/i, "").trim();
    if (!accountNumber) {
      throw new MarketDataError(
        "PROVIDER_UNAVAILABLE",
        "Select a connected MetaApi MT5 demo account for this market",
      );
    }
    query = query.eq("account_number", accountNumber);
  }

  const { data, error } = await query.maybeSingle();
  if (error) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      "Could not resolve this user's MetaApi account",
    );
  }
  if (!data?.metaapi_account_id) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      "Connect a MetaApi MT5 demo account to access this market",
    );
  }

  return { metaApiAccountId: data.metaapi_account_id };
}
