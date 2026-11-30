package com.safenet.dns;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import java.security.InvalidKeyException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Stores the last authenticated firewall snapshot for offline VPN operation.
 * The encryption key is non-exportable and lives in Android Keystore.
 */
final class FirewallConfigStore {
    private static final String TAG = "FirewallConfigStore";
    private static final String PREFS_NAME = "safenet_vpn";
    private static final String PREF_FIREWALL_CONFIG = "firewall_config";
    private static final String KEY_ALIAS = "safenet_firewall_config";
    private static final int GCM_TAG_BITS = 128;
    private static final int IV_BYTES = 12;
    private static volatile DnsFirewall cachedFirewall;
    private static volatile String cachedSerialized;

    private FirewallConfigStore() {}

    static synchronized void save(Context context, String serialized) throws org.json.JSONException {
        DnsFirewall firewall = DnsFirewall.fromJson(serialized);
        try {
            byte[] payload;
            try {
                payload = encrypt(serialized);
            } catch (InvalidKeyException invalidKey) {
                // Android can leave an alias behind after a key is invalidated
                // or becomes unreadable. Replace only that unusable key, then
                // retry once with the latest server-provided snapshot.
                Log.w(TAG, "Replacing an unusable firewall encryption key.", invalidKey);
                deleteKey();
                try {
                    payload = encrypt(serialized);
                } catch (Exception retryError) {
                    retryError.addSuppressed(invalidKey);
                    throw retryError;
                }
            }
            boolean saved = preferences(context).edit()
                .putString(PREF_FIREWALL_CONFIG, Base64.encodeToString(payload, Base64.NO_WRAP))
                .commit();
            if (!saved) {
                throw new IllegalStateException("Android did not persist the firewall rules.");
            }
            cachedFirewall = firewall;
            cachedSerialized = serialized;
        } catch (org.json.JSONException error) {
            throw error;
        } catch (Exception error) {
            Log.e(TAG, "Unable to securely save firewall rules.", error);
            if (error instanceof IllegalStateException) {
                throw (IllegalStateException) error;
            }
            String failureType = error.getClass().getSimpleName();
            Throwable cause = error.getCause();
            if (cause != null) {
                failureType += " caused by " + cause.getClass().getSimpleName();
            }
            throw new IllegalStateException(
                "Unable to securely save firewall rules (" + failureType + ").",
                error
            );
        }
    }

    static synchronized DnsFirewall load(Context context) {
        if (cachedFirewall != null) {
            return cachedFirewall;
        }
        String encoded = preferences(context).getString(PREF_FIREWALL_CONFIG, null);
        if (encoded == null || encoded.trim().isEmpty()) {
            // A missing authenticated policy must never silently disable
            // system-wide DNS blocking while the VPN is active.
            cachedFirewall = DnsFirewall.failClosed();
            cachedSerialized = null;
            return cachedFirewall;
        }
        try {
            byte[] payload = Base64.decode(encoded, Base64.NO_WRAP);
            if (payload.length <= IV_BYTES) {
                cachedFirewall = DnsFirewall.failClosed();
                cachedSerialized = null;
                return cachedFirewall;
            }
            byte[] iv = new byte[IV_BYTES];
            byte[] encrypted = new byte[payload.length - IV_BYTES];
            System.arraycopy(payload, 0, iv, 0, IV_BYTES);
            System.arraycopy(payload, IV_BYTES, encrypted, 0, encrypted.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            String serialized = new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
            cachedFirewall = DnsFirewall.fromJson(serialized);
            cachedSerialized = serialized;
            return cachedFirewall;
        } catch (Exception error) {
            // A damaged or tampered cached policy must not turn protection off.
            cachedFirewall = DnsFirewall.failClosed();
            cachedSerialized = null;
            return cachedFirewall;
        }
    }

    static synchronized String loadSerialized(Context context) {
        load(context);
        return cachedSerialized;
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private static SecretKey getKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            try {
                KeyStore.Entry entry = keyStore.getEntry(KEY_ALIAS, null);
                if (entry instanceof KeyStore.SecretKeyEntry) {
                    return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
                }
            } catch (Exception error) {
                Log.w(TAG, "Existing firewall encryption key could not be read.", error);
            }
            keyStore.deleteEntry(KEY_ALIAS);
        }
        return generateKey();
    }

    private static byte[] encrypt(String serialized) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        // Android Keystore requires it to generate the nonce when randomized
        // encryption is enabled (the default for keys created above).
        cipher.init(Cipher.ENCRYPT_MODE, getKey());
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_BYTES) {
            throw new IllegalStateException("Android Keystore returned an invalid firewall encryption IV.");
        }
        byte[] encrypted = cipher.doFinal(serialized.getBytes(StandardCharsets.UTF_8));
        byte[] payload = new byte[iv.length + encrypted.length];
        System.arraycopy(iv, 0, payload, 0, iv.length);
        System.arraycopy(encrypted, 0, payload, iv.length, encrypted.length);
        return payload;
    }

    private static void deleteKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            keyStore.deleteEntry(KEY_ALIAS);
        }
    }

    private static SecretKey generateKey() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore"
        );
        generator.init(new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setUserAuthenticationRequired(false)
            .build());
        return generator.generateKey();
    }
}