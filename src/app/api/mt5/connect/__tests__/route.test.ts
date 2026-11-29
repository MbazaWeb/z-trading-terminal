import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  authErrorResponse: vi.fn(),
  setSessionCookie: vi.fn(),
  readMetaApiConfig: vi.fn(),
  provisionMetaApiAccount: vi.fn(),
  getConnectedRpcConnection: vi.fn(),
  releaseRpcConnection: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => mocks);
vi.mock("@/lib/metaApiServer", () => mocks);
vi.mock("@/lib/supabaseServer", () => ({
  supabaseAdmin: { from: mocks.from },
}));

import { POST } from "../route";

function request(body: unknown): Request {
  return new Request("http://localhost/api/mt5/connect", {
    method: "POST",
    headers: {
      origin: "http://localhost",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/mt5/connect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue({
      userId: "user-a",
      tradingMode: "paper",
      issuedAt: new Date().toISOString(),
    });
    mocks.readMetaApiConfig.mockReturnValue(null);
  });

  it("only allows demo account provisioning", async () => {
    const response = await POST(
      request({ login: "12345", password: "example-only", server: "Demo", accountType: "real" }),
    );

    expect(response.status).toBe(400);
    expect(mocks.provisionMetaApiAccount).not.toHaveBeenCalled();
  });

  it("reports missing server-side MetaApi configuration without leaking input", async () => {
    const response = await POST(
      request({ login: "12345", password: "example-only", server: "Demo", accountType: "demo" }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: "MetaApi is not configured. Set METAAPI_TOKEN on the server.",
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("stores the returned account ID under the authenticated user and omits it from the response", async () => {
    mocks.readMetaApiConfig.mockReturnValue({ token: "server-token" });
    mocks.provisionMetaApiAccount.mockResolvedValue({ id: "provider-account" });
    const lookup = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    lookup.select.mockReturnValue(lookup);
    lookup.eq.mockReturnValue(lookup);

    const insert = {
      select: vi.fn(),
      single: vi.fn().mockResolvedValue({ data: { id: "broker-row" }, error: null }),
    };
    insert.select.mockReturnValue(insert);

    const updateResult = Promise.resolve({ error: null });
    const update = {
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue(updateResult),
        }),
      }),
    };
    mocks.from
      .mockReturnValueOnce(lookup)
      .mockReturnValueOnce({
        upsert: vi.fn((row: Record<string, unknown>, options: unknown) => {
          expect(row).toMatchObject({
            user_id: "user-a",
            metaapi_account_id: "provider-account",
          });
          expect(row).not.toHaveProperty("password");
          expect(options).toMatchObject({
            onConflict: "user_id,broker,account_number,server",
          });
          return insert;
        }),
      })
      .mockReturnValueOnce(update)
      .mockReturnValueOnce({
        insert: vi.fn().mockResolvedValue({ error: null }),
      });
    mocks.getConnectedRpcConnection.mockResolvedValue({
      connection: { id: "cached-connection" },
    });
    mocks.releaseRpcConnection.mockResolvedValue(undefined);

    const response = await POST(
      request({ login: "12345", password: "example-only", server: "Demo", accountType: "demo" }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toMatchObject({ ok: true, readOnlyMarketData: true });
    expect(JSON.stringify(json)).not.toContain("provider-account");
    expect(mocks.setSessionCookie).toHaveBeenCalledWith(
      response,
      expect.objectContaining({
        userId: "user-a",
        brokerAccountId: "broker-row",
      }),
    );
    expect(mocks.getConnectedRpcConnection).toHaveBeenCalledWith(
      "provider-account",
    );
  });
});
