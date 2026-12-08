import {
  ensureLocalClamAvReady,
  getLocalClamAvRuntimeStatus,
  isLocalClamAvEnabled,
  localClamAvHeaders,
  localClamAvUrl,
} from "./clamav-local";

export type ClamAvMode = "remote" | "local" | "invalid" | "unconfigured";

export type ClamAvStatus = {
  mode: ClamAvMode;
  configured: boolean;
  reachable: boolean;
  verified: boolean;
  message: string;
  checkedAt: string;
  lastVerifiedAt: string | null;
  lastVerificationMessage: string | null;
  lastVerifiedEngineVersion: string | null;
  engineVersion?: string;
};

export type ClamAvScanResult = {
  verdict: "clean" | "threat" | "unknown";
  detected: boolean | null;
  threatName: string | null;
  message: string;
};

export type ClamAvVerification = {
  verified: boolean;
  verifiedAt: string;
  message: string;
  cleanScan: ClamAvScanResult | null;
  threatScan: ClamAvScanResult | null;
  engineVersion: string | null;
  checks?: ClamAvVerificationChecks;
};

export type ClamAvCheckStatus = "passed" | "failed" | "not_run";
export type ClamAvVerificationCheck = {
  status: ClamAvCheckStatus;
  message: string;
};
export type ClamAvVerificationChecks = {
  initialHealth: ClamAvVerificationCheck;
  cleanFile: ClamAvVerificationCheck;
  eicarThreat: ClamAvVerificationCheck;
  finalHealth: ClamAvVerificationCheck;
};

export type ClamAvVerificationRecord = ClamAvVerification & {
  endpointUrl: string;
  engineVersion: string;
};

export interface ClamAvVerificationStore {
  getClamAvVerification(): Promise<ClamAvVerificationRecord | null>;
  saveClamAvVerification(record: ClamAvVerificationRecord): Promise<void>;
}

const EICAR_TEST_SIGNATURE =
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

type LocalVerification = ClamAvVerification & { endpointUrl: string };

let lastVerification: LocalVerification | null = null;

