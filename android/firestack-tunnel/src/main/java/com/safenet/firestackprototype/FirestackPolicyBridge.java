package com.safenet.firestackprototype;

import android.util.Log;

import com.celzero.firestack.backend.Backend;
import com.celzero.firestack.backend.DNSOpts;
import com.celzero.firestack.backend.DNSSummary;
import com.celzero.firestack.backend.Gostr;
import com.celzero.firestack.backend.ServerSummary;
import com.celzero.firestack.backend.Tab;
import com.celzero.firestack.intra.Bridge;
import com.celzero.firestack.intra.Mark;
import com.celzero.firestack.intra.PreMark;
import com.celzero.firestack.intra.SocketSummary;
import com.safenet.dns.DnsFirewall;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.charset.StandardCharsets;

/** Maps the prototype firewall snapshot onto Firestack's DNS and flow callbacks. */
final class FirestackPolicyBridge implements Bridge {
    private static final String TAG = "FirestackCompat";
    private static final String DNS_VIRTUAL_IP = "10.111.0.1";
    private static final String SAMPLE_POLICY =
        "{\"settings\":{\"firewallEnabled\":true,\"preventDnsOverrides\":true}," +
        "\"rules\":[{\"id\":1,\"sourceInterface\":\"any\",\"sourceAddress\":\"Any\"," +
        "\"destinationInterface\":\"any\",\"destinationAddress\":\"192.0.2.1\"," +
        "\"service\":\"all\",\"action\":\"deny\",\"priority\":100}]," +
        "\"blocklists\":[{\"type\":\"domain\",\"content\":\"example.com\"," +
        "\"action\":\"block\",\"isActive\":true}]}";

    private final FirestackVpnService service;
    private final DnsFirewall firewall;

    FirestackPolicyBridge(FirestackVpnService service) throws Exception {
        this.service = service;
        this.firewall = DnsFirewall.fromJson(SAMPLE_POLICY);
    }

    static String samplePolicy() {
        return SAMPLE_POLICY;
    }

    @Override public void bind4(String address, String source, long fd) { }
    @Override public void bind6(String address, String source, long fd) { }

    @Override
    public void protect(String protocol, long fd) {
        if (!service.protect((int) fd)) {
            Log.w(TAG, "Could not protect an upstream socket");
        }
    }

    @Override public void log(int level, Gostr message) {
        Log.d(TAG, message == null ? "" : message.string());
    }

    @Override
    public DNSOpts onQuery(Gostr uid, Gostr domain, long qtype) {
        DNSOpts options = new DNSOpts();
        String name = value(domain);
        try {
            byte[] query = dnsQuestion(name, (int) qtype);
            if (firewall.evaluate(query, "10.111.0.2", DNS_VIRTUAL_IP) == DnsFirewall.Decision.BLOCK) {
                options.setTIDCSV(Backend.BlockAll);
            }
        } catch (Exception error) {
            options.setTIDCSV(Backend.BlockAll);
            Log.w(TAG, "Fail-closed DNS policy error", error);
        }
        return options;
    }

    @Override public DNSOpts onUpstreamAnswer(DNSSummary summary, Gostr received) {
        return new DNSOpts();
    }
    @Override public void onResponse(DNSSummary summary) { }
    @Override public void onDNSAdded(Gostr id) { }
    @Override public void onDNSRemoved(Gostr id) { }
    @Override public void onDNSStopped() { }
    @Override public void onProxiesStopped() { }
    @Override public void onProxyAdded(Gostr id) { }
    @Override public void onProxyRemoved(Gostr id) { }
    @Override public void onProxyStopped(Gostr id) { }
    @Override public void onSocketClosed(SocketSummary summary) { }
    @Override public void onSvcComplete(ServerSummary summary) { }
    @Override public void postFlow(Mark mark) { }

    @Override
    public PreMark preflow(int protocol, int uid, Gostr source, Gostr destination) {
        PreMark mark = new PreMark();
        mark.setUID(Integer.toString(uid));
        mark.setIsUidSelf(false);
        return mark;
    }

    @Override
    public Mark flow(int protocol, int uid, Gostr source, Gostr destination,
                     Gostr originalDestinations, Gostr domains, Gostr probableDomains,
                     Gostr blocklists) {
        Endpoint src = endpoint(value(source));
        Endpoint dst = endpoint(value(destination));
        String proto = protocol == 6 ? "tcp" : protocol == 17 ? "udp" : "icmp";
        boolean block = firewall.evaluateNetworkAccessRule(
            src.address, dst.address, proto, dst.port) == DnsFirewall.Decision.BLOCK;
        Mark mark = new Mark();
        mark.setUID(Integer.toString(uid));
        mark.setPIDCSV(block ? Backend.Block : Backend.Base);
        return mark;
    }

    @Override
    public Mark inflow(int protocol, int uid, Gostr source, Gostr destination) {
        Mark mark = new Mark();
        mark.setUID(Integer.toString(uid));
        mark.setPIDCSV(Backend.Base);
        return mark;
    }

    @Override
    public Tab svcRoute(String service, String pid, String network, String source, String destination) {
        return new Tab();
    }

    private static String value(Gostr value) {
        return value == null ? "" : value.string();
    }

    private static byte[] dnsQuestion(String domain, int qtype) throws Exception {
        String normalized = domain.trim().toLowerCase(java.util.Locale.ROOT);
        if (normalized.isEmpty() || normalized.length() > 253) throw new IllegalArgumentException("Invalid DNS name");
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(bytes);
        out.writeShort(0);
        out.writeShort(0x0100);
        out.writeShort(1);
        out.writeShort(0);
        out.writeShort(0);
        out.writeShort(0);
        for (String label : normalized.split("\\.")) {
            byte[] raw = label.getBytes(StandardCharsets.US_ASCII);
            if (raw.length == 0 || raw.length > 63) throw new IllegalArgumentException("Invalid DNS label");
            out.writeByte(raw.length);
            out.write(raw);
        }
        out.writeByte(0);
        out.writeShort(qtype > 0 && qtype <= 65535 ? qtype : 1);
        out.writeShort(1);
        return bytes.toByteArray();
    }

    private static Endpoint endpoint(String input) {
        if (input.startsWith("[")) {
            int end = input.indexOf(']');
            if (end > 0) {
                int port = end + 1 < input.length() ? parsePort(input.substring(end + 2)) : 0;
                return new Endpoint(input.substring(1, end), port);
            }
        }
        int colon = input.lastIndexOf(':');
        if (colon > 0 && input.indexOf(':') == colon) {
            return new Endpoint(input.substring(0, colon), parsePort(input.substring(colon + 1)));
        }
        return new Endpoint(input, 0);
    }

    private static int parsePort(String value) {
        try { return Integer.parseInt(value); }
        catch (NumberFormatException ignored) { return 0; }
    }

    private static final class Endpoint {
        final String address;
        final int port;
        Endpoint(String address, int port) {
            this.address = address;
            this.port = port;
        }
    }
}
