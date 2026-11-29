package com.safenet.firestackprototype;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import android.widget.Toast;

import androidx.core.app.NotificationCompat;

import com.celzero.firestack.backend.Backend;
import com.celzero.firestack.intra.DefaultDNS;
import com.celzero.firestack.intra.Intra;
import com.celzero.firestack.intra.Tunnel;

public final class FirestackVpnService extends VpnService {
    public static final String ACTION_START = "com.safenet.firestackprototype.START";
    public static final String ACTION_STOP = "com.safenet.firestackprototype.STOP";
    public static final String ACTION_STATUS = "com.safenet.firestackprototype.STATUS";
    private static final String CHANNEL = "firestack-compat-vpn";
    private static final String TAG = "FirestackCompat";
    private Tunnel tunnel;

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL, "Firestack compatibility test", NotificationManager.IMPORTANCE_LOW);
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopTunnel();
            sendStatus("VPN test stopped.");
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        try {
            startForeground(7401, notification("Starting DNS-only test"));
            sendStatus("Starting DNS-only VPN test…");
            startTunnel();
            return START_NOT_STICKY;
        } catch (Exception error) {
            Log.e(TAG, "Firestack TUN start failed", error);
            String message = error.getMessage() == null
                ? error.getClass().getSimpleName() : error.getMessage();
            sendStatus("VPN test failed: " + message);
            Toast.makeText(this, "Firestack VPN test failed: " + message, Toast.LENGTH_LONG).show();
            stopTunnel();
            stopSelf(startId);
            return START_NOT_STICKY;
        }
    }

    private void startTunnel() throws Exception {
        if (tunnel != null && tunnel.isConnected()) return;
        Intra.touch();
        DefaultDNS dns = Intra.newDefaultDNS(
            Backend.strOf(Backend.DOH),
            Backend.strOf("https://dns.adguard-dns.com/dns-query"),
            Backend.strOf("94.140.14.14,94.140.15.15"));
        FirestackPolicyBridge callbacks = new FirestackPolicyBridge(this);
        ParcelFileDescriptor descriptor = new Builder()
            .setSession("SafeNet Firestack DNS test")
            .setMtu(1500)
            .addAddress("10.111.0.2", 32)
            .addAddress("fd00:6e76:6376::2", 128)
            .addDnsServer("10.111.0.1")
            .addDnsServer("fd00:6e76:6376::1")
            .addRoute("10.111.0.1", 32)
            .addRoute("fd00:6e76:6376::1", 128)
            .establish();
        if (descriptor == null) throw new IllegalStateException("Android did not establish the test TUN.");
        int fd = descriptor.detachFd();
        tunnel = Intra.connect(fd, 1500, 1500,
            "10.111.0.2/32,fd00:6e76:6376::2/128",
            "10.111.0.1,fd00:6e76:6376::1", dns, callbacks);
        if (tunnel == null || !tunnel.isConnected()) {
            throw new IllegalStateException("Firestack did not connect the test TUN.");
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.notify(7401, notification("DNS-only test active; example.com is blocked"));
        sendStatus("VPN test active. Only SafeNet's virtual DNS addresses use this tunnel.");
    }

    private void sendStatus(String status) {
        Intent update = new Intent(ACTION_STATUS)
            .setPackage(getPackageName())
            .putExtra("status", status);
        sendBroadcast(update);
    }

    private Notification notification(String text) {
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setContentTitle("Firestack compatibility test")
            .setContentText(text)
            .setOngoing(true)
            .build();
    }

    private void stopTunnel() {
        if (tunnel != null) {
            try { tunnel.disconnect(); }
            catch (RuntimeException error) { Log.w(TAG, "Firestack disconnect failed", error); }
            tunnel = null;
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
    }

    @Override
    public void onDestroy() {
        stopTunnel();
        super.onDestroy();
    }
}
