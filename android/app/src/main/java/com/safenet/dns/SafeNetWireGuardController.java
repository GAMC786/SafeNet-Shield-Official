package com.safenet.dns;

import android.content.Context;
import android.util.Base64;

import com.wireguard.android.backend.GoBackend;
import com.wireguard.android.backend.Tunnel;
import com.wireguard.config.Config;
import com.wireguard.config.InetNetwork;
import com.wireguard.config.Peer;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.StringReader;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;

final class SafeNetWireGuardController {
    private static final String TUNNEL_NAME = "safenet";
    private static GoBackend backend;
    private static Tunnel tunnel;

    private SafeNetWireGuardController() {}

    static synchronized boolean isRunning(Context context) {
        if (backend == null || tunnel == null) return false;
        try {
            return backend.getState(tunnel) == Tunnel.State.UP;
        } catch (RuntimeException error) {
            return false;
        }
    }

    static synchronized String statusError(Context context) {
        if (!WireGuardProfileStore.hasProfile(context)) {
            return "Import a WireGuard peer profile before turning on the full tunnel.";
        }
        return null;
    }

    static synchronized boolean shouldRecover(Context context) {
        return WireGuardProfileStore.hasProfile(context)
                && context.getSharedPreferences("safenet_wireguard", Context.MODE_PRIVATE)
                    .getBoolean("enabled", false)
                && !isRunning(context);
    }

    static synchronized void saveProfile(Context context, String profile) throws Exception {
        Config config = parseAndValidateProfile(profile);
        WireGuardProfileStore.save(context, profile);
    }

    static synchronized void clearProfile(Context context) throws Exception {
        stop(context);
        WireGuardProfileStore.clear(context);
    }

    static synchronized void start(Context context, String resolverType,
                                   String primaryAddress, String secondaryAddress) throws Exception {
        context.getSharedPreferences("safenet_wireguard", Context.MODE_PRIVATE)
                .edit().putBoolean("enabled", false).commit();
        String profile = WireGuardProfileStore.load(context);
        if (profile == null) {
            throw new IllegalStateException("Import a WireGuard peer profile before turning on the full tunnel.");
        }
        Config config = parseAndValidateProfile(profile);
        String resolver = resolverEnvelope(resolverType, primaryAddress, secondaryAddress);
        String firewall = FirewallConfigStore.loadSerialized(context);
        if (firewall == null) {
            throw new IllegalStateException("SafeNet could not load the authenticated firewall rules.");
        }
        try {
            backend(context).setState(tunnel(context), Tunnel.State.UP, config, resolver, firewall);
        } catch (Exception error) {
            throw new IllegalStateException(
                    "WireGuard could not start. Check the peer profile and network.");
        }
        context.getSharedPreferences("safenet_wireguard", Context.MODE_PRIVATE)
                .edit().putBoolean("enabled", true).commit();
    }

    static synchronized void stop(Context context) throws Exception {
        if (backend != null && tunnel != null && backend.getState(tunnel) == Tunnel.State.UP) {
            backend.setState(tunnel, Tunnel.State.DOWN, null);
        }
        context.getSharedPreferences("safenet_wireguard", Context.MODE_PRIVATE)
                .edit().putBoolean("enabled", false).commit();
    }

    static synchronized boolean updateFirewall(Context context, String serialized) {
        if (!isRunning(context)) return true;
        return GoBackend.updateSdnsFirewallPolicy(context, serialized);
    }

    private static GoBackend backend(Context context) {
        if (backend == null) backend = new GoBackend(context.getApplicationContext());
        return backend;
    }

    private static Tunnel tunnel(Context context) {
        if (tunnel == null) {
            tunnel = new Tunnel() {
                @Override public String getName() { return TUNNEL_NAME; }
                @Override public void onStateChange(State state) { }
            };
        }
        return tunnel;
    }

    private static void requireFullTunnelRoutes(Config config) {
        if (config.getPeers().size() != 1) {
            throw new IllegalArgumentException(
                    "Use a single WireGuard peer profile with full IPv4 and IPv6 routes.");
        }
        boolean ipv4Default = false;
        boolean ipv6Default = false;
        for (Peer peer : config.getPeers()) {
            for (InetNetwork allowedIp : peer.getAllowedIps()) {
                if (allowedIp.getMask() != 0) continue;
                InetAddress address = allowedIp.getAddress();
                if (address instanceof Inet4Address) ipv4Default = true;
                if (address instanceof Inet6Address) ipv6Default = true;
            }
        }
        if (!ipv4Default || !ipv6Default) {
            throw new IllegalArgumentException(
                    "The peer profile must contain a peer with both 0.0.0.0/0 and ::/0 routes.");
        }
    }

