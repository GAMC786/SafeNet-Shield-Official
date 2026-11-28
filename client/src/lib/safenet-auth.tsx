import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from "react";
import { apiFetch, setAuthTokenProvider } from "./api";
import { getNativeAuthValue, isNativeAndroid, removeNativeAuthValue } from "./native-auth-storage";

type SafeNetUser = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
};

type SafeNetAuthState = {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  user: SafeNetUser | null;
  error: string | null;
  signOut: () => Promise<void>;
};

const SafeNetAuthContext = createContext<SafeNetAuthState | null>(null);
const NATIVE_SESSION_KEY = "safenet_session_token";

export function SafeNetAuthProvider({ children }: PropsWithChildren) {
  const [nativeToken, setNativeToken] = useState<string | null>(null);
  const [user, setUser] = useState<SafeNetUser | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAuthTokenProvider(async () => nativeToken || undefined);
    return () => setAuthTokenProvider(null);
  }, [nativeToken]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const token = isNativeAndroid() ? await getNativeAuthValue(NATIVE_SESSION_KEY) : null;
        if (cancelled) return;
        setNativeToken(token);
        setAuthTokenProvider(async () => token || undefined);
        const response = await apiFetch("/api/safenet/auth/session", { cache: "no-store" });
        if (response.status === 401) {
          setUser(null);
          return;
        }
        const result = await response.json().catch(() => ({}));
        if (!response.ok || typeof result.userId !== "string") {
          throw new Error(result.message || "SafeNet could not load your sign-in session.");
        }
        setUser({
          id: result.userId,
          email: typeof result.email === "string" ? result.email : null,
          firstName: null,
          lastName: null,
        });
      } catch (authError) {
        if (!cancelled) {
          setUser(null);
          setError(authError instanceof Error ? authError.message : "SafeNet could not load your sign-in session.");
        }
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const value = useMemo<SafeNetAuthState>(() => ({
    isLoaded,
    isSignedIn: Boolean(user),
    userId: user?.id ?? null,
    user,
    error,
    signOut: async () => {
      await apiFetch("/api/google-auth/sign-out", { method: "POST" }).catch(() => undefined);
      if (isNativeAndroid()) await removeNativeAuthValue(NATIVE_SESSION_KEY);
      setNativeToken(null);
      setUser(null);
      setError(null);
    },
  }), [error, isLoaded, nativeToken, user]);

  return <SafeNetAuthContext.Provider value={value}>{children}</SafeNetAuthContext.Provider>;
}

export function useSafeNetAuth() {
  const value = useContext(SafeNetAuthContext);
  if (!value) throw new Error("useSafeNetAuth must be used inside SafeNetAuthProvider.");
  return value;
}

export function useSafeNetUser() {
  const { isLoaded, isSignedIn, user } = useSafeNetAuth();
  return { isLoaded, isSignedIn, user };
}
