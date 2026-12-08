import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, before } from "node:test";
import { chromium } from "playwright";

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageVersion = JSON.parse(
  readFileSync(path.join(rootDirectory, "package.json"), "utf8"),
).version;
const port = Number(process.env.UI_TEST_PORT || 4173);
const baseUrl = process.env.UI_TEST_BASE_URL || `http://127.0.0.1:${port}`;
const viewports = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "narrow", width: 390, height: 844 },
];

let browser;
let viteProcess;

async function waitForServer(url) {
  const deadline = Date.now() + 30000;
  let lastError;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Vite did not start at ${url}: ${lastError?.message || "timed out"}`);
}

async function startVite() {
  if (process.env.UI_TEST_BASE_URL) return;

  const viteBin = path.join(rootDirectory, "node_modules", "vite", "bin", "vite.js");
  await readFile(viteBin);
  viteProcess = spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--port", String(port)],
    {
      cwd: rootDirectory,
      env: {
        ...process.env,
        NODE_ENV: "test",
        VITE_SPEEDTEST_DOWNLOAD_SECONDS: process.env.VITE_SPEEDTEST_DOWNLOAD_SECONDS || "0.2",
        VITE_SPEEDTEST_UPLOAD_SECONDS: process.env.VITE_SPEEDTEST_UPLOAD_SECONDS || "0.2",
        VITE_SPEEDTEST_PING_COUNT: process.env.VITE_SPEEDTEST_PING_COUNT || "2",
        VITE_SPEEDTEST_UPLOAD_BYTES: process.env.VITE_SPEEDTEST_UPLOAD_BYTES || "32000",
        VITE_SPEEDTEST_REQUEST_TIMEOUT_MS: process.env.VITE_SPEEDTEST_REQUEST_TIMEOUT_MS || "500",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";
  viteProcess.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  viteProcess.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  viteProcess.on("exit", (code, signal) => {
    if (code !== 0 && code !== null) {
      output += `\nVite exited with code ${code}${signal ? ` (${signal})` : ""}.`;
    }
  });

  try {
    await waitForServer(baseUrl);
  } catch (error) {
    throw new Error(`${error.message}\n${output}`);
  }
}

function mockApi(
  page,
  {
    ddnsUpdateResponses = [],
    threatFeedUpdateResponses = [],
    cloudflareProbeDelayMs = 0,
    cloudflareProbeFailures = 0,
    settingsDelayMs = 0,
    settingsUpdateFailures = 0,
    dnsDelayMs = 0,
    singleDnsResolver = false,
    blocklistUpdateDelayMs = 0,
    firewallRuleUpdateDelayMs = 0,
  } = {},
) {
  let settings = {
    id: 1,
    aiShieldEnabled: true,
    alwaysOnEnabled: false,
    deviceAdminEnabled: false,
    firewallEnabled: false,
    preventDnsOverrides: true,
    theme: "red-gray-blue",
  };
  let dnsServers = [
    {
      id: 1,
      name: "SafeNet Default",
      type: "doh",
      primaryAddress: "https://dns.google/dns-query",
      secondaryAddress: "https://cloudflare-dns.com/dns-query",
      isActive: true,
      isCustom: false,
    },
    {
      id: 2,
      name: "Backup Resolver",
      type: "plain",
      primaryAddress: "94.140.14.14",
      secondaryAddress: "94.140.15.15",
      isActive: false,
      isCustom: true,
    },
  ];
  if (singleDnsResolver) {
    dnsServers = [dnsServers[0]];
  }
  let antivirusSettings = {
    id: 1,
    isEnabled: true,
    realTimeProtection: true,
    malwareDomainBlocking: true,
    phishingProtection: true,
    downloadScanning: true,
    threatSensitivity: "medium",
    autoQuarantine: true,
    lastScanTime: null,
    lastUpdateTime: null,
  };
  const threatFeeds = [
    {
      id: 1,
      name: "SafeNet Malware Feed",
      url: "https://feeds.example.com/malware",
      type: "malware",
      isEnabled: true,
      lastSync: null,
      entriesCount: 128,
    },
    {
      id: 2,
      name: "SafeNet Phishing Feed",
      url: "https://feeds.example.com/phishing",
      type: "phishing",
      isEnabled: true,
      lastSync: null,
      entriesCount: 64,
    },
  ];
  const antivirusEvents = [];
  const antivirusStats = {
    totalThreats: 0,
    blockedToday: 0,
    activeFeeds: 2,
  };
  const blocklists = [
    {
      id: 1,
      type: "domain",
      content: "ads.example.com",
      category: "custom",
      action: "block",
      isActive: true,
    },
    {
      id: 2,
      type: "keyword",
      content: "gambling",
      category: "custom",
      action: "block",
      isActive: true,
    },
  ];
  const firewallRules = [
    {
      id: 1,
      name: "Block external DNS",
      sourceInterface: "lan",
      sourceAddress: "Any",
      destinationInterface: "wan",
      destinationAddress: "Any",
      service: "dns",
      action: "deny",
      isEnabled: true,
      priority: 100,
      createdAt: null,
    },
  ];
  let ddnsUpdateAttempt = 0;
  let threatFeedUpdateAttempt = 0;
  const updaters = [
    {
      id: 1,
      hostname: "home.example.com",
      provider: "duckdns",
      lastIpAddress: null,
      lastUpdateTime: null,
      isEnabled: true,
      updateInterval: 3600,
    },
    {
      id: 2,
      hostname: "backup.example.com",
      provider: "noip",
      lastIpAddress: null,
      lastUpdateTime: null,
      isEnabled: false,
      updateInterval: 3600,
    },
  ];

  return Promise.all([
    page.route("https://speed.cloudflare.com/turn-creds", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          username: "test-user",
          credential: "test-password",
          server: "turn.speed.cloudflare.com:50000",
        }),
      });
    }),
    page.route("https://speed.cloudflare.com/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/turn-creds") {
        await route.fallback();
        return;
      }
      if (cloudflareProbeDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, cloudflareProbeDelayMs));
      }
      if (url.pathname === "/__down") {
        if (cloudflareProbeFailures > 0) {
          cloudflareProbeFailures -= 1;
          await route.fulfill({
            status: 503,
            contentType: "text/plain",
            body: "Cloudflare probe unavailable",
          });
          return;
        }
        const requestedBytes = Number(url.searchParams.get("bytes") || 0);
        await route.fulfill({
          status: 200,
          contentType: "application/octet-stream",
          body: Buffer.alloc(Math.min(Math.max(requestedBytes, 1), 1_000_000)),
        });
        return;
      }
      if (url.pathname === "/__up") {
        await route.fulfill({ status: 200, contentType: "text/plain", body: "" });
        return;
      }
      await route.fulfill({ status: 204, body: "" });
    }),
    page.route("**/api/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      let response;

      if (url.pathname === "/api/auth/config" && method === "GET") {
        response = {
          googleClientId: "safenet-test-google-client",
        };
      } else if (url.pathname === "/api/settings" && method === "GET") {
        if (settingsDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, settingsDelayMs));
        }
        response = settings;
      } else if (url.pathname === "/api/settings" && method === "PUT") {
        if (settingsUpdateFailures > 0) {
          settingsUpdateFailures -= 1;
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ message: "Settings update test failure" }),
          });
          return;
        }
        settings = { ...settings, ...JSON.parse(request.postData() || "{}") };
        response = settings;
      } else if (url.pathname === "/api/dns" && method === "GET") {
        if (dnsDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, dnsDelayMs));
        }
        response = dnsServers;
      } else if (url.pathname === "/api/dns" && method === "POST") {
        const input = JSON.parse(request.postData() || "{}");
        const server = {
          ...input,
          id: Math.max(...dnsServers.map((candidate) => candidate.id), 0) + 1,
          isActive: Boolean(input.isActive),
          isCustom: input.isCustom ?? true,
        };
        if (server.isActive) {
          dnsServers = dnsServers.map((candidate) => ({ ...candidate, isActive: false }));
        }
        dnsServers = [...dnsServers, server];
        response = server;
      } else if (url.pathname.startsWith("/api/dns/") && method === "PUT") {
        const id = Number(url.pathname.split("/").at(-1));
        const update = JSON.parse(request.postData() || "{}");
        dnsServers = dnsServers.map((server) => server.id === id ? { ...server, ...update } : server);
        response = dnsServers.find((server) => server.id === id);
      } else if (url.pathname.startsWith("/api/dns/") && method === "DELETE") {
        const id = Number(url.pathname.split("/").at(-1));
        dnsServers = dnsServers.filter((server) => server.id !== id);
        await route.fulfill({ status: 204, body: "" });
        return;
      } else if (url.pathname.startsWith("/api/dns/") && url.pathname.endsWith("/activate") && method === "POST") {
        const id = Number(url.pathname.split("/").at(-2));
        dnsServers = dnsServers.map((server) => ({ ...server, isActive: server.id === id }));
        response = dnsServers.find((server) => server.id === id);
      } else if (url.pathname === "/api/antivirus/clamav/status" && method === "GET") {
        response = {
          configured: true,
          reachable: true,
          verified: true,
          message: "ClamAV mock verification is available",
          checkedAt: "2026-01-01T00:00:00.000Z",
          lastVerifiedAt: "2026-01-01T00:00:00.000Z",
          lastVerificationMessage: "Mock clean-file and threat-signature checks passed",
          lastVerifiedEngineVersion: "mock",
          engineVersion: "mock",
        };
      } else if (url.pathname === "/api/antivirus/settings" && method === "GET") {
        response = antivirusSettings;
      } else if (url.pathname === "/api/antivirus/settings" && method === "PUT") {
        const update = JSON.parse(request.postData() || "{}");
        if (update.malwareDomainBlocking === false) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ message: "Antivirus settings are temporarily unavailable" }),
          });
          return;
        }
        antivirusSettings = { ...antivirusSettings, ...update };
        response = antivirusSettings;
      } else if (url.pathname === "/api/antivirus/feeds" && method === "GET") {
        response = threatFeeds;
      } else if (url.pathname.startsWith("/api/antivirus/feeds/") && method === "PATCH") {
        const configuredResponse = threatFeedUpdateResponses[threatFeedUpdateAttempt];
        threatFeedUpdateAttempt += 1;
        if (configuredResponse) {
          if (configuredResponse.delayMs) {
            await new Promise((resolve) => setTimeout(resolve, configuredResponse.delayMs));
          }
          if (configuredResponse.feedState) {
            const id = Number(url.pathname.split("/").at(-1));
            const feed = threatFeeds.find((candidate) => candidate.id === id);
            if (feed) Object.assign(feed, configuredResponse.feedState);
          }
          await route.fulfill({
            status: configuredResponse.status,
            contentType: "application/json",
            body: configuredResponse.rawBody ?? JSON.stringify(configuredResponse.body),
          });
          return;
        }
        const id = Number(url.pathname.split("/").at(-1));
        const feed = threatFeeds.find((candidate) => candidate.id === id);
        if (feed) {
          Object.assign(feed, JSON.parse(request.postData() || "{}"));
        }
        response = feed;
      } else if (url.pathname === "/api/antivirus/events" && method === "GET") {
        response = antivirusEvents;
      } else if (url.pathname === "/api/antivirus/stats" && method === "GET") {
        response = antivirusStats;
      } else if (url.pathname === "/api/blocklists" && method === "GET") {
        response = blocklists;
      } else if (url.pathname.startsWith("/api/blocklists/") && method === "PATCH") {
        if (blocklistUpdateDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, blocklistUpdateDelayMs));
        }
        const id = Number(url.pathname.split("/").at(-1));
        const blocklist = blocklists.find((candidate) => candidate.id === id);
        if (blocklist) {
          Object.assign(blocklist, JSON.parse(request.postData() || "{}"));
        }
        response = blocklist;
      } else if (url.pathname === "/api/firewall/rules" && method === "GET") {
        response = firewallRules;
      } else if (url.pathname.startsWith("/api/firewall/rules/") && method === "PATCH") {
        if (firewallRuleUpdateDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, firewallRuleUpdateDelayMs));
        }
        const id = Number(url.pathname.split("/").at(-1));
        const rule = firewallRules.find((candidate) => candidate.id === id);
        if (rule) {
          Object.assign(rule, JSON.parse(request.postData() || "{}"));
        }
        response = rule;
      } else if (url.pathname === "/api/ddns" && method === "GET") {
        response = updaters;
      } else if (url.pathname.startsWith("/api/ddns/") && url.pathname.endsWith("/test") && method === "POST") {
        response = {
          success: true,
          message: "Manual update succeeded for home.example.com. Credentials and provider URL configuration are valid.",
        };
      } else if (url.pathname === "/api/speedtest/turn-creds" && method === "GET") {
        response = {
          username: "test-user",
          credential: "test-password",
          server: "turn.speed.cloudflare.com:50000",
        };
      } else if (url.pathname === "/api/ddns/update-all" && method === "POST") {
        const configuredResponse = ddnsUpdateResponses[ddnsUpdateAttempt] || { status: 200, body: {} };
        ddnsUpdateAttempt += 1;
        await route.fulfill({
          status: configuredResponse.status,
          contentType: "application/json",
          body: JSON.stringify(configuredResponse.body),
        });
        return;
      } else if (url.pathname.startsWith("/api/ddns/") && method === "PATCH") {
        const updater = updaters.find((candidate) => String(candidate.id) === url.pathname.split("/").pop());
        if (updater) {
          Object.assign(updater, JSON.parse(request.postData() || "{}"));
        }
        response = updater;
      } else {
        response = {};
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(response),
      });
    }),
    page.route("https://api.ipify.org/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ip: "198.51.100.24" }),
      }),
    ),
    page.route("https://ipapi.co/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ip: "198.51.100.24", org: "SafeNet Test ISP", city: "Test City", country_name: "Testland" }),
      }),
    ),
    page.route("https://ipinfo.io/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ip: "198.51.100.24", org: "SafeNet Test ISP", city: "Test City", country: "Testland" }),
      }),
    ),
    page.route("https://ipwho.is/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ip: "198.51.100.24", connection: { org: "SafeNet Test ISP" }, city: "Test City", country: "Testland" }),
      }),
    ),
    page.route("https://fonts.googleapis.com/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/css",
        body: "",
      }),
    ),
    page.route("https://fonts.gstatic.com/**", (route) =>
      route.fulfill({ status: 204, body: "" }),
    ),
    page.route("https://v3.2advanced.com/**", (route) =>
      route.fulfill({ status: 204, body: "" }),
    ),
  ]);
}

test("appearance switches select their matching soundtrack", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page);
  await page.goto(`${baseUrl}/settings`);
  await page.getByRole("heading", { name: "System Settings" }).waitFor();

  const soundtrackAudio = page.locator("#safenet-soundtrack-audio");
  const darkModeSwitch = page.getByRole("switch", { name: "Cyberpunk Dark Mode" });
  const lightModeSwitch = page.getByRole("switch", { name: "Wonderland Light Mode" });
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  assert.match(
    await soundtrackAudio.getAttribute("src"),
    /^https:\/\/v3\.2advanced\.com\/V3ExpansionsReboot\/assets\/mainsoundtrack-/,
    "Cyberpunk Dark Mode should use the existing SafeNet soundtrack",
  );

  await lightModeSwitch.click();
  await page.waitForFunction(() =>
    document.querySelector("#safenet-soundtrack-audio")?.getAttribute("src") ===
      "/audio/wonderland-light-mode.wav" &&
    document.documentElement.classList.contains("light"),
  );
  assert.equal(await darkModeSwitch.getAttribute("data-state"), "unchecked");
  assert.equal(await lightModeSwitch.getAttribute("data-state"), "checked");

  await darkModeSwitch.click();
  await page.waitForFunction(() =>
    document.querySelector("#safenet-soundtrack-audio")?.getAttribute("src")?.startsWith(
      "https://v3.2advanced.com/V3ExpansionsReboot/assets/mainsoundtrack-",
    ) &&
    document.documentElement.classList.contains("dark"),
  );
  await page.close();
});

test("Settings show the current version without firewall controls", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page, { settingsDelayMs: 12_000 });
  await page.goto(`${baseUrl}/settings`);
  await page.getByRole("heading", { name: "System Settings" }).waitFor();
  const darkModeSwitch = page.getByRole("switch", { name: "Cyberpunk Dark Mode" });
  const lightModeSwitch = page.getByRole("switch", { name: "Wonderland Light Mode" });
  await darkModeSwitch.waitFor();
  await lightModeSwitch.waitFor();
  assert.equal(await darkModeSwitch.getAttribute("data-state"), "checked");
  assert.equal(await lightModeSwitch.getAttribute("data-state"), "unchecked");
  assert.equal(await page.getByRole("group", { name: "Appearance modes" }).count(), 1);
  assert.equal(await page.getByRole("heading", { name: "Color Palette" }).count(), 0);
  assert.equal(await page.getByTestId("color-mode-red").count(), 0);
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  const bottomNavigation = page.getByTestId("bottom-navigation");
  const settingsBrandFooter = page.getByTestId("settings-brand-footer");
  const getBottomNavigationBackground = () =>
    bottomNavigation.evaluate((element) => getComputedStyle(element).backgroundColor);
  const getSettingsBrandFooterBackground = () =>
    settingsBrandFooter.evaluate((element) => getComputedStyle(element).backgroundColor);
  assert.equal(
    await bottomNavigation.evaluate((element) => element.classList.contains("safenet-settings-footer")),
    false,
    "the shared navigation should retain its normal theme styling",
  );
  assert.notEqual(await getBottomNavigationBackground(), "rgb(255, 255, 255)");
  assert.equal(await getSettingsBrandFooterBackground(), "rgb(255, 255, 255)");
  const brandFooterColors = await settingsBrandFooter.evaluate((element) => ({
    foreground: getComputedStyle(element).color,
    subtitle: getComputedStyle(element.querySelector("p")).color,
    warning: getComputedStyle(element.querySelector(".text-yellow-500")).color,
    contact: getComputedStyle(element.querySelector(".safenet-settings-brand-footer-link")).color,
    titleColor: getComputedStyle(element.querySelector("h2")).color,
  }));
  assert.equal(brandFooterColors.foreground, "rgb(33, 45, 64)");
  assert.equal(brandFooterColors.subtitle, "rgb(38, 53, 74)");
  assert.equal(brandFooterColors.warning, "rgb(83, 54, 0)");
  assert.equal(brandFooterColors.contact, "rgb(0, 78, 117)");
  assert.equal(brandFooterColors.titleColor, "rgb(17, 24, 39)");
  assert.equal(
    await settingsBrandFooter.locator("img[alt='Terry Fox Marathon of Hope']").count(),
    1,
    "the white footer panel should contain the Terry Fox image",
  );
  const darkBackground = await page.locator("html").evaluate(
    (element) => getComputedStyle(element).getPropertyValue("--background").trim(),
  );
  assert.equal(darkBackground, "222 47% 11%");
  await lightModeSwitch.click();
  await waitForAttribute(lightModeSwitch, "data-state", "checked");
  await waitForAttribute(darkModeSwitch, "data-state", "unchecked");
  await page.waitForFunction(() => document.documentElement.classList.contains("light"));
  assert.equal(await getSettingsBrandFooterBackground(), "rgb(255, 255, 255)");
  const settingsHeadingColor = await page.getByRole("heading", { name: "System Settings" }).evaluate(
    (element) => getComputedStyle(element).color,
  );
  assert.notEqual(settingsHeadingColor, "rgb(255, 255, 255)", "light mode headings must remain readable");
  const lightThemeAudit = await page.evaluate(() => {
    const luminance = (color) => {
      const channels = color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(Number);
      const linear = channels.map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const contrast = (foreground, background) => {
      const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      return (values[0] + 0.05) / (values[1] + 0.05);
    };
    const sampleClasses = [
      "text-slate-300",
      "text-sky-300",
      "text-cyan-100",
      "text-orange-200/90",
      "text-rose-300",
      "text-purple-400",
      "text-accent",
      "text-green-400",
    ];
    const samples = sampleClasses.map((className) => {
      const probe = document.createElement("span");
      probe.className = className;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return { className, contrast: contrast(color, "rgb(255, 255, 255)") };
    });
    const action = document.createElement("button");
    action.className = "bg-primary text-white";
    document.body.append(action);
    const actionStyle = getComputedStyle(action);
    const actionContrast = contrast(actionStyle.color, actionStyle.backgroundColor);
    action.remove();
    return {
      bodyFontFamily: getComputedStyle(document.body).fontFamily,
      samples,
      actionContrast,
    };
  });
  assert.match(lightThemeAudit.bodyFontFamily, /system-ui/, "light mode should use a more legible system font");
  for (const sample of lightThemeAudit.samples) {
    assert.ok(sample.contrast >= 4.5, `${sample.className} contrast should meet 4.5:1 on white`);
  }
  assert.ok(lightThemeAudit.actionContrast >= 4.5, "primary button labels should retain strong contrast");
  const legacyLightBorder = await page
    .getByTestId("ai-shield-controls")
    .locator('[class~="border-white/10"]')
    .first()
    .evaluate((element) => getComputedStyle(element).borderTopColor);
  assert.notEqual(legacyLightBorder, "rgba(255, 255, 255, 0.1)", "legacy white borders must adapt in light mode");
  const lightBackground = await page.locator("html").evaluate(
    (element) => getComputedStyle(element).getPropertyValue("--background").trim(),
  );
  assert.equal(lightBackground, "220 16% 95%");
  assert.equal(await page.evaluate(() => localStorage.getItem("safenet-theme")), "light");
  await darkModeSwitch.click();
  await waitForAttribute(darkModeSwitch, "data-state", "checked");
  await waitForAttribute(lightModeSwitch, "data-state", "unchecked");
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  assert.equal(await page.evaluate(() => localStorage.getItem("safenet-theme")), "dark");
  assert.equal(await getSettingsBrandFooterBackground(), "rgb(255, 255, 255)");
  assert.notEqual(await getBottomNavigationBackground(), "rgb(255, 255, 255)");

  await page.getByRole("heading", { name: "DeepCleer Ai Detector" }).waitFor();
  const appearanceTop = await page.getByTestId("theme-mode-controls").evaluate(
    (element) => element.getBoundingClientRect().top,
  );
  const aiShieldTop = await page.getByTestId("ai-shield-controls").evaluate(
    (element) => element.getBoundingClientRect().top,
  );
  assert.ok(appearanceTop < aiShieldTop, "appearance switch should appear above DeepCleer");
  assert.equal(await page.getByTestId("switch-ai-camera").count(), 1);
  assert.equal(await page.getByTestId("switch-ai-screen").count(), 1);
  for (const mediaType of ["images", "videos", "livestreams", "texts", "audios"]) {
    const mediaSwitch = page.getByTestId(`switch-ai-${mediaType}`);
    assert.equal(await mediaSwitch.count(), 1);
    assert.equal(await mediaSwitch.getAttribute("data-state"), "unchecked");
    assert.equal(await mediaSwitch.isDisabled(), true);
  }
  assert.equal(await page.getByTestId("button-ai-start-camera").count(), 0);
  assert.equal(await page.getByTestId("button-ai-start-screen").count(), 0);
  assert.equal(await page.getByTestId("button-ai-stop").count(), 0);
  assert.equal(await page.getByText("Choose the media types DeepCleer Ai should detect while monitoring.", { exact: true }).count(), 1);
  await page.getByRole("heading", { name: "Marathon of Hope" }).waitFor();
  assert.equal(
    await page.getByText("In Loving Memory of Mr. Terry Stanley Fox (1958 – 1981)", { exact: true }).count(),
    1,
  );
  assert.equal(await page.getByRole("img", { name: "Terry Fox Marathon of Hope" }).count(), 1);
  assert.equal(await page.getByRole("img", { name: "Terry Fox Marathon of Hope" }).evaluate((image) => image.naturalWidth > 0), true);

  assert.equal(await page.getByRole("switch", { name: "Prevent DNS Overrides" }).count(), 0);
  await page.getByTestId("settings-version").waitFor();
  assert.equal(
    await page.getByTestId("settings-version").textContent(),
    `SafeNet Shield DNS Server+ (Official) v${packageVersion}`,
  );
  await page.goto(`${baseUrl}/firewall`);
  await page.getByRole("heading", { level: 1, name: "Firewall Rules" }).waitFor();
  assert.equal(
    await bottomNavigation.evaluate((element) => element.classList.contains("safenet-settings-footer")),
    false,
    "the Terry Fox panel styling should not affect shared navigation",
  );
  assert.notEqual(await getBottomNavigationBackground(), "rgb(255, 255, 255)");
  await page.close();
});

test("Wonderland Light Mode keeps the Firewall overview readable on narrow screens", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => localStorage.setItem("safenet-theme", "light"));
  mockApi(page);
  await page.goto(`${baseUrl}/firewall`);
  await page.waitForFunction(() => document.documentElement.classList.contains("light"));
  await page.getByRole("heading", { level: 1, name: "Firewall Rules" }).waitFor();

  const overview = page.locator(".firewall-overview-card > .flex.flex-col.gap-4");
  const layout = await overview.evaluate((element) => ({
    display: getComputedStyle(element).display,
    flexDirection: getComputedStyle(element).flexDirection,
    contentWidth: element.children[1].getBoundingClientRect().width,
  }));
  assert.equal(layout.display, "flex");
  assert.equal(layout.flexDirection, "column");
  assert.ok(layout.contentWidth >= 220, "overview copy should have room to wrap naturally");
  await page.close();
});

test("Wonderland Light Mode uses its palette and the switch restores Cyberpunk Dark Mode", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => {
    if (sessionStorage.getItem("appearance-theme-test-initialized")) return;
    localStorage.removeItem("safenet-theme");
    localStorage.setItem("safenet-color-mode", "red");
    sessionStorage.setItem("appearance-theme-test-initialized", "true");
  });
  mockApi(page);
  await page.goto(`${baseUrl}/settings`);
  await page.getByRole("heading", { name: "Appearance" }).waitFor();

  const darkModeSwitch = page.getByRole("switch", { name: "Cyberpunk Dark Mode" });
  const lightModeSwitch = page.getByRole("switch", { name: "Wonderland Light Mode" });
  await darkModeSwitch.waitFor();
  await lightModeSwitch.waitFor();
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  assert.equal(await darkModeSwitch.getAttribute("data-state"), "checked");
  assert.equal(await lightModeSwitch.getAttribute("data-state"), "unchecked");
  const assertCheckedToggleOnLabelsAreWhite = async () => {
    const colors = await page
      .locator('[role="switch"][data-state="checked"] .safenet-switch-on-label')
      .evaluateAll((labels) => labels.map((label) => getComputedStyle(label).color));
    assert.ok(colors.length > 0, "at least one toggle should be on");
    assert.ok(
      colors.every((color) => color === "rgb(255, 255, 255)"),
      "every visible On label should be white",
    );
  };
  await assertCheckedToggleOnLabelsAreWhite();
  assert.equal(await page.locator("html").getAttribute("data-color-mode"), null);
  await page.waitForFunction(() => localStorage.getItem("safenet-color-mode") === null);

  const readThemeTokens = () =>
    page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const token = (name) => root.getPropertyValue(name).trim();
      return {
        background: token("--background"),
        foreground: token("--foreground"),
        primary: token("--primary"),
        primaryForeground: token("--primary-foreground"),
        card: token("--card"),
        brandAccent: token("--safenet-brand-accent"),
        success: token("--safenet-success"),
        info: token("--safenet-info"),
        interactive: token("--safenet-interactive"),
      };
    });
  const darkTokens = await readThemeTokens();
  assert.equal(darkTokens.background, "222 47% 11%");
  assert.equal(darkTokens.primary, "217 91% 64%", "Cyberpunk primary blue must remain unchanged");
  assert.equal(darkTokens.card, "224 35% 16%", "Cyberpunk card surface must remain unchanged");

  await lightModeSwitch.click();
  await waitForAttribute(lightModeSwitch, "data-state", "checked");
  await waitForAttribute(darkModeSwitch, "data-state", "unchecked");
  await page.waitForFunction(() => document.documentElement.classList.contains("light"));
  await assertCheckedToggleOnLabelsAreWhite();
  assert.equal(await page.evaluate(() => localStorage.getItem("safenet-theme")), "light");
  assert.equal(await page.getByRole("heading", { name: "Color Palette" }).count(), 0);
  assert.equal(await page.getByTestId("color-mode-red").count(), 0);
  await page.waitForFunction(() => {
    const card = document.querySelector('[data-testid="theme-mode-controls"]');
    if (!card) return false;
    const probe = document.createElement("div");
    probe.style.backgroundColor = `hsl(${getComputedStyle(document.documentElement).getPropertyValue("--card")})`;
    document.body.append(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return getComputedStyle(card).backgroundColor === expected;
  });

  const wonderlandTokens = await readThemeTokens();
  assert.deepEqual(wonderlandTokens, {
    background: "220 16% 95%",
    foreground: "220 24% 14%",
    primary: "214 82% 50%",
    primaryForeground: "0 0% 100%",
    card: "0 0% 100%",
    brandAccent: "45 97% 50%",
    success: "137 53% 43%",
    info: "214 82% 94%",
    interactive: "214 82% 94%",
  });

  const wonderlandAudit = await page.evaluate(() => {
    const luminance = (color) => {
      const channels = color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(Number);
      const linear = channels.map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const contrast = (foreground, background) => {
      const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      return (values[0] + 0.05) / (values[1] + 0.05);
    };
    const sampleClasses = [
      "text-primary",
      "text-slate-300",
      "text-sky-300",
      "text-cyan-100",
      "text-orange-200/90",
      "text-rose-300",
      "text-purple-400",
      "text-accent",
      "text-green-400",
    ];
    const samples = sampleClasses.map((className) => {
      const probe = document.createElement("span");
      probe.className = className;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return { className, contrast: contrast(color, "rgb(255, 255, 255)") };
    });
    const link = document.createElement("a");
    link.className = "text-primary";
    document.body.append(link);
    const interactiveContrast = contrast(getComputedStyle(link).color, "rgb(255, 255, 255)");
    link.remove();
    const button = document.createElement("button");
    button.className = "bg-primary text-primary-foreground";
    document.body.append(button);
    const buttonStyle = getComputedStyle(button);
    const buttonContrast = contrast(buttonStyle.color, buttonStyle.backgroundColor);
    button.remove();
    const premium = document.createElement("div");
    premium.className = "safenet-premium-feature";
    const premiumText = document.createElement("span");
    premiumText.className = "text-primary";
    premium.append(premiumText);
    document.body.append(premium);
    const premiumContrast = contrast(getComputedStyle(premiumText).color, "rgb(255, 255, 255)");
    premium.remove();
    return {
      bodyBackground: getComputedStyle(document.body).backgroundImage,
      cardBackground: getComputedStyle(document.querySelector('[data-testid="theme-mode-controls"]')).backgroundColor,
      expectedCardBackground: (() => {
        const probe = document.createElement("div");
        probe.style.backgroundColor = `hsl(${getComputedStyle(document.documentElement).getPropertyValue("--card")})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      })(),
      samples,
      interactiveContrast,
      buttonContrast,
      premiumContrast,
    };
  });
  assert.equal(wonderlandAudit.bodyBackground, "none");
  assert.equal(wonderlandAudit.cardBackground, wonderlandAudit.expectedCardBackground);
  for (const sample of wonderlandAudit.samples) {
    assert.ok(sample.contrast >= 4.5, `${sample.className} should meet 4.5:1 contrast in Wonderland`);
  }
  assert.ok(wonderlandAudit.interactiveContrast >= 4.5, "interactive links should remain readable");
  assert.ok(wonderlandAudit.buttonContrast >= 4.5, "primary button labels should remain readable");
  assert.ok(wonderlandAudit.premiumContrast >= 4.5, "premium icon labels should remain readable");

  await page.goto(`${baseUrl}/firewall`);
  await page.waitForFunction(() => document.documentElement.classList.contains("light"));
  await page.getByRole("heading", { level: 1, name: "Firewall Rules" }).waitFor();
  assert.equal((await readThemeTokens()).primary, "214 82% 50%", "Wonderland palette should apply across pages");

  await page.goto(`${baseUrl}/settings`);
  await page.getByRole("heading", { name: "Appearance" }).waitFor();
  await darkModeSwitch.click();
  await waitForAttribute(darkModeSwitch, "data-state", "checked");
  await waitForAttribute(lightModeSwitch, "data-state", "unchecked");
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  assert.equal((await readThemeTokens()).primary, "217 91% 64%");
  assert.equal(await page.evaluate(() => localStorage.getItem("safenet-theme")), "dark");
  await page.close();
});

