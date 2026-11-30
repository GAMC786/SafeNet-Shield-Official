import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { CyberCard } from "@/components/CyberCard";
import { LocalVpnEulaDialog } from "@/components/LocalVpnEulaDialog";
import { useFirewallConfig } from "@/hooks/use-firewall-config";
import { useDnsServers } from "@/hooks/use-dns";
import { useLocalVpn } from "@/hooks/use-local-vpn";
import { SafeNetVpn } from "@/hooks/use-vpn";
import { enqueueNativeCommand } from "@/lib/native-command-queue";
import { usePersistentState } from "@/hooks/use-persistent-state";
import { dispatchLinkedProtectionEvent, LINKED_PROTECTION_EVENTS } from "@/lib/linked-protection-events";

const LOCAL_VPN_EULA_VERSION = "2026-11-30-local-dns-firewall";

declare global {
  interface Window {
    __safenetHandleLocalDnsTileToggle?: () => boolean | void;
  }
}

export function LocalDnsVpnCard() {
  const { data: dnsServers, isLoading: dnsServersLoading } = useDnsServers();
  const firewallConfigQuery = useFirewallConfig();
  const activeDns = dnsServers?.find((server) => server.isActive);
  const localVpn = useLocalVpn();
  const appliedResolverKey = useRef<string | null>(null);
  const recoveryAttemptedKey = useRef<string | null>(null);
  const linkedStateRef = useRef<boolean | null>(null);
  const startInFlightRef = useRef(false);
  const [eulaOpen, setEulaOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [pendingStartMode, setPendingStartMode] = useState<"ensure-private-dns" | "start" | null>(null);
  const [acceptedEulaVersion, setAcceptedEulaVersion] = usePersistentState<string | null>(
    "safenet-local-vpn-eula-version",
    null,
  );

  const resolverKey = activeDns
    ? `${activeDns.type}|${activeDns.primaryAddress}|${activeDns.secondaryAddress ?? ""}`
    : null;

  const start = async () => {
    if (!activeDns || startInFlightRef.current) return;
    startInFlightRef.current = true;
    setPreparing(true);
    setStartError(null);
    try {
      const refreshedConfig = await firewallConfigQuery.refetch();
      if (!refreshedConfig.data) {
        throw refreshedConfig.error ?? new Error("Could not load the latest firewall rules.");
      }
      await enqueueNativeCommand(() =>
        SafeNetVpn.syncFirewallConfig({ config: refreshedConfig.data! }),
      );
      const status = await localVpn.start({
        type: activeDns.type,
        primaryAddress: activeDns.primaryAddress,
        secondaryAddress: activeDns.secondaryAddress,
      });
      if (!status?.connected) {
        throw new Error(localVpn.error || "SafeNet could not start DNS and Firewall protection.");
      }
      appliedResolverKey.current = resolverKey;
    } catch (error) {
      setStartError(error instanceof Error ? error.message : "Could not prepare phone DNS protection.");
    } finally {
      startInFlightRef.current = false;
      setPreparing(false);
    }
  };

  useEffect(() => {
    if (!localVpn.shouldRecover || localVpn.connected) {
      recoveryAttemptedKey.current = null;
      return;
    }
    if (
      localVpn.error ||
      preparing ||
      localVpn.busy ||
      !activeDns ||
      !resolverKey ||
      recoveryAttemptedKey.current === resolverKey
    ) {
      return;
    }
    recoveryAttemptedKey.current = resolverKey;
    appliedResolverKey.current = resolverKey;
    dispatchLinkedProtectionEvent(LINKED_PROTECTION_EVENTS.ensurePrivateDns);
  }, [
    activeDns,
    localVpn.busy,
    localVpn.connected,
    localVpn.error,
    localVpn.shouldRecover,
    preparing,
    resolverKey,
  ]);

  useEffect(() => {
    if (!localVpn.connected || !activeDns || !resolverKey || appliedResolverKey.current === resolverKey) return;
    appliedResolverKey.current = resolverKey;
    void start();
  }, [activeDns, localVpn.connected, resolverKey]);

  const toggle = (enabled: boolean) => {
    if (enabled) {
      if (!activeDns) return;
      if (acceptedEulaVersion !== LOCAL_VPN_EULA_VERSION) {
        setPendingStartMode("ensure-private-dns");
        setEulaOpen(true);
        return;
      }
      dispatchLinkedProtectionEvent(LINKED_PROTECTION_EVENTS.ensurePrivateDns);
      return;
    }
    void (async () => {
      const stopped = await localVpn.stop();
      if (!stopped || stopped.connected) {
        setStartError("SafeNet could not confirm the VPN stopped. Private DNS settings were not opened.");
        return;
      }
      dispatchLinkedProtectionEvent(LINKED_PROTECTION_EVENTS.openPrivateDnsSettings);
    })();
  };

  useEffect(() => {
    window.__safenetHandleLocalDnsTileToggle = () => {
      if (localVpn.busy || preparing) return false;
      if (!localVpn.connected && !activeDns) {
        if (dnsServersLoading) return false;
        setStartError("Choose a DNS resolver before enabling phone protection.");
        return true;
      }
      void (async () => {
        const status = await localVpn.refresh();
        if (!status) return;
        toggle(!status.connected);
      })();
      return true;
    };
    return () => {
      delete window.__safenetHandleLocalDnsTileToggle;
    };
  }, [
    activeDns,
    dnsServersLoading,
    localVpn.busy,
    localVpn.refresh,
    localVpn.connected,
    preparing,
  ]);

  useEffect(() => {
    const handlePrivateDnsReady = () => {
      if (acceptedEulaVersion !== LOCAL_VPN_EULA_VERSION) {
        setPendingStartMode("start");
        setEulaOpen(true);
        return;
      }
      void start();
    };
    window.addEventListener(LINKED_PROTECTION_EVENTS.privateDnsReady, handlePrivateDnsReady);
    return () => window.removeEventListener(LINKED_PROTECTION_EVENTS.privateDnsReady, handlePrivateDnsReady);
  }, [acceptedEulaVersion, activeDns, resolverKey, localVpn.connected]);

  const statusText = !localVpn.supported
    ? "Available in the SafeNet Android app."
    : preparing || localVpn.busy
      ? "Starting SafeNet DNS and Firewall protection…"
      : localVpn.connected
        ? `DNS and Firewall protection active · using ${activeDns?.name ?? "the selected resolver"}.`
        : localVpn.shouldRecover
          ? "Restoring SafeNet DNS and Firewall protection…"
          : activeDns
            ? "Off · turn on to filter DNS and apply firewall rules on this phone."
            : "Select a DNS resolver before enabling phone protection.";

  return (
    <CyberCard className="w-full">
      <LocalVpnEulaDialog
        open={eulaOpen}
        onOpenChange={setEulaOpen}
        onCancel={() => {
          setPendingStartMode(null);
          setEulaOpen(false);
        }}
        onAccept={() => {
          setAcceptedEulaVersion(LOCAL_VPN_EULA_VERSION);
          setEulaOpen(false);
          const mode = pendingStartMode;
          setPendingStartMode(null);
          if (mode === "start") void start();
          else dispatchLinkedProtectionEvent(LINKED_PROTECTION_EVENTS.ensurePrivateDns);
        }}
      />
      <div className="space-y-3 rounded-lg border border-cyan-300/20 bg-cyan-300/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-cyan-300" />
            SafeNet VPN+DNS+Firewall
          </div>
          <Badge variant="outline" className={localVpn.connected
            ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
            : "border-white/15 text-muted-foreground"}>
            {!localVpn.supported ? "Android only" : localVpn.connected ? "Connected" : "Off"}
          </Badge>
        </div>
        <div className="flex items-center justify-between gap-4 rounded-md border border-white/10 bg-background/30 p-3">
          <div className="space-y-1">
            <p className="text-sm font-medium">Protect DNS and apply firewall rules</p>
            <p aria-live="polite" className="text-xs text-muted-foreground">{statusText}</p>
          </div>
          <Switch
            checked={localVpn.connected}
            disabled={!localVpn.supported || preparing || localVpn.busy || (!activeDns && !localVpn.connected)}
            onCheckedChange={toggle}
            aria-label={`SafeNet VPN+DNS+Firewall ${localVpn.connected ? "On" : "Off"}`}
            data-testid="switch-local-dns-vpn"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          SafeNet uses a local Android VPN interface to filter DNS and enforce supported firewall
          rules. It does not connect to a remote VPN server or hide your public IP. Enabling either
          protection enables the other after Android confirms Private DNS. Apps that use encrypted
          DNS may bypass SafeNet domain filtering.
        </p>
        {(startError || localVpn.error || (localVpn.supported && !activeDns && !localVpn.connected)) && (
          <p role="status" data-testid="local-dns-vpn-error" className="text-xs text-amber-200">
            {startError ?? localVpn.error ?? "Choose a DNS provider on Firewall or DNS Servers first."}
          </p>
        )}
      </div>
    </CyberCard>
  );
}
