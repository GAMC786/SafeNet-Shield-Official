import type { Express } from "express";

export type MobileAuthConfigEnvironment = NodeJS.ProcessEnv;

export function createPublicMobileAuthConfig(
  env: MobileAuthConfigEnvironment,
  _apiOrigin: string,
) {
  const googleClientId = (env.GOOGLE_WEB_CLIENT_ID ?? env.GOOGLE_CLIENT_ID)?.trim() ?? "";
  if (!googleClientId) return null;

  return {
    googleClientId,
  };
}

export function registerMobileAuthConfigRoute(
  app: Express,
  env: MobileAuthConfigEnvironment = process.env,
) {
  app.get("/api/auth/config", (req, res) => {
    const host = req.get("x-forwarded-host")?.split(",")[0]?.trim()
      || req.get("host");
    if (!host) {
      return res.status(503).json({
        message: "SafeNet public authentication settings are unavailable.",
      });
    }

    const protocol = req.protocol === "http" ? "http" : "https";
    const config = createPublicMobileAuthConfig(env, `${protocol}://${host}`);
    if (!config) {
      return res.status(503).json({
        message: "SafeNet public authentication settings are unavailable.",
      });
    }

    return res
      .set("Cache-Control", "no-store")
      .json(config);
  });
}
