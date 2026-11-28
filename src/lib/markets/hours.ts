import type { AssetClass } from "./types";

export function isSymbolMarketOpen(
  symbol: { assetClass: AssetClass; tradingHours?: string },
  now: Date = new Date(),
): boolean {
  if (symbol.tradingHours === "24/7") return true;
  if (symbol.tradingHours === "24/5") {
    return isWeekdayForexSession(now);
  }
  if (symbol.tradingHours?.toLowerCase().includes("nyse")) {
    return isNyseSession(now);
  }
  return isMarketOpen(symbol.assetClass, now);
}

export function isMarketOpen(
  assetClass: AssetClass,
  now: Date = new Date(),
): boolean {
  if (assetClass === "crypto") return true;

  if (assetClass === "forex" || assetClass === "commodity") {
    return isWeekdayForexSession(now);
  }
  return isNyseSession(now);
}

function getNewYorkTime(now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    weekday: values.weekday,
    minutes: Number(values.hour) * 60 + Number(values.minute),
  };
}

function isWeekdayForexSession(now: Date): boolean {
  const { weekday, minutes } = getNewYorkTime(now);
  if (weekday === "Sat") return false;
  if (weekday === "Sun") return minutes >= 17 * 60;
  if (weekday === "Fri") return minutes < 17 * 60;
  return true;
}

function isNyseSession(now: Date): boolean {
  const { weekday, minutes } = getNewYorkTime(now);
  return (
    weekday !== "Sat" &&
    weekday !== "Sun" &&
    minutes >= 9 * 60 + 30 &&
    minutes < 16 * 60
  );
}
