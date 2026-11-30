export type DdnsFollowUpdater = {
  id: number;
  isEnabled: boolean | null;
};

export type DdnsProtectionPlan = {
  originalStates: Record<string, boolean> | null;
  updates: Array<{ id: number; isEnabled: boolean }>;
};

export type InternetShareStatus = {
  running: boolean;
  starting: boolean;
  lastError?: string | null;
};

export function createDdnsProtectionPlan(
  updaters: DdnsFollowUpdater[],
  protectionActive: boolean,
  previousStates: Record<string, boolean> | null,
): DdnsProtectionPlan {
  let originalStates = previousStates;
  if (protectionActive && originalStates === null) {
    originalStates = Object.fromEntries(
      updaters.map((updater) => [String(updater.id), updater.isEnabled !== false]),
    );
  }

  if (originalStates) {
    originalStates = { ...originalStates };
    for (const updater of updaters) {
      const key = String(updater.id);
      if (originalStates[key] === undefined) {
        originalStates[key] = updater.isEnabled !== false;
      }
    }
  }

  const updates: DdnsProtectionPlan["updates"] = [];
  if (protectionActive && originalStates) {
    for (const updater of updaters) {
      const isEnabled = originalStates[String(updater.id)] ?? (updater.isEnabled !== false);
      if ((updater.isEnabled !== false) !== isEnabled) updates.push({ id: updater.id, isEnabled });
    }
  } else if (!protectionActive && originalStates) {
    for (const updater of updaters) {
      if (updater.isEnabled !== false) updates.push({ id: updater.id, isEnabled: false });
    }
  }

  return { originalStates, updates };
}

export async function followInternetShare(
  protectionActive: boolean,
  status: InternetShareStatus,
  start: () => Promise<InternetShareStatus>,
  stop: () => Promise<InternetShareStatus>,
): Promise<{ action: "start" | "stop" | "none"; error?: string }> {
  if (protectionActive && !status.running && !status.starting) {
    try {
      const next = await start();
      if (next.lastError) throw new Error(next.lastError);
      if (!next.running && !next.starting) {
        throw new Error("Android did not confirm that Internet Share started.");
      }
      return { action: "start" };
    } catch (error) {
      return {
        action: "start",
        error: error instanceof Error ? error.message : "Internet Share could not start.",
      };
    }
  }

  if (!protectionActive && (status.running || status.starting)) {
    try {
      const next = await stop();
      if (next.running || next.starting) {
        throw new Error("Android did not confirm that Internet Share stopped.");
      }
      return { action: "stop" };
    } catch (error) {
      return {
        action: "stop",
        error: error instanceof Error ? error.message : "Internet Share could not stop.",
      };
    }
  }

  return { action: "none" };
}
