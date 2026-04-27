const base = () => (import.meta.env.DEV ? "" : "");

export async function apiGet(path: string, token: string) {
  const res = await fetch(`${base()}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error || res.statusText);
  return json;
}

export async function apiPost(path: string, token: string, body: unknown) {
  const res = await fetch(`${base()}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error || res.statusText);
  return json;
}

export async function apiPatch(path: string, token: string, body: unknown) {
  const res = await fetch(`${base()}${path}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error || res.statusText);
  return json;
}

export async function apiDelete(path: string, token: string) {
  const res = await fetch(`${base()}${path}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error || res.statusText);
  return json;
}

export type StreamEvt =
  | { type: "meta"; chatId: string; model: string }
  | { type: "delta"; text: string }
  | { type: "done"; chatId: string; usage: { in: number; out: number } }
  | { type: "error"; message: string };

export async function streamChat(
  token: string,
  body: { chatId?: string; model: string; message: string },
  onEvt: (e: StreamEvt) => void
) {
  const res = await fetch(`${base()}/api/chat/stream`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (res.status === 429) {
    const j = await res.json().catch(() => ({}));
    throw new Error((j as { error?: string }).error || "Rate limit");
  }
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => "");
    throw new Error(t || "Stream failed");
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = parts.pop() ?? "";
    for (const block of parts) {
      const line = block.trim();
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw) continue;
      try {
        onEvt(JSON.parse(raw) as StreamEvt);
      } catch {
        /* ignore */
      }
    }
  }
}
