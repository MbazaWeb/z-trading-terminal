import { clearProviderBackoff, recordProviderRateLimit } from "../cache";
import { MarketDataError } from "../errors";

export async function fetchProviderJson<T>(
  provider: string,
  url: string,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  } catch {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      `${provider} market data request failed`,
    );
  }

  if (response.status === 429) {
    const retryAfter = response.headers.get("retry-after");
    const seconds = retryAfter ? Number(retryAfter) : NaN;
    recordProviderRateLimit(
      provider,
      Number.isFinite(seconds) ? seconds * 1000 : undefined,
    );
    throw new MarketDataError(
      "RATE_LIMITED",
      `${provider} market data rate limit reached`,
    );
  }
  if (!response.ok) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      `${provider} market data request failed (${response.status})`,
    );
  }

  clearProviderBackoff(provider);
  try {
    return (await response.json()) as T;
  } catch {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      `${provider} returned an invalid response`,
    );
  }
}

export function parseMarketNumber(
  value: string | number | undefined,
  field: string,
): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new MarketDataError(
      "NO_DATA",
      `Market data response is missing a valid ${field}`,
    );
  }
  return parsed;
}