async function waitForAttribute(locator, attribute, expected) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if ((await locator.getAttribute(attribute)) === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(await locator.getAttribute(attribute), expected);
}

async function waitForDisabled(locator) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await locator.isDisabled()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(await locator.isDisabled(), true, "toggle should become disabled while saving");
}

async function focusWithKeyboard(page, locator) {
  await page.locator("body").focus();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await locator.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  assert.fail(`Could not focus ${await locator.getAttribute("aria-label")} with keyboard navigation`);
}

async function assertNoHorizontalOverflow(page, viewportName) {
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dimensions.document <= dimensions.viewport,
    `${viewportName} layout overflows horizontally (${dimensions.document}px > ${dimensions.viewport}px)`,
  );
}

before(async () => {
  await startVite();
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  if (viteProcess) {
    viteProcess.kill("SIGTERM");
    await once(viteProcess, "exit").catch(() => {});
  }
});

for (const viewport of viewports) {
  test(`Firewall access-rule toggle visibility and states at ${viewport.name} width`, async () => {
    const page = await browser.newPage({ viewport });
    await mockApi(page);
    await page.goto(`${baseUrl}/firewall`);
    await page.getByRole("heading", { name: /(^|\/)Firewall Rules$/ }).waitFor();
    await assertNoHorizontalOverflow(page, viewport.name);

    const expectedStates = new Map([["Save DNS Override Policy", "true"]]);
    const backgroundColors = new Set();

    for (const [name, expectedState] of expectedStates) {
      const toggle = page.getByRole("switch", { name });
      assert.equal(await toggle.count(), 1, `${name} must expose one accessible switch`);
      assert.equal(await toggle.getAttribute("aria-checked"), expectedState);
      const box = await toggle.boundingBox();
      assert.ok(box && box.width >= 64 && box.height >= 40, `${name} switch is too small to be visible`);
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `${name} switch is clipped`);

      const colors = await toggle.evaluate((element) => {
        const style = getComputedStyle(element);
        return { background: style.backgroundColor, border: style.borderColor };
      });
      assert.notEqual(colors.background, "rgba(0, 0, 0, 0)", `${name} needs a visible background`);
      assert.notEqual(colors.border, "rgba(0, 0, 0, 0)", `${name} needs a visible border`);
      backgroundColors.add(colors.background);
    }

    assert.ok(backgroundColors.size >= 1, "the firewall access-rule switch must have a visible color");
    assert.equal(await page.getByText("Inactive", { exact: true }).count(), 1);

    const firewallMaster = page.getByTestId("switch-firewall-master");
    await firewallMaster.click();
    await waitForAttribute(firewallMaster, "aria-checked", "true");
    await page.getByText("Inactive", { exact: true }).waitFor();
    await page.getByText(
      "The policy is enforced only while local DNS and Firewall protection is active. App-owned encrypted DNS names are not inspected.",
      { exact: true },
    ).waitFor();

    const dnsOverrides = page.getByRole("switch", { name: "Save DNS Override Policy" });
    await focusWithKeyboard(page, dnsOverrides);
    assert.equal(await dnsOverrides.evaluate((element) => element === document.activeElement), true);
    assert.notEqual(
      await dnsOverrides.evaluate((element) => getComputedStyle(element).boxShadow),
      "none",
      "keyboard-focused switches need a visible focus ring",
    );

    await dnsOverrides.click();
    await dnsOverrides.waitFor({ state: "attached" });
    for (let attempt = 0; attempt < 20 && (await dnsOverrides.getAttribute("aria-checked")) !== "false"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(await dnsOverrides.getAttribute("aria-checked"), "false", "checked switch should become unchecked");
    await page.getByText("Inactive", { exact: true }).waitFor();

    for (const [name, expectedState] of [["Save DNS Override Policy", "true"]]) {
      const toggle = page.getByRole("switch", { name });
      await toggle.click();
      await waitForAttribute(toggle, "aria-checked", expectedState);
    }
    await page.getByText("Inactive", { exact: true }).waitFor();

    await page.close();
  });

  test(`Firewall entry toggles lock during a delayed update at ${viewport.name} width`, async () => {
    const page = await browser.newPage({ viewport });
    await mockApi(page, { blocklistUpdateDelayMs: 200, firewallRuleUpdateDelayMs: 200 });
    await page.goto(`${baseUrl}/firewall`);
    await page.getByRole("heading", { name: /(^|\/)Firewall Rules$/ }).waitFor();

    const ruleToggle = page.getByRole("switch", { name: "Block external DNS On" });
    const ruleUpdate = page.waitForRequest((request) =>
      request.method() === "PATCH" && request.url().endsWith("/api/firewall/rules/1"),
    );
    await ruleToggle.click();
    await ruleUpdate;
    await waitForDisabled(ruleToggle);
    assert.equal(await ruleToggle.isDisabled(), true, "firewall rule toggle should lock while saving");
    await page.getByRole("switch", { name: "Block external DNS Off" }).waitFor();

    await page.getByRole("tab", { name: "Allow/Block Domains" }).click();
    const domainToggle = page.getByRole("switch", { name: "ads.example.com On" });
    const blocklistUpdate = page.waitForRequest((request) =>
      request.method() === "PATCH" && request.url().endsWith("/api/blocklists/1"),
    );
    await domainToggle.click();
    await blocklistUpdate;
    await waitForDisabled(domainToggle);
    await page.getByRole("switch", { name: "ads.example.com Off" }).waitFor();

    await page.close();
  });

  test(`DDNS auto mode switch visibility and state at ${viewport.name} width`, async () => {
    const page = await browser.newPage({ viewport });
    await mockApi(page);
    await page.goto(`${baseUrl}/ddns`);
    await page.getByRole("heading", { name: "Dynamic DNS" }).waitFor();
    await assertNoHorizontalOverflow(page, viewport.name);

    const switches = page.getByRole("switch");
    assert.equal(await switches.count(), 1, "DDNS page should expose only the auto mode switch");
    assert.equal(await page.getByRole("switch", { name: "home.example.com On" }).count(), 0);
    assert.equal(await page.getByRole("switch", { name: "backup.example.com Off" }).count(), 0);
    const homeTestButton = page.getByTestId("button-test-ddns-1");

    const autoMode = page.getByRole("switch", { name: "DDNS auto mode Off" });
    assert.equal(await autoMode.getAttribute("aria-checked"), "false");
    const autoBox = await autoMode.boundingBox();
    assert.ok(autoBox && autoBox.width >= 64 && autoBox.height >= 40, "auto mode switch is too small to be visible");
    assert.ok(autoBox.x >= 0 && autoBox.x + autoBox.width <= viewport.width, "auto mode switch is clipped");
    assert.equal(await homeTestButton.isDisabled(), false, "manual DDNS verification remains available");
    await autoMode.click();
    await page.getByRole("switch", { name: "DDNS auto mode On" }).waitFor();
    assert.equal(await page.getByRole("switch", { name: "DDNS auto mode On" }).getAttribute("aria-checked"), "true");
    await focusWithKeyboard(page, page.getByRole("switch", { name: "DDNS auto mode On" }));
    assert.equal(await page.getByRole("switch", { name: "DDNS auto mode On" }).evaluate((element) => element === document.activeElement), true);
    assert.notEqual(
      await page.getByRole("switch", { name: "DDNS auto mode On" }).evaluate((element) => getComputedStyle(element).boxShadow),
      "none",
      "keyboard-focused DDNS auto mode switch needs a visible focus ring",
    );

    await page.getByRole("button", { name: "Add DDNS" }).click();
    await page.getByRole("heading", { name: "New DDNS Updater" }).waitFor();
    const intervalInput = page.locator('input[type="number"]');
    assert.equal(await intervalInput.inputValue(), "60");
    await page.keyboard.press("Escape");
    await page.close();
  });
}

