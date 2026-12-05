import type { FamilyDnsCredential } from "@shared/schema";

export type FamilyDnsProvider = Extract<FamilyDnsCredential["provider"], "adguard" | "cleanbrowsing">;
type Rule = { domain: string; action: "allow" | "block" };
export type AdGuardFilterList = {
  filterId: string;
  name: string;
  description: string;
  rulesCount: number | null;
  enabled: boolean;
};
export type AdGuardDnsServer = {
  id: string;
  name: string;
};
export type ProviderBlocklist = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  rulesCount: number | null;
};

const cleanBrowsingCategories = [
  ["category_adult", "Adult content"], ["category_adultmixed", "Mixed adult content"],
  ["category_advertising_tracking", "Advertising and tracking"], ["category_torrents", "Torrent trackers"],
  ["category_p2p_file_sharing", "Peer-to-peer file sharing"], ["category_proxy_vpn", "VPN and proxy services"],
  ["category_gaming", "Gaming"], ["category_gambling", "Gambling"], ["category_dating", "Dating"],
  ["category_social_network", "Social networks"], ["category_search_engine", "Search engines"],
  ["category_online_radio", "Online radio and podcasts"], ["category_weapons", "Weapons"],
  ["category_malicious_blacklisted", "Malware and phishing"], ["category_video_streaming", "Video streaming"],
  ["category_drugs", "Drugs"], ["category_alcohol", "Alcohol"], ["category_lingerie", "Lingerie"],
  ["category_hate_speech", "Hate speech"], ["category_academic_fraud", "Academic fraud"],
] as const;

export class FamilyDnsApiError extends Error {
  constructor(readonly rejected: boolean, readonly status: number | null = null) {
    super("Family DNS provider request failed.");
  }
}

