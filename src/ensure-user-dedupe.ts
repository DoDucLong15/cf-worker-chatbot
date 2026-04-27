import type { Env, UserProfile } from "./types";
import { ensureUser } from "./repo";

/** Tránh nhiều request song song cùng uid lặp lại toàn bộ `ensureUser` + Firestore GET user. */
const inflight = new Map<string, Promise<UserProfile>>();

export function ensureUserDeduped(
  env: Env,
  uid: string,
  email: string,
  displayName: string
): Promise<UserProfile> {
  let p = inflight.get(uid);
  if (!p) {
    p = ensureUser(env, uid, email, displayName).finally(() => {
      inflight.delete(uid);
    });
    inflight.set(uid, p);
  }
  return p;
}