function getClamAvUrl() {
  const configuredUrl = process.env.CLAMAV_REST_URL?.trim();
  if (!configuredUrl) {
    return isLocalClamAvEnabled() ? localClamAvUrl() : null;
  }

  try {
    const url = new URL(configuredUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function getClamAvMode(): ClamAvMode {
  const configuredUrl = process.env.CLAMAV_REST_URL?.trim();
  if (!configuredUrl) {
    return isLocalClamAvEnabled() ? "local" : "unconfigured";
  }

  try {
    const url = new URL(configuredUrl);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? "remote"
      : "invalid";
  } catch {
    return "invalid";
  }
}

function requestHeaders(url: string) {
  return url === localClamAvUrl()
    ? localClamAvHeaders()
    : {};
}

function unavailable(
  message: string,
  verification: ClamAvVerificationRecord | LocalVerification | null,
  mode: ClamAvMode,
): ClamAvStatus {
  return {
    mode,
    configured: mode === "remote" || mode === "local",
    reachable: false,
    verified: false,
    message,
    checkedAt: new Date().toISOString(),
    lastVerifiedAt: verification?.verifiedAt ?? null,
    lastVerificationMessage: verification?.message ?? null,
    lastVerifiedEngineVersion: verification?.engineVersion ?? null,
  };
}

function responseMessage(body: unknown) {
  if (typeof body === "string") return body.trim();
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  for (const key of ["message", "status", "result", "scan_result", "version", "clamav_version"]) {
    if (typeof record[key] === "string" && record[key].trim()) {
      return record[key].trim();
    }
  }
  return "";
}

function parseScanResponse(body: unknown): ClamAvScanResult {
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const nested = record.result && typeof record.result === "object"
    ? record.result as Record<string, unknown>
    : {};
  const source = { ...record, ...nested };
  const text = [
    typeof body === "string" ? body : "",
    source.message,
    source.status,
    typeof source.result === "string" ? source.result : "",
    source.scan_result,
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .trim();
  const resultThreatName = typeof source.result === "string" && !/^(?:OK|clean)$/i.test(source.result.trim())
    ? source.result.replace(/^.*:\s*/, "").replace(/\s+(?:FOUND|detected)$/i, "").trim()
    : null;
  const detectedValue = source.infected ?? source.is_infected ?? source.detected ?? source.threat;
  const detected = typeof detectedValue === "boolean"
    ? detectedValue
    : typeof detectedValue === "number"
      ? detectedValue !== 0
      : typeof detectedValue === "string"
        ? /^(true|yes|infected|found|threat|malicious)$/i.test(detectedValue.trim())
        : null;
  const threatCandidates = [
    source.threatName,
    source.threat_name,
    source.signature,
    source.virus,
    source.virusName,
    source.name,
    resultThreatName,
    ...(Array.isArray(source.viruses) ? source.viruses : []),
    ...(Array.isArray(source.threats) ? source.threats : []),
  ];
  const threatName = threatCandidates.find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  )?.trim() ?? null;
  const message = responseMessage(body) || text;
  const textIndicatesThreat = /(?:FOUND|infected|malware|virus|threat)/i.test(text);
  const textIndicatesClean = /(?:OK|clean|no threat|not infected)/i.test(text);
  const finalDetected = detected ?? (textIndicatesThreat ? true : textIndicatesClean ? false : null);

  return {
    verdict: finalDetected === true ? "threat" : finalDetected === false ? "clean" : "unknown",
    detected: finalDetected,
    threatName,
    message: message || "ClamAV returned an unrecognized scan response.",
  };
}

async function requestHealth(url: string) {
  const response = await fetch(`${url}/health`, {
    method: "GET",
    headers: {
      Accept: "application/json, text/plain",
      ...requestHeaders(url),
    },
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    // Some clamd REST wrappers return a plain-text health response.
  }
  if (!response.ok) {
    const detail = responseMessage(body);
    throw new Error(
      `ClamAV REST health check failed with HTTP ${response.status}${detail ? `: ${detail.slice(0, 300)}` : "."}`,
    );
  }
  const engineVersion = body && typeof body === "object"
    ? (body as Record<string, unknown>).version ?? (body as Record<string, unknown>).clamav_version
    : undefined;
  return {
    body,
    message: responseMessage(body),
    engineVersion: typeof engineVersion === "string" && engineVersion.trim()
      ? engineVersion.trim()
      : null,
  };
}

async function readVerification(store?: ClamAvVerificationStore) {
  return store ? store.getClamAvVerification() : lastVerification;
}

function isCurrentVerification(
  verification: ClamAvVerificationRecord | LocalVerification | null,
  url: string,
  engineVersion: string | null,
) {
  return Boolean(
    verification?.verified &&
    verification.endpointUrl === url &&
    engineVersion &&
    verification.engineVersion === engineVersion,
  );
}

export async function getClamAvStatus(store?: ClamAvVerificationStore): Promise<ClamAvStatus> {
  let verification: ClamAvVerificationRecord | LocalVerification | null = null;
  let verificationReadError: unknown = null;
  try {
    verification = await readVerification(store);
  } catch (error) {
    verificationReadError = error;
  }

  const mode = getClamAvMode();
  const url = getClamAvUrl();
  if (!url) {
    return unavailable(
      mode === "invalid"
        ? "ClamAV REST configuration is invalid. Set CLAMAV_REST_URL to an http(s) URL without embedded credentials."
        : "ClamAV is not configured. Set a remote REST endpoint or enable the local sidecar.",
      verification,
      mode,
    );
  }
  if (mode === "local") {
    let localStatus = getLocalClamAvRuntimeStatus();
    if (!localStatus.ready && !localStatus.starting && localStatus.lastError && localStatus.retryAt <= Date.now()) {
      void ensureLocalClamAvReady().catch(() => {});
      localStatus = getLocalClamAvRuntimeStatus();
    }
    if (!localStatus.ready) {
      const secondsUntilRetry = Math.max(0, Math.ceil((localStatus.retryAt - Date.now()) / 1000));
      const message = localStatus.starting
        ? "Local ClamAV sidecar is starting and refreshing signatures."
        : localStatus.lastError
          ? `Local ClamAV sidecar is unavailable: ${localStatus.lastError}${secondsUntilRetry ? ` Automatic retry in about ${secondsUntilRetry} seconds.` : ""}`
          : "Local ClamAV sidecar has not started yet.";
      return unavailable(message, verification, mode);
    }
  }
  try {
    const { engineVersion } = await requestHealth(url);
    const verified = !verificationReadError && isCurrentVerification(verification, url, engineVersion);
    const engineName = mode === "local" ? "Local ClamAV sidecar" : "ClamAV REST";
    const message = verificationReadError
      ? `${engineName} is reachable, but shared verification evidence could not be read.`
      : verified
        ? `${engineName} is reachable and verified for explicit file scans.`
        : verification && verification.endpointUrl === url && verification.engineVersion !== engineVersion
          ? `${engineName} is reachable, but its stored proof is stale for the current engine version.`
          : engineVersion
            ? `${engineName} is reachable, but its clean and threat scan proof has not been verified for this engine.`
            : `${engineName} is reachable, but it did not report an engine version that can validate shared proof.`;
    return {
      mode,
      configured: true,
      reachable: true,
      verified,
      message,
      checkedAt: new Date().toISOString(),
      lastVerifiedAt: verification?.verifiedAt ?? null,
      lastVerificationMessage: verification?.message ?? null,
      lastVerifiedEngineVersion: verification?.engineVersion ?? null,
      ...(engineVersion ? { engineVersion } : {}),
    };
  } catch (error) {
    const engineName = mode === "local" ? "Local ClamAV sidecar" : "ClamAV REST";
    return unavailable(
      `${engineName} could not be reached: ${error instanceof Error ? error.message : "request failed"}`,
      verification,
      mode,
    );
  }
}

async function scanRequest(url: string, payload: Buffer): Promise<ClamAvScanResult> {
  const response = await fetch(`${url}/scan`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      Accept: "application/json, text/plain",
      ...requestHeaders(url),
    },
    body: payload,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    // The result parser also supports plain-text clamd responses.
  }
  if (!response.ok) {
    throw new Error(`ClamAV REST rejected the scan (HTTP ${response.status})${text ? `: ${text.slice(0, 200)}` : ""}`);
  }
  return parseScanResponse(body);
}

export async function scanWithClamAv(
  payload: Buffer,
  store?: ClamAvVerificationStore,
): Promise<ClamAvScanResult> {
  const url = getClamAvUrl();
  if (!url) {
    throw new Error("ClamAV REST is not configured. Scanning is unavailable.");
  }
  if (!payload.length) {
    throw new Error("The ClamAV scan payload is empty.");
  }
  let verification: ClamAvVerificationRecord | LocalVerification | null = null;
  try {
    verification = await readVerification(store);
  } catch {
    throw new Error("ClamAV shared verification evidence could not be read. Scanning is unavailable.");
  }
  const { engineVersion } = await requestHealth(url);
  if (!isCurrentVerification(verification, url, engineVersion)) {
    throw new Error("ClamAV REST is not verified. Run the clean-file and EICAR threat proof before scanning for protection.");
  }
  return scanRequest(url, payload);
}

export async function verifyClamAv(store?: ClamAvVerificationStore): Promise<ClamAvVerification> {
  const url = getClamAvUrl();
  const verifiedAt = new Date().toISOString();
  if (!url) {
    throw new Error("ClamAV REST is not configured. Set CLAMAV_REST_URL in the deployment.");
  }
  if (getClamAvMode() === "local") {
    const localStatus = getLocalClamAvRuntimeStatus();
    if (!localStatus.ready) {
      const retryWait = Math.max(0, Math.ceil((localStatus.retryAt - Date.now()) / 1000));
      throw new Error(
        localStatus.lastError
          ? `Local ClamAV sidecar is unavailable: ${localStatus.lastError}${retryWait ? ` Retry in about ${retryWait} seconds.` : ""}`
          : "Local ClamAV sidecar is not ready yet. Wait for signature setup to finish, then try verification again.",
      );
    }
  }

  const checks: ClamAvVerificationChecks = {
    initialHealth: { status: "not_run", message: "Not run." },
    cleanFile: { status: "not_run", message: "Not run." },
    eicarThreat: { status: "not_run", message: "Not run." },
    finalHealth: { status: "not_run", message: "Not run." },
  };
  let engineVersion: string | null = null;
  let cleanScan: ClamAvScanResult | null = null;
  let threatScan: ClamAvScanResult | null = null;

  try {
    const initialHealth = await requestHealth(url);
    engineVersion = initialHealth.engineVersion;
    checks.initialHealth = {
      status: "passed",
      message: engineVersion ? `REST health is OK. Engine: ${engineVersion}` : "REST health is OK.",
    };
  } catch (error) {
    checks.initialHealth = {
      status: "failed",
      message: error instanceof Error ? error.message : "REST health check failed.",
    };
  }

  if (checks.initialHealth.status === "passed") {
    try {
      cleanScan = await scanRequest(url, Buffer.from("SafeNet ClamAV verification: clean fixture."));
      checks.cleanFile = {
        status: cleanScan.verdict === "clean" ? "passed" : "failed",
        message: cleanScan.message,
      };
    } catch (error) {
      checks.cleanFile = {
        status: "failed",
        message: error instanceof Error ? error.message : "Clean-file scan failed.",
      };
    }

    try {
      threatScan = await scanRequest(url, Buffer.from(EICAR_TEST_SIGNATURE));
      checks.eicarThreat = {
        status: threatScan.verdict === "threat" ? "passed" : "failed",
        message: threatScan.message,
      };
    } catch (error) {
      checks.eicarThreat = {
        status: "failed",
        message: error instanceof Error ? error.message : "EICAR threat scan failed.",
      };
    }

    try {
      const finalHealth = await requestHealth(url);
      const engineStable = Boolean(
        engineVersion &&
        finalHealth.engineVersion &&
        engineVersion === finalHealth.engineVersion,
      );
      checks.finalHealth = {
        status: engineStable ? "passed" : "failed",
        message: engineStable
          ? `REST health is OK. Engine version stayed at ${engineVersion}.`
          : `REST health is OK, but the engine version was missing or changed${finalHealth.engineVersion ? ` to ${finalHealth.engineVersion}` : ""}.`,
      };
    } catch (error) {
      checks.finalHealth = {
        status: "failed",
        message: error instanceof Error ? error.message : "Final REST health check failed.",
      };
    }
  }

  const verified = Object.values(checks).every((check) => check.status === "passed");
  const message = verified
    ? "ClamAV health, clean-file, and EICAR threat checks passed."
    : checks.initialHealth.status === "failed"
      ? checks.initialHealth.message
      : checks.cleanFile.status === "failed"
        ? "The harmless test file was not confirmed clean."
        : checks.eicarThreat.status === "failed"
          ? "The EICAR test signature was not confirmed as a threat."
          : "The final health check did not confirm a stable engine version.";
  const result = { verified, verifiedAt, message, cleanScan, threatScan, engineVersion, checks };
  lastVerification = { ...result, endpointUrl: url };
  if (verified && store && engineVersion) {
    await store.saveClamAvVerification({
      ...result,
      endpointUrl: url,
      engineVersion,
    });
  }
  return result;
}