import { useEffect, useRef } from "react";
import { useDdnsUpdaters, useUpdateDdnsUpdater } from "@/hooks/use-ddns";
import { useLocalVpn } from "@/hooks/use-local-vpn";
import { useTetherShare, type TetherShareMode } from "@/hooks/use-tether-share";
import { usePersistentState } from "@/hooks/use-persistent-state";
import { useToast } from "@/hooks/use-toast";
import { createDdnsProtectionPlan, followInternetShare } from "@/lib/protection-follow";

const DDNS_ORIGINAL_STATES_KEY = "safenet-protection-ddns-original-states";
const SHARE_MODE_KEY = "safenet-tether-share-mode";

export function ProtectionFollowCoordinator() {
  const localVpn = useLocalVpn();
  const { data: updaters } = useDdnsUpdaters();
  const updateUpdater = useUpdateDdnsUpdater();
  const tetherShare = useTetherShare();
  const { toast } = useToast();
  const [originalDdnsStates, setOriginalDdnsStates] = usePersistentState<Record<string, boolean> | null>(
    DDNS_ORIGINAL_STATES_KEY,
    null,
  );
  const [shareMode] = usePersistentState<TetherShareMode>(SHARE_MODE_KEY, "local_network");
  const handledState = useRef<boolean | null>(null);

  useEffect(() => {
    if (!localVpn.statusReady || !updaters || !tetherShare.status) return;
    const protectionActive = localVpn.connected;
    if (handledState.current === protectionActive) return;
    handledState.current = protectionActive;
    const shareStatus = tetherShare.status;

    void (async () => {
      const ddnsPlan = createDdnsProtectionPlan(updaters, protectionActive, originalDdnsStates);
      if (JSON.stringify(ddnsPlan.originalStates) !== JSON.stringify(originalDdnsStates)) {
        setOriginalDdnsStates(ddnsPlan.originalStates);
      }
      for (const update of ddnsPlan.updates) {
        await updateUpdater.mutateAsync({
          id: update.id,
          data: { isEnabled: update.isEnabled },
        });
      }

      const shareResult = await followInternetShare(
        protectionActive,
        shareStatus,
        () => tetherShare.start(shareMode),
        () => tetherShare.stop(),
      );
      if (shareResult.error) {
        toast({
          title: protectionActive
            ? "SafeNet protection is on, but Internet Share did not start"
            : "SafeNet protection is off, but Internet Share did not stop",
          description: shareResult.error,
          variant: "destructive",
        });
      }
    })().catch((error) => {
      toast({
        title: "Linked services could not follow SafeNet protection",
        description: error instanceof Error ? error.message : "Check DDNS and Internet Share status.",
        variant: "destructive",
      });
    });
  }, [
    localVpn.connected,
    localVpn.statusReady,
    originalDdnsStates,
    setOriginalDdnsStates,
    shareMode,
    tetherShare,
    toast,
    updateUpdater,
    updaters,
  ]);

  useEffect(() => {
    if (localVpn.connected || !localVpn.statusReady || !updaters || !originalDdnsStates) return;
    const plan = createDdnsProtectionPlan(updaters, false, originalDdnsStates);
    if (JSON.stringify(plan.originalStates) !== JSON.stringify(originalDdnsStates)) {
      setOriginalDdnsStates(plan.originalStates);
    }
    for (const update of plan.updates) {
      void updateUpdater.mutateAsync({
        id: update.id,
        data: { isEnabled: update.isEnabled },
      });
    }
  }, [
    localVpn.connected,
    localVpn.statusReady,
    originalDdnsStates,
    setOriginalDdnsStates,
    updateUpdater,
    updaters,
  ]);

  return null;
}
