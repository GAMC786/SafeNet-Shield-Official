package com.safenet.dns;

import android.content.Intent;
import android.net.VpnService;
import android.app.Activity;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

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
    public void start(PluginCall call) {
        String resolverType = call.getString("type");
        String primaryAddress = call.getString("primaryAddress");
        if (resolverType == null || primaryAddress == null || primaryAddress.trim().isEmpty()) {
            call.reject("Select an active DNS server before starting SafeNet DNS and Firewall.");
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
                "Android VPN permission was canceled. SafeNet protection remains off; try again to enable it.",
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
                getContext().startService(new Intent(getContext(), SafeNetLocalVpnService.class)
                    .setAction(SafeNetLocalVpnService.ACTION_STOP));
                long deadline = System.currentTimeMillis() + 5000;
                while (SafeNetLocalVpnService.isRunningNow() && System.currentTimeMillis() < deadline) {
                    Thread.sleep(100);
                }
                if (SafeNetLocalVpnService.isRunningNow()) {
                    call.reject("SafeNet could not stop its local DNS and Firewall tunnel.", "LOCAL_VPN_STOP_FAILED");
                    return;
                }
                lastError = null;
                call.resolve(status());
            } catch (Exception error) {
                lastError = "SafeNet could not stop its local DNS and Firewall tunnel.";
                call.reject(lastError, "LOCAL_VPN_STOP_FAILED");
            }
        });
    }

    private JSObject status() {
        JSObject result = new JSObject();
        boolean connected = SafeNetLocalVpnService.isRunningNow();
        result.put("connected", connected);
        result.put("shouldRecover", SafeNetLocalVpnService.shouldRecover(getContext()));
        result.put("mode", "local_dns");
        String serviceError = SafeNetLocalVpnService.getLastErrorMessage();
        String error = lastError != null ? lastError : serviceError;
        if (error != null) result.put("error", error);
        return result;
    }

    private void startBackend(PluginCall call) {
        BACKEND_EXECUTOR.execute(() -> {
            try {
                lastError = null;
                Intent intent = new Intent(getContext(), SafeNetLocalVpnService.class)
                    .setAction(SafeNetLocalVpnService.ACTION_START)
                    .putExtra("resolverType", call.getString("type"))
                    .putExtra("primaryAddress", call.getString("primaryAddress"))
                    .putExtra("secondaryAddress", call.getString("secondaryAddress"));
                ContextCompat.startForegroundService(getContext(), intent);
                long deadline = System.currentTimeMillis() + 15000;
                while (!SafeNetLocalVpnService.isRunningNow() &&
                        SafeNetLocalVpnService.getLastErrorMessage() == null &&
                        System.currentTimeMillis() < deadline) {
                    Thread.sleep(100);
                }
                if (!SafeNetLocalVpnService.isRunningNow()) {
                    String startError = SafeNetLocalVpnService.getLastErrorMessage();
                    call.reject(startError == null
                        ? "SafeNet DNS and Firewall did not start in time."
                        : startError, "LOCAL_VPN_START_FAILED");
                    return;
                }
                lastError = null;
                call.resolve(status());
            } catch (Exception error) {
                lastError = error.getMessage() == null
                    ? "SafeNet DNS and Firewall could not start."
                    : error.getMessage();
                call.reject(lastError, "LOCAL_VPN_START_FAILED");
            }
        });
    }
}
