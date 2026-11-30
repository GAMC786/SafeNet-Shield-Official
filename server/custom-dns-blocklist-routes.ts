import type { Express, Request, RequestHandler } from "express";
import type { Response } from "express";
import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import { customDnsBlocklists, type CustomDnsBlocklist } from "@shared/schema";
import { db } from "./db";
import { getRequestUserId, requireAuth } from "./auth";
import { CustomDnsBlocklistError, fetchCustomDnsBlocklist } from "./custom-dns-blocklists";

const MAX_CUSTOM_LISTS = 20;

export interface CustomDnsBlocklistStore {
  list(ownerId: string): Promise<CustomDnsBlocklist[]>;
  count(ownerId: string): Promise<number>;
  create(input: {
    ownerId: string;
    name: string;
    sourceUrl: string;
    domains: string[];
  }): Promise<CustomDnsBlocklist>;
  find(id: number, ownerId: string): Promise<CustomDnsBlocklist | null>;
  update(
    id: number,
    ownerId: string,
    update: Partial<Pick<CustomDnsBlocklist, "domains" | "isActive" | "updatedAt">>,
  ): Promise<CustomDnsBlocklist | null>;
  remove(id: number, ownerId: string): Promise<boolean>;
}

const databaseStore: CustomDnsBlocklistStore = {
  async list(ownerId) {
    return db.select().from(customDnsBlocklists)
      .where(eq(customDnsBlocklists.ownerId, ownerId))
      .orderBy(asc(customDnsBlocklists.name));
  },
  async count(ownerId) {
    const [result] = await db.select({ count: count() }).from(customDnsBlocklists)
      .where(eq(customDnsBlocklists.ownerId, ownerId));
    return result?.count ?? 0;
  },
  async create(input) {
    const [created] = await db.insert(customDnsBlocklists).values(input).returning();
    if (!created) throw new Error("Custom blocklist insert returned no row.");
    return created;
  },
  async find(id, ownerId) {
    const [list] = await db.select().from(customDnsBlocklists).where(and(
      eq(customDnsBlocklists.id, id),
      eq(customDnsBlocklists.ownerId, ownerId),
    ));
    return list ?? null;
  },
  async update(id, ownerId, update) {
    const [updated] = await db.update(customDnsBlocklists)
      .set(update)
      .where(and(
        eq(customDnsBlocklists.id, id),
        eq(customDnsBlocklists.ownerId, ownerId),
      ))
      .returning();
    return updated ?? null;
  },
  async remove(id, ownerId) {
    const [removed] = await db.delete(customDnsBlocklists)
      .where(and(
        eq(customDnsBlocklists.id, id),
        eq(customDnsBlocklists.ownerId, ownerId),
      ))
      .returning({ id: customDnsBlocklists.id });
    return Boolean(removed);
  },
};

function requestOwner(req: Request, res: Response): string | null {
  const ownerId = getRequestUserId(req);
  if (!ownerId) {
    res.status(401).json({ message: "Sign in is required to manage custom blocklists." });
    return null;
  }
  return ownerId;
}

function publicList(list: CustomDnsBlocklist) {
  return {
    id: list.id,
    name: list.name,
    sourceHost: new URL(list.sourceUrl).hostname,
    domainCount: list.domains.length,
    isActive: list.isActive,
    updatedAt: list.updatedAt.toISOString(),
  };
}

function parseListId(value: string) {
  return z.coerce.number().int().positive().safeParse(value);
}

function reportError(error: unknown, res: Response) {
  if (error instanceof CustomDnsBlocklistError) {
    return res.status(400).json({ message: error.message });
  }
  return res.status(503).json({ message: "The custom blocklist could not be saved." });
}

