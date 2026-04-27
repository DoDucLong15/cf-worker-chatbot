import { getAccessTokenFromServiceAccount } from "./google-jwt";

const SCOPE = "https://www.googleapis.com/auth/datastore";

export type FirestoreValue =
  | { nullValue: null }
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { mapValue: { fields: Record<string, FirestoreValue> } }
  | { arrayValue: { values?: FirestoreValue[] } };

let cachedToken: { token: string; exp: number } | null = null;

async function getToken(saJson: string): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.exp > now + 5000) return cachedToken.token;
  const token = await getAccessTokenFromServiceAccount(saJson, SCOPE);
  cachedToken = { token, exp: now + 50 * 60 * 1000 };
  return token;
}

function baseUrl(projectId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
}

export function valString(s: string): FirestoreValue {
  return { stringValue: s };
}
export function valBool(b: boolean): FirestoreValue {
  return { booleanValue: b };
}
export function valInt(n: number): FirestoreValue {
  return { integerValue: String(Math.floor(n)) };
}
export function valTs(iso: string): FirestoreValue {
  return { timestampValue: iso };
}
export function valMap(fields: Record<string, FirestoreValue>): FirestoreValue {
  return { mapValue: { fields } };
}

export function unwrapString(v: FirestoreValue | undefined): string | undefined {
  if (!v) return undefined;
  if ("stringValue" in v) return v.stringValue;
  return undefined;
}
export function unwrapBool(v: FirestoreValue | undefined): boolean | undefined {
  if (!v) return undefined;
  if ("booleanValue" in v) return v.booleanValue;
  return undefined;
}
export function unwrapInt(v: FirestoreValue | undefined): number {
  if (!v) return 0;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  return 0;
}
export function unwrapMap(
  v: FirestoreValue | undefined
): Record<string, FirestoreValue> | undefined {
  if (!v || !("mapValue" in v)) return undefined;
  return v.mapValue.fields;
}

export async function fsGetDoc(
  projectId: string,
  saJson: string,
  path: string
): Promise<{ name: string; fields: Record<string, FirestoreValue> } | null> {
  const token = await getToken(saJson);
  const url = `${baseUrl(projectId)}/${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`fsGet ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as { name: string; fields: Record<string, FirestoreValue> };
}

export async function fsPatchMerge(
  projectId: string,
  saJson: string,
  path: string,
  fields: Record<string, FirestoreValue>,
  updateMask: string[]
): Promise<void> {
  const token = await getToken(saJson);
  const qs = updateMask.map((m) => `updateMask.fieldPaths=${encodeURIComponent(m)}`).join("&");
  const url = `${baseUrl(projectId)}/${path}?${qs}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`fsPatch ${path}: ${res.status} ${await res.text()}`);
}

export async function fsCreateDoc(
  projectId: string,
  saJson: string,
  collection: string,
  fields: Record<string, FirestoreValue>,
  docId?: string
): Promise<string> {
  const token = await getToken(saJson);
  const parent = `${baseUrl(projectId)}/${collection}`;
  const url = docId
    ? `${parent}?documentId=${encodeURIComponent(docId)}`
    : `${parent}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`fsCreate ${collection}: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as { name: string };
  const parts = json.name.split("/");
  return parts[parts.length - 1]!;
}

export async function fsDeleteDoc(
  projectId: string,
  saJson: string,
  path: string
): Promise<void> {
  const token = await getToken(saJson);
  const url = `${baseUrl(projectId)}/${path}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return;
  if (!res.ok) throw new Error(`fsDelete ${path}: ${res.status} ${await res.text()}`);
}

/**
 * @param parentDocPath rỗng = query từ root; ví dụ `chats/abc` = query subcollection dưới doc đó
 */
export async function fsRunQuery(
  projectId: string,
  saJson: string,
  structuredQuery: object,
  parentDocPath?: string
): Promise<Array<{ document?: { name: string; fields: Record<string, FirestoreValue> } }>> {
  const token = await getToken(saJson);
  const suffix = parentDocPath ? `/${parentDocPath}` : "";
  const url = `${baseUrl(projectId)}${suffix}:runQuery`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ structuredQuery }),
  });
  if (!res.ok) throw new Error(`fsRunQuery: ${res.status} ${await res.text()}`);
  return (await res.json()) as Array<{
    document?: { name: string; fields: Record<string, FirestoreValue> };
  }>;
}