test("DDNS Test forces the selected provider update with the current public IP", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page);
  await page.goto(`${baseUrl}/ddns`);
  await page.getByRole("heading", { name: "Dynamic DNS" }).waitFor();

  const testButton = page.getByRole("button", { name: "Test DDNS update for home.example.com" });
  const updateRequest = page.waitForRequest((request) =>
    request.method() === "POST" && request.url().endsWith("/api/ddns/1/test"),
  );
  await testButton.click();
  const request = await updateRequest;
  assert.deepEqual(request.postDataJSON(), { clientIp: "198.51.100.24" });

  const result = page.getByTestId("ddns-test-result-1");
  await result.waitFor();
  assert.match(await result.textContent(), /Manual update verification successful/);
  await page.close();
});

test("DNS resolver management supports activation and CRUD controls", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page);
  await page.goto(`${baseUrl}/dns`);
  await page.getByRole("heading", { name: "DNS Servers" }).waitFor();

  const safeNetCard = page.getByRole("heading", { name: "SafeNet Default" }).locator("xpath=ancestor::div[contains(@class, 'glass-panel')][1]");
  const backupCard = page.getByRole("heading", { name: "Backup Resolver" }).locator("xpath=ancestor::div[contains(@class, 'glass-panel')][1]");
  const useBackup = backupCard.getByRole("button", { name: "Use This" });
  await safeNetCard.getByRole("button", { name: "Active" }).waitFor();
  await useBackup.waitFor();

  await useBackup.click();

  await waitForAttribute(backupCard.getByRole("button", { name: "Active" }), "disabled", "");
  assert.equal(await backupCard.getByRole("button", { name: "Active" }).count(), 1);
  assert.equal(await safeNetCard.getByRole("button", { name: "Use This" }).count(), 1);

  await page.getByRole("button", { name: "Add a Resolver" }).click();
  await page.getByRole("heading", { name: "Add a Resolver" }).waitFor();
  await page.getByTestId("input-resolver-name").fill("Family Resolver");
  await page.getByTestId("input-resolver-primary").fill("1.1.1.3");
  await page.getByTestId("input-resolver-secondary").fill("1.0.0.3");
  await page.getByRole("button", { name: "Add Resolver" }).click();
  const familyCard = page.getByRole("heading", { name: "Family Resolver" }).locator("xpath=ancestor::div[contains(@class, 'glass-panel')][1]");
  await familyCard.waitFor();
  await familyCard.getByRole("button", { name: "Edit Family Resolver" }).click();
  await page.getByTestId("input-resolver-name").fill("Updated Family Resolver");
  await page.getByRole("button", { name: "Save Changes" }).click();
  const updatedFamilyCard = page.getByRole("heading", { name: "Updated Family Resolver" }).locator("xpath=ancestor::div[contains(@class, 'glass-panel')][1]");
  await updatedFamilyCard.waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await updatedFamilyCard.getByRole("button", { name: "Remove Updated Family Resolver" }).click();
  await updatedFamilyCard.waitFor({ state: "detached" });
  await page.close();
});

