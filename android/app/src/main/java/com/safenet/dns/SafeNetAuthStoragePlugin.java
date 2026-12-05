package com.safenet.dns;

import android.content.SharedPreferences;
import android.content.Context;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name = "SafeNetAuthStorage")
public class SafeNetAuthStoragePlugin extends Plugin {
    private static final String PREFS_NAME = "safenet_auth_secure";
    private static final Set<String> ALLOWED_KEYS = new HashSet<>(Arrays.asList(
        "safenet_session_token"
    ));

    private interface SecurePreferenceOperation<T> {
        T run(SharedPreferences preferences) throws Exception;
    }

    private SharedPreferences getSecurePreferences() throws Exception {
        MasterKey masterKey = new MasterKey.Builder(getContext())
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build();
        return EncryptedSharedPreferences.create(
            getContext(),
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        );
    }

    private <T> T withRecoverablePreferences(SecurePreferenceOperation<T> operation) throws Exception {
        try {
            return operation.run(getSecurePreferences());
        } catch (Exception firstError) {
            // Android can restore the encrypted preference file without its device-bound
            // Keystore key. Clear only SafeNet's session-token file, then initialize it again.
            boolean cleared = getContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .clear()
                .commit();
            if (!cleared) {
                throw new IllegalStateException("Could not reset secure authentication storage.", firstError);
            }
            return operation.run(getSecurePreferences());
        }
    }

    private String validateKey(PluginCall call) {
        String key = call.getString("key", "");
        if (!ALLOWED_KEYS.contains(key)) {
            call.reject("Unsupported authentication storage key.");
            return null;
        }
        return key;
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = validateKey(call);
        if (key == null) return;
        try {
            JSObject result = new JSObject();
            result.put("value", withRecoverablePreferences(preferences -> preferences.getString(key, null)));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Secure authentication storage is unavailable.", error);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = validateKey(call);
        if (key == null) return;
        String value = call.getString("value");
        if (value == null || value.length() > 8192) {
            call.reject("Authentication storage value is invalid.");
            return;
        }
        try {
            withRecoverablePreferences(preferences -> {
                if (!preferences.edit().putString(key, value).commit()) {
                    throw new IllegalStateException("Could not save the authentication session.");
                }
                return null;
            });
            call.resolve();
        } catch (Exception error) {
            call.reject("Secure authentication storage is unavailable.", error);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = validateKey(call);
        if (key == null) return;
        try {
            withRecoverablePreferences(preferences -> {
                if (!preferences.edit().remove(key).commit()) {
                    throw new IllegalStateException("Could not remove the authentication session.");
                }
                return null;
            });
            call.resolve();
        } catch (Exception error) {
            call.reject("Secure authentication storage is unavailable.", error);
        }
    }
}
