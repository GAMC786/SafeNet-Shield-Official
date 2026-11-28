---
name: Android runtime auth configuration
description: Packaged Android builds need public Clerk and Supabase settings before React mounts.
---

Native APK builds cannot assume GitHub Actions has the Replit Vite variables. Before importing the app, the client must load only public authentication settings from the HTTPS backend; configuration failures must show a visible retry state rather than leave a blank WebView. Register mobile-origin CORS middleware before `/api/auth/config`, or WebView requests fail despite the endpoint itself returning HTTP 200.

**Why:** The signed APK previously lacked auth client settings, and a later route-order regression let the auth config endpoint respond without CORS headers. In both cases the WebView could not finish startup despite APK installation and the endpoint being reachable.

**How to apply:** Keep `/api/auth/config` unauthenticated, CORS-allowed for Capacitor localhost origins, and limited to publishable values. Ensure the request-origin middleware is registered first; publish backend changes before building a replacement APK.