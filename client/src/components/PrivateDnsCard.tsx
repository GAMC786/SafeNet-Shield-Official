import { useEffect, useRef, useState } from "react";
import { useSafeNetUser as useUser } from "@/lib/safenet-auth";
import { apiFetch } from "@/lib/api";
import { Globe2, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CyberCard } from "@/components/CyberCard";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PrivateDnsEulaDialog } from "@/components/PrivateDnsEulaDialog";
import { usePrivateDns, SAFE_NET_PRIVATE_DNS_EULA_VERSION } from "@/hooks/use-private-dns";
import { useDnsServers } from "@/hooks/use-dns";
import { usePersistentState } from "@/hooks/use-persistent-state";
import type { DnsServer } from "@shared/schema";
import { dispatchLinkedProtectionEvent, LINKED_PROTECTION_EVENTS } from "@/lib/linked-protection-events";

export function PrivateDnsCard({
  localVpnConnected,
  onStopLocalVpn,
}: {
  localVpnConnected: boolean;
  onStopLocalVpn: () => Promise<{ connected: boolean } | null>;
}) {
  const { isLoaded: authLoaded, isSignedIn } = useUser();
  const { data: dnsServers } = useDnsServers();
  const activeDns = dnsServers?.find((server) => server.isActive);
  const [nextDnsProfileId, setNextDnsProfileId] = useState<string | null>(null);
  useEffect(() => {
    if (!authLoaded || !isSignedIn) {
      setNextDnsProfileId(null);
      return;
    }
    void apiFetch("/api/nextdns/connection")
      .then(async (response) => response.ok ? response.json() : null)
      .then((result) => setNextDnsProfileId(result?.connected ? result.profileId : null))
      .catch(() => setNextDnsProfileId(null));
  }, [authLoaded, isSignedIn]);
  const selectedResolver = nextDnsProfileId
    ? ({
        id: -1,
        name: `NextDNS profile ${nextDnsProfileId}`,
        type: "dot",
        primaryAddress: `${nextDnsProfileId}.dns.nextdns.io`,
      } as DnsServer)
    : activeDns;
  const privateDns = usePrivateDns(selectedResolver);
  const [message, setMessage] = useState<string | null>(null);
  const [eulaOpen, setEulaOpen] = useState(false);
  const [acceptedEulaVersion, setAcceptedEulaVersion] = usePersistentState<string | null>(
    "safenet-private-dns-eula-version",
    null,
  );
  const stopLocalVpnRef = useRef(onStopLocalVpn);
  useEffect(() => {
    stopLocalVpnRef.current = onStopLocalVpn;
  }, [onStopLocalVpn]);

  const stopLocalVpnBeforeSettings = async () => {
    const stopped = await onStopLocalVpn();
    if (!stopped || stopped.connected) {
      setMessage("SafeNet could not confirm the VPN stopped. Private DNS settings were not opened.");
      return false;
    }
    return true;
  };

  const enablePrivateDns = async () => {
    setMessage(null);
    const currentStatus = privateDns.status && privateDns.status.mode !== "unknown"
      ? privateDns.status
      : await privateDns.refresh();
    if (currentStatus?.mode === "hostname" && currentStatus.hostname) {
      dispatchLinkedProtectionEvent(LINKED_PROTECTION_EVENTS.privateDnsReady);
      return true;
    }
    if (!(await stopLocalVpnBeforeSettings())) return false;
    if (!privateDns.expectedHostname) {
      setMessage("Choose a DNS server with a hostname supported by Android Private DNS.");
      return false;
    }
    try {
      const result = currentStatus?.oneTapAvailable
        ? await privateDns.applyOneTap()
        : await privateDns.openSettings();
      setMessage(result?.message ?? `Select ${privateDns.expectedHostname} in Android Private DNS settings.`);
      const ready = result?.mode === "hostname" && Boolean(result.hostname);
      if (ready) dispatchLinkedProtectionEvent(LINKED_PROTECTION_EVENTS.privateDnsReady);
      return ready;
    } catch {
      setMessage(`Open Android Private DNS settings and select ${privateDns.expectedHostname}.`);
      return false;
    }
  };

  const openPrivateDnsSettings = async () => {
    try {
      const result = await privateDns.openSettings();
      setMessage(result?.message ?? "Use Android Private DNS settings to change the provider.");
    } catch {
      setMessage("Android Private DNS settings could not be opened.");
    }
  };

  const configurePrivateDnsSettings = async () => {
    if (!(await stopLocalVpnBeforeSettings())) return;
    try {
      const result = await privateDns.openSettings();
      setMessage(result?.message ?? "Use Android Private DNS settings to confirm the hostname.");
      if (result?.mode === "hostname" && result.hostname) {
        dispatchLinkedProtectionEvent(LINKED_PROTECTION_EVENTS.privateDnsReady);
      }
    } catch {
      setMessage("Android Private DNS settings could not be opened.");
    }
  };

  const requestEnable = () => {
    if (acceptedEulaVersion !== SAFE_NET_PRIVATE_DNS_EULA_VERSION) {
      setEulaOpen(true);
      return;
    }
    void enablePrivateDns();
  };

  useEffect(() => {
    const ensurePrivateDns = () => requestEnable();
    const openSettings = () => {
      void privateDns.refresh().then((status) => {
        if (status?.mode === "hostname" && status.hostname) {
          void openPrivateDnsSettings();
        }
      });
    };
    window.addEventListener(LINKED_PROTECTION_EVENTS.ensurePrivateDns, ensurePrivateDns);
    window.addEventListener(LINKED_PROTECTION_EVENTS.openPrivateDnsSettings, openSettings);
    return () => {
      window.removeEventListener(LINKED_PROTECTION_EVENTS.ensurePrivateDns, ensurePrivateDns);
      window.removeEventListener(LINKED_PROTECTION_EVENTS.openPrivateDnsSettings, openSettings);
    };
  }, [privateDns.status, privateDns.expectedHostname, privateDns.isBusy, privateDns.refresh]);

  useEffect(() => {
    if (
      localVpnConnected &&
      privateDns.status &&
      privateDns.status.mode !== "hostname" &&
      privateDns.status.mode !== "unknown"
    ) {
      void stopLocalVpnRef.current();
    }
  }, [localVpnConnected, privateDns.status?.mode]);

  const handleToggle = (enabled: boolean) => {
    setMessage(null);
    if (enabled) {
      requestEnable();
      return;
    }

    void (async () => {
      if (!(await stopLocalVpnBeforeSettings())) return;
      await openPrivateDnsSettings();
    })();
  };

  const acceptEula = () => {
    setAcceptedEulaVersion(SAFE_NET_PRIVATE_DNS_EULA_VERSION);
    setEulaOpen(false);
    void enablePrivateDns();
  };

  const privateDnsActive = privateDns.status?.mode === "hostname" && Boolean(privateDns.status.hostname);
  const statusText = !privateDns.supported
    ? "Available in the SafeNet Android app."
    : privateDns.isBusy
      ? "Opening Android Private DNS settings…"
      : privateDnsActive
        ? localVpnConnected
          ? `Private DNS and SafeNet VPN are active together${privateDns.status?.running ? "" : " · keeping Android's existing hostname"}. Android DNS-over-TLS may bypass SafeNet domain filtering.`
          : privateDns.status?.running
            ? "SafeNet Private DNS (VPN Compatibility Mode) is active on this phone."
            : `Android Private DNS is active${privateDns.status?.hostname ? ` · ${privateDns.status.hostname}` : ""}. SafeNet will keep this hostname.`
        : privateDns.expectedHostname
          ? "Off · switch on to configure Android Private DNS."
          : "Select a compatible DNS server to enable protection.";

  const badgeText = !privateDns.supported
    ? "Android only"
    : privateDnsActive
      ? privateDns.status?.running ? "Protected" : "Active"
      : privateDns.status?.mode === "unknown"
        ? "Checking"
        : "Off";

  return (
    <CyberCard className="w-full">
      <PrivateDnsEulaDialog
        open={eulaOpen}
        onOpenChange={setEulaOpen}
        onAccept={acceptEula}
        onCancel={() => setEulaOpen(false)}
      />
      <div className="space-y-4 rounded-lg border border-white/10 bg-background/30 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-primary" />
              SafeNet Private DNS (VPN Compatibility Mode)
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              The switches are linked. Android may ask you to confirm Private DNS before SafeNet starts its VPN.
            </p>
          </div>
          <Badge variant="outline">{badgeText}</Badge>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-md border border-white/10 bg-background/30 p-3">
          <div className="space-y-1">
            <Label htmlFor="private-dns-protection" className="cursor-pointer">
              Protect this phone
            </Label>
            <p id="private-dns-protection-status" aria-live="polite" className="text-xs text-muted-foreground">
              {statusText}
            </p>
          </div>
          <Switch
            id="private-dns-protection"
            aria-describedby="private-dns-protection-status"
            aria-label="SafeNet Private DNS (VPN Compatibility Mode)"
            checked={privateDnsActive}
            disabled={!privateDns.supported || privateDns.isBusy || privateDns.status?.mode === "unknown"}
            onCheckedChange={handleToggle}
            data-testid="switch-private-dns-protection"
          />
        </div>

        {privateDns.supported && (
          <Button
            disabled={privateDns.isBusy}
            variant="outline"
            size="sm"
            onClick={() => void configurePrivateDnsSettings()}
          >
            <Globe2 className="mr-2 h-4 w-4" />
            Open Android Private DNS settings
          </Button>
        )}

        {(privateDns.status?.error || message) && (
          <p role="status" className="text-xs text-destructive">
            {privateDns.status?.error ?? message}
          </p>
        )}

        <div className="space-y-1 text-xs text-muted-foreground">
          <p>Selected DNS server: {selectedResolver?.name ?? "No active DNS server selected"}</p>
          {privateDns.expectedHostname && (
            <p>Android Private DNS hostname: {privateDns.expectedHostname}</p>
          )}
          {activeDns?.type === "sdns" && (
            <p>Android Private DNS requires a DNS-over-TLS hostname; SDNS stamps cannot be used directly.</p>
          )}
          <p>
            Android protects this system setting. Without optional privileged access, SafeNet opens Android
            settings and waits for you to confirm the hostname. Turning either protection off stops the SafeNet
            VPN first; Android may then ask you to change Private DNS. Android DNS-over-TLS requests may bypass
            SafeNet&apos;s domain-name filtering.
          </p>
        </div>
      </div>
    </CyberCard>
  );
}
