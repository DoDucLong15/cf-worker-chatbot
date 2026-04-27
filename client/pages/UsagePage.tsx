import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import type { FirebaseWebConfig } from "../lib/firebase";
import { useSession } from "../SessionContext";
import { apiGet } from "../lib/api";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type Bucket = { key: string; requests: number; tokenIn: number; tokenOut: number };

function rangePreset(p: "24h" | "7d" | "30d") {
  const to = new Date();
  const from = new Date(to);
  if (p === "24h") from.setUTCHours(from.getUTCHours() - 24);
  if (p === "7d") from.setUTCDate(from.getUTCDate() - 7);
  if (p === "30d") from.setUTCDate(from.getUTCDate() - 30);
  return { from: from.toISOString(), to: to.toISOString() };
}

export default function UsagePage({ cfg, user }: { cfg: FirebaseWebConfig; user: User }) {
  const { session } = useSession();
  const me = session?.me ?? null;
  const [preset, setPreset] = useState<"24h" | "7d" | "30d">("7d");
  const [granularity, setGranularity] = useState<"hour" | "day" | "week" | "month">("day");
  const [targetUser, setTargetUser] = useState("");
  const [data, setData] = useState<{ buckets: Bucket[]; rawCount: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const range = useMemo(() => rangePreset(preset), [preset]);

  const token = useCallback(() => user.getIdToken(), [user]);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const t = await token();
      const qs = new URLSearchParams({
        from: range.from,
        to: range.to,
        granularity,
      });
      if (me?.role === "admin" && targetUser.trim()) qs.set("userId", targetUser.trim());
      const r = (await apiGet(`/api/usage?${qs.toString()}`, t)) as {
        buckets: Bucket[];
        rawCount: number;
      };
      setData(r);
    } catch (e) {
      setErr(String(e));
    }
  }, [granularity, me?.role, range.from, range.to, targetUser, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const chartData = useMemo(() => {
    const rows = data?.buckets ?? [];
    return rows.map((b) => ({
      name: b.key,
      requests: b.requests,
      tokens: b.tokenIn + b.tokenOut,
    }));
  }, [data]);

  return (
    <div className="card">
      <h1 className="h1">Usage</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Buckets by time range and granularity. Admins can filter by <code>userId</code>.
      </p>

      <div className="row" style={{ marginBottom: 12 }}>
        <select className="input" style={{ maxWidth: 200 }} value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)}>
          <option value="24h">Last 24h</option>
          <option value="7d">Last 7d</option>
          <option value="30d">Last 30d</option>
        </select>
        <select
          className="input"
          style={{ maxWidth: 220 }}
          value={granularity}
          onChange={(e) => setGranularity(e.target.value as typeof granularity)}
        >
          <option value="hour">Hour</option>
          <option value="day">Day</option>
          <option value="week">Week</option>
          <option value="month">Month</option>
        </select>
        {me?.role === "admin" ? (
          <input
            className="input"
            style={{ maxWidth: 320 }}
            placeholder="userId (optional)"
            value={targetUser}
            onChange={(e) => setTargetUser(e.target.value)}
          />
        ) : null}
        <button className="btn" type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {err ? <div style={{ color: "var(--danger)" }}>{err}</div> : null}

      <div style={{ height: 320, marginTop: 12 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#243044" />
            <XAxis dataKey="name" tick={{ fill: "#8b9cb3", fontSize: 11 }} />
            <YAxis tick={{ fill: "#8b9cb3", fontSize: 11 }} />
            <Tooltip
              contentStyle={{ background: "#0f141c", border: "1px solid #243044" }}
              labelStyle={{ color: "#e6edf5" }}
            />
            <Legend />
            <Bar dataKey="requests" name="Requests" fill="#3dd6d0" />
            <Bar dataKey="tokens" name="Tokens (in+out)" fill="#7c5cff" />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <p className="muted" style={{ marginTop: 12 }}>
        Raw events: {data?.rawCount ?? 0} · {cfg.projectId}
      </p>
    </div>
  );
}
