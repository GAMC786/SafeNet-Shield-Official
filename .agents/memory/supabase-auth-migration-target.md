---
name: Google-only authentication
description: SafeNet's chosen sign-in provider and session ownership.
---

Use only Google's official sign-in option; SafeNet owns account sessions and stores only hashed session tokens server-side. Preserve SafeNet account ownership by linking verified Google email addresses to existing canonical user IDs. Do not reintroduce a third-party authentication provider or email/password sign-in without a new user decision.

**Why:** The user explicitly chose Google-only sign-in and replacing SafeNet's session system after asking to remove third-party auth services.

**How to apply:** Configure Google OAuth authorized origins and Android app credentials for each environment, then verify token audiences against the configured Google client IDs. Keep historical auth tables intact unless a separate, explicit data-retention decision is made.

**Verification:** The user confirmed Google-only sign-in successfully established a SafeNet session in the preview after the preview origin was authorized.