    private static Config parseAndValidateProfile(String profile) {
        final Config config;
        try {
            config = Config.parse(new BufferedReader(new StringReader(profile)));
        } catch (Exception error) {
            throw new IllegalArgumentException(
                    "The WireGuard profile is invalid. Import a valid full-tunnel profile again.");
        }
        requireFullTunnelRoutes(config);
        return config;
    }

    private static String resolverEnvelope(String type, String primary, String secondary) throws Exception {
        if (type == null || primary == null || primary.trim().isEmpty()) {
            throw new IllegalArgumentException("Select an active DNS server first.");
        }
        if (type.equals("sdns")) {
            if (!primary.startsWith("sdns://") || primary.length() > 4096) {
                throw new IllegalArgumentException("The selected DNS stamp is invalid.");
            }
        } else if (!type.equals("plain") && !type.equals("dot") && !type.equals("doh")) {
            throw new IllegalArgumentException("The selected DNS server uses an unsupported protocol.");
        }
        JSONObject config = new JSONObject();
        config.put("type", type);
        config.put("primaryAddress", primary);
        if (type.equals("sdns") && secondary != null && !secondary.trim().isEmpty()) {
            throw new IllegalArgumentException("The selected DNS stamp does not support a secondary endpoint.");
        }
        if (!type.equals("sdns")) {
            config.put("bootstrapIp", bootstrapAddress(type, primary));
        }
        if (secondary != null && !secondary.trim().isEmpty()) {
            String normalizedSecondary = secondary.trim();
            config.put("secondaryAddress", normalizedSecondary);
            if (!type.equals("plain")) {
                config.put("secondaryBootstrapIp", bootstrapAddress(type, normalizedSecondary));
            } else if (!isNumericAddress(normalizedSecondary)) {
                throw new IllegalArgumentException("The secondary Plain DNS endpoint must be an IP address.");
            }
        }
        byte[] bytes = config.toString().getBytes(StandardCharsets.UTF_8);
        String encoded = Base64.encodeToString(bytes,
                Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        return "sdns://safenet-config/" + encoded;
    }

    private static String bootstrapAddress(String type, String endpoint) {
        String host = endpoint.trim();
        if (type.equals("plain")) {
            if (!isNumericAddress(host)) {
                throw new IllegalArgumentException("The selected Plain DNS endpoint must be an IP address.");
            }
            return host;
        }
        if (type.equals("doh")) {
            final URI uri;
            try {
                uri = URI.create(host);
            } catch (IllegalArgumentException error) {
                throw new IllegalArgumentException("The DoH endpoint must use HTTPS.");
            }
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                    uri.getUserInfo() != null || uri.getFragment() != null) {
                throw new IllegalArgumentException("The DoH endpoint must use HTTPS.");
            }
            if (uri.getPort() == 0 || uri.getPort() > 65535) {
                throw new IllegalArgumentException("The DoH endpoint port is invalid.");
            }
            host = uri.getHost();
        }
        final InetAddress[] resolved;
        try {
            resolved = InetAddress.getAllByName(host);
        } catch (Exception error) {
            throw new IllegalArgumentException("The selected DNS server could not be resolved.");
        }
        if (resolved.length == 0) {
            throw new IllegalArgumentException("The selected DNS server could not be resolved.");
        }
        return resolved[0].getHostAddress().split("%", 2)[0];
    }

    private static boolean isNumericAddress(String address) {
        if (address.indexOf('%') >= 0) return false;
        if (address.indexOf(':') >= 0) {
            try {
                return InetAddress.getByName(address) instanceof Inet6Address;
            } catch (Exception error) {
                return false;
            }
        }
        String[] parts = address.split("\\.", -1);
        if (parts.length != 4) return false;
        for (String part : parts) {
            if (part.isEmpty() || part.length() > 3) return false;
            for (int i = 0; i < part.length(); i++) {
                if (part.charAt(i) < '0' || part.charAt(i) > '9') return false;
            }
            try {
                if (Integer.parseInt(part) > 255) return false;
            } catch (NumberFormatException error) {
                return false;
            }
        }
        return true;
    }
}
