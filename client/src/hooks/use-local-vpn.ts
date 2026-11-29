import { useCallback, useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { enqueueNativeCommand } from "@/lib/native-command-queue";

type LocalVpnStatus = {
  connected: boolean;
  shouldRecover?: boolean;
  profileConfigured?: boolean;
  mode: "wireguard";
  error?: string;
};
export type LocalVpnResolver = {
  type: "plain" | "doh" | "dot" | "sdns";
  primaryAddress: string;
  secondaryAddress?: string | null;
};
type LocalVpnPlugin = {
  getStatus(): Promise<LocalVpnStatus>;
  start(resolver: LocalVpnResolver): Promise<LocalVpnStatus>;
  stop(): Promise<LocalVpnStatus>;
  saveProfile(options: { profile: string }): Promise<LocalVpnStatus>;
  clearProfile(): Promise<LocalVpnStatus>;
};

const LocalVpn = registerPlugin<LocalVpnPlugin>("SafeNetLocalVpn");

export function useLocalVpn() {
  const supported = Capacitor.getPlatform() === "android";
  const [status, setStatus] = useState<LocalVpnStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supported) return null;
    try {
      const next = await enqueueNativeCommand(() => LocalVpn.getStatus());
      setStatus(next);
      setError((currentError) => {
        if (next.connected || next.error) return next.error ?? null;
        return currentError;
      });
      return next;
    } catch (cause) {
      setStatus({ connected: false, mode: "wireguard" });
      setError(cause instanceof Error ? cause.message : "Local VPN status is unavailable.");
      return null;
    }
  }, [supported]);

  useEffect(() => {
    void refresh();
    if (!supported) return;
    const timer = window.setInterval(() => void refresh(), 1500);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refresh, supported]);

  const run = useCallback(async (action: "start" | "stop", resolver?: LocalVpnResolver) => {
    setBusy(true);
    if (action === "stop") setError(null);
    try {
      let next: LocalVpnStatus;
      if (action === "start") {
        if (!resolver) throw new Error("Select an active DNS server first.");
        next = await enqueueNativeCommand(() => LocalVpn.start(resolver));
      } else {
        next = await enqueueNativeCommand(() => LocalVpn.stop());
      }
      setStatus(next);
      setError((currentError) => {
        if (next.connected || next.error) return next.error ?? null;
        return action === "start" ? currentError : null;
      });
      window.setTimeout(() => void refresh(), 500);
      return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change local VPN state.");
      return null;
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const saveProfile = useCallback(async (profile: string) => {
    setBusy(true);
    setError(null);
    try {
      const next = await enqueueNativeCommand(() => LocalVpn.saveProfile({ profile }));
      setStatus(next);
      return next;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not save the WireGuard profile.";
      setError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }, []);

  const clearProfile = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await enqueueNativeCommand(() => LocalVpn.clearProfile());
      setStatus(next);
      return next;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not remove the WireGuard profile.";
      setError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    supported,
    connected: status?.connected === true,
    shouldRecover: status?.shouldRecover === true,
    profileConfigured: status?.profileConfigured === true,
    busy,
    error,
    refresh,
    start: (resolver: LocalVpnResolver) => run("start", resolver),
    stop: () => run("stop"),
    saveProfile,
    clearProfile,
  };
}
