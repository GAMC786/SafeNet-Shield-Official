import { useEffect, useRef, useState } from "react";
import { Switch, Route, useLocation, Router as WouterRouter } from "wouter";
import { Capacitor } from "@capacitor/core";
import { queryClient } from "./lib/queryClient";
import { SafeNetAuthProvider, useSafeNetAuth } from "./lib/safenet-auth";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/toaster";
import { Navigation } from "@/components/Navigation";
import { SystemNavigation } from "@/components/Navigation";
import { NativeStatusBarThemeSync } from "@/components/NativeStatusBarThemeSync";
import { useFirewallConfig } from "@/hooks/use-firewall-config";
import * as Sentry from "@sentry/react";
import { captureGlitchTipException } from "./lib/glitchtip";
import { NetworkStatusBanner } from "@/components/NetworkStatusBanner";
import { ProtectionFollowCoordinator } from "@/components/ProtectionFollowCoordinator";
import { PullToRefresh } from "@/components/PullToRefresh";
import { ArrowLeft } from "lucide-react";
import { useCallback } from "react";
import { apiFetch } from "./lib/api";
import { isNativeAndroid, setNativeAuthValue } from "./lib/native-auth-storage";
import { getNativeGoogleIdToken } from "./lib/google-sign-in";

// Pages
import Dashboard from "@/pages/Dashboard";
import DnsSettings from "@/pages/DnsSettings";
import DdnsUpdater from "@/pages/DdnsUpdater";
import SpeedTest from "@/pages/SpeedTest";
import Firewall from "@/pages/Firewall";
import Antivirus from "@/pages/Antivirus";
import Logs from "@/pages/Logs";
import TetherShare from "@/pages/TetherShare";
import Settings from "@/pages/Settings";
import Billing from "@/pages/Billing";
import SecureDialer from "@/pages/SecureDialer";
import NotFound from "@/pages/not-found";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const APP_LOCK_RETURN_URI = "safenet://app-lock/recovery";
const runtimeConfig = window.__SAFENET_RUNTIME_CONFIG__;
const googleClientId = runtimeConfig?.googleClientId ?? "";

function getSafeAuthRedirect(search: string) {
  const requestedRedirect = new URLSearchParams(search).get("redirect_url");
  if (!requestedRedirect) return undefined;

  try {
    const target = new URL(requestedRedirect, window.location.origin);
    if (
      target.origin !== window.location.origin ||
      (basePath && target.pathname !== basePath && !target.pathname.startsWith(`${basePath}/`)) ||
      target.pathname.startsWith("//")
    ) {
      return undefined;
    }
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return undefined;
  }
}

function MainLayout() {
  const queryClient = useQueryClient();
  const refreshActivePage = useCallback(
    () => queryClient.refetchQueries({ type: "active" }).then(() => undefined),
    [queryClient],
  );

  return (
    <div className="flex h-screen min-h-0 h-[100dvh] flex-col overflow-hidden bg-background text-foreground">
      <SystemNavigation />
      <Navigation />
      
      {/* Scanline Effect */}
      <div className="scan-line" />
      
      {/* Background Grid */}
      <div className="safenet-background-grid fixed inset-0 pointer-events-none z-[-1]" />

      <PullToRefresh
        className="safenet-main-content min-h-0 flex-1 w-full max-w-7xl mx-auto overflow-y-auto p-4 pb-24 pt-24 sm:p-6 sm:pb-24 sm:pt-28 lg:p-8 lg:pb-8 lg:pt-28"
        onRefresh={refreshActivePage}
      >
        <NetworkStatusBanner />
        <Switch>
          <Route path="/" component={Dashboard} />
          <Route path="/command-center" component={Dashboard} />
          <Route path="/dns" component={DnsSettings} />
          <Route path="/ddns" component={DdnsUpdater} />
          <Route path="/speedtest" component={SpeedTest} />
          <Route path="/firewall" component={Firewall} />
          <Route path="/antivirus" component={Antivirus} />
          <Route path="/logs" component={Logs} />
          <Route path="/tether" component={TetherShare} />
          <Route path="/settings" component={Settings} />
          <Route path="/billing" component={Billing} />
          <Route path="/secure-dialer" component={SecureDialer} />
          <Route path="/spam-call-blocker" component={SecureDialer} />
          <Route component={NotFound} />
        </Switch>
      </PullToRefresh>
    </div>
  );
}

function AppContent() {
  useFirewallConfig();
  return (
    <>
      <ProtectionFollowCoordinator />
      <MainLayout />
    </>
  );
}

function AuthBackButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-slate-900/80 text-slate-200 shadow-lg transition-colors hover:border-primary/50 hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <ArrowLeft className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

