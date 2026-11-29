package com.safenet.firestackprototype;

import android.app.Activity;
import android.os.Bundle;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.celzero.firestack.intra.DefaultDNS;
import com.celzero.firestack.intra.Intra;

/** Loads Firestack's published Android bindings and checks its DNS API. */
public final class CompatibilityActivity extends Activity {
    private TextView result;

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
        scope.setText("This isolated build checks native loading and Firestack's DNS API. " +
            "It does not replace SafeNet's VPN or apply SafeNet firewall rules.");
        scope.setPadding(0, pad, 0, pad);
        layout.addView(scope);

        Button run = new Button(this);
        run.setText("Check Firestack runtime");
        layout.addView(run);

        result = new TextView(this);
        result.setPadding(0, pad, 0, 0);
        layout.addView(result, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(layout);

        run.setOnClickListener(view -> runProbe());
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
}
