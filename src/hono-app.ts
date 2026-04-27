import { Hono } from "hono";
import { cors } from "hono/cors";
import { stream } from "hono/streaming";
import type { Env, UserProfile } from "./types";
import type { VerifiedUser } from "./lib/verify-firebase";
import { verifyFirebaseIdToken } from "./lib/verify-firebase";
import { ensureUserDeduped } from "./ensure-user-dedupe";
import { streamGeminiText, type GeminiContent } from "./lib/gemini";
import { aggregateUsage, type Granularity } from "./usage-aggregate";
import {
  addMessage,
  addTokenUsage,
  appendUsageEvent,
  checkAndConsumeQuota,
  createChat,
  deleteChatCascade,
  deleteModel,
  deleteUserRecord,
  getChat,
  listAllUsers,
  listChatsForUser,
  listMessages,
  listUsageEvents,
  patchUserAdmin,
  ensureDefaultModelsAndList,
  touchChat,
  upsertModel,
} from "./repo";

declare module "hono" {
  interface ContextVariableMap {
    vu: VerifiedUser;
    profile: UserProfile;
  }
}

const app = new Hono<{ Bindings: Env }>();

app.use(
  "*",
  cors({
    origin: "*",
    allowHeaders: ["Authorization", "Content-Type"],
    allowMethods: ["GET", "POST", "DELETE", "PATCH", "OPTIONS"],
  })
);

app.get("/api/health", (c) => c.json({ ok: true }));

const authed = new Hono<{ Bindings: Env }>();
authed.use("*", async (c, next) => {
  const auth = c.req.header("Authorization");
  if (!auth?.startsWith("Bearer ")) {
    return c.json({ error: "Missing Authorization Bearer token." }, 401);
  }
  const token = auth.slice(7);
  try {
    const vu = await verifyFirebaseIdToken(token, c.env.FIREBASE_PROJECT_ID);
    const profile = await ensureUserDeduped(c.env, vu.uid, vu.email, vu.displayName);
    c.set("vu", vu);
    c.set("profile", profile);
    await next();
  } catch (e) {
    return c.json({ error: "Invalid token.", detail: String(e) }, 401);
  }
});

authed.get("/me", (c) => {
  const p = c.get("profile");
  return c.json({
    uid: p.uid,
    email: p.email,
    displayName: p.displayName,
    role: p.role,
    blocked: p.blocked,
    limits: p.limits,
    tokensUsedToday: p.tokensUsedToday,
    tokensDayKey: p.tokensDayKey,
  });
});

/** Single payload for app shell: me + models + chats (fewer round-trips). */
authed.get("/bootstrap", async (c) => {
  const p = c.get("profile");
  const admin = p.role === "admin";
  const [allModels, chats] = await Promise.all([
    ensureDefaultModelsAndList(c.env),
    listChatsForUser(c.env, p.uid),
  ]);
  const models = admin ? allModels : allModels.filter((m) => m.enabled);
  return c.json({
    me: {
      uid: p.uid,
      email: p.email,
      displayName: p.displayName,
      role: p.role,
      blocked: p.blocked,
      limits: p.limits,
      tokensUsedToday: p.tokensUsedToday,
      tokensDayKey: p.tokensDayKey,
    },
    models,
    chats,
  });
});

authed.get("/models", async (c) => {
  const admin = c.get("profile").role === "admin";
  const all = await ensureDefaultModelsAndList(c.env);
  const models = admin ? all : all.filter((m) => m.enabled);
  return c.json({ models });
});

authed.get("/chats", async (c) => {
  const uid = c.get("profile").uid;
  const chats = await listChatsForUser(c.env, uid);
  return c.json({ chats });
});

authed.post("/chats", async (c) => {
  const uid = c.get("profile").uid;
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    model?: string;
  };
  const model = body.model?.trim() || "gemini-2.0-flash";
  const title = body.title?.trim() || "New chat";
  const id = await createChat(c.env, uid, model, title);
  return c.json({ id });
});

authed.get("/chats/:id/messages", async (c) => {
  const uid = c.get("profile").uid;
  const id = c.req.param("id");
  const chat = await getChat(c.env, id);
  if (!chat || chat.userId !== uid) {
    return c.json({ error: "Not found or forbidden." }, 404);
  }
  const messages = await listMessages(c.env, id);
  return c.json({ messages });
});

authed.delete("/chats/:id", async (c) => {
  const uid = c.get("profile").uid;
  const id = c.req.param("id");
  const chat = await getChat(c.env, id);
  if (!chat || chat.userId !== uid) {
    return c.json({ error: "Not found or forbidden." }, 404);
  }
  await deleteChatCascade(c.env, id);
  return c.json({ ok: true });
});

