---
name: Android DNS-only VPN path
description: SafeNet's Android user-facing VPN is now the local DNS-only tunnel, not WireGuard.
---

The user chose to replace the Android WireGuard tunnel with SafeNet's local DNS-only VPN. The local tunnel captures direct UDP/TCP port 53 requests and forwards them through the selected resolver; it does not connect to a remote VPN server, and app-owned encrypted DNS or other VPNs may bypass it. Keep WireGuard source/configuration only for compatibility unless the user separately asks to remove it.

**Why:** The user explicitly chose the DNS-only tunnel over retaining WireGuard, accepting the loss of the remote tunnel.

**How to apply:** Expose one Android VPN control for the local DNS filter, require Android VPN consent, show its live state and bypass limits, and never describe it as a remote VPN.

The user later selected a full-device SOCKS5 tunnel using SafeNet's existing Android VPN engine, but confirmed no SOCKS5 server is available and chose to keep the current VPN until one is ready.

**Why:** Tun2Socks is a client-side packet-to-proxy engine, not a proxy server; switching without an endpoint could leave the phone without connectivity.

**How to apply:** Do not replace or disable the current VPN until a reachable SOCKS5 endpoint can be configured and verified. Keep proxy credentials device-local and out of the app source and chat.

Railway's public TCP proxy does not accept inbound UDP, so it cannot host the selected full-device SOCKS5 mode.

**Why:** SOCKS5 UDP forwarding needs inbound UDP at the proxy; no UDP-capable hosting integration is connected.

**How to apply:** Re-check provider protocol support before provisioning. Never present a TCP-only Railway proxy as a complete device VPN.