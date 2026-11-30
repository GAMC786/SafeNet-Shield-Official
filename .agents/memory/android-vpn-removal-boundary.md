---
name: Android VPN scope
description: SafeNet's phone-only local VPN and DNS-filtering boundary.
---

The user asked SafeNet to use a phone-only local Android VPN for DNS and Firewall protection, without WireGuard, an external VPN server, or AdGuard VPN Tunnel. Use AdGuard DNS.io as the upstream and keep SafeNet's firewall active. Offer Android Private DNS separately as System mode. App-owned DoH/DoT can bypass DNS filtering, and HTTPS payloads are not inspected.

**Why:** the user has no Linux VPN server and explicitly chose protecting only the phone. Android requires VPN consent, and ordinary apps cannot silently change the system Private DNS provider.

**How to apply:** Keep local TCP/UDP forwarding, DNS capture, encrypted Family upstream, Private DNS System mode, clear bypass warnings, and Android verification together. Do not restore Windscribe or AdGuard VPN Tunnel.

The user chose linked SafeNet Private DNS and local VPN controls, accepting Android Settings confirmation when required. Enabling either control should confirm that a Private DNS hostname is active before starting the local VPN; turning either off stops the local VPN first and may require a manual Android Settings change.

**Why:** The user wants both protections to turn on together but approved Android's confirmation step because ordinary apps cannot always change the protected system setting.

**How to apply:** Preserve an already-active Android hostname, start routing only after confirmation and firewall sync, and never claim both protections are off until Android reports Private DNS is off.

The user named the linked control “SafeNet Private DNS (VPN Compatibility Mode).”

**Why:** The user specified this exact product label.

**How to apply:** Use this name for the Dashboard control and related user-facing explanations.

The user chose a separate SafeNet DNS Firewall Quick Settings tile that toggles the currently active IPv4 or IPv6 resolver.

**Why:** The user selected toggling the active resolver instead of cycling between families or adding separate IPv4/IPv6 tiles.

**How to apply:** Route the tile through the Dashboard's existing protection flow so fresh firewall sync, EULA, App Lock, Android VPN consent, and linked Private DNS confirmation remain enforced.

**Fail-closed startup rule:** Before installing the Android VPN's default routes, fetch and sync the authenticated firewall snapshot to native storage. Do not start device-wide routing while the native policy is missing or still loading.

**Why:** The native firewall intentionally blocks DNS when its encrypted policy snapshot is absent; enabling the VPN before the Dashboard's asynchronous sync finishes can make the whole phone appear offline.

**How to apply:** The user-triggered start path must await a fresh policy fetch and native sync, and keep the toggle off with a visible error if either step fails.