authed.get("/usage", async (c) => {
  const p = c.get("profile");
  const url = new URL(c.req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const g = (url.searchParams.get("granularity") ?? "day") as Granularity;
  const targetUser = url.searchParams.get("userId");
  if (!from || !to) {
    return c.json({ error: "Missing from/to (ISO 8601)." }, 400);
  }
  if (targetUser && p.role !== "admin") {
    return c.json({ error: "Only admins can query other users." }, 403);
  }
  const uid = targetUser ?? p.uid;
  const events = await listUsageEvents(c.env, { userId: uid, from, to, limit: 8000 });
  const buckets = aggregateUsage(events, g);
  return c.json({ granularity: g, from, to, userId: uid, buckets, rawCount: events.length });
});

authed.post("/chat/stream", async (c) => {
  const p = c.get("profile");
  if (p.blocked) return c.json({ error: "Account blocked." }, 403);

  const body = (await c.req.json()) as {
    chatId?: string;
    model?: string;
    message: string;
  };
  const message = body.message?.trim();
  if (!message) return c.json({ error: "Missing message." }, 400);

  const modelList = await ensureDefaultModelsAndList(c.env);

  const resolveApiModel = (idOrApi: string): string => {
    const m = modelList.find((x) => x.id === idOrApi || x.apiModelId === idOrApi);
    return m?.apiModelId ?? idOrApi;
  };

  const modelKey = body.model?.trim() || "gemini-2-flash";
  let chatId = body.chatId?.trim();
  let apiModel = resolveApiModel(modelKey);

  if (chatId) {
    const chat = await getChat(c.env, chatId);
    if (!chat || chat.userId !== p.uid) {
      return c.json({ error: "Not found or forbidden." }, 403);
    }
    if (!body.model?.trim()) apiModel = resolveApiModel(chat.model);
  } else {
    const title = message.slice(0, 80);
    chatId = await createChat(c.env, p.uid, modelKey, title);
  }

  const reserve = Math.min(
    p.limits.tokensPerDay,
    Math.max(800, Math.floor(message.length * 1.5) + 1500)
  );
  const quota = await checkAndConsumeQuota(c.env, p, reserve);
  if (!quota.ok) return c.json({ error: quota.reason }, 429);

  await addMessage(c.env, chatId, "user", message);
  await touchChat(c.env, chatId);

  const history = await listMessages(c.env, chatId, 60);
  const contents: GeminiContent[] = history.map((h) => ({
    role: h.role === "model" ? "model" : "user",
    parts: [{ text: h.text }],
  }));

  c.header("Content-Type", "text/event-stream; charset=utf-8");
  c.header("Cache-Control", "no-transform");
  c.header("X-Accel-Buffering", "no");

  return stream(c, async (s) => {
    const write = (obj: object) => s.write(`data: ${JSON.stringify(obj)}\n\n`);
    let full = "";
    let usageIn = 0;
    let usageOut = 0;
    try {
      await write({ type: "meta", chatId, model: apiModel });
      const gen = streamGeminiText({
        apiKey: c.env.GEMINI_API_KEY,
        model: apiModel,
        contents,
      });
      for await (const chunk of gen) {
        if (chunk.usage) {
          usageIn = chunk.usage.in;
          usageOut = chunk.usage.out;
          continue;
        }
        if (chunk.text) {
          full += chunk.text;
          await write({ type: "delta", text: chunk.text });
        }
      }
      await addMessage(c.env, chatId, "model", full, usageIn || undefined, usageOut || undefined);
      await touchChat(c.env, chatId);
      if (usageIn || usageOut) {
        await addTokenUsage(c.env, p.uid, usageIn, usageOut);
        await appendUsageEvent(c.env, p.uid, chatId, apiModel, usageIn, usageOut);
      }
      await write({ type: "done", chatId, usage: { in: usageIn, out: usageOut } });
    } catch (e) {
      await write({ type: "error", message: String(e) });
    }
  });
});

const admin = new Hono<{ Bindings: Env }>();
admin.use("*", async (c, next) => {
  if (c.get("profile").role !== "admin") {
    return c.json({ error: "Admin only." }, 403);
  }
  await next();
});

admin.get("/users", async (c) => {
  const users = await listAllUsers(c.env);
  return c.json({ users });
});

admin.patch("/users/:uid", async (c) => {
  const uid = c.req.param("uid");
  const body = (await c.req.json().catch(() => ({}))) as {
    blocked?: boolean;
    role?: "user" | "admin";
    rpm?: number;
    tokensPerDay?: number;
    displayName?: string;
  };
  await patchUserAdmin(c.env, uid, body);
  return c.json({ ok: true });
});

admin.delete("/users/:uid", async (c) => {
  const uid = c.req.param("uid");
  if (uid === c.get("profile").uid) {
    return c.json({ error: "Cannot delete your own account row." }, 400);
  }
  await deleteUserRecord(c.env, uid);
  return c.json({ ok: true });
});

admin.get("/usage/global", async (c) => {
  const url = new URL(c.req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const g = (url.searchParams.get("granularity") ?? "day") as Granularity;
  if (!from || !to) return c.json({ error: "Missing from/to." }, 400);
  const events = await listUsageEvents(c.env, { from, to, limit: 12000 });
  const buckets = aggregateUsage(events, g);
  return c.json({ granularity: g, from, to, buckets, rawCount: events.length });
});

admin.post("/models", async (c) => {
  const body = (await c.req.json()) as {
    id: string;
    apiModelId: string;
    label: string;
    description?: string;
    enabled?: boolean;
    order?: number;
  };
  if (!body.id?.trim() || !body.apiModelId?.trim() || !body.label?.trim()) {
    return c.json({ error: "Missing id, apiModelId, or label." }, 400);
  }
  await upsertModel(c.env, {
    id: body.id.trim(),
    apiModelId: body.apiModelId.trim(),
    label: body.label.trim(),
    description: body.description,
    enabled: body.enabled !== false,
    order: body.order ?? 99,
  });
  return c.json({ ok: true });
});

admin.delete("/models/:id", async (c) => {
  await deleteModel(c.env, c.req.param("id"));
  return c.json({ ok: true });
});

authed.route("/admin", admin);
app.route("/api", authed);

app.get("*", async (c) => {
  if (c.req.path.startsWith("/api")) {
    return c.json({ error: "Not found" }, 404);
  }
  const assetRes = await c.env.ASSETS.fetch(c.req.raw);
  if (assetRes.status === 404) {
    const url = new URL(c.req.url);
    url.pathname = "/index.html";
    return c.env.ASSETS.fetch(new Request(url.toString(), c.req.raw));
  }
  return assetRes;
});

export default app;
