import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { User } from "firebase/auth";
import { apiGet } from "./lib/api";

export type MePayload = {
  uid: string;
  email: string;
  displayName: string;
  role: "user" | "admin";
  blocked: boolean;
  limits: { rpm: number; tokensPerDay: number };
  tokensUsedToday: number;
  tokensDayKey: string;
};

export type ModelRow = {
  id: string;
  apiModelId: string;
  label: string;
  enabled: boolean;
};

export type ChatRow = {
  id: string;
  title: string;
  model: string;
  updatedAt: string;
};

export type BootstrapPayload = {
  me: MePayload;
  models: ModelRow[];
  chats: ChatRow[];
};

type Ctx = {
  session: BootstrapPayload | null;
  loading: boolean;
  error: string | null;
  /** `quiet=true`: refresh after send; no full-page spinner. */
  refresh: (quiet?: boolean) => Promise<void>;
};

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ user, children }: { user: User; children: ReactNode }) {
  const [session, setSession] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (quiet = false) => {
    setError(null);
    if (!quiet) setLoading(true);
    try {
      const t = await user.getIdToken();
      const d = (await apiGet("/api/bootstrap", t)) as BootstrapPayload;
      setSession(d);
    } catch (e) {
      if (!quiet) {
        setError(String(e));
        setSession(null);
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ session, loading, error, refresh }),
    [session, loading, error, refresh]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const v = useContext(SessionContext);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}
