---
name: Android DNS-only VPN path
description: SafeNet's Android user-facing VPN is now the local DNS-only tunnel, not WireGuard.
---

The user chose to replace the Android WireGuard tunnel with SafeNet's local DNS-only VPN. The local tunnel captures direct UDP/TCP port 53 requests and forwards them through the selected resolver; it does not connect to a remote VPN server, and app-owned encrypted DNS or other VPNs may bypass it. Keep WireGuard source/configuration only for compatibility unless the user separately asks to remove it.

**Why:** The user explicitly chose the DNS-only tunnel over retaining WireGuard, accepting the loss of the remote tunnel.

**How to apply:** Expose one Android VPN control for the local DNS filter, require Android VPN consent, show its live state and bypass limits, and never describe it as a remote VPN.

The user has now reaffirmed DNS and Firewall protection only and specified AdGuard DNS.io as the resolver through SafeNet's local Android VPN. Do not require a WireGuard peer or remote VPN server.

**Why:** The user chose local DNS and firewall protection rather than a remote tunnel and requested AdGuard DNS with SafeNet's firewall.

**How to apply:** Use the official AdGuard DNS endpoint through the local VPN's protected resolver sockets, sync the firewall snapshot before starting routes, and describe that no remote VPN server or IP-hiding tunnel is provided.