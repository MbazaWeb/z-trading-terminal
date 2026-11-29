// Server-side helper for instantiating the MetaApi.cloud SDK in Next.js API
// routes.
//
// The `metaapi.cloud-sdk` package ships two builds: a browser-targeted ESM
// bundle and a Node-targeted CommonJS bundle. The package's `exports` map
// points the default `import` condition at the ESM bundle, which expects a
// browser global environment and crashes on `fs.realpath.native` at module
// load time. Importing from the explicit `/node` subpath forces Node to use
// the CommonJS bundle, which is the only one that works in Vercel's
// serverless runtime.
//
// MetaApi market-data routes and the demo-account setup route share this
// factory so token handling and SDK instantiation stay server-side.

import MetaApi from "metaapi.cloud-sdk/node";

// Minimal surface of the MetaApi SDK that we actually use. The SDK ships
// full TypeScript definitions alongside its source (in `metaApi/`), but
// because the package's `exports` map doesn't expose types for the
// `/node` subpath we declare the small subset we call here. This keeps
// the route handlers type-checked without resorting to `any` everywhere.
interface MetaApiAccount {
  deploy(): Promise<void>;
  waitDeployed(timeoutInSeconds?: number): Promise<void>;
  waitConnected(timeoutInSeconds?: number): Promise<void>;
  getRPCConnection(): RpcConnection;
  getHistoricalCandles(
    symbol: string,
    timeframe: string,
    startTime?: Date,
    limit?: number,
  ): Promise<MetaApiCandle[]>;
}

interface MetaApiAccountApi {
  getAccount(accountId: string): Promise<MetaApiAccount>;
  createAccount(account: {
    name: string;
    login?: string;
    password?: string;
    server: string;
    platform?: "mt4" | "mt5";
    type?: "cloud" | "cloud-g2";
    magic?: number;
    reliability?: "regular" | "high";
    manualTrades?: boolean;
    baseCurrency?: string;
    metastatsApiEnabled?: boolean;
  }): Promise<{ id: string; state?: string }>;
}

interface MetaApiInstance {
  metatraderAccountApi: MetaApiAccountApi;
  close(): void;
}

// `typeof MetaApi` resolves to the SDK's actual class type, which we then
// cast to our minimal interface above. The runtime object is the same.
const MetaApiCtor = MetaApi as unknown as new (token: string) => MetaApiInstance;

// ---- Minimal types for the MetaApi responses we consume --------------------
// We inline these instead of importing the SDK's full schema types (which
// would require resolving the package's types map through the `/node`
// subpath, currently unsupported). The shapes below mirror the official
// MetaApi MetaTraderAccountInformation + MetatraderPosition + trade response
// types: https://metaapi.cloud/docs/client/

export interface MetaApiAccountInfo {
  platform?: string;
  broker?: string;
  currency: string;
  server?: string;
  balance: number;
  equity: number;
  margin: number;
  freeMargin?: number;
  leverage: number;
  marginLevel?: number;
  tradeAllowed?: boolean;
  name?: string;
  login?: number;
}

export interface MetaApiPosition {
  id: number;
  type: string; // POSITION_TYPE_BUY / POSITION_TYPE_SELL
  symbol: string;
  time: Date | string;
  openPrice: number;
  currentPrice: number;
  unrealizedProfit?: number;
  profit: number;
  volume: number;
  swap?: number;
  stopLoss?: number;
  takeProfit?: number;
  comment?: string;
}

export interface MetaApiTradeResponse {
  orderId?: number;
  positionId?: number;
  /**
   * Broker-reported position open time. Populated on market buy/sell order
   * responses. Captured by /api/mt5/trade and stored on the trade row as
   * `broker_open_time` (ZT-14).
   */
  openTime?: Date | string | number;
  /**
   * Broker-reported position close time. Populated when a position is closed
   * via closePosition(). Captured by /api/mt5/close and stored on the trade
   * row as `broker_close_time` (ZT-14).
   */
  closeTime?: Date | string | number;
  // The SDK's full response includes a numericCode / description / lots of
  // other fields; we only surface what the UI shows.
}

export interface MetaApiCandle {
  time: Date | string;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
  volume: number;
  spread: number;
}

export interface MetaApiSymbolPrice {
  symbol: string;
  bid: number;
  ask: number;
  time: Date | string;
  brokerTime: string;
}

export interface MetaApiConfig {
  token: string;
}

/**
 * The MetaApi token is application-wide. The user's MetaApi account ID is
 * resolved from their authenticated broker-account record per request.
 */
export function readMetaApiConfig(): MetaApiConfig | null {
  const token = process.env.METAAPI_TOKEN?.trim();
  return token ? { token } : null;
}

// We keep the connection type loose (it's a MetaApi RPC connection instance)
// to avoid having to thread the full generic parameter chain through this
// helper. The route handlers only call a handful of typed methods that the
// SDK types correctly on its own.
export type RpcConnection = {
  connect(): Promise<void>;
  getAccountInformation(): Promise<MetaApiAccountInfo>;
  getSymbolPrice(
    symbol: string,
    keepSubscription: boolean,
  ): Promise<MetaApiSymbolPrice>;
  getPositions(): Promise<MetaApiPosition[]>;
  createMarketBuyOrder(
    symbol: string,
    volume: number,
    stopLoss?: number,
    takeProfit?: number,
  ): Promise<MetaApiTradeResponse>;
  createMarketSellOrder(
    symbol: string,
    volume: number,
    stopLoss?: number,
    takeProfit?: number,
  ): Promise<MetaApiTradeResponse>;
  closePosition(positionId: string): Promise<MetaApiTradeResponse | void>;
  close(): Promise<void>;
};

