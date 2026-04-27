import type { Env, ModelConfig, UserProfile } from "./types";
import {
  fsCreateDoc,
  fsDeleteDoc,
  fsGetDoc,
  fsPatchMerge,
  fsRunQuery,
  unwrapBool,
  unwrapInt,
  unwrapMap,
  unwrapString,
  valBool,
  valInt,
  valMap,
  valString,
  valTs,
  type FirestoreValue,
} from "./lib/firestore-rest";

const users = "users";
const chats = "chats";
const messages = "messages";
const modelsCol = "models";
const usageCol = "usage_events";
const emailIdx = "email_index";

function nowIso() {
  return new Date().toISOString();
}

function utcDayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function epochMinute(d = new Date()) {
  return Math.floor(d.getTime() / 60000);
}

function parseBootstrap(env: Env): Set<string> {
  const raw = env.ADMIN_BOOTSTRAP_EMAILS ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

function defaultLimits(env: Env) {
  const rpm = Number(env.DEFAULT_RPM ?? "30") || 30;
  const tokensPerDay = Number(env.DEFAULT_TOKENS_PER_DAY ?? "200000") || 200000;
  return { rpm, tokensPerDay };
}

function unwrapTs(fields: Record<string, FirestoreValue>, key: string): string {
  const v = fields[key];
  if (v && "timestampValue" in v) return v.timestampValue;
  return unwrapString(v) ?? "";
}

function docFieldsToUser(uid: string, fields: Record<string, FirestoreValue>): UserProfile {
  const limitsRaw = unwrapMap(fields.limits);
  const rpm = limitsRaw ? unwrapInt(limitsRaw.rpm) : 30;
  const tokensPerDay = limitsRaw ? unwrapInt(limitsRaw.tokensPerDay) : 200000;
  return {
    uid,
    email: unwrapString(fields.email) ?? "",
    displayName: unwrapString(fields.displayName) ?? "",
    role: (unwrapString(fields.role) as UserProfile["role"]) ?? "user",
    blocked: unwrapBool(fields.blocked) ?? false,
    limits: { rpm, tokensPerDay },
    tokensDayKey: unwrapString(fields.tokensDayKey) ?? utcDayKey(),
    tokensUsedToday: unwrapInt(fields.tokensUsedToday),
    windowMinute: unwrapInt(fields.windowMinute),
    requestsInMinute: unwrapInt(fields.requestsInMinute),
    createdAt: unwrapString(fields.createdAt) ?? unwrapTs(fields, "createdAt"),
    updatedAt: unwrapString(fields.updatedAt) ?? unwrapTs(fields, "updatedAt"),
  };
}

export async function getUser(env: Env, uid: string): Promise<UserProfile | null> {
  const doc = await fsGetDoc(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    `${users}/${uid}`
  );
  if (!doc?.fields) return null;
  return docFieldsToUser(uid, doc.fields);
}

export async function ensureUser(
  env: Env,
  uid: string,
  email: string,
  displayName: string
): Promise<UserProfile> {
  const existing = await getUser(env, uid);
  const boot = parseBootstrap(env);
  const isAdminEmail = boot.has(email.toLowerCase());
  const lim = defaultLimits(env);
  const t = nowIso();
  const day = utcDayKey();
  const em = epochMinute();

  if (!existing) {
    const role: UserProfile["role"] = isAdminEmail ? "admin" : "user";
    const fields: Record<string, FirestoreValue> = {
      email: valString(email),
      displayName: valString(displayName || email.split("@")[0] || "User"),
      role: valString(role),
      blocked: valBool(false),
      limits: valMap({
        rpm: valInt(lim.rpm),
        tokensPerDay: valInt(lim.tokensPerDay),
      }),
      tokensDayKey: valString(day),
      tokensUsedToday: valInt(0),
      windowMinute: valInt(em),
      requestsInMinute: valInt(0),
      createdAt: valTs(t),
      updatedAt: valTs(t),
    };
    await fsCreateDoc(
      env.FIREBASE_PROJECT_ID,
      env.FIREBASE_SERVICE_ACCOUNT_JSON,
      users,
      fields,
      uid
    );
    await fsCreateDoc(
      env.FIREBASE_PROJECT_ID,
      env.FIREBASE_SERVICE_ACCOUNT_JSON,
      emailIdx,
      { uid: valString(uid), email: valString(email.toLowerCase()), updatedAt: valTs(t) },
      safeEmailDocId(email)
    );
    return docFieldsToUser(uid, fields);
  }

  /** User đã tồn tại: không PATCH `email_index` mỗi request (trước đây +2 round-trip Firestore). */
  if (existing.role !== "admin" && isAdminEmail) {
    await fsPatchMerge(
      env.FIREBASE_PROJECT_ID,
      env.FIREBASE_SERVICE_ACCOUNT_JSON,
      `${users}/${uid}`,
      { role: valString("admin"), updatedAt: valTs(t) },
      ["role", "updatedAt"]
    );
    return { ...existing, role: "admin", updatedAt: t };
  }

  return existing;
}

function safeEmailDocId(email: string) {
  return email.toLowerCase().replace(/[^a-z0-9@._-]+/g, "_").slice(0, 200);
}

export async function checkAndConsumeQuota(
  env: Env,
  user: UserProfile,
  reserveTokensEstimate: number
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (user.blocked) return { ok: false, reason: "Account blocked." };
  const t = nowIso();
  const day = utcDayKey();
  const em = epochMinute();

  let tokensUsed = user.tokensUsedToday;
  let dayKey = user.tokensDayKey;
  if (dayKey !== day) {
    tokensUsed = 0;
    dayKey = day;
  }

  let win = user.windowMinute;
  let req = user.requestsInMinute;
  if (win !== em) {
    win = em;
    req = 0;
  }

  if (req >= user.limits.rpm) {
    return { ok: false, reason: `Rate limit: ${user.limits.rpm} requests/min.` };
  }
  if (tokensUsed + reserveTokensEstimate > user.limits.tokensPerDay) {
    return {
      ok: false,
      reason: `Daily token cap exceeded (${user.limits.tokensPerDay}).`,
    };
  }

  await fsPatchMerge(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    `${users}/${user.uid}`,
    {
      tokensDayKey: valString(dayKey),
      tokensUsedToday: valInt(tokensUsed),
      windowMinute: valInt(win),
      requestsInMinute: valInt(req + 1),
      updatedAt: valTs(t),
    },
    ["tokensDayKey", "tokensUsedToday", "windowMinute", "requestsInMinute", "updatedAt"]
  );
  return { ok: true };
}

export async function addTokenUsage(env: Env, uid: string, tokenIn: number, tokenOut: number) {
  const u = await getUser(env, uid);
  if (!u) return;
  const day = utcDayKey();
  let used = u.tokensUsedToday;
  if (u.tokensDayKey !== day) used = 0;
  used += tokenIn + tokenOut;
  await fsPatchMerge(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    `${users}/${uid}`,
    {
      tokensUsedToday: valInt(used),
      tokensDayKey: valString(day),
      updatedAt: valTs(nowIso()),
    },
    ["tokensUsedToday", "tokensDayKey", "updatedAt"]
  );
}

export async function listChatsForUser(env: Env, uid: string, limit = 40) {
  const rows = await fsRunQuery(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    {
      from: [{ collectionId: chats }],
      where: {
        fieldFilter: {
          field: { fieldPath: "userId" },
          op: "EQUAL",
          value: { stringValue: uid },
        },
      },
      orderBy: [{ field: { fieldPath: "updatedAt" }, direction: "DESCENDING" }],
      limit,
    }
  );
  return rows
    .map((r) => r.document)
    .filter(Boolean)
    .map((doc) => {
      const id = doc!.name.split("/").pop()!;
      const f = doc!.fields;
      return {
        id,
        userId: unwrapString(f.userId) ?? "",
        title: unwrapString(f.title) ?? "",
        model: unwrapString(f.model) ?? "",
        createdAt: unwrapTs(f, "createdAt"),
        updatedAt: unwrapTs(f, "updatedAt"),
      };
    });
}

export async function createChat(env: Env, uid: string, model: string, title: string) {
  const t = nowIso();
  return fsCreateDoc(env.FIREBASE_PROJECT_ID, env.FIREBASE_SERVICE_ACCOUNT_JSON, chats, {
    userId: valString(uid),
    title: valString(title.slice(0, 120)),
    model: valString(model),
    createdAt: valTs(t),
    updatedAt: valTs(t),
  });
}

export async function touchChat(env: Env, chatId: string) {
  await fsPatchMerge(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    `${chats}/${chatId}`,
    { updatedAt: valTs(nowIso()) },
    ["updatedAt"]
  );
}

export async function getChat(env: Env, chatId: string) {
  const doc = await fsGetDoc(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    `${chats}/${chatId}`
  );
  if (!doc?.fields) return null;
  const f = doc.fields;
  return {
    id: chatId,
    userId: unwrapString(f.userId) ?? "",
    title: unwrapString(f.title) ?? "",
    model: unwrapString(f.model) ?? "",
    createdAt: unwrapTs(f, "createdAt"),
    updatedAt: unwrapTs(f, "updatedAt"),
  };
}

export async function listMessages(env: Env, chatId: string, limit = 80) {
  const rows = await fsRunQuery(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    {
      from: [{ collectionId: messages }],
      orderBy: [{ field: { fieldPath: "createdAt" }, direction: "ASCENDING" }],
      limit,
    },
    `${chats}/${chatId}`
  );
  return rows
    .map((r) => r.document)
    .filter(Boolean)
    .map((doc) => {
      const id = doc!.name.split("/").pop()!;
      const f = doc!.fields;
      return {
        id,
        role: (unwrapString(f.role) as "user" | "model") ?? "user",
        text: unwrapString(f.text) ?? "",
        createdAt: unwrapTs(f, "createdAt"),
        tokenIn: unwrapInt(f.tokenIn) || undefined,
        tokenOut: unwrapInt(f.tokenOut) || undefined,
      };
    });
}

export async function addMessage(
  env: Env,
  chatId: string,
  role: "user" | "model",
  text: string,
  tokenIn?: number,
  tokenOut?: number
) {
  const t = nowIso();
  const fields: Record<string, FirestoreValue> = {
    role: valString(role),
    text: valString(text),
    createdAt: valTs(t),
  };
  if (tokenIn != null) fields.tokenIn = valInt(tokenIn);
  if (tokenOut != null) fields.tokenOut = valInt(tokenOut);
  const collectionPath = `${chats}/${chatId}/${messages}`;
  await fsCreateDoc(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    collectionPath,
    fields
  );
}

export async function appendUsageEvent(
  env: Env,
  uid: string,
  chatId: string,
  model: string,
  tokenIn: number,
  tokenOut: number
) {
  const t = nowIso();
  await fsCreateDoc(env.FIREBASE_PROJECT_ID, env.FIREBASE_SERVICE_ACCOUNT_JSON, usageCol, {
    userId: valString(uid),
    chatId: valString(chatId),
    model: valString(model),
    tokenIn: valInt(tokenIn),
    tokenOut: valInt(tokenOut),
    ts: valTs(t),
  });
}

function usageWhereClause(userId: string | undefined, from: string, to: string): object {
  const timeFilters = [
    {
      fieldFilter: {
        field: { fieldPath: "ts" },
        op: "GREATER_THAN_OR_EQUAL",
        value: { timestampValue: from },
      },
    },
    {
      fieldFilter: {
        field: { fieldPath: "ts" },
        op: "LESS_THAN_OR_EQUAL",
        value: { timestampValue: to },
      },
    },
  ];
  if (!userId) {
    return timeFilters.length === 1
      ? timeFilters[0]
      : { compositeFilter: { op: "AND", filters: timeFilters } };
  }
  return {
    compositeFilter: {
      op: "AND",
      filters: [
        {
          fieldFilter: {
            field: { fieldPath: "userId" },
            op: "EQUAL",
            value: { stringValue: userId },
          },
        },
        ...timeFilters,
      ],
    },
  };
}

export async function listUsageEvents(
  env: Env,
  opts: { userId?: string; from: string; to: string; limit?: number }
) {
  const limit = opts.limit ?? 5000;
  const rows = await fsRunQuery(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    {
      from: [{ collectionId: usageCol }],
      where: usageWhereClause(opts.userId, opts.from, opts.to),
      orderBy: [{ field: { fieldPath: "ts" }, direction: "ASCENDING" }],
      limit,
    }
  );
  return rows
    .map((r) => r.document)
    .filter(Boolean)
    .map((doc) => {
      const f = doc!.fields;
      return {
        id: doc!.name.split("/").pop()!,
        userId: unwrapString(f.userId) ?? "",
        chatId: unwrapString(f.chatId) ?? "",
        model: unwrapString(f.model) ?? "",
        tokenIn: unwrapInt(f.tokenIn),
        tokenOut: unwrapInt(f.tokenOut),
        ts: unwrapTs(f, "ts"),
      };
    });
}

export async function listAllUsers(env: Env, limit = 200) {
  const rows = await fsRunQuery(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    {
      from: [{ collectionId: users }],
      orderBy: [{ field: { fieldPath: "updatedAt" }, direction: "DESCENDING" }],
      limit,
    }
  );
  return rows
    .map((r) => r.document)
    .filter(Boolean)
    .map((doc) => {
      const id = doc!.name.split("/").pop()!;
      return docFieldsToUser(id, doc!.fields);
    });
}

export async function patchUserAdmin(
  env: Env,
  uid: string,
  patch: Partial<{
    blocked: boolean;
    role: UserProfile["role"];
    rpm: number;
    tokensPerDay: number;
    displayName: string;
  }>
) {
  const fields: Record<string, FirestoreValue> = { updatedAt: valTs(nowIso()) };
  const mask = ["updatedAt"];
  if (patch.blocked != null) {
    fields.blocked = valBool(patch.blocked);
    mask.push("blocked");
  }
  if (patch.role != null) {
    fields.role = valString(patch.role);
    mask.push("role");
  }
  if (patch.displayName != null) {
    fields.displayName = valString(patch.displayName);
    mask.push("displayName");
  }
  if (patch.rpm != null || patch.tokensPerDay != null) {
    const cur = await getUser(env, uid);
    const rpm = patch.rpm ?? cur?.limits.rpm ?? 30;
    const tokensPerDay = patch.tokensPerDay ?? cur?.limits.tokensPerDay ?? 200000;
    fields.limits = valMap({
      rpm: valInt(rpm),
      tokensPerDay: valInt(tokensPerDay),
    });
    mask.push("limits");
  }
  await fsPatchMerge(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    `${users}/${uid}`,
    fields,
    mask
  );
}

export async function deleteUserRecord(env: Env, uid: string) {
  const u = await getUser(env, uid);
  if (u?.email) {
    await fsDeleteDoc(
      env.FIREBASE_PROJECT_ID,
      env.FIREBASE_SERVICE_ACCOUNT_JSON,
      `${emailIdx}/${safeEmailDocId(u.email)}`
    );
  }
  await fsDeleteDoc(env.FIREBASE_PROJECT_ID, env.FIREBASE_SERVICE_ACCOUNT_JSON, `${users}/${uid}`);
}

export async function listModels(env: Env, onlyEnabled: boolean): Promise<ModelConfig[]> {
  const where = onlyEnabled
    ? {
        fieldFilter: {
          field: { fieldPath: "enabled" },
          op: "EQUAL",
          value: { booleanValue: true },
        },
      }
    : undefined;
  const rows = await fsRunQuery(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    {
      from: [{ collectionId: modelsCol }],
      ...(where ? { where } : {}),
      ...(!onlyEnabled
        ? { orderBy: [{ field: { fieldPath: "order" }, direction: "ASCENDING" }] }
        : {}),
      limit: 100,
    }
  );
  const list = rows
    .map((r) => r.document)
    .filter(Boolean)
    .map((doc) => {
      const id = doc!.name.split("/").pop()!;
      const f = doc!.fields;
      return {
        id,
        apiModelId: unwrapString(f.apiModelId) ?? id,
        label: unwrapString(f.label) ?? id,
        description: unwrapString(f.description),
        enabled: unwrapBool(f.enabled) ?? true,
        order: unwrapInt(f.order),
      } satisfies ModelConfig;
    });
  return list.sort((a, b) => a.order - b.order);
}

export async function upsertModel(env: Env, m: ModelConfig) {
  const t = nowIso();
  const fields: Record<string, FirestoreValue> = {
    apiModelId: valString(m.apiModelId),
    label: valString(m.label),
    description: valString(m.description ?? ""),
    enabled: valBool(m.enabled),
    order: valInt(m.order),
    updatedAt: valTs(t),
  };
  const existing = await fsGetDoc(
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_SERVICE_ACCOUNT_JSON,
    `${modelsCol}/${m.id}`
  );
  if (existing) {
    await fsPatchMerge(
      env.FIREBASE_PROJECT_ID,
      env.FIREBASE_SERVICE_ACCOUNT_JSON,
      `${modelsCol}/${m.id}`,
      fields,
      ["apiModelId", "label", "description", "enabled", "order", "updatedAt"]
    );
  } else {
    fields.createdAt = valTs(t);
    await fsCreateDoc(
      env.FIREBASE_PROJECT_ID,
      env.FIREBASE_SERVICE_ACCOUNT_JSON,
      modelsCol,
      fields,
      m.id
    );
  }
}

export async function deleteModel(env: Env, id: string) {
  await fsDeleteDoc(env.FIREBASE_PROJECT_ID, env.FIREBASE_SERVICE_ACCOUNT_JSON, `${modelsCol}/${id}`);
}

export async function deleteChatCascade(env: Env, chatId: string) {
  const msgs = await listMessages(env, chatId, 500);
  for (const m of msgs) {
    await fsDeleteDoc(
      env.FIREBASE_PROJECT_ID,
      env.FIREBASE_SERVICE_ACCOUNT_JSON,
      `${chats}/${chatId}/${messages}/${m.id}`
    );
  }
  await fsDeleteDoc(env.FIREBASE_PROJECT_ID, env.FIREBASE_SERVICE_ACCOUNT_JSON, `${chats}/${chatId}`);
}

const DEFAULT_MODELS: ModelConfig[] = [
  {
    id: "gemini-2-flash",
    apiModelId: "gemini-2.0-flash",
    label: "Gemini 2.0 Flash",
      description: "Fast, balanced",
    enabled: true,
    order: 0,
  },
  {
    id: "gemini-2-flash-lite",
    apiModelId: "gemini-2.0-flash-lite",
    label: "Gemini 2.0 Flash-Lite",
      description: "Lower cost",
    enabled: true,
    order: 1,
  },
];

/** Một vòng list; chỉ seed khi collection trống. Dùng cho API để tránh gọi `listModels` hai lần liên tiếp. */
export async function ensureDefaultModelsAndList(env: Env): Promise<ModelConfig[]> {
  const cur = await listModels(env, false);
  if (cur.length > 0) return cur;
  for (const m of DEFAULT_MODELS) await upsertModel(env, m);
  return listModels(env, false);
}
