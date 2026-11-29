package com.safenet.dns;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.security.SecureRandom;

@RunWith(AndroidJUnit4.class)
public final class SafeNetWireGuardProfileInstrumentationTest {
    private Context context;

    @Before
    public void clearSavedProfile() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        WireGuardProfileStore.clear(context);
    }

    @After
    public void removeSavedProfile() {
        WireGuardProfileStore.clear(context);
    }

    @Test
    public void missingPeerFailsClosedWithoutStartingVpn() throws Exception {
        assertFalse(SafeNetWireGuardController.isRunning(context));
        assertNotNull(SafeNetWireGuardController.statusError(context));
        try {
            SafeNetWireGuardController.start(context, "plain", "1.1.1.1", null);
            fail("Starting without an imported peer should fail.");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("Import a WireGuard peer profile"));
        }
        assertFalse(SafeNetWireGuardController.isRunning(context));
    }

    @Test
    public void profileIsEncryptedAndFullRoutesAreRequired() throws Exception {
        String profile = validFullTunnelProfile();
        SafeNetWireGuardController.saveProfile(context, profile);
        assertTrue(WireGuardProfileStore.hasProfile(context));
        assertEquals(profile, WireGuardProfileStore.load(context));

        SharedPreferences preferences =
                context.getSharedPreferences("safenet_wireguard", Context.MODE_PRIVATE);
        String stored = preferences.getString("encrypted_profile", "");
        assertFalse("The private key must not be stored as plaintext.",
                stored.contains(profile.split("PrivateKey=")[1].split("\\n")[0]));
        assertFalse("The profile itself must not be stored as plaintext.", stored.contains(profile));

        WireGuardProfileStore.clear(context);
        String partialRouteProfile = profile.replace("AllowedIPs=0.0.0.0/0, ::/0", "AllowedIPs=0.0.0.0/0");
        try {
            SafeNetWireGuardController.saveProfile(context, partialRouteProfile);
            fail("An IPv4-only profile must not be accepted as a full-device tunnel.");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("both 0.0.0.0/0 and ::/0"));
        }
        assertFalse(WireGuardProfileStore.hasProfile(context));
    }

    @Test
    public void invalidProfileErrorsDoNotEchoPrivateInput() throws Exception {
        String privateInput = "not-a-valid-private-key";
        try {
            SafeNetWireGuardController.saveProfile(context,
                    "[Interface]\nPrivateKey=" + privateInput + "\n");
            fail("An invalid profile must be rejected.");
        } catch (IllegalArgumentException expected) {
            assertFalse(expected.getMessage().contains(privateInput));
        }
        assertFalse(WireGuardProfileStore.hasProfile(context));
    }

    private static String validFullTunnelProfile() {
        return "[Interface]\n"
                + "PrivateKey=" + randomKey() + "\n"
                + "Address=10.66.66.2/32, fd42:5341:4645::2/128\n"
                + "DNS=198.18.0.1\n\n"
                + "[Peer]\n"
                + "PublicKey=" + randomKey() + "\n"
                + "Endpoint=192.0.2.1:51820\n"
                + "AllowedIPs=0.0.0.0/0, ::/0\n"
                + "PersistentKeepalive=25\n";
    }

    private static String randomKey() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.encodeToString(bytes, Base64.NO_WRAP);
    }
}