test("DNS Settings can remove the final active resolver and show the empty state", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page, { singleDnsResolver: true });
  await page.goto(`${baseUrl}/dns`);
  await page.getByRole("heading", { name: "DNS Servers" }).waitFor();

  const resolverCard = page.getByRole("heading", { name: "SafeNet Default" }).locator("xpath=ancestor::div[contains(@class, 'glass-panel')][1]");
  const removeButton = resolverCard.getByRole("button", { name: "Remove SafeNet Default" });
  assert.equal(await removeButton.isDisabled(), false, "the final resolver must remain removable");
  const deleteResponse = page.waitForResponse((response) =>
    response.request().method() === "DELETE" && response.url().endsWith("/api/dns/1"),
  );

  page.once("dialog", (dialog) => dialog.accept());
  await removeButton.click();
  assert.equal((await deleteResponse).status(), 204, "removing the final resolver must succeed");
  await page.getByText("No resolvers configured yet.", { exact: true }).waitFor();

  assert.equal(await page.getByRole("heading", { name: "SafeNet Default" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Active" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Use This" }).count(), 0);
  await page.close();
});

test("editable Dashboard and security form values survive returning to the page", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page);
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem("safenet-ui-test-storage-reset") !== "true") {
      window.localStorage.clear();
      window.sessionStorage.setItem("safenet-ui-test-storage-reset", "true");
    }
  });
  await page.goto(`${baseUrl}/`);
  await page.getByRole("heading", { name: "Command Center" }).waitFor();

  const soundtrack = page.getByRole("switch", { name: /Soundtrack/ });
  assert.equal(await soundtrack.getAttribute("aria-checked"), "false");
  await soundtrack.click();
  await waitForAttribute(soundtrack, "aria-checked", "true");
  await page.reload();
  await page.getByRole("heading", { name: "Command Center" }).waitFor();
  assert.equal(
    await page.getByRole("switch", { name: /Soundtrack/ }).getAttribute("aria-checked"),
    "false",
    "the soundtrack should start muted on every app launch",
  );

  await page.goto(`${baseUrl}/dns`);
  await page.getByRole("heading", { name: "DNS Servers" }).waitFor();
  await page.getByRole("button", { name: "Add a Resolver" }).click();
  await page.getByTestId("input-resolver-name").fill("Persistent resolver");
  await page.getByTestId("input-resolver-primary").fill("9.9.9.9");
  await page.reload();
  await page.getByRole("heading", { name: "Add a Resolver" }).waitFor();
  assert.equal(await page.getByTestId("input-resolver-name").inputValue(), "Persistent resolver");
  assert.equal(await page.getByTestId("input-resolver-primary").inputValue(), "9.9.9.9");

  await page.goto(`${baseUrl}/ddns`);
  await page.getByRole("heading", { name: "Dynamic DNS" }).waitFor();
  await page.getByRole("button", { name: "Add DDNS" }).click();
  await page.getByTestId("input-ddns-hostname").fill("persistent.example.com");
  await page.getByTestId("input-ddns-interval").fill("120");
  await page.reload();
  await page.getByRole("heading", { name: "New DDNS Updater" }).waitFor();
  assert.equal(await page.getByTestId("input-ddns-interval").inputValue(), "120");
  assert.equal(await page.getByTestId("input-ddns-hostname").inputValue(), "persistent.example.com");

  await page.goto(`${baseUrl}/firewall`);
  await page.getByRole("heading", { name: /(^|\/)Firewall Rules$/ }).waitFor();
  await page.getByRole("button", { name: "New Rule" }).click();
  await page.getByRole("heading", { name: "Create Firewall Rule" }).waitFor();
  await page.getByTestId("input-firewall-rule-name").fill("Persistent firewall rule");
  await page.getByTestId("input-firewall-source-address").fill("192.0.2.10");
  await page.reload();
  await page.getByRole("heading", { name: "Create Firewall Rule" }).waitFor();
  assert.equal(await page.getByTestId("input-firewall-rule-name").inputValue(), "Persistent firewall rule");
  assert.equal(await page.getByTestId("input-firewall-source-address").inputValue(), "192.0.2.10");

  await page.goto(`${baseUrl}/antivirus`);
  await page.getByRole("heading", { name: "Built-In Antivirus" }).waitFor();
  await page.getByRole("tab", { name: /Threat Feeds/ }).click();
  await page.getByTestId("button-add-feed").click();
  await page.getByTestId("input-feed-name").fill("Persistent threat feed");
  await page.getByTestId("input-feed-url").fill("https://example.com/feed.txt");
  await page.reload();
  await page.getByRole("tab", { name: /Threat Feeds/ }).click();
  await page.getByRole("heading", { name: "Add Threat Feed" }).waitFor();
  assert.equal(await page.getByTestId("input-feed-name").inputValue(), "Persistent threat feed");
  assert.equal(await page.getByTestId("input-feed-url").inputValue(), "https://example.com/feed.txt");

  await page.close();
});

