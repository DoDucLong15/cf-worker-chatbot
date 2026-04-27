export type Granularity = "hour" | "day" | "week" | "month";

/** Tuần: thứ Hai UTC của tuần chứa `iso` */
function weekKey(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() - day);
  return `week:${t.toISOString().slice(0, 10)}`;
}

function bucketKey(ts: string, g: Granularity): string {
  if (g === "hour") return ts.slice(0, 13); // YYYY-MM-DDTHH
  if (g === "day") return ts.slice(0, 10);
  if (g === "week") return weekKey(ts);
  return ts.slice(0, 7);
}

export type UsageBucket = {
  key: string;
  requests: number;
  tokenIn: number;
  tokenOut: number;
};

export function aggregateUsage(
  events: Array<{ ts: string; tokenIn: number; tokenOut: number }>,
  granularity: Granularity
): UsageBucket[] {
  const map = new Map<string, UsageBucket>();
  for (const e of events) {
    const key = bucketKey(e.ts, granularity);
    const cur = map.get(key) ?? { key, requests: 0, tokenIn: 0, tokenOut: 0 };
    cur.requests += 1;
    cur.tokenIn += e.tokenIn;
    cur.tokenOut += e.tokenOut;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}
