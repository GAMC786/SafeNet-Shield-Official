import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import type { AppSettings, DdnsUpdater, InsertDdnsUpdater } from "@shared/schema";
import type { IStorage } from "./storage";

process.env.DATABASE_URL ??= "postgres://ddns-smoke-test";
process.env.AI_INTEGRATIONS_OPENAI_API_KEY ??= "ddns-smoke-test";

const testSettings: AppSettings = {
  id: 1,
  aiShieldEnabled: false,
  alwaysOnEnabled: false,
  deviceAdminEnabled: false,
  firewallEnabled: false,
  theme: "red-gray-blue",
};

function createTestStorage() {
  let nextId = 1;
  const updaters: DdnsUpdater[] = [];

  const storage = {
    getSettings: async () => testSettings,
    getDdnsUpdaters: async () => updaters,
    createDdnsUpdater: async (input: InsertDdnsUpdater) => {
      const updater: DdnsUpdater = {
        id: nextId++,
        hostname: input.hostname,
        provider: input.provider,
        apiKey: input.apiKey ?? "",
        customUrl: input.customUrl ?? null,
        lastIpAddress: null,
        lastUpdateTime: null,
        lastFailureMessage: null,
        lastFailureTime: null,
        isEnabled: input.isEnabled ?? true,
        updateInterval: input.updateInterval ?? 3600000,
      };
      updaters.push(updater);
      return updater;
    },
    updateDdnsUpdater: async (id: number, updates: Partial<InsertDdnsUpdater>) => {
      const updater = updaters.find((entry) => entry.id === id);
      if (!updater) return undefined;
      Object.assign(updater, updates);
      return updater;
    },
    updateDdnsIpInfo: async (id: number, ipAddress: string) => {
      const updater = updaters.find((entry) => entry.id === id);
      assert.ok(updater);
      updater.lastIpAddress = ipAddress;
      updater.lastUpdateTime = new Date();
      updater.lastFailureMessage = null;
      updater.lastFailureTime = null;
      return updater;
    },
    updateDdnsFailureInfo: async (id: number, message: string) => {
      const updater = updaters.find((entry) => entry.id === id);
      assert.ok(updater);
      updater.lastFailureMessage = message;
      updater.lastFailureTime = new Date();
      return updater;
    },
  };

  return storage as unknown as IStorage;
}

test("DDNS status polls stay read-only and IP Link endpoints require HTTPS", async () => {
  const { registerRoutes } = await import("./routes");
  const { registerRequestOriginMiddleware } = await import("./request-origin");
  const app = express();
  const httpServer = createServer(app);
  const storage = createTestStorage();

  app.use(express.json());
  registerRequestOriginMiddleware(app);
  await registerRoutes(httpServer, app, storage, { seed: false });

  await new Promise<void>((resolve, reject) => {
    httpServer.listen(0, "127.0.0.1", () => resolve());
    httpServer.once("error", reject);
  });

  const address = httpServer.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const originalFetch = globalThis.fetch;
  const request = originalFetch.bind(globalThis);
  let providerRequests = 0;
  globalThis.fetch = async () => {
    providerRequests += 1;
    throw new Error("A status read must not contact an external DDNS provider");
  };

  try {
    const statusReads = await Promise.all(
      Array.from({ length: 3 }, () => request(`${baseUrl}/api/ddns`)),
    );
    assert.deepEqual(statusReads.map((response) => response.status), [200, 200, 200]);
    assert.deepEqual(await statusReads[0].json(), []);
    assert.equal(providerRequests, 0);

    const create = (customUrl: string, updateInterval?: number) =>
      request(`${baseUrl}/api/ddns`, {
        method: "POST",
        headers: {
          Origin: "https://localhost",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          hostname: "home.example.test",
          provider: "iplink",
          customUrl,
          ...(updateInterval === undefined ? {} : { updateInterval }),
        }),
      });

    const httpResponse = await create("http://updates.example.test/{ip}");
    assert.equal(httpResponse.status, 400);
    assert.match((await httpResponse.json()).message, /HTTPS/);

    const httpsResponse = await create("https://updates.example.test/{ip}", 123456);
    assert.equal(httpsResponse.status, 201);
    const httpsPayload = await httpsResponse.json();
    assert.equal(httpsPayload.provider, "iplink");
    assert.equal(httpsPayload.updateInterval, 123456);
    const missingUpdate = await request(`${baseUrl}/api/ddns/999`, {
      method: "PATCH",
      headers: {
        Origin: "https://localhost",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ isEnabled: false }),
    });
    assert.equal(missingUpdate.status, 404);
    assert.match((await missingUpdate.json()).message, /not found/i);
    const invalidIntervalResponse = await create("https://updates.example.test/{ip}", 0);
    assert.equal(invalidIntervalResponse.status, 400);
    assert.match((await invalidIntervalResponse.json()).message, /minute/);
    assert.equal(providerRequests, 0);

    const storedUpdaters = await storage.getDdnsUpdaters();
    storedUpdaters[0].isEnabled = false;
    storedUpdaters[0].lastUpdateTime = new Date();
    globalThis.fetch = async (input, init) => {
      assert.match(String(input), /https:\/\/updates\.example\.test\/198\.51\.100\.20$/);
      assert.equal(init?.method, undefined);
      return new Response(null, { status: 204 });
    };
    const manualUpdateResponse = await request(`${baseUrl}/api/ddns/1/test`, {
      method: "POST",
      headers: {
        Origin: "https://localhost",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clientIp: "198.51.100.20" }),
    });
    assert.equal(manualUpdateResponse.status, 200);
    const manualUpdatePayload = await manualUpdateResponse.json();
    assert.equal(manualUpdatePayload.success, true);
    assert.match(manualUpdatePayload.message, /Manual update succeeded/);
    assert.equal(manualUpdatePayload.ipAddress, "198.51.100.20");
    assert.equal("apiKey" in manualUpdatePayload, false);
    assert.equal(storedUpdaters[0].lastIpAddress, "198.51.100.20");
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("DDNS status refresh cadence is five seconds", async () => {
  const { DDNS_STATUS_REFRESH_INTERVAL_MS } = await import("../client/src/hooks/ddns-constants");
  assert.equal(DDNS_STATUS_REFRESH_INTERVAL_MS, 5000);
});

