package com.safenet.firestackprototype;

import com.celzero.firestack.backend.DNSResolver;
import com.celzero.firestack.backend.Tab;
import com.celzero.firestack.intra.Bridge;
import com.celzero.firestack.intra.DefaultDNS;
import com.celzero.firestack.intra.Intra;
import com.celzero.firestack.intra.Tunnel;

/**
 * Compile-time compatibility seam for the three systems SafeNet would need to
 * connect: the TUN engine, DNS resolver registry, and firewall route decision.
 */
final class FirestackApiSurface {
    private FirestackApiSurface() {}

    static Tunnel connectTun(
        long tunFd,
        long networkMtu,
        long tunnelMtu,
        String interfaceAddresses,
        DefaultDNS dns,
        Bridge callbacks
    ) throws Exception {
        return Intra.connect(tunFd, networkMtu, tunnelMtu, interfaceAddresses, "", dns, callbacks);
    }

    static DNSResolver dnsResolver(Tunnel tunnel) throws Exception {
        return tunnel.getResolver();
    }

    static Tab firewallRouteDecision(boolean block) {
        Tab decision = new Tab();
        decision.setBlock(block);
        return decision;
    }
}