function SignInPage() {
  const [, setLocation] = useLocation();
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState("");
  const googleButton = useRef<HTMLDivElement>(null);
  const searchParams = new URLSearchParams(window.location.search);
  const redirectUrl = getSafeAuthRedirect(window.location.search);
  const isAndroidNative = Capacitor.getPlatform() === "android";
  const recoveryNonce = searchParams.get("recovery_nonce") || "";
  const recoveryReturnUri = searchParams.get("return_uri") || "";
  const isRecovery = /^[A-Za-z0-9_-]{32,128}$/.test(recoveryNonce) &&
    recoveryReturnUri === APP_LOCK_RETURN_URI;
  const returnTo = isRecovery
    ? `${basePath}/sign-in/app-lock-recovery-complete?recovery_nonce=${encodeURIComponent(recoveryNonce)}&return_uri=${encodeURIComponent(APP_LOCK_RETURN_URI)}`
    : redirectUrl || `${basePath}/`;

  const completeGoogleLogin = async (credential: string, native = false) => {
    setIsWorking(true);
    setError("");
    try {
      const response = await apiFetch("/api/google-auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: credential, native }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || "Google sign-in could not complete.");
      if (native) {
        if (typeof result.sessionToken !== "string") throw new Error("SafeNet could not start your session.");
        await setNativeAuthValue("safenet_session_token", result.sessionToken);
      }
      window.location.assign(returnTo);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Google sign-in could not complete.");
      setIsWorking(false);
    }
  };

  const signInWithNativeGoogle = async () => {
    setIsWorking(true);
    setError("");
    try {
      const idToken = await getNativeGoogleIdToken(googleClientId);
      await completeGoogleLogin(idToken, true);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Google sign-in could not complete.");
      setIsWorking(false);
    }
  };

  useEffect(() => {
    if (isAndroidNative || !googleButton.current || !googleClientId) return;
    let cancelled = false;
    const initializeGoogle = () => {
      const google = (window as Window & {
        google?: { accounts?: { id?: {
          initialize: (options: { client_id: string; callback: (response: { credential: string }) => void }) => void;
          renderButton: (element: HTMLElement, options: { type: string; theme: string; size: string; text: string; shape: string; width: number }) => void;
        } } };
      }).google?.accounts?.id;
      if (!google || !googleButton.current || cancelled) return;
      google.initialize({ client_id: googleClientId, callback: ({ credential }) => void completeGoogleLogin(credential) });
      google.renderButton(googleButton.current, {
        type: "standard",
        theme: "filled_black",
        size: "large",
        text: "continue_with",
        shape: "pill",
        width: 392,
      });
    };
    const existingScript = document.querySelector<HTMLScriptElement>("script[data-safenet-google-identity]");
    if (existingScript) {
      if ((window as Window & { google?: unknown }).google) initializeGoogle();
      else existingScript.addEventListener("load", initializeGoogle, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.dataset.safenetGoogleIdentity = "true";
      script.onload = initializeGoogle;
      script.onerror = () => setError("Google sign-in could not load. Check your connection and try again.");
      document.head.appendChild(script);
    }
    return () => { cancelled = true; };
  }, [isAndroidNative, returnTo, setLocation]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-[440px] rounded-2xl border border-primary/20 bg-slate-900/90 p-6 shadow-2xl shadow-primary/10">
        <AuthBackButton
          label="Back to Premium billing"
          onClick={() => setLocation("/billing")}
        />
        <h1 className="mb-2 text-2xl font-bold text-white">Welcome back</h1>
        <p className="mb-6 text-sm text-slate-300">Sign in to manage your SafeNet account.</p>
        {isAndroidNative ? (
          <button
            type="button"
            onClick={() => void signInWithNativeGoogle()}
            disabled={isWorking || !googleClientId}
            className="w-full rounded-xl border border-slate-700 bg-white px-4 py-3 text-sm font-semibold text-slate-900 disabled:opacity-60"
          >
            {isWorking ? "Signing in…" : "Continue with Google"}
          </button>
        ) : (
          <>
            <div ref={googleButton} className="flex min-h-11 justify-center" />
            {isWorking ? <p role="status" className="mt-3 text-center text-sm text-slate-300">Signing in…</p> : null}
          </>
        )}
        {error ? <p role="alert" className="mt-4 text-sm text-red-300">{error}</p> : null}
        <p className="mt-5 text-center text-xs text-slate-400">New SafeNet accounts are created when you sign in with Google.</p>
      </div>
    </div>
  );
}

function AppLockRecoveryCompletePage() {
  const { isLoaded, isSignedIn } = useSafeNetAuth();
  const searchParams = new URLSearchParams(window.location.search);
  const nonce = searchParams.get("recovery_nonce") || "";
  const returnUri = searchParams.get("return_uri") || "";
  const [state, setState] = useState<"waiting" | "working" | "error">("waiting");
  const [message, setMessage] = useState("Preparing the secure Android handoff…");
  const [redirectUri, setRedirectUri] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (!isLoaded || started.current) return;
    if (!isSignedIn) {
      setState("error");
      setMessage("SafeNet sign-in did not complete. Return to the sign-in page and try again.");
      return;
    }
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(nonce) || returnUri !== APP_LOCK_RETURN_URI) {
      setState("error");
      setMessage("This App Lock recovery link is invalid or expired.");
      return;
    }
    started.current = true;
    setState("working");
    void (async () => {
      try {
        const response = await apiFetch("/api/app-lock/recovery/handoff/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nonce, returnUri }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || typeof result.redirectUri !== "string") {
          throw new Error(result.message || "SafeNet could not prepare the Android handoff.");
        }
        setRedirectUri(result.redirectUri);
        setMessage("Account verified. Returning to SafeNet…");
        window.location.assign(result.redirectUri);
      } catch (error) {
        setState("error");
        setMessage(error instanceof Error ? error.message : "SafeNet could not complete recovery.");
      }
    })();
  }, [isLoaded, isSignedIn, nonce, returnUri]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-primary/20 bg-slate-900/90 p-6 text-center shadow-2xl shadow-primary/10">
        <p className="font-mono text-xs uppercase tracking-[0.22em] text-primary">
          SAFENET / APP LOCK RECOVERY
        </p>
        <h1 className="mt-3 text-2xl font-bold text-white">
          {state === "error" ? "Recovery needs attention" : "Returning to SafeNet"}
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-300">{message}</p>
        {state === "error" ? (
          <a
            href={`${basePath}/sign-in`}
            className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-red-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-500"
          >
            Return to SafeNet sign-in
          </a>
        ) : redirectUri ? (
          <a
            href={redirectUri}
            className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-red-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-500"
          >
            Open SafeNet
          </a>
        ) : null}
      </div>
    </div>
  );
}

