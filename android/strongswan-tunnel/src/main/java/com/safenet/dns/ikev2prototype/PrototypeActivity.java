package com.safenet.dns.ikev2prototype;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.net.VpnService;
import android.os.Bundle;
import android.os.IBinder;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.strongswan.android.data.VpnProfile;
import org.strongswan.android.data.VpnType;
import org.strongswan.android.logic.CharonVpnService;
import org.strongswan.android.logic.VpnStateService;

/** Debug-only UI for exercising SafeNet's strongSwan packet-filter prototype. */
public final class PrototypeActivity extends Activity implements VpnStateService.VpnStateListener {
    private static final int VPN_PERMISSION_REQUEST = 41;
    private static final String DEFAULT_FIREWALL =
        "{\"settings\":{\"firewallEnabled\":true,\"preventDnsOverrides\":true}," +
        "\"rules\":[],\"blocklists\":[{\"type\":\"domain\"," +
        "\"content\":\"blocked.example\",\"action\":\"block\",\"isActive\":true}]}";

    private EditText serverField;
    private EditText identityField;
    private EditText usernameField;
    private EditText passwordField;
    private EditText stampField;
    private EditText firewallField;
    private TextView statusView;
    private VpnStateService vpnState;
    private boolean bound;
    private VpnProfile pendingProfile;
    private String pendingStamp;
    private String pendingPolicy;

    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            vpnState = ((VpnStateService.LocalBinder) binder).getService();
            vpnState.registerListener(PrototypeActivity.this);
            bound = true;
            stateChanged();
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            if (vpnState != null) vpnState.unregisterListener(PrototypeActivity.this);
            vpnState = null;
            bound = false;
            renderStatus("IKEv2 service disconnected");
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setTitle("SafeNet IKEv2 prototype");
        buildScreen();
    }

    private void buildScreen() {
        ScrollView scroll = new ScrollView(this);
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        form.setPadding(pad, pad, pad, pad);
        scroll.addView(form);

        TextView note = new TextView(this);
        note.setText("Experimental app only. Requires a full-tunnel IKEv2 server " +
            "using EAP username/password. Credentials stay in memory and are not saved.");
        form.addView(note);

        serverField = addField(form, "IKEv2 server host", "vpn.example.net", InputType.TYPE_CLASS_TEXT);
        identityField = addField(form, "Server identity (optional)", "vpn.example.net", InputType.TYPE_CLASS_TEXT);
        usernameField = addField(form, "EAP username", "", InputType.TYPE_CLASS_TEXT);
        passwordField = addField(form, "EAP password", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passwordField.setSaveEnabled(false);
        stampField = addField(form, "SafeNet DNS stamp (sdns://)", "", InputType.TYPE_CLASS_TEXT);
        firewallField = addField(form, "Test firewall policy JSON", DEFAULT_FIREWALL,
            InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        firewallField.setMinLines(4);

        statusView = new TextView(this);
        statusView.setText("Disconnected");
        statusView.setPadding(0, dp(14), 0, dp(14));
        form.addView(statusView);

        Button connect = new Button(this);
        connect.setText("Connect test tunnel");
        connect.setOnClickListener(view -> requestConnect());
        form.addView(connect);

        Button disconnect = new Button(this);
        disconnect.setText("Disconnect");
        disconnect.setOnClickListener(view -> {
            if (vpnState != null) vpnState.disconnect();
            renderStatus("Disconnecting");
        });
        form.addView(disconnect);

        setContentView(scroll);
    }

    private EditText addField(LinearLayout parent, String label, String hint, int inputType) {
        TextView title = new TextView(this);
        title.setText(label);
        title.setPadding(0, dp(14), 0, dp(4));
        parent.addView(title);
        EditText field = new EditText(this);
        field.setSingleLine(inputType != (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE));
        field.setInputType(inputType);
        field.setHint(hint);
        if (!hint.isEmpty() && (label.startsWith("Test firewall"))) field.setText(hint);
        parent.addView(field);
        return field;
    }

    private void requestConnect() {
        String host = value(serverField);
        String username = value(usernameField);
        String password = value(passwordField);
        String stamp = value(stampField);
        String policy = value(firewallField);
        if (host.isEmpty() || username.isEmpty() || password.isEmpty() || stamp.isEmpty()) {
            renderStatus("Enter the server, EAP username/password, and a numeric-bootstrap DNS stamp.");
            return;
        }
        if (!stamp.startsWith("sdns://")) {
            renderStatus("The DNS resolver must be an sdns:// stamp.");
            return;
        }
        VpnProfile profile = new VpnProfile();
        profile.setName("SafeNet IKEv2 prototype");
        profile.setGateway(host);
        profile.setRemoteId(value(identityField).isEmpty() ? host : value(identityField));
        profile.setVpnType(VpnType.IKEV2_EAP);
        profile.setUsername(username);
        profile.setPassword(password);
        pendingProfile = profile;
        pendingStamp = stamp;
        pendingPolicy = policy.isEmpty() ? DEFAULT_FIREWALL : policy;
        passwordField.setText("");

        Intent permission = VpnService.prepare(this);
        if (permission != null) {
            startActivityForResult(permission, VPN_PERMISSION_REQUEST);
        } else {
            startPendingProfile();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != VPN_PERMISSION_REQUEST) return;
        if (resultCode == RESULT_OK) {
            startPendingProfile();
        } else {
            clearPendingProfile();
            renderStatus("Android VPN permission was declined.");
        }
    }

    private void startPendingProfile() {
        VpnProfile profile = pendingProfile;
        if (profile == null) {
            renderStatus("No pending test profile.");
            return;
        }
        boolean started = CharonVpnService.startSafeNetProfile(
            this, profile, pendingStamp, pendingPolicy);
        clearPendingProfile();
        renderStatus(started ? "Connecting…" : "SafeNet could not start the IKEv2 service.");
    }

    private void clearPendingProfile() {
        pendingProfile = null;
        pendingStamp = null;
        pendingPolicy = null;
    }

    @Override
    protected void onStart() {
        super.onStart();
        bound = bindService(new Intent(this, VpnStateService.class), connection, Context.BIND_AUTO_CREATE);
    }

    @Override
    protected void onStop() {
        if (bound) {
            if (vpnState != null) vpnState.unregisterListener(this);
            unbindService(connection);
            bound = false;
            vpnState = null;
        }
        super.onStop();
    }

    @Override
    public void stateChanged() {
        if (vpnState == null) return;
        VpnStateService.State state = vpnState.getState();
        String error = vpnState.getErrorState().name();
        renderStatus("Tunnel: " + state + (vpnState.getErrorState() == VpnStateService.ErrorState.NO_ERROR
            ? "" : " — " + error));
    }

    private void renderStatus(String text) {
        if (statusView != null) statusView.setText(text);
    }

    private static String value(EditText field) {
        return field.getText().toString().trim();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
