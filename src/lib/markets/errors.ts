export type MarketDataErrorCode =
  | "UNKNOWN_SYMBOL"
  | "PROVIDER_UNAVAILABLE"
  | "RATE_LIMITED"
  | "NO_DATA"
  | "MARKET_CLOSED";

export class MarketDataError extends Error {
  constructor(
    public readonly code: MarketDataErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MarketDataError";
  }
}

const HTTP_STATUS_BY_CODE: Record<MarketDataErrorCode, number> = {
  UNKNOWN_SYMBOL: 404,
  PROVIDER_UNAVAILABLE: 503,
  RATE_LIMITED: 429,
  NO_DATA: 404,
  MARKET_CLOSED: 409,
};

export function marketDataErrorResponse(error: unknown): {
  status: number;
  body: { error: string; code: MarketDataErrorCode | "PROVIDER_UNAVAILABLE" };
} {
  if (error instanceof MarketDataError) {
    return {
      status: HTTP_STATUS_BY_CODE[error.code],
      body: { error: error.message, code: error.code },
    };
  }

  return {
    status: 503,
    body: {
      error:
        error instanceof Error
          ? error.message
          : "Market data provider is unavailable",
      code: "PROVIDER_UNAVAILABLE",
    },
  };
}
