package com.safenet.firestackprototype;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.VpnService;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.celzero.firestack.intra.DefaultDNS;
import com.celzero.firestack.intra.Intra;

/** Loads Firestack's published Android bindings and checks its DNS API. */
public final class CompatibilityActivity extends Activity {
    private static final int VPN_PERMISSION_REQUEST = 51;
    private TextView result;
    private boolean statusReceiverRegistered;
    private final BroadcastReceiver statusReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (FirestackVpnService.ACTION_STATUS.equals(intent.getAction())) {
                result.setText(intent.getStringExtra("status"));
            }
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        layout.setPadding(pad, pad, pad, pad);

        TextView heading = new TextView(this);
        heading.setText("Firestack compatibility preflight");
        heading.setTextSize(20);
        layout.addView(heading);

        TextView scope = new TextView(this);
        scope.setText("Isolated DNS-only VPN test. It routes only the test DNS addresses, " +
            "uses AdGuard DNS-over-HTTPS, and checks a SafeNet sample firewall policy. " +
            "It does not replace SafeNet's VPN. After starting, try google.com, then " +
            "example.com; stop the test to restore normal DNS.");
        scope.setPadding(0, pad, 0, pad);
        layout.addView(scope);

        Button run = new Button(this);
        run.setText("Check Firestack runtime");
        layout.addView(run);

        Button startVpn = new Button(this);
        startVpn.setText("Start DNS-only VPN test");
        layout.addView(startVpn);
        Button stopVpn = new Button(this);
        stopVpn.setText("Stop VPN test");
        layout.addView(stopVpn);

        result = new TextView(this);
        result.setPadding(0, pad, 0, 0);
        layout.addView(result, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(layout);
        IntentFilter statusFilter = new IntentFilter(FirestackVpnService.ACTION_STATUS);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(statusReceiver, statusFilter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(statusReceiver, statusFilter);
        }
        statusReceiverRegistered = true;

        run.setOnClickListener(view -> runProbe());
        startVpn.setOnClickListener(view -> requestVpnPermission());
        stopVpn.setOnClickListener(view -> {
            startService(new Intent(this, FirestackVpnService.class)
                .setAction(FirestackVpnService.ACTION_STOP));
            result.setText("Stop requested.");
        });
    }

    private void runProbe() {
        result.setText("Loading native library…");
        new Thread(() -> {
            String report;
            try {
                Intra.touch();
                DefaultDNS dns = Intra.newBuiltinDefaultDNS();
                if (dns == null || dns.type() == null) {
                    throw new IllegalStateException("Firestack returned no built-in DNS transport.");
                }
                report = "Native bindings loaded.\nBuilt-in DNS transport: " + dns.type().string();
            } catch (Throwable error) {
                report = "Firestack probe failed: " +
                    (error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage());
            }
            String finalReport = report;
            runOnUiThread(() -> result.setText(finalReport));
        }, "firestack-compat-probe").start();
    }

    private void requestVpnPermission() {
        Intent permission = VpnService.prepare(this);
        if (permission == null) {
            startVpnService();
        } else {
            startActivityForResult(permission, VPN_PERMISSION_REQUEST);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == VPN_PERMISSION_REQUEST) {
            if (resultCode == RESULT_OK) startVpnService();
            else result.setText("Android VPN permission was declined.");
        }
    }

    private void startVpnService() {
        Intent intent = new Intent(this, FirestackVpnService.class)
            .setAction(FirestackVpnService.ACTION_START);
        androidx.core.content.ContextCompat.startForegroundService(this, intent);
        result.setText("Starting DNS-only VPN test. Android will show its VPN indicator.");
    }

    @Override
    protected void onDestroy() {
        if (statusReceiverRegistered) unregisterReceiver(statusReceiver);
        super.onDestroy();
    }
}