test("main and system navigation tabs work independently at desktop and narrow widths", async () => {
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport });
    await mockApi(page);
    await page.goto(`${baseUrl}/`);

    const dashboardLink = page.getByRole("link", { name: "Dashboard" });
    assert.equal(await dashboardLink.getAttribute("aria-current"), "page");

    const dnsLink = page.getByRole("link", { name: "DNS Servers" });
    await dnsLink.click();
    await page.waitForURL("**/dns");
    await page.getByRole("heading", { name: "DNS Servers" }).waitFor();
    assert.equal(await dnsLink.getAttribute("aria-current"), "page");
    assert.equal(await dashboardLink.getAttribute("aria-current"), null);

    const settingsLink = page.getByRole("link", { name: "Settings" });
    await settingsLink.click();
    await page.waitForURL("**/settings");
    await page.getByRole("heading", { name: "System Settings" }).waitFor();
    assert.equal(await settingsLink.getAttribute("aria-current"), "page");
    assert.equal(await dnsLink.getAttribute("aria-current"), null);

    await page.goto(`${baseUrl}/command-center`);
    assert.equal(await page.getByRole("link", { name: "Dashboard" }).getAttribute("aria-current"), "page");
    await page.goto(`${baseUrl}/spam-call-blocker`);
    assert.equal(await page.getByRole("link", { name: "Dialer/Spam Blocker" }).getAttribute("aria-current"), "page");
    await page.close();
  }
});