// ---- Per-account connection caching ---------------------------------------

interface CachedMetaApiConnection {
  api: MetaApiInstance;
  connection: RpcConnection;
  expiresAt: number;
}

const cachedConnections = new Map<string, CachedMetaApiConnection>();
const CONNECTION_TTL_MS = 5 * 60 * 1000;
const connectionInFlight = new Map<
  string,
  Promise<{ api: MetaApiInstance; connection: RpcConnection }>
>();

/**
 * Returns a connected RPC connection to one user's MetaApi account.
 *
 * The returned connection may be a cached instance — callers that need to
 * dispose of resources after use should call `releaseRpcConnection()` (which
 * no-ops on cached connections) instead of `connection.close()` (which would
 * tear down the cache for subsequent callers).
 *
 * The caller is responsible for invoking `releaseRpcConnection()` (or, more
 * practically, letting the serverless function terminate — MetaApi's
 * websocket is closed automatically when the process exits).
 */
export async function getConnectedRpcConnection(accountId: string): Promise<{
  api: MetaApiInstance;
  connection: RpcConnection;
}> {
  if (!accountId?.trim()) {
    throw new Error("MetaApi account ID is required.");
  }
  const normalizedAccountId = accountId.trim();
  const cached = cachedConnections.get(normalizedAccountId);
  if (cached && Date.now() < cached.expiresAt) {
    try {
      await cached.connection.getAccountInformation();
      return { api: cached.api, connection: cached.connection };
    } catch {
      cachedConnections.delete(normalizedAccountId);
      try {
        await cached.connection.close();
      } catch {
        /* ignore */
      }
      try {
        cached.api.close();
      } catch {
        /* ignore */
      }
    }
  } else if (cached) {
    cachedConnections.delete(normalizedAccountId);
    try {
      await cached.connection.close();
    } catch {
      /* ignore */
    }
    try {
      cached.api.close();
    } catch {
      /* ignore */
    }
  }

  const existing = connectionInFlight.get(normalizedAccountId);
  if (existing) {
    return existing;
  }

  const opening = (async () => {
    const config = readMetaApiConfig();
    if (!config) {
      throw new Error("MetaApi not configured. Set METAAPI_TOKEN.");
    }
    const api = new MetaApiCtor(config.token);
    try {
      const account =
        await api.metatraderAccountApi.getAccount(normalizedAccountId);
      try {
        await account.deploy();
      } catch {
        // MetaApi rejects deploy for accounts already deployed or deploying.
      }
      try {
        await account.waitConnected(30);
      } catch {
        // connection.connect() below remains the authoritative readiness check.
      }
      const connection = account.getRPCConnection();
      await connection.connect();
      const result = { api, connection };
      cachedConnections.set(normalizedAccountId, {
        ...result,
        expiresAt: Date.now() + CONNECTION_TTL_MS,
      });
      return result;
    } catch (error) {
      try {
        api.close();
      } catch {
        /* ignore */
      }
      throw error;
    }
  })();

  connectionInFlight.set(normalizedAccountId, opening);
  try {
    return await opening;
  } finally {
    connectionInFlight.delete(normalizedAccountId);
  }
}

/**
 * Release a connection obtained from `getConnectedRpcConnection()`. When the
 * connection is the cached one this is a no-op (the cache will eventually
 * expire and be rebuilt); when the caller retrieved a fresh connection (e.g.
 * because the cache was stale) it is closed.
 *
 * In practice every caller uses the cached path, so this just keeps the
 * finally blocks in route handlers honest.
 */
export async function releaseRpcConnection(conn: RpcConnection): Promise<void> {
  if ([...cachedConnections.values()].some((entry) => entry.connection === conn)) {
    return;
  }
  try {
    await conn.close();
  } catch {
    /* ignore */
  }
}

/**
 * Force-close the cached connection (e.g. on a fatal broker error). The
 * next call to getConnectedRpcConnection will rebuild it.
 */
export async function invalidateRpcConnection(accountId: string): Promise<void> {
  const cached = cachedConnections.get(accountId);
  if (!cached) return;
  cachedConnections.delete(accountId);
  try {
    await cached.connection.close();
  } catch {
    /* ignore */
  }
  try {
    cached.api.close();
  } catch {
    /* ignore */
  }
}

/**
 * Provisions a demo MetaApi account tied to the user's MT5 login/password/
 * server. The caller must persist the returned ID on that user's
 * broker-account row.
 *
 * The MT5 password is sent to MetaApi and is never persisted by this app.
 * The provider account is used only for read-only market data.
 */
export async function provisionMetaApiAccount(input: {
  login: string;
  password: string;
  server: string;
  platform?: "mt4" | "mt5";
  name?: string;
}): Promise<{ id: string; state?: string }> {
  const token = process.env.METAAPI_TOKEN?.trim();
  if (!token) {
    throw new Error("MetaApi not configured. Set METAAPI_TOKEN to provision an account.");
  }
  const api = new MetaApiCtor(token);
  try {
    const account = await api.metatraderAccountApi.createAccount({
      name: input.name || `MT5 ${input.login}`,
      login: input.login,
      password: input.password,
      server: input.server,
      platform: input.platform ?? "mt5",
      type: "cloud-g2",
      magic: 0,
      reliability: "high",
      manualTrades: false,
      baseCurrency: "USD",
      metastatsApiEnabled: false,
    });
    return account;
  } finally {
    try {
      api.close();
    } catch {
      /* ignore */
    }
  }
}