export async function listAdGuardDnsServers(token: string): Promise<AdGuardDnsServer[]> {
  let servers: Array<{ id?: string; name?: string }>;
  try {
    servers = await adGuardRequest<Array<{ id?: string; name?: string }>>(token, "/oapi/v1/dns_servers");
  } catch (error) {
    const transient = error instanceof FamilyDnsApiError &&
      !error.rejected &&
      (error.status === null || error.status >= 500);
    if (!transient) throw error;
    await new Promise((resolve) => setTimeout(resolve, 250));
    servers = await adGuardRequest<Array<{ id?: string; name?: string }>>(token, "/oapi/v1/dns_servers");
  }
  if (!Array.isArray(servers)) throw new FamilyDnsApiError(false);
  return servers
    .filter((server) => typeof server.id === "string" && typeof server.name === "string")
    .map((server) => ({ id: server.id!, name: server.name! }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function adGuardHeaders(token: string) {
  return { Authorization: `ApiKey ${token}`, Accept: "application/json" };
}

async function adGuardRequest<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`https://api.adguard-dns.io${path}`, {
      ...init,
      headers: { ...adGuardHeaders(token), ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new FamilyDnsApiError(false);
  }
  if (!response.ok) throw new FamilyDnsApiError([400, 401, 403, 404].includes(response.status), response.status);
  if (response.status === 204) return undefined as T;
  try { return await response.json() as T; } catch { throw new FamilyDnsApiError(false, response.status); }
}

function cleanBrowsingUrl(token: string, action: string, profileId: string, params: Record<string, string> = {}) {
  const url = new URL("https://my.cleanbrowsing.org/api");
  url.searchParams.set("apikey", token);
  url.searchParams.set("action", action);
  if (action !== "profiles/list") url.searchParams.set("profile_name", profileId);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

async function cleanBrowsingRequest(token: string, action: string, profileId: string, params: Record<string, string> = {}) {
  let response: Response;
  try {
    response = await fetch(cleanBrowsingUrl(token, action, profileId, params), { signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new FamilyDnsApiError(false);
  }
  if (response.status === 401 || response.status === 403) throw new FamilyDnsApiError(true, response.status);
  let body: any;
  try {
    body = await response.json();
  } catch {
    throw new FamilyDnsApiError(false);
  }
  if (!response.ok || body?.status !== "success") {
    throw new FamilyDnsApiError(
      response.status === 401 || response.status === 403 || /api key|unauthorized/i.test(String(body?.reason ?? "")),
      response.status,
    );
  }
  return body;
}

export async function getCleanBrowsingCategories(token: string, profileId: string): Promise<ProviderBlocklist[]> {
  const body = await cleanBrowsingRequest(token, "categories/list", profileId);
  const categoryPayload = body.categories ?? body.blocklist ?? body.blocked_categories ?? [];
  const configured = Array.isArray(categoryPayload)
    ? categoryPayload
    : typeof categoryPayload === "object" && categoryPayload !== null
      ? (categoryPayload as Record<string, unknown>)[profileId] ?? []
      : [];
  if (!Array.isArray(configured)) throw new FamilyDnsApiError(false);
  const enabledIds = new Set(configured.map((item: unknown) =>
    typeof item === "string" ? item : (item as { category_name?: string; id?: string })?.category_name ?? (item as { id?: string })?.id,
  ));
  return cleanBrowsingCategories.map(([id, name]) => ({
    id,
    name,
    description: "",
    enabled: enabledIds.has(id),
    rulesCount: null,
  }));
}

export async function setCleanBrowsingCategory(
  token: string,
  profileId: string,
  categoryId: string,
  enabled: boolean,
) {
  if (!cleanBrowsingCategories.some(([id]) => id === categoryId)) throw new FamilyDnsApiError(true);
  await cleanBrowsingRequest(token, enabled ? "category/block" : "category/allow", profileId, { category_name: categoryId });
  return getCleanBrowsingCategories(token, profileId);
}

export async function verifyFamilyDnsAccount(provider: FamilyDnsProvider, token: string, profileId: string) {
  if (provider === "cleanbrowsing") {
    const body = await cleanBrowsingRequest(token, "profiles/list", profileId);
    if (!Array.isArray(body.profiles) || !body.profiles.includes(profileId)) throw new FamilyDnsApiError(true);
  } else {
    const settings = await adGuardRequest<any>(token, `/oapi/v1/dns_servers/${encodeURIComponent(profileId)}/settings`);
    if (!settings || typeof settings !== "object" || !settings.user_rules_settings) throw new FamilyDnsApiError(true);
  }
}

async function syncCleanBrowsing(token: string, profileId: string, desired: Rule[], previous: string[]) {
  const [allowBody, blockBody] = await Promise.all([
    cleanBrowsingRequest(token, "whitelist/list", profileId),
    cleanBrowsingRequest(token, "blocklist/list", profileId),
  ]);
  const currentAllow = Array.isArray(allowBody.whitelist?.[profileId]) ? allowBody.whitelist[profileId] as string[] : [];
  const currentBlock = Array.isArray(blockBody.blocklist?.[profileId]) ? blockBody.blocklist[profileId] as string[] : [];
  const desiredKeys = new Set(desired.map((rule) => `${rule.action}:${rule.domain}`));
  const nextOwned = new Set<string>();

  for (const old of previous) {
    const split = old.indexOf(":");
    const action = old.slice(0, split);
    const domain = old.slice(split + 1);
    if (desiredKeys.has(old)) {
      nextOwned.add(old);
    } else {
      const exists = action === "allow" ? currentAllow.includes(domain) : currentBlock.includes(domain);
      if (exists) await cleanBrowsingRequest(token, `${action === "allow" ? "whitelist" : "blocklist"}/delete`, profileId, { domain_name: domain });
    }
  }
  for (const rule of desired) {
    const key = `${rule.action}:${rule.domain}`;
    const exists = rule.action === "allow" ? currentAllow.includes(rule.domain) : currentBlock.includes(rule.domain);
    if (!exists) {
      await cleanBrowsingRequest(token, `${rule.action === "allow" ? "whitelist" : "blocklist"}/add`, profileId, { domain_name: rule.domain });
      nextOwned.add(key);
    } else if (previous.includes(key)) {
      nextOwned.add(key);
    }
  }
  return Array.from(nextOwned);
}

async function syncAdGuard(token: string, serverId: string, desired: Rule[], previous: string[]) {
  const current = await adGuardRequest<any>(token, `/oapi/v1/dns_servers/${encodeURIComponent(serverId)}/settings`);
  const userRules = current.user_rules_settings;
  if (!userRules || !Array.isArray(userRules.rules)) throw new FamilyDnsApiError(false);
  const toFilterRule = (rule: Rule) => rule.action === "allow" ? `@@||${rule.domain}^` : `||${rule.domain}^`;
  const oldOwned = new Set(previous);
  const desiredRules = desired.map(toFilterRule);
  const keptManual = (userRules.rules as string[]).filter((rule: string) => !oldOwned.has(rule));
  const ownedRules = desiredRules.filter((rule) => !keptManual.includes(rule));
  const merged = Array.from(new Set([...keptManual, ...desiredRules]));
  if (JSON.stringify(merged) !== JSON.stringify(userRules.rules)) {
    await adGuardRequest(token, `/oapi/v1/dns_servers/${encodeURIComponent(serverId)}/settings`, {
      method: "PUT",
      body: JSON.stringify({ user_rules_settings: { enabled: Boolean(userRules.enabled || merged.length), rules: merged } }),
    });
  }
  return ownedRules;
}

export async function getAdGuardFilterLists(token: string, serverId: string): Promise<AdGuardFilterList[]> {
  const [available, settings] = await Promise.all([
    adGuardRequest<{ items?: Array<{
      filter_id?: string;
      name?: string;
      description?: string;
      rules_count?: number;
      type?: string;
    }> }>(token, "/oapi/v2/filter_lists"),
    adGuardRequest<any>(token, `/oapi/v1/dns_servers/${encodeURIComponent(serverId)}/settings`),
  ]);
  const configured = Array.isArray(settings?.filter_lists_settings?.filter_list)
    ? settings.filter_lists_settings.filter_list as Array<{ filter_id?: string; enabled?: boolean }>
    : [];
  const enabledById = new Map(configured.map((item) => [item.filter_id, item.enabled === true]));
  return (Array.isArray(available.items) ? available.items : [])
    .filter((item) => item.type === "INTERNAL" && typeof item.filter_id === "string" && typeof item.name === "string")
    .map((item) => ({
      filterId: item.filter_id!,
      name: item.name!,
      description: typeof item.description === "string" ? item.description : "",
      rulesCount: Number.isFinite(item.rules_count) ? item.rules_count! : null,
      enabled: enabledById.get(item.filter_id!) ?? false,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function setAdGuardFilterList(
  token: string,
  serverId: string,
  filterId: string,
  enabled: boolean,
) {
  const available = await adGuardRequest<{ items?: Array<{ filter_id?: string; type?: string }> }>(
    token,
    "/oapi/v2/filter_lists",
  );
  const isBuiltIn = Array.isArray(available.items)
    && available.items.some((item) => item.filter_id === filterId && item.type === "INTERNAL");
  if (!isBuiltIn) throw new FamilyDnsApiError(true);

  const path = `/oapi/v1/dns_servers/${encodeURIComponent(serverId)}/settings`;
  const current = await adGuardRequest<any>(token, path);
  const filterSettings = current?.filter_lists_settings;
  if (!filterSettings || !Array.isArray(filterSettings.filter_list)) throw new FamilyDnsApiError(false);
  const list = filterSettings.filter_list as Array<{ filter_id: string; enabled: boolean }>;
  const found = list.some((item) => item.filter_id === filterId);
  const filterList = found
    ? list.map((item) => item.filter_id === filterId ? { ...item, enabled } : item)
    : [...list, { filter_id: filterId, enabled }];
  await adGuardRequest(token, path, {
    method: "PUT",
    body: JSON.stringify({
      filter_lists_settings: {
        enabled: Boolean(filterSettings.enabled || enabled),
        filter_list: filterList,
      },
    }),
  });
  return getAdGuardFilterLists(token, serverId);
}

async function nextDnsRequest<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`https://api.nextdns.io${path}`, {
      ...init,
      headers: { "X-Api-Key": token, ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new FamilyDnsApiError(false);
  }
  const body = await response.json().catch(() => null) as { data?: T; errors?: Array<{ code?: string }> } | null;
  if (!response.ok || body?.errors?.length) throw new FamilyDnsApiError([400, 401, 403].includes(response.status), response.status);
  return body?.data as T;
}

export async function getNextDnsBlocklists(token: string, profileId: string): Promise<ProviderBlocklist[]> {
  const [catalog, configured] = await Promise.all([
    nextDnsRequest<Array<{ id?: string; name?: string | null; description?: string; entries?: number }>>(token, "/privacy/blocklists"),
    nextDnsRequest<Array<{ id?: string }>>(token, `/profiles/${encodeURIComponent(profileId)}/privacy/blocklists`),
  ]);
  if (!Array.isArray(catalog) || !Array.isArray(configured)) throw new FamilyDnsApiError(false);
  const enabled = new Set(configured.map((item) => item.id).filter((id): id is string => Boolean(id)));
  return catalog.flatMap((item) => typeof item.id === "string" ? [{
    id: item.id,
    name: item.name || item.id,
    description: item.description ?? "",
    enabled: enabled.has(item.id),
    rulesCount: Number.isFinite(item.entries) ? item.entries! : null,
  }] : []).sort((a, b) => a.name.localeCompare(b.name));
}

export async function setNextDnsBlocklist(token: string, profileId: string, listId: string, enabled: boolean) {
  const [catalog, current] = await Promise.all([
    nextDnsRequest<Array<{ id?: string }>>(token, "/privacy/blocklists"),
    nextDnsRequest<Array<{ id?: string }>>(token, `/profiles/${encodeURIComponent(profileId)}/privacy/blocklists`),
  ]);
  if (!Array.isArray(catalog) || !catalog.some((item) => item.id === listId) || !Array.isArray(current)) {
    throw new FamilyDnsApiError(true);
  }
  const active = current.some((item) => item.id === listId);
  if (active !== enabled) {
    const path = `/profiles/${encodeURIComponent(profileId)}/privacy/blocklists`;
    if (enabled) {
      await nextDnsRequest(token, path, { method: "POST", body: JSON.stringify({ id: listId }) });
    } else {
      await nextDnsRequest(token, `${path}/${encodeURIComponent(listId)}`, { method: "DELETE" });
    }
  }
  return getNextDnsBlocklists(token, profileId);
}

export async function syncFamilyDnsRules(
  provider: FamilyDnsProvider,
  token: string,
  profileId: string,
  desired: Rule[],
  previouslyOwned: string[],
) {
  return provider === "cleanbrowsing"
    ? syncCleanBrowsing(token, profileId, desired, previouslyOwned)
    : syncAdGuard(token, profileId, desired, previouslyOwned);
}