test("firewall setting toggles restore their state and explain update errors", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page, { settingsUpdateFailures: 2 });
  await page.goto(`${baseUrl}/firewall`);
  await page.getByRole("heading", { name: /(^|\/)Firewall Rules$/ }).waitFor();

  const firewallToggle = page.getByTestId("switch-firewall-master");
  await firewallToggle.click();
  await waitForAttribute(firewallToggle, "aria-checked", "false");
  await page.getByText("Firewall setting could not be changed", { exact: true }).waitFor();

  const dnsOverrideToggle = page.getByTestId("switch-prevent-dns-overrides");
  await dnsOverrideToggle.click();
  await waitForAttribute(dnsOverrideToggle, "aria-checked", "true");
  await page.getByText("DNS override policy could not be changed", { exact: true }).waitFor();
  await page.close();
});

test("Dashboard exposes the VPN and proxy browser blocker", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page);
  await page.goto(`${baseUrl}/`);
  await page.getByRole("heading", { name: "Command Center" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "VPN & Proxy Browser Blocker" }).count(), 1);
  const blockerSwitch = page.getByRole("switch", { name: "VPN and proxy browser blocker" });
  assert.equal(await blockerSwitch.count(), 1);
  assert.equal(await blockerSwitch.isVisible(), true);
  await page.close();
});

