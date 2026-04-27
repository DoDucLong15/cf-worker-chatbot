import { createRemoteJWKSet, jwtVerify } from "jose";

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function jwksForProject(_projectId: string) {
  const url = new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
  );
  const key = url.toString();
  let j = jwksCache.get(key);
  if (!j) {
    j = createRemoteJWKSet(url);
    jwksCache.set(key, j);
  }
  return j;
}

export type VerifiedUser = {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
};

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<VerifiedUser> {
  const JWKS = jwksForProject(projectId);
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });
  const uid = typeof payload.sub === "string" ? payload.sub : "";
  if (!uid) throw new Error("missing sub");
  const email =
    typeof payload.email === "string" ? payload.email : `${uid}@unknown.local`;
  const emailVerified = Boolean(payload.email_verified);
  const displayName =
    typeof payload.name === "string" && payload.name.trim()
      ? payload.name
      : email.split("@")[0] || "User";
  return { uid, email, displayName, emailVerified };
}