function SignUpPage() {
  return <SignInPage />;
}

function ResetPasswordPage() {
  return <SignInPage />;
}

function AuthQueryClientCacheInvalidator() {
  const { userId } = useSafeNetAuth();
  const queryClient = useQueryClient();
  const previousUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (previousUserId.current !== undefined && previousUserId.current !== userId) {
      queryClient.clear();
    }
    previousUserId.current = userId;
  }, [queryClient, userId]);

  return null;
}

function AppRoutes() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    const tileWindow = window as Window & {
      __safenetHandleSmsCompose?: (recipient: string, body: string) => void;
      __safenetPendingSmsCompose?: { recipient: string; body: string };
    };
    const handleSmsCompose = (recipient: string, body: string) => {
      tileWindow.__safenetPendingSmsCompose = { recipient, body };
      setLocation("/spam-call-blocker");
      window.dispatchEvent(new CustomEvent("safenet:sms-compose", {
        detail: { recipient, body },
      }));
    };
    tileWindow.__safenetHandleSmsCompose = handleSmsCompose;
    return () => {
      if (tileWindow.__safenetHandleSmsCompose === handleSmsCompose) {
        delete tileWindow.__safenetHandleSmsCompose;
      }
    };
  }, [setLocation]);

  return (
      <SafeNetAuthProvider>
        <QueryClientProvider client={queryClient}>
          <AuthQueryClientCacheInvalidator />
          <Switch>
            <Route
              path="/sign-in/app-lock-recovery-complete"
              component={AppLockRecoveryCompletePage}
            />
            <Route path="/auth/callback" component={SignInPage} />
            <Route path="/reset-password" component={SignInPage} />
            <Route path="/sign-in/sso-callback" component={SignInPage} />
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignInPage} />
            <Route component={AppContent} />
          </Switch>
          <Toaster />
        </QueryClientProvider>
      </SafeNetAuthProvider>
  );
}

function App() {
  useEffect(() => {
    window.localStorage.removeItem("safenet-color-mode");
  }, []);

  return (
    <Sentry.ErrorBoundary
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background px-6 text-center text-foreground">
          <div className="max-w-md space-y-4">
            <h1 className="font-display text-2xl font-bold">SafeNet Shield needs to reload</h1>
            <p className="text-sm text-muted-foreground">
              An unexpected error interrupted the security console. Reload the app to continue.
            </p>
            <button
              type="button"
              className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
              onClick={() => window.location.reload()}
            >
              Reload SafeNet Shield
            </button>
          </div>
        </div>
      }
      onError={(error, componentStack) =>
        captureGlitchTipException(error, { componentStack })
      }
    >
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem={false}
        storageKey="safenet-theme"
      >
        <NativeStatusBarThemeSync />
        <WouterRouter base={basePath}>
          <AppRoutes />
        </WouterRouter>
      </ThemeProvider>
    </Sentry.ErrorBoundary>
  );
}

export default App;