test("Antivirus dashboard summarizes protection and settings switches recover after an update error", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  await mockApi(page);
  await page.goto(`${baseUrl}/antivirus`);
  await page.getByRole("heading", { name: "Built-In Antivirus" }).waitFor();

  const protectionStatus = page.getByTestId("antivirus-protection-status");
  await protectionStatus.getByText("Protected", { exact: true }).waitFor();
  assert.equal(
    await page.getByTestId("switch-antivirus-enabled").count(),
    0,
    "the Antivirus dashboard should not duplicate the editable protection switch",
  );
  await page.getByRole("tab", { name: "Settings" }).click();
  const antivirusSwitch = page.getByTestId("switch-main-enabled");
  await waitForAttribute(antivirusSwitch, "aria-checked", "true");
  const antivirusUpdate = page.waitForRequest((request) =>
    request.method() === "PUT" && request.url().includes("/api/antivirus/settings"),
  );
  await antivirusSwitch.click();
  await antivirusUpdate;
  await waitForAttribute(antivirusSwitch, "aria-checked", "false");
  await page.getByRole("tab", { name: "Dashboard" }).click();
  await protectionStatus.getByText("Unprotected", { exact: true }).waitFor();
  assert.equal(await protectionStatus.getByText("Protected", { exact: true }).count(), 0);

  await page.getByRole("tab", { name: "Settings" }).click();
  const antivirusEnableUpdate = page.waitForRequest((request) =>
    request.method() === "PUT" && request.url().includes("/api/antivirus/settings"),
  );
  await antivirusSwitch.click();
  await antivirusEnableUpdate;
  await waitForAttribute(antivirusSwitch, "aria-checked", "true");
  await page.getByRole("tab", { name: "Dashboard" }).click();
  await protectionStatus.getByText("Protected", { exact: true }).waitFor();
  assert.equal(await protectionStatus.getByText("Unprotected", { exact: true }).count(), 0);

  await page.getByRole("tab", { name: "Settings" }).click();
  const malwareSwitch = page.getByTestId("switch-malware-settings");
  await waitForAttribute(malwareSwitch, "aria-checked", "true");
  await malwareSwitch.click();
  await waitForAttribute(malwareSwitch, "aria-checked", "false");
  await page.getByText("Malware domain blocking could not be changed", { exact: true }).waitFor();
  await waitForAttribute(malwareSwitch, "aria-checked", "true");
  await page.close();
});

test("Antivirus threat-feed switches roll back after an update error without browser errors", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await mockApi(page, {
    threatFeedUpdateResponses: [
      {
        status: 200,
        rawBody: "{\"message\":\"Threat feed service is temporarily unavailable\"",
        delayMs: 150,
      },
    ],
  });
  await page.goto(`${baseUrl}/antivirus`);
  await page.getByRole("heading", { name: "Built-In Antivirus" }).waitFor();
  await page.getByRole("tab", { name: "Threat Feeds" }).click();

  const feedSwitch = page.getByTestId("switch-feed-1");
  await waitForAttribute(feedSwitch, "aria-checked", "true");
  const updateRequest = page.waitForRequest((request) =>
    request.method() === "PATCH" && request.url().includes("/api/antivirus/feeds/1"),
  );
  await feedSwitch.click();
  await updateRequest;
  assert.equal(await feedSwitch.isDisabled(), true, "the active feed toggle should lock while saving");
  await waitForAttribute(feedSwitch, "aria-checked", "false");
  await page.getByText("Threat feed could not be updated", { exact: true }).waitFor();
  await waitForAttribute(feedSwitch, "aria-checked", "true");
  assert.equal(await feedSwitch.isDisabled(), false, "the feed toggle should unlock after rollback");

  assert.deepEqual(
    pageErrors,
    [],
    `threat-feed rollback should not throw page errors: ${pageErrors.join("; ")}`,
  );
  assert.deepEqual(
    consoleErrors,
    [],
    `threat-feed rollback should not log console errors: ${consoleErrors.join("; ")}`,
  );
  await page.close();
});

test("Antivirus threat-feed switches keep the newest response after rapid updates", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await mockApi(page, {
    threatFeedUpdateResponses: [
      {
        status: 200,
        body: {
          id: 1,
          name: "SafeNet Malware Feed",
          url: "https://feeds.example.com/malware",
          type: "malware",
          isEnabled: false,
          lastSync: null,
          entriesCount: 128,
        },
        delayMs: 200,
      },
      {
        status: 200,
        body: {
          id: 1,
          name: "SafeNet Malware Feed",
          url: "https://feeds.example.com/malware",
          type: "malware",
          isEnabled: true,
          lastSync: null,
          entriesCount: 128,
        },
      },
    ],
  });
  await page.goto(`${baseUrl}/antivirus`);
  await page.getByRole("heading", { name: "Built-In Antivirus" }).waitFor();
  await page.getByRole("tab", { name: "Threat Feeds" }).click();

  const feedSwitch = page.getByTestId("switch-feed-1");
  await waitForAttribute(feedSwitch, "aria-checked", "true");
  const firstRequest = page.waitForRequest((request) =>
    request.method() === "PATCH" && request.url().includes("/api/antivirus/feeds/1"),
  );
  await feedSwitch.click();
  await firstRequest;
  await waitForAttribute(feedSwitch, "aria-checked", "false");

  const secondRequest = page.waitForRequest((request) =>
    request.method() === "PATCH" && request.url().includes("/api/antivirus/feeds/1"),
  );
  await feedSwitch.click();
  await secondRequest;
  await waitForAttribute(feedSwitch, "aria-checked", "true");

  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(
    await feedSwitch.getAttribute("aria-checked"),
    "true",
    "a stale response must not restore the earlier optimistic state",
  );
  assert.deepEqual(
    pageErrors,
    [],
    `rapid threat-feed updates should not throw page errors: ${pageErrors.join("; ")}`,
  );
  assert.deepEqual(
    consoleErrors,
    [],
    `rapid threat-feed updates should not log console errors: ${consoleErrors.join("; ")}`,
  );
  await page.close();
});