test("DDNS connectivity rejects provider HTTP errors", async () => {
  const { testDdnsConnection } = await import("./ddns-service");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    assert.equal(init?.method, "HEAD");
    return new Response("provider unavailable", { status: 503 });
  };

  try {
    const result = await testDdnsConnection("duckdns");
    assert.equal(result.success, false);
    if (!result.success) {
      assert.match(result.error, /HTTP 503/);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DDNS scheduler does not write to a provider inside the configured interval", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const currentIp = "198.51.100.20";
  const updater: DdnsUpdater = {
    id: 7,
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    customUrl: null,
    lastIpAddress: "198.51.100.19",
    lastUpdateTime: new Date(Date.now() - 500),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: true,
    updateInterval: 3600000,
  };
  let providerRequests = 0;
  let storageWrites = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    providerRequests += 1;
    return new Response("OK", { status: 200 });
  };

  try {
    await checkAndUpdateDdns(currentIp, {
      getDdnsUpdaters: async () => [updater],
      updateDdnsIpInfo: async () => {
        storageWrites += 1;
        return updater;
      },
    });
    assert.equal(providerRequests, 0);
    assert.equal(storageWrites, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("paused DDNS entries produce no provider writes", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const updater: DdnsUpdater = {
    id: 101,
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    customUrl: null,
    lastIpAddress: "198.51.100.20",
    lastUpdateTime: new Date(Date.now() - 7200 * 1000),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: false,
    updateInterval: 60000,
  };
  let providerRequests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    providerRequests += 1;
    return new Response("OK", { status: 200 });
  };
  try {
    const results = await checkAndUpdateDdns("198.51.100.21", {
      getDdnsUpdaters: async () => [updater],
      updateDdnsIpInfo: async () => updater,
    });
    assert.deepEqual(results, []);
    assert.equal(providerRequests, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DDNS scheduler writes to an elapsed provider interval independently of status reads", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const currentIp = "198.51.100.20";
  const updater: DdnsUpdater = {
    id: 8,
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    customUrl: null,
    lastIpAddress: currentIp,
    lastUpdateTime: new Date(Date.now() - 7200 * 1000),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: true,
    updateInterval: 3600000,
  };
  const providerUrls: string[] = [];
  const updatedIds: number[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    providerUrls.push(String(input));
    return new Response("OK", { status: 200 });
  };

  try {
    await checkAndUpdateDdns(currentIp, {
      getDdnsUpdaters: async () => [updater],
      updateDdnsIpInfo: async (id, ipAddress) => {
        updatedIds.push(id);
        return {
          ...updater,
          id,
          lastIpAddress: ipAddress,
          lastUpdateTime: new Date(),
          lastFailureMessage: null,
          lastFailureTime: null,
        };
      },
    });
    assert.equal(providerUrls.length, 1);
    assert.match(providerUrls[0], /duckdns\.org\/update/);
    assert.deepEqual(updatedIds, [updater.id]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DDNS scheduler does not overwrite device-managed SafeNet records with the server IP", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const updater: DdnsUpdater = {
    id: 9,
    hostname: "ddns.example.test",
    provider: "safenet",
    apiKey: "",
    customUrl: null,
    lastIpAddress: "99.237.6.81",
    lastUpdateTime: new Date(Date.now() - 7200 * 1000),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: true,
    updateInterval: 60000,
  };
  let providerRequests = 0;
  let storageWrites = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    providerRequests += 1;
    return new Response("unexpected", { status: 500 });
  };

  try {
    const results = await checkAndUpdateDdns("136.65.106.124", {
      getDdnsUpdaters: async () => [updater],
      updateDdnsIpInfo: async () => {
        storageWrites += 1;
        return updater;
      },
    });
    assert.deepEqual(results, []);
    assert.equal(providerRequests, 0);
    assert.equal(storageWrites, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DDNS updates skip an updater while its provider request is in flight", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const currentIp = "198.51.100.21";
  const updater: DdnsUpdater = {
    id: 9,
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    customUrl: null,
    lastIpAddress: "198.51.100.20",
    lastUpdateTime: new Date(Date.now() - 7200 * 1000),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: true,
    updateInterval: 3600000,
  };
  let providerRequests = 0;
  let resolveProviderStarted: (() => void) | undefined;
  const providerStarted = new Promise<void>((resolve) => {
    resolveProviderStarted = resolve;
  });
  let releaseProviderResponse: (() => void) | undefined;
  const providerResponse = new Promise<Response>((resolve) => {
    releaseProviderResponse = () => resolve(new Response("NO", { status: 200 }));
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    providerRequests += 1;
    if (providerRequests === 1) {
      resolveProviderStarted?.();
      await providerStarted;
      return providerResponse;
    }
    return new Response("OK", { status: 200 });
  };

  const schedulerStorage = {
    getDdnsUpdaters: async () => [updater],
    updateDdnsIpInfo: async () => updater,
  };

  try {
    const firstUpdate = checkAndUpdateDdns(currentIp, schedulerStorage);
    await providerStarted;
    const secondUpdate = checkAndUpdateDdns(currentIp, schedulerStorage);
    await secondUpdate;
    assert.equal(providerRequests, 1);

    releaseProviderResponse?.();
    await firstUpdate;

    await checkAndUpdateDdns(currentIp, schedulerStorage);
    assert.equal(providerRequests, 2);
  } finally {
    resolveProviderStarted?.();
    releaseProviderResponse?.();
    globalThis.fetch = originalFetch;
  }
});

test("DDNS scheduler honors a shared database claim before writing", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const updater: DdnsUpdater = {
    id: 10,
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    customUrl: null,
    lastIpAddress: "198.51.100.20",
    lastUpdateTime: new Date(Date.now() - 7200 * 1000),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: true,
    updateInterval: 3600000,
  };
  let providerRequests = 0;
  let failureWrites = 0;
  let failureMessage = "";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    providerRequests += 1;
    return new Response("KO", { status: 200 });
  };

  try {
    const sharedStorage = {
      getDdnsUpdaters: async () => [updater],
      updateDdnsIpInfo: async () => updater,
      claimDdnsUpdate: async () => false,
    };
    assert.deepEqual(await checkAndUpdateDdns("198.51.100.21", sharedStorage), []);
    assert.equal(providerRequests, 0);

    const winningStorage = {
      ...sharedStorage,
      claimDdnsUpdate: async () => true,
      updateDdnsFailureInfo: async (id: number, message: string) => {
        failureWrites += 1;
        failureMessage = message;
        return { ...updater, id, lastFailureMessage: message, lastFailureTime: new Date() };
      },
    };
    const results = await checkAndUpdateDdns("198.51.100.21", winningStorage);

    assert.equal(results.length, 1);
    assert.equal(results[0].success, false);
    if (!results[0].success) {
      assert.match(results[0].error, /DuckDNS rejected the update/);
      assert.match(results[0].error, /KO/);
    }
    assert.equal(providerRequests, 1);
    assert.equal(failureWrites, 1);
    assert.match(failureMessage, /DuckDNS rejected the update/);
    assert.equal(updater.lastIpAddress, "198.51.100.20");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DDNS provider rejection returns an explicit failure result", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const updater: DdnsUpdater = {
    id: 11,
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    customUrl: null,
    lastIpAddress: "198.51.100.20",
    lastUpdateTime: new Date(Date.now() - 7200 * 1000),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: true,
    updateInterval: 3600000,
  };
  let storageWrites = 0;
  let failureWrites = 0;
  let failureMessage = "";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("KO", { status: 200 });

  try {
    const results = await checkAndUpdateDdns("198.51.100.21", {
      getDdnsUpdaters: async () => [updater],
      updateDdnsIpInfo: async () => {
        storageWrites += 1;
        return updater;
      },
      updateDdnsFailureInfo: async (id, message) => {
        failureWrites += 1;
        failureMessage = message;
        return { ...updater, id, lastFailureMessage: message, lastFailureTime: new Date() };
      },
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].success, false);
    if (!results[0].success) {
      assert.match(results[0].error, /DuckDNS rejected the update/);
      assert.match(results[0].error, /KO/);
    }
    assert.equal(storageWrites, 0);
    assert.equal(failureWrites, 1);
    assert.match(failureMessage, /DuckDNS rejected the update/);
    assert.equal(updater.lastIpAddress, "198.51.100.20");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DDNS network errors return an explicit failure result", async () => {
  const { checkAndUpdateDdns } = await import("./ddns-service");
  const updater: DdnsUpdater = {
    id: 12,
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    customUrl: null,
    lastIpAddress: "198.51.100.20",
    lastUpdateTime: new Date(Date.now() - 7200 * 1000),
    lastFailureMessage: null,
    lastFailureTime: null,
    isEnabled: true,
    updateInterval: 3600000,
  };
  let storageWrites = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("connection refused");
  };

  try {
    const results = await checkAndUpdateDdns("198.51.100.21", {
      getDdnsUpdaters: async () => [updater],
      updateDdnsIpInfo: async () => {
        storageWrites += 1;
        return updater;
      },
      updateDdnsFailureInfo: async (id, message) => ({
        ...updater,
        id,
        lastFailureMessage: message,
        lastFailureTime: new Date(),
      }),
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].success, false);
    if (!results[0].success) {
      assert.match(results[0].error, /Network error while contacting DuckDNS/);
      assert.match(results[0].error, /connection refused/);
    }
    assert.equal(storageWrites, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DDNS status exposes the latest failure without provider credentials", async () => {
  const { registerRoutes } = await import("./routes");
  const { registerRequestOriginMiddleware } = await import("./request-origin");
  const app = express();
  const httpServer = createServer(app);
  const storage = createTestStorage();
  const updater = await storage.createDdnsUpdater({
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "secret-token",
    customUrl: null,
    updateInterval: 1000,
  });
  await storage.updateDdnsFailureInfo(updater.id, "DuckDNS rejected the update (HTTP 401): token expired");

  app.use(express.json());
  registerRequestOriginMiddleware(app);
  await registerRoutes(httpServer, app, storage, { seed: false });

  await new Promise<void>((resolve, reject) => {
    httpServer.listen(0, "127.0.0.1", () => resolve());
    httpServer.once("error", reject);
  });

  const address = httpServer.address();
  assert.ok(address && typeof address !== "string");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/ddns`);
    const payload = await response.json() as Array<Record<string, unknown>>;
    assert.equal(response.status, 200);
    assert.equal(payload[0].lastIpAddress, null);
    assert.equal(payload[0].lastFailureMessage, "DuckDNS rejected the update (HTTP 401): token expired");
    assert.ok(payload[0].lastFailureTime);
    assert.equal("apiKey" in payload[0], false);
    assert.equal("customUrl" in payload[0], false);
  } finally {
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("manual DDNS updates return a non-success response with provider failure details", async () => {
  const { registerRoutes } = await import("./routes");
  const { registerRequestOriginMiddleware } = await import("./request-origin");
  const app = express();
  const httpServer = createServer(app);
  const storage = createTestStorage();
  await storage.createDdnsUpdater({
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    updateInterval: 1000,
  });

  app.use(express.json());
  registerRequestOriginMiddleware(app);
  await registerRoutes(httpServer, app, storage, { seed: false });

  await new Promise<void>((resolve, reject) => {
    httpServer.listen(0, "127.0.0.1", () => resolve());
    httpServer.once("error", reject);
  });

  const address = httpServer.address();
  assert.ok(address && typeof address !== "string");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("connection refused");
  };

  try {
    const response = await originalFetch(`http://127.0.0.1:${address.port}/api/ddns/update-all`, {
      method: "POST",
      headers: {
        Origin: "https://localhost",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clientIp: "198.51.100.21" }),
    });
    const payload = await response.json() as {
      message: string;
      results: Array<{ success: boolean; error?: string }>;
    };

    assert.equal(response.status, 502);
    assert.match(payload.message, /DDNS provider update failed/);
    assert.match(payload.message, /Network error while contacting DuckDNS/);
    assert.equal(payload.results[0].success, false);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("scheduled DDNS checks skip IP discovery when no updater is due", async () => {
  const { runDdnsSchedulerCheck } = await import("./ddns-service");
  const storage = createTestStorage();
  const updater = await storage.createDdnsUpdater({
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    updateInterval: 3_600_000,
  });
  updater.lastUpdateTime = new Date(Date.now() - 30_000);

  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error("An idle scheduler tick must not fetch the public IP");
  };

  try {
    assert.deepEqual(await runDdnsSchedulerCheck(storage), []);
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scheduled DDNS IP lookup backs off after failure and recovers", async () => {
  const { runDdnsSchedulerCheck } = await import("./ddns-service");
  const storage = createTestStorage();
  const startTime = Date.now();
  const updater = await storage.createDdnsUpdater({
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    updateInterval: 3_600_000,
  });
  updater.lastUpdateTime = new Date(startTime - 7_200_000);

  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let currentTime = startTime;
  let ipLookupRequests = 0;
  let providerRequests = 0;
  Date.now = () => currentTime;
  globalThis.fetch = async (input) => {
    if (String(input).includes("api.ipify.org")) {
      ipLookupRequests += 1;
      if (ipLookupRequests === 1) throw new Error("simulated transient timeout");
      return new Response(JSON.stringify({ ip: "198.51.100.21" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    providerRequests += 1;
    return new Response("OK", { status: 200 });
  };

  try {
    await assert.rejects(runDdnsSchedulerCheck(storage), /Could not determine public IP/);
    assert.equal(ipLookupRequests, 1);

    assert.deepEqual(await runDdnsSchedulerCheck(storage), []);
    assert.equal(ipLookupRequests, 1, "one-second ticks must respect the retry delay");
    assert.equal(providerRequests, 0);

    currentTime += 30_000;
    const recovered = await runDdnsSchedulerCheck(storage);
    assert.equal(ipLookupRequests, 2);
    assert.equal(providerRequests, 1);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].success, true);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
});

test("scheduled DDNS checks do not overlap while public IP discovery is in flight", async () => {
  const { runDdnsSchedulerCheck } = await import("./ddns-service");
  const storage = createTestStorage();
  const updater = await storage.createDdnsUpdater({
    hostname: "home.example.test",
    provider: "duckdns",
    apiKey: "test-token",
    updateInterval: 3_600_000,
  });
  updater.lastUpdateTime = new Date(Date.now() - 7_200_000);

  const originalFetch = globalThis.fetch;
  let resolveLookupStarted: (() => void) | undefined;
  let releaseLookup: (() => void) | undefined;
  const lookupStarted = new Promise<void>((resolve) => {
    resolveLookupStarted = resolve;
  });
  const lookupResponse = new Promise<Response>((resolve) => {
    releaseLookup = () => resolve(new Response(JSON.stringify({ ip: "198.51.100.21" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
  });
  let ipLookupRequests = 0;
  globalThis.fetch = async (input) => {
    if (String(input).includes("api.ipify.org")) {
      ipLookupRequests += 1;
      resolveLookupStarted?.();
      return lookupResponse;
    }
    return new Response("OK", { status: 200 });
  };

  try {
    const firstCheck = runDdnsSchedulerCheck(storage);
    await lookupStarted;
    assert.deepEqual(await runDdnsSchedulerCheck(storage), []);
    assert.equal(ipLookupRequests, 1);

    releaseLookup?.();
    const result = await firstCheck;
    assert.equal(result.length, 1);
    assert.equal(result[0].success, true);
  } finally {
    releaseLookup?.();
    globalThis.fetch = originalFetch;
  }
});
