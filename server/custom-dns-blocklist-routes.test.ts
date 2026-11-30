import assert from "node:assert/strict";
import { createServer } from "node:http";
import express, { type RequestHandler } from "express";
import test from "node:test";
import type { CustomDnsBlocklist } from "@shared/schema";
import {
  getCustomDnsBlocklistsForFirewall,
  registerCustomDnsBlocklistRoutes,
  type CustomDnsBlocklistStore,
} from "./custom-dns-blocklist-routes";

function createMemoryStore() {
  const lists = new Map<number, CustomDnsBlocklist>();
  let nextId = 1;
  const store: CustomDnsBlocklistStore = {
    async list(ownerId) {
      return [...lists.values()].filter((list) => list.ownerId === ownerId);
    },
    async count(ownerId) {
      return [...lists.values()].filter((list) => list.ownerId === ownerId).length;
    },
    async create(input) {
      const now = new Date();
      const list: CustomDnsBlocklist = {
        id: nextId++,
        ...input,
        isActive: true,
        updatedAt: now,
        createdAt: now,
      };
      lists.set(list.id, list);
      return list;
    },
    async find(id, ownerId) {
      const list = lists.get(id);
      return list?.ownerId === ownerId ? list : null;
    },
    async update(id, ownerId, changes) {
      const list = lists.get(id);
      if (!list || list.ownerId !== ownerId) return null;
      const updated = { ...list, ...changes };
      lists.set(id, updated);
      return updated;
    },
    async remove(id, ownerId) {
      const list = lists.get(id);
      return list?.ownerId === ownerId ? lists.delete(id) : false;
    },
  };
  return store;
}

function testAuthGate(): RequestHandler {
  return (req, res, next) => {
    const ownerId = req.get("x-test-user");
    if (!ownerId) return res.status(401).json({ message: "Sign in is required." });
    (req as typeof req & { canonicalUserId?: string }).canonicalUserId = ownerId;
    return next();
  };
}

async function withTestServer(
  run: (baseUrl: string) => Promise<void>,
  store = createMemoryStore(),
) {
  const app = express();
  app.use(express.json());
  registerCustomDnsBlocklistRoutes(app, {
    authGate: testAuthGate(),
    store,
    fetchList: async () => ["ads.example", "tracker.example"],
  });
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.listen(0, "127.0.0.1", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
  return store;
}

test("custom blocklist reads and writes require authentication", async () => {
  await withTestServer(async (baseUrl) => {
    const requests: Array<[string, RequestInit?]> = [
      ["/api/custom-dns-blocklists"],
      ["/api/custom-dns-blocklists", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Test list", sourceUrl: "https://lists.example/list.txt" }),
      }],
      ["/api/custom-dns-blocklists/1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isActive: false }),
      }],
      ["/api/custom-dns-blocklists/1/refresh", { method: "POST" }],
      ["/api/custom-dns-blocklists/1", { method: "DELETE" }],
    ];
    for (const [path, init] of requests) {
      const response = await fetch(`${baseUrl}${path}`, init);
      assert.equal(response.status, 401, `${init?.method ?? "GET"} ${path}`);
    }
  });
});

test("custom blocklists and firewall rules are isolated to their owner", async () => {
  await withTestServer(async (baseUrl) => {
    const addResponse = await fetch(`${baseUrl}/api/custom-dns-blocklists`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-one" },
      body: JSON.stringify({ name: "My blocklist", sourceUrl: "https://lists.example/list.txt" }),
    });
    assert.equal(addResponse.status, 201);
    const created = await addResponse.json() as { id: number; domainCount: number };
    assert.equal(created.domainCount, 2);

    const ownerResponse = await fetch(`${baseUrl}/api/custom-dns-blocklists`, {
      headers: { "x-test-user": "user-one" },
    });
    const otherResponse = await fetch(`${baseUrl}/api/custom-dns-blocklists`, {
      headers: { "x-test-user": "user-two" },
    });
    assert.equal((await ownerResponse.json() as unknown[]).length, 1);
    assert.equal((await otherResponse.json() as unknown[]).length, 0);

    const otherUserUpdate = await fetch(`${baseUrl}/api/custom-dns-blocklists/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-test-user": "user-two" },
      body: JSON.stringify({ isActive: false }),
    });
    const otherUserDelete = await fetch(`${baseUrl}/api/custom-dns-blocklists/${created.id}`, {
      method: "DELETE",
      headers: { "x-test-user": "user-two" },
    });
    const otherUserRefresh = await fetch(`${baseUrl}/api/custom-dns-blocklists/${created.id}/refresh`, {
      method: "POST",
      headers: { "x-test-user": "user-two" },
    });
    assert.equal(otherUserUpdate.status, 404);
    assert.equal(otherUserDelete.status, 404);
    assert.equal(otherUserRefresh.status, 404);
  });

  const store = createMemoryStore();
  const created = await store.create({
    ownerId: "user-one",
    name: "My blocklist",
    sourceUrl: "https://lists.example/list.txt",
    domains: ["ads.example"],
  });
  assert.deepEqual(
    (await getCustomDnsBlocklistsForFirewall("user-one", store)).map((rule) => rule.content),
    ["ads.example"],
  );
  assert.deepEqual(await getCustomDnsBlocklistsForFirewall("user-two", store), []);
  assert.ok(created.id > 0);
});