test("Antivirus threat-feed switches keep each row correct when updates overlap", async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  const consoleErrors = [];
  const pageErrors = [];
  const completedUpdates = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    const request = response.request();
    if (request.method() === "PATCH" && request.url().includes("/api/antivirus/feeds/")) {
      completedUpdates.push(request.url());
    }
  });

  await mockApi(page, {
    threatFeedUpdateResponses: [
      {
        status: 200,
        rawBody: "{\"message\":\"Threat feed service is temporarily unavailable\"",
        delayMs: 1000,
      },
      {
        status: 200,
        body: {
          id: 2,
          name: "SafeNet Phishing Feed",
          url: "https://feeds.example.com/phishing",
          type: "phishing",
          isEnabled: false,
          lastSync: null,
          entriesCount: 64,
        },
        feedState: { isEnabled: false },
        delayMs: 500,
      },
    ],
  });
  await page.goto(`${baseUrl}/antivirus`);
  await page.getByRole("heading", { name: "Built-In Antivirus" }).waitFor();
  await page.getByRole("tab", { name: "Threat Feeds" }).click();

  const malwareSwitch = page.getByTestId("switch-feed-1");
  const phishingSwitch = page.getByTestId("switch-feed-2");
  await waitForAttribute(malwareSwitch, "aria-checked", "true");
  await waitForAttribute(phishingSwitch, "aria-checked", "true");

  const firstRequest = page.waitForRequest((request) =>
    request.method() === "PATCH" && request.url().includes("/api/antivirus/feeds/1"),
  );
  const firstResponse = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && response.url().includes("/api/antivirus/feeds/1"),
  );
  await malwareSwitch.click();
  await firstRequest;
  await waitForAttribute(malwareSwitch, "aria-checked", "false");

  const secondRequest = page.waitForRequest((request) =>
    request.method() === "PATCH" && request.url().includes("/api/antivirus/feeds/2"),
  );
  const secondResponse = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && response.url().includes("/api/antivirus/feeds/2"),
  );
  await phishingSwitch.click();
  await secondRequest;
  await waitForAttribute(phishingSwitch, "aria-checked", "false");
  assert.deepEqual(completedUpdates, [], "both feed updates should still be pending after the second request starts");

  await Promise.all([firstResponse, secondResponse]);
  await page.getByText("Threat feed could not be updated", { exact: true }).waitFor();
  await waitForAttribute(malwareSwitch, "aria-checked", "true");
  await waitForAttribute(phishingSwitch, "aria-checked", "false");

  assert.deepEqual(
    pageErrors,
    [],
    `overlapping threat-feed updates should not throw page errors: ${pageErrors.join("; ")}`,
  );
  assert.deepEqual(
    consoleErrors,
    [],
    `overlapping threat-feed updates should not log console errors: ${consoleErrors.join("; ")}`,
  );
  await page.close();
});

test("the built-in Cloudflare Measure Your Network UI has no external test button", {
  timeout: 120_000,
}, async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  page.setDefaultTimeout(90_000);
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await mockApi(page);
  await page.goto(`${baseUrl}/speedtest`);
  await page.getByRole("heading", { name: "Speed Test" }).waitFor();
  await assertNoHorizontalOverflow(page, "desktop");

  await page.getByText("Measure your network", { exact: true }).waitFor();
  await page.getByTestId("speedtest-wave-chart").waitFor();
  assert.equal(await page.getByTestId("button-official-cloudflare-speedtest").count(), 0);
  assert.equal(await page.getByText("Open Official Test", { exact: true }).count(), 0);

  assert.deepEqual(
    pageErrors,
    [],
    `speed test should not throw page errors: ${pageErrors.join("; ")}`,
  );
  assert.deepEqual(
    consoleErrors,
    [],
    `speed test should not log console errors: ${consoleErrors.join("; ")}`,
  );
  await page.close();
});

test("Measure Your Network completes Cloudflare phases and supports pause and resume", {
  timeout: 120_000,
}, async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  page.setDefaultTimeout(90_000);
  let probeCalls = 0;
  let uploadProbeCalls = 0;
  await mockApi(page, { cloudflareProbeDelayMs: 100 });
  page.on("request", (request) => {
    if (request.url().includes("speed.cloudflare.com/__")) {
      probeCalls += 1;
      if (request.url().includes("speed.cloudflare.com/__up")) uploadProbeCalls += 1;
    }
  });

  await page.goto(`${baseUrl}/speedtest`);
  await page.getByRole("heading", { name: "Speed Test" }).waitFor();
  await page.getByTestId("button-start-speedtest").click();
  await page.getByTestId("button-pause-speedtest").waitFor();
  await page.getByTestId("button-pause-speedtest").click();
  await page.getByTestId("button-start-speedtest").waitFor();
  assert.match(await page.getByTestId("button-start-speedtest").textContent(), /Resume Test/);
  assert.ok((await page.getByText("Paused", { exact: true }).count()) >= 1, "paused state should be visible");

  await page.getByTestId("button-start-speedtest").click();
  await page.getByText("Test complete", { exact: true }).waitFor({ timeout: 90_000 });
  assert.notEqual(await page.getByTestId("text-ping-result").textContent(), "—", "latency result should be populated");
  assert.notEqual(await page.getByTestId("text-download-result").textContent(), "—", "download result should be populated");
  assert.notEqual(await page.getByTestId("text-upload-result").textContent(), "—", "upload result should be populated");
  assert.ok(await page.getByTestId("text-download-result").evaluate((element) => Number.parseFloat(element.textContent) > 0), "download result should be positive");
  assert.ok(probeCalls > 1, "the browser engine should issue Cloudflare edge probes");
  assert.ok(uploadProbeCalls > 0, "the browser engine should issue Cloudflare upload probes");
  await page.close();
});

test("Measure Your Network reports a Cloudflare probe failure and retries successfully", {
  timeout: 120_000,
}, async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  page.setDefaultTimeout(90_000);
  await mockApi(page, { cloudflareProbeFailures: 1 });

  await page.goto(`${baseUrl}/speedtest`);
  await page.getByTestId("button-start-speedtest").click();
  await page.getByRole("alert").waitFor({ timeout: 60_000 });
  const retryButton = page.getByTestId("button-start-speedtest");
  await retryButton.waitFor({ timeout: 60_000 });
  assert.match(await retryButton.textContent(), /Run Again|Resume Test/);

  await retryButton.click();
  await page.getByText("Test complete", { exact: true }).waitFor({ timeout: 90_000 });
  await page.close();
});

test("Measure Your Network exposes a bounded failure when the Cloudflare probe stalls", {
  timeout: 120_000,
}, async () => {
  const page = await browser.newPage({ viewport: viewports[0] });
  page.setDefaultTimeout(90_000);
  await mockApi(page, { cloudflareProbeDelayMs: 100 });
  await page.route("https://speed.cloudflare.com/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/__down") {
      await route.abort("timedout");
      return;
    }
    await route.fallback();
  });

  await page.goto(`${baseUrl}/speedtest`);
  await page.getByTestId("button-start-speedtest").click();
  await page.getByRole("alert").waitFor({ timeout: 5_000 });
  assert.match(await page.getByText("Test interrupted", { exact: true }).textContent(), /Test interrupted/);
  await page.close();
});
