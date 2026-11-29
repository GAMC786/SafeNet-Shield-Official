package com.safenet.dns;

import android.content.Intent;
import android.net.VpnService;
import android.app.Activity;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "SafeNetLocalVpn")
public final class SafeNetLocalVpnPlugin extends Plugin {
    private static final ExecutorService BACKEND_EXECUTOR = Executors.newSingleThreadExecutor();
    private static volatile String lastError;

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void saveProfile(PluginCall call) {
        String profile = call.getString("profile");
        try {
            SafeNetWireGuardController.saveProfile(getContext(), profile);
            lastError = null;
            call.resolve(status());
        } catch (Exception error) {
            call.reject(error.getMessage() == null
                    ? "The WireGuard profile could not be saved."
                    : error.getMessage(), "WIREGUARD_PROFILE_INVALID");
        }
    }

    @PluginMethod
    public void clearProfile(PluginCall call) {
        BACKEND_EXECUTOR.execute(() -> {
            try {
                SafeNetWireGuardController.clearProfile(getContext());
                lastError = null;
                call.resolve(status());
            } catch (Exception error) {
                lastError = "SafeNet could not stop the WireGuard tunnel before removing its profile.";
                call.reject(lastError, "WIREGUARD_PROFILE_CLEAR_FAILED");
            }
        });
    }

    @PluginMethod
    public void start(PluginCall call) {
        String resolverType = call.getString("type");
        String primaryAddress = call.getString("primaryAddress");
        if (resolverType == null || primaryAddress == null || primaryAddress.trim().isEmpty()) {
            call.reject("Select an active DNS server before starting the WireGuard tunnel.");
            return;
        }
        if (!resolverType.equals("plain") && !resolverType.equals("dot") &&
            !resolverType.equals("doh") && !resolverType.equals("sdns")) {
            call.reject("The selected DNS server uses an unsupported protocol.");
            return;
        }
        Intent permission;
        try {
            permission = VpnService.prepare(getContext());
        } catch (RuntimeException error) {
            call.reject(
                "Android could not check SafeNet VPN permission.",
                "LOCAL_VPN_PERMISSION_CHECK_FAILED",
                error
            );
            return;
        }
        if (permission == null) {
            startBackend(call);
            return;
        }
        try {
            startActivityForResult(call, permission, "vpnPermissionResult");
        } catch (RuntimeException error) {
            call.reject(
                "Android could not open the SafeNet VPN permission prompt.",
                "LOCAL_VPN_PERMISSION_PROMPT_FAILED",
                error
            );
        }
    }

    @ActivityCallback
    private void vpnPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK) {
            call.reject(
                "Android VPN permission was canceled. The WireGuard tunnel remains off; try again to enable it.",
                "VPN_PERMISSION_DENIED"
            );
            return;
        }
        startBackend(call);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        BACKEND_EXECUTOR.execute(() -> {
            try {
                SafeNetWireGuardController.stop(getContext());
                lastError = null;
                call.resolve(status());
            } catch (Exception error) {
                lastError = "SafeNet could not stop the WireGuard tunnel.";
                call.reject(lastError, "WIREGUARD_STOP_FAILED");
            }
        });
    }

    private JSObject status() {
        JSObject result = new JSObject();
        boolean connected = SafeNetWireGuardController.isRunning(getContext());
        result.put("connected", connected);
        result.put("profileConfigured", WireGuardProfileStore.hasProfile(getContext()));
        result.put("shouldRecover", SafeNetWireGuardController.shouldRecover(getContext()));
        result.put("mode", "wireguard");
        String error = lastError != null ? lastError : SafeNetWireGuardController.statusError(getContext());
        if (error != null) result.put("error", error);
        return result;
    }

    private void startBackend(PluginCall call) {
        BACKEND_EXECUTOR.execute(() -> {
            try {
                SafeNetWireGuardController.start(
                    getContext(),
                    call.getString("type"),
                    call.getString("primaryAddress"),
                    call.getString("secondaryAddress")
                );
                lastError = null;
                call.resolve(status());
            } catch (IllegalArgumentException | IllegalStateException error) {
                lastError = error.getMessage();
                call.reject(lastError, "WIREGUARD_START_FAILED");
            } catch (Exception error) {
                lastError = "WireGuard could not start. Check the peer profile and network.";
                call.reject(lastError, "WIREGUARD_START_FAILED");
        } catch (LinkageError error) {
            lastError = "The WireGuard engine is unavailable in this Android build.";
            call.reject(lastError, "WIREGUARD_ENGINE_UNAVAILABLE");
            }
        });
    }
}