export function registerCustomDnsBlocklistRoutes(
  app: Express,
  options: {
    authGate?: RequestHandler;
    store?: CustomDnsBlocklistStore;
    fetchList?: typeof fetchCustomDnsBlocklist;
  } = {},
) {
  const authGate = options.authGate ?? requireAuth;
  const store = options.store ?? databaseStore;
  const fetchList = options.fetchList ?? fetchCustomDnsBlocklist;

  app.get("/api/custom-dns-blocklists", authGate, async (req, res) => {
    const ownerId = requestOwner(req, res);
    if (!ownerId) return;
    try {
      const lists = await store.list(ownerId);
      return res.json(lists.map(publicList));
    } catch {
      return res.status(503).json({ message: "Custom blocklists are unavailable." });
    }
  });

  app.post("/api/custom-dns-blocklists", authGate, async (req, res) => {
    const ownerId = requestOwner(req, res);
    if (!ownerId) return;
    const input = z.object({
      name: z.string().trim().min(1).max(100),
      sourceUrl: z.string().trim().url().max(2048),
    }).strict().safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Enter a list name and a public HTTPS blocklist URL." });
    try {
      const total = await store.count(ownerId);
      if (total >= MAX_CUSTOM_LISTS) {
        return res.status(409).json({ message: `You can add up to ${MAX_CUSTOM_LISTS} custom blocklists.` });
      }
      const domains = await fetchList(input.data.sourceUrl);
      const created = await store.create({
        ownerId,
        name: input.data.name,
        sourceUrl: input.data.sourceUrl,
        domains,
      });
      return res.status(201).json(publicList(created));
    } catch (error) {
      return reportError(error, res);
    }
  });

  app.patch("/api/custom-dns-blocklists/:id", authGate, async (req, res) => {
    const ownerId = requestOwner(req, res);
    if (!ownerId) return;
    const id = parseListId(req.params.id);
    const body = z.object({ isActive: z.boolean() }).strict().safeParse(req.body);
    if (!id.success || !body.success) return res.status(400).json({ message: "Choose a valid blocklist and enabled state." });
    try {
      const updated = await store.update(id.data, ownerId, { isActive: body.data.isActive });
      return updated ? res.json(publicList(updated)) : res.status(404).json({ message: "Custom blocklist not found." });
    } catch {
      return res.status(503).json({ message: "Custom blocklist could not be updated." });
    }
  });

  app.post("/api/custom-dns-blocklists/:id/refresh", authGate, async (req, res) => {
    const ownerId = requestOwner(req, res);
    if (!ownerId) return;
    const id = parseListId(req.params.id);
    if (!id.success) return res.status(400).json({ message: "Choose a valid custom blocklist." });
    try {
      const existing = await store.find(id.data, ownerId);
      if (!existing) return res.status(404).json({ message: "Custom blocklist not found." });
      const domains = await fetchList(existing.sourceUrl);
      const updated = await store.update(id.data, ownerId, { domains, updatedAt: new Date() });
      return updated ? res.json(publicList(updated)) : res.status(404).json({ message: "Custom blocklist not found." });
    } catch (error) {
      return reportError(error, res);
    }
  });

  app.delete("/api/custom-dns-blocklists/:id", authGate, async (req, res) => {
    const ownerId = requestOwner(req, res);
    if (!ownerId) return;
    const id = parseListId(req.params.id);
    if (!id.success) return res.status(400).json({ message: "Choose a valid custom blocklist." });
    try {
      const removed = await store.remove(id.data, ownerId);
      return removed ? res.status(204).send() : res.status(404).json({ message: "Custom blocklist not found." });
    } catch {
      return res.status(503).json({ message: "Custom blocklist could not be deleted." });
    }
  });
}

export async function getCustomDnsBlocklistsForFirewall(
  ownerId: string,
  store: CustomDnsBlocklistStore = databaseStore,
) {
  if (!ownerId) return [];
  const lists = await store.list(ownerId);
  return lists.filter((list) => list.isActive).flatMap((list) => list.domains.map((domain, index) => ({
    id: -(list.id * 10_000 + index + 1),
    type: "domain" as const,
    content: domain,
    category: `custom-list:${list.id}`,
    action: "block" as const,
    isActive: true,
  })));
}
