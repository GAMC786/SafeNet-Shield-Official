package com.safenet.dns;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Stores a user-imported WireGuard profile encrypted with a non-exportable Keystore key. */
final class WireGuardProfileStore {
    private static final String PREFS = "safenet_wireguard";
    private static final String PROFILE = "encrypted_profile";
    private static final String KEY_ALIAS = "safenet_wireguard_profile";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int MAX_PROFILE_BYTES = 64 * 1024;

    private WireGuardProfileStore() {}

    static synchronized void save(Context context, String profile) throws Exception {
        if (profile == null || profile.trim().isEmpty()) {
            throw new IllegalArgumentException("The WireGuard profile is empty.");
        }
        byte[] cleartext = profile.getBytes(StandardCharsets.UTF_8);
        if (cleartext.length > MAX_PROFILE_BYTES) {
            throw new IllegalArgumentException("The WireGuard profile is too large.");
        }
        byte[] iv = new byte[IV_BYTES];
        new SecureRandom().nextBytes(iv);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getKey(), new GCMParameterSpec(TAG_BITS, iv));
        byte[] ciphertext = cipher.doFinal(cleartext);
        byte[] payload = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, payload, 0, iv.length);
        System.arraycopy(ciphertext, 0, payload, iv.length, ciphertext.length);
        if (!preferences(context).edit()
                .putString(PROFILE, Base64.encodeToString(payload, Base64.NO_WRAP))
                .commit()) {
            throw new IllegalStateException("Android did not save the encrypted WireGuard profile.");
        }
    }

    static synchronized String load(Context context) throws Exception {
        String encoded = preferences(context).getString(PROFILE, null);
        if (encoded == null) return null;
        byte[] payload = Base64.decode(encoded, Base64.NO_WRAP);
        if (payload.length <= IV_BYTES) {
            throw new IllegalStateException("The saved WireGuard profile is damaged.");
        }
        byte[] iv = new byte[IV_BYTES];
        byte[] ciphertext = new byte[payload.length - IV_BYTES];
        System.arraycopy(payload, 0, iv, 0, iv.length);
        System.arraycopy(payload, iv.length, ciphertext, 0, ciphertext.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getKey(), new GCMParameterSpec(TAG_BITS, iv));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }

    static synchronized boolean hasProfile(Context context) {
        return preferences(context).contains(PROFILE);
    }

    static synchronized void clear(Context context) {
        preferences(context).edit().remove(PROFILE).commit();
        try {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
            // The encrypted profile is removed even if the unused key cannot be deleted.
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static SecretKey getKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = store.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
            store.deleteEntry(KEY_ALIAS);
        }
        KeyGenerator generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }
}
