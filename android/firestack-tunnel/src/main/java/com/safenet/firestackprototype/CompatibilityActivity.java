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
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.TextView;
import android.text.util.Linkify;
import android.text.method.LinkMovementMethod;

import com.celzero.firestack.intra.DefaultDNS;
import com.celzero.firestack.intra.Intra;

/** Loads Firestack's published Android bindings and checks its DNS API. */
public final class CompatibilityActivity extends Activity {
    private static final int VPN_PERMISSION_REQUEST = 51;
    private static final String PREFS = "firestack-test-settings";
    private static final String DEFAULT_RETHINK_DOH = "https://sky.rethinkdns.com/dns-query";
    private TextView result;
    private Spinner dnsProvider;
    private TextView rethinkUrlLabel;
    private TextView rethinkHelp;
    private EditText rethinkUrl;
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
        heading.setText("SafeNet DNS VPN prototype");
        heading.setTextSize(20);
        layout.addView(heading);

        TextView scope = new TextView(this);
        scope.setText("Isolated DNS-only VPN test. It routes only the test DNS addresses, " +
            "uses the selected RethinkDNS or AdGuard DoH resolver, and checks a SafeNet sample firewall policy. " +
            "Turn Android Private DNS off for policy testing. This does not replace SafeNet's VPN. " +
            "After starting, try google.com, then " +
            "example.com; stop the test to restore normal DNS.");
        scope.setPadding(0, pad, 0, pad);
        layout.addView(scope);

        TextView providerLabel = new TextView(this);
        providerLabel.setText("DNS provider");
        layout.addView(providerLabel);

        dnsProvider = new Spinner(this);
        ArrayAdapter<String> providers = new ArrayAdapter<>(this,
            android.R.layout.simple_spinner_item,
            new String[]{"RethinkDNS custom DoH", "AdGuard DNS"});
        providers.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        dnsProvider.setAdapter(providers);
        layout.addView(dnsProvider);

        rethinkUrlLabel = new TextView(this);
        rethinkUrlLabel.setText("RethinkDNS DoH URL (paste a custom stamp URL)");
        layout.addView(rethinkUrlLabel);
        rethinkHelp = new TextView(this);
        rethinkHelp.setText("Create a custom blocklist URL at https://rethinkdns.com/configure");
        rethinkHelp.setAutoLinkMask(Linkify.WEB_URLS);
        rethinkHelp.setMovementMethod(LinkMovementMethod.getInstance());
        layout.addView(rethinkHelp);
        rethinkUrl = new EditText(this);
        rethinkUrl.setSingleLine(true);
        rethinkUrl.setInputType(android.text.InputType.TYPE_CLASS_TEXT |
            android.text.InputType.TYPE_TEXT_VARIATION_URI);
        layout.addView(rethinkUrl);
        android.content.SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        dnsProvider.setSelection(prefs.getInt("provider", 0));
        rethinkUrl.setText(prefs.getString("rethink_url", DEFAULT_RETHINK_DOH));
        dnsProvider.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, android.view.View view, int position, long id) {
                int visibility = position == 0 ? android.view.View.VISIBLE : android.view.View.GONE;
                rethinkUrlLabel.setVisibility(visibility);
                rethinkHelp.setVisibility(visibility);
                rethinkUrl.setVisibility(visibility);
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) { }
        });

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
        int providerIndex = dnsProvider.getSelectedItemPosition();
        String endpoint = rethinkUrl.getText().toString().trim();
        if (providerIndex == 0 && endpoint.isEmpty()) {
            result.setText("Enter a RethinkDNS HTTPS resolver URL first.");
            return;
        }
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putInt("provider", providerIndex)
            .putString("rethink_url", endpoint)
            .apply();
        Intent intent = new Intent(this, FirestackVpnService.class)
            .setAction(FirestackVpnService.ACTION_START)
            .putExtra(FirestackVpnService.EXTRA_DNS_PROVIDER,
                providerIndex == 0 ? FirestackVpnService.PROVIDER_RETHINK : FirestackVpnService.PROVIDER_ADGUARD)
            .putExtra(FirestackVpnService.EXTRA_DNS_ENDPOINT, endpoint);
        androidx.core.content.ContextCompat.startForegroundService(this, intent);
        result.setText("Starting selected DNS provider. Android will show its VPN indicator.");
    }

    @Override
    protected void onDestroy() {
        if (statusReceiverRegistered) unregisterReceiver(statusReceiver);
        super.onDestroy();
    }
}
