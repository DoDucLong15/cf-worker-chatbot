import { initializeApp, type FirebaseApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";

export type FirebaseWebConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
};

let app: FirebaseApp | null = null;

export function getFirebaseApp(cfg: FirebaseWebConfig): FirebaseApp {
  if (app) return app;
  app = initializeApp({
    apiKey: cfg.apiKey,
    authDomain: cfg.authDomain,
    projectId: cfg.projectId,
    appId: cfg.appId,
  });
  return app;
}

export function getFirebaseAuth(cfg: FirebaseWebConfig) {
  return getAuth(getFirebaseApp(cfg));
}

export async function loginWithGoogle(cfg: FirebaseWebConfig) {
  const auth = getFirebaseAuth(cfg);
  const provider = new GoogleAuthProvider();
  await signInWithPopup(auth, provider);
}

export async function logout(cfg: FirebaseWebConfig) {
  await signOut(getFirebaseAuth(cfg));
}

export function watchAuth(cfg: FirebaseWebConfig, cb: (u: User | null) => void) {
  return onAuthStateChanged(getFirebaseAuth(cfg), cb);
}

export function readWebConfig(): FirebaseWebConfig | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY as string | undefined;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID as string | undefined;
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  return { apiKey, authDomain, projectId, appId };
}
