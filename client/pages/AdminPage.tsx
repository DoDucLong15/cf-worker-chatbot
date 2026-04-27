import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import type { FirebaseWebConfig } from "../lib/firebase";
import { useSession } from "../SessionContext";
import { apiDelete, apiGet, apiPatch, apiPost } from "../lib/api";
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

type Profile = {
  uid: string;
  email: string;
  displayName: string;
  role: "user" | "admin";
  blocked: boolean;
  limits: { rpm: number; tokensPerDay: number };
  tokensUsedToday: number;
  tokensDayKey: string;
};

type Model = { id: string; apiModelId: string; label: string; enabled: boolean; order: number };

function range7d() {
  const to = new Date();
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 7);
  return { from: from.toISOString(), to: to.toISOString() };
}

export default function AdminPage({ user }: { cfg: FirebaseWebConfig; user: User }) {
  const { session, refresh: refreshSession } = useSession();
  const me = session?.me ?? null;
  const [users, setUsers] = useState<Profile[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [globalBuckets, setGlobalBuckets] = useState<
    { key: string; requests: number; tokenIn: number; tokenOut: number }[]
  >([]);
  const [err, setErr] = useState<string | null>(null);

  const token = useCallback(() => user.getIdToken(), [user]);

  const load = useCallback(async () => {
    if (!me || me.role !== "admin") return;
    setErr(null);
    try {
      const t = await token();
      const u = (await apiGet("/api/admin/users", t)) as { users: Profile[] };
      setUsers(u.users);
      const mo = (await apiGet("/api/models", t)) as { models: Model[] };
      setModels(mo.models);
      const r = range7d();
      const g = (await apiGet(
        `/api/admin/usage/global?from=${encodeURIComponent(r.from)}&to=${encodeURIComponent(r.to)}&granularity=day`,
        t
      )) as { buckets: typeof globalBuckets };
      setGlobalBuckets(g.buckets);
    } catch (e) {
      setErr(String(e));
    }
  }, [me, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const chartData = useMemo(
    () =>
      globalBuckets.map((b) => ({
        name: b.key,
        requests: b.requests,
        tokens: b.tokenIn + b.tokenOut,
      })),
    [globalBuckets]
  );

  async function patchUser(uid: string, patch: Record<string, unknown>) {
    const t = await token();
    await apiPatch(`/api/admin/users/${uid}`, t, patch);
    await refreshSession(true);
    await load();
  }

  async function removeUser(uid: string) {
    if (
      !confirm(
        "Delete this user's Firestore profile? (Firebase Auth account is not deleted.)"
      )
    )
      return;
    const t = await token();
    await apiDelete(`/api/admin/users/${uid}`, t);
    await load();
  }

  const [mid, setMid] = useState("");
  const [mApi, setMApi] = useState("gemini-2.0-flash");
  const [mlabel, setMlabel] = useState("");

  async function addModel() {
    const t = await token();
    await apiPost("/api/admin/models", t, {
      id: mid.trim(),
      apiModelId: mApi.trim(),
      label: mlabel.trim() || mid.trim(),
      enabled: true,
      order: models.length,
    });
    setMid("");
    setMlabel("");
    await load();
  }

  if (!me) {
    return <div className="muted">Loading…</div>;
  }
  if (me.role !== "admin") {
    return (
      <div className="card">
        <h1 className="h1">Admin</h1>
        <p className="muted">Admin access only.</p>
      </div>
    );
  }

  return (
    <div className="grid2">
      <div className="card">
        <h1 className="h1">All usage (7d)</h1>
        {err ? <div style={{ color: "var(--danger)" }}>{err}</div> : null}
        <div style={{ height: 260, marginTop: 10 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#243044" />
              <XAxis dataKey="name" tick={{ fill: "#8b9cb3", fontSize: 11 }} />
              <YAxis tick={{ fill: "#8b9cb3", fontSize: 11 }} />
              <Tooltip contentStyle={{ background: "#0f141c", border: "1px solid #243044" }} />
              <Legend />
              <Bar dataKey="requests" name="Requests" fill="#3dd6d0" />
              <Bar dataKey="tokens" name="Tokens" fill="#7c5cff" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <h1 className="h1">Add model</h1>
        <div className="grid2">
          <label className="muted">
            id (slug)
            <input className="input" value={mid} onChange={(e) => setMid(e.target.value)} />
          </label>
          <label className="muted">
            apiModelId
            <input className="input" value={mApi} onChange={(e) => setMApi(e.target.value)} />
          </label>
        </div>
        <label className="muted" style={{ display: "block", marginTop: 10 }}>
          label
          <input className="input" value={mlabel} onChange={(e) => setMlabel(e.target.value)} />
        </label>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn btn-primary" type="button" onClick={() => void addModel()}>
            Save model
          </button>
        </div>
        <div style={{ marginTop: 14 }}>
          <div className="muted" style={{ marginBottom: 8 }}>
            Models
          </div>
          <div className="row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            {models.map((m) => (
              <div key={m.id} className="row" style={{ justifyContent: "space-between" }}>
                <span className="pill">
                  {m.label} · <span style={{ color: "var(--muted)" }}>{m.apiModelId}</span>
                </span>
                <button
                  className="btn btn-danger"
                  type="button"
                  onClick={async () => {
                    const t = await token();
                    await apiDelete(`/api/admin/models/${encodeURIComponent(m.id)}`, t);
                    await load();
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card" style={{ gridColumn: "1 / -1" }}>
        <h1 className="h1">Users</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Block, set RPM / daily tokens. Delete removes Firestore docs + email index only.
        </p>
        <div style={{ overflow: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Blocked</th>
                <th>rpm / day</th>
                <th>Tokens today</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.uid}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{u.email}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {u.uid}
                    </div>
                  </td>
                  <td>{u.role}</td>
                  <td>{u.blocked ? "yes" : "no"}</td>
                  <td>
                    {u.limits.rpm} / {u.limits.tokensPerDay}
                  </td>
                  <td>
                    {u.tokensUsedToday} <span className="muted">({u.tokensDayKey})</span>
                  </td>
                  <td>
                    <div className="row">
                      <button
                        className="btn"
                        type="button"
                        onClick={() =>
                          void patchUser(u.uid, { blocked: !u.blocked })
                        }
                      >
                        {u.blocked ? "Unblock" : "Block"}
                      </button>
                      <button
                        className="btn"
                        type="button"
                        onClick={() => {
                          const rpm = Number(prompt("New RPM?", String(u.limits.rpm)));
                          if (!Number.isFinite(rpm)) return;
                          void patchUser(u.uid, { rpm });
                        }}
                      >
                        rpm
                      </button>
                      <button
                        className="btn"
                        type="button"
                        onClick={() => {
                          const td = Number(
                            prompt("New tokens/day?", String(u.limits.tokensPerDay))
                          );
                          if (!Number.isFinite(td)) return;
                          void patchUser(u.uid, { tokensPerDay: td });
                        }}
                      >
                        tokens/day
                      </button>
                      <button
                        className="btn btn-danger"
                        type="button"
                        onClick={() => void removeUser(u.uid)}
                        disabled={u.uid === me.uid}
                      >
                        Delete row
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
