import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  requireAuth: mocks.requireAuth,
}));

vi.mock("@/lib/supabaseServer", () => ({
  supabaseAdmin: { from: mocks.from },
}));

import { getMetaApiMarketContext } from "../user-account";

describe("MetaApi market account resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scopes the provider account lookup to the authenticated user and selection", async () => {
    const filters: Array<[string, string]> = [];
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { metaapi_account_id: "provider-account" },
        error: null,
      }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockImplementation((key: string, value: string) => {
      filters.push([key, value]);
      return query;
    });
    mocks.from.mockReturnValue(query);
    mocks.requireAuth.mockResolvedValue({
      userId: "user-a",
      provider: "metatrader",
      accountType: "demo",
      tradingMode: "demo",
      loginid: "login-a",
      brokerAccountId: "broker-row-a",
      issuedAt: new Date().toISOString(),
    });

    await expect(getMetaApiMarketContext()).resolves.toEqual({
      metaApiAccountId: "provider-account",
    });
    expect(mocks.from).toHaveBeenCalledWith("broker_accounts");
    expect(filters).toContainEqual(["user_id", "user-a"]);
    expect(filters).toContainEqual(["id", "broker-row-a"]);
  });

  it("does not resolve an account for a non-MT5 session", async () => {
    mocks.requireAuth.mockResolvedValue({
      userId: "user-a",
      provider: "deriv",
      accountType: "demo",
      tradingMode: "demo",
      loginid: "CR123",
      issuedAt: new Date().toISOString(),
    });

    await expect(getMetaApiMarketContext()).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
