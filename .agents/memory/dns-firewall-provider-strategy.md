---
name: DNS Firewall provider strategy
description: The chosen architecture for applying SafeNet DNS rules through family DNS provider APIs.
---

Prefer provider-hosted encrypted DNS options over requiring a separate SafeNet resolver host. The user said they cannot pay for DigitalOcean and do not know how to set up a server; OpenDNS Home/FamilyShield remains plain DNS because it has no public DoT endpoint.

**Why:** The user asked for TLS support across existing DNS providers, then explained that separate paid hosting and server setup are not feasible.

**How to apply:** Use verified provider DoT hostnames for Android Private DNS where available, preserve other supported transports, and do not suggest a paid resolver host unless the user asks to revisit hosting.

Prioritize selective DNS-name filtering over broad port blocking. The user chose to remove the encrypted-DNS port-blocking control.

**Why:** The user said SafeNet should focus on filtering rather than overblocking.

**How to apply:** Keep SafeNet's normal protection focused on DNS queries and domain rules. Do not add broad port-wide blocking unless the user asks for it again.
