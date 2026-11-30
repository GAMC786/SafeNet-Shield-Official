package com.safenet.firestackprototype;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.VpnService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import android.widget.Toast;

import androidx.core.app.NotificationCompat;

import com.celzero.firestack.backend.Backend;
import com.celzero.firestack.intra.DefaultDNS;
import com.celzero.firestack.intra.Intra;
import com.celzero.firestack.intra.Tunnel;

import java.net.InetAddress;
import java.net.URL;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;

public final class FirestackVpnService extends VpnService {
    public static final String ACTION_START = "com.safenet.firestackprototype.START";
    public static final String ACTION_STOP = "com.safenet.firestackprototype.STOP";
    public static final String ACTION_STATUS = "com.safenet.firestackprototype.STATUS";
    public static final String EXTRA_DNS_PROVIDER = "dnsProvider";
    public static final String EXTRA_DNS_ENDPOINT = "dnsEndpoint";
    public static final String PROVIDER_RETHINK = "rethink";
    public static final String PROVIDER_ADGUARD = "adguard";
    private static final String CHANNEL = "firestack-compat-vpn";
    private static final String TAG = "FirestackCompat";
    private static final String DEFAULT_RETHINK_DOH = "https://sky.rethinkdns.com/dns-query";
    private static final String ADGUARD_DOH = "https://dns.adguard-dns.com/dns-query";
    private static final String ADGUARD_BOOTSTRAP = "94.140.14.14,94.140.15.15";
    private final ExecutorService tunnelExecutor = Executors.newSingleThreadExecutor();
    private Tunnel tunnel;
    private ParcelFileDescriptor vpnInterface;
    private String activeProvider;
    private String activeEndpoint;

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL, "SafeNet DNS VPN prototype", NotificationManager.IMPORTANCE_LOW);
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopTunnel();
            sendStatus("VPN test stopped; Android VPN interface closed.");
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        String provider = intent == null
            ? PROVIDER_RETHINK : intent.getStringExtra(EXTRA_DNS_PROVIDER);
        String endpoint = intent == null
            ? DEFAULT_RETHINK_DOH : intent.getStringExtra(EXTRA_DNS_ENDPOINT);
        startForeground(7401, notification("Starting DNS-only test"));
        sendStatus("Starting selected DNS provider…");
        tunnelExecutor.execute(() -> {
            try {
                startTunnel(provider, endpoint);
            } catch (Exception error) {
                Log.e(TAG, "Firestack TUN start failed", error);
                String message = error.getMessage() == null
                    ? error.getClass().getSimpleName() : error.getMessage();
                sendStatus("VPN test failed: " + message);
                new Handler(Looper.getMainLooper()).post(() ->
                    Toast.makeText(this, "Firestack VPN test failed: " + message, Toast.LENGTH_LONG).show());
                stopTunnel();
                stopSelf(startId);
            }
        });
        return START_NOT_STICKY;
    }

    private synchronized void startTunnel(String provider, String requestedEndpoint) throws Exception {
        String endpoint;
        String bootstrap;
        String providerLabel;
        if (PROVIDER_ADGUARD.equals(provider)) {
            endpoint = ADGUARD_DOH;
            bootstrap = ADGUARD_BOOTSTRAP;
            providerLabel = "AdGuard DNS";
        } else if (PROVIDER_RETHINK.equals(provider)) {
            endpoint = requestedEndpoint == null || requestedEndpoint.trim().isEmpty()
                ? DEFAULT_RETHINK_DOH : requestedEndpoint.trim();
            URL parsed = new URL(endpoint);
            if (!"https".equalsIgnoreCase(parsed.getProtocol()) ||
                parsed.getHost().isEmpty() || parsed.getUserInfo() != null) {
                throw new IllegalArgumentException("RethinkDNS resolver must be an HTTPS URL without embedded credentials.");
            }
            bootstrap = resolveBootstrapIps(parsed.getHost());
            providerLabel = "RethinkDNS";
        } else {
            throw new IllegalArgumentException("Choose RethinkDNS or AdGuard DNS.");
        }
        if (tunnel != null && tunnel.isConnected() &&
            provider.equals(activeProvider) && endpoint.equals(activeEndpoint)) return;
        disconnectTunnel();
        Intra.touch();
        DefaultDNS dns = Intra.newDefaultDNS(
            Backend.strOf(Backend.DOH),
            Backend.strOf(endpoint),
            Backend.strOf(bootstrap));
        FirestackPolicyBridge callbacks = new FirestackPolicyBridge(this);
        ParcelFileDescriptor descriptor = new Builder()
            .setSession("SafeNet " + providerLabel + " DNS test")
            .setMtu(1500)
            .addAddress("10.111.0.2", 32)
            .addAddress("fd00:6e76:6376::2", 128)
            .addDnsServer("10.111.0.1")
            .addDnsServer("fd00:6e76:6376::1")
            .addRoute("10.111.0.1", 32)
            .addRoute("fd00:6e76:6376::1", 128)
            .establish();
        if (descriptor == null) throw new IllegalStateException("Android did not establish the test TUN.");
        ParcelFileDescriptor firestackDescriptor = null;
        try {
            vpnInterface = descriptor;
            firestackDescriptor = ParcelFileDescriptor.dup(descriptor.getFileDescriptor());
            int fd = firestackDescriptor.detachFd();
            firestackDescriptor = null;
            tunnel = Intra.connect(fd, 1500, 1500,
                "10.111.0.2/32,fd00:6e76:6376::2/128",
                "10.111.0.1,fd00:6e76:6376::1", dns, callbacks);
        } finally {
            if (firestackDescriptor != null) {
                try { firestackDescriptor.close(); }
                catch (Exception error) { Log.w(TAG, "Could not close Firestack descriptor", error); }
            }
        }
        if (tunnel == null || !tunnel.isConnected()) {
            throw new IllegalStateException("Firestack did not connect the test TUN.");
        }
        activeProvider = provider;
        activeEndpoint = endpoint;
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.notify(7401, notification(providerLabel + " DNS-only test active; example.com is blocked"));
        sendStatus("VPN test active with " + providerLabel +
            ". Only SafeNet's virtual DNS addresses use this tunnel.");
    }

    private static String resolveBootstrapIps(String hostname) throws Exception {
        Set<String> addresses = new LinkedHashSet<>();
        for (InetAddress address : InetAddress.getAllByName(hostname)) {
            addresses.add(address.getHostAddress().split("%", 2)[0]);
        }
        if (addresses.isEmpty()) {
            throw new IllegalStateException("Could not resolve the selected DoH endpoint.");
        }
        return addresses.stream().collect(Collectors.joining(","));
    }

    private void sendStatus(String status) {
        Intent update = new Intent(ACTION_STATUS)
            .setPackage(getPackageName())
            .putExtra("status", status);
        sendBroadcast(update);
    }

    private Notification notification(String text) {
        Intent stopIntent = new Intent(this, FirestackVpnService.class).setAction(ACTION_STOP);
        PendingIntent stopPendingIntent = PendingIntent.getService(
            this, 7402, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setContentTitle("SafeNet DNS VPN prototype")
            .setContentText(text)
            .addAction(android.R.drawable.ic_media_pause, "Stop VPN test", stopPendingIntent)
            .setOngoing(true)
            .build();
    }

    private synchronized void disconnectTunnel() {
        if (tunnel != null) {
            try { tunnel.disconnect(); }
            catch (RuntimeException error) { Log.w(TAG, "Firestack disconnect failed", error); }
            tunnel = null;
        }
        if (vpnInterface != null) {
            try { vpnInterface.close(); }
            catch (Exception error) { Log.w(TAG, "Could not close Android VPN interface", error); }
            vpnInterface = null;
        }
        activeProvider = null;
        activeEndpoint = null;
    }

    private synchronized void stopTunnel() {
        disconnectTunnel();
        stopForeground(STOP_FOREGROUND_REMOVE);
    }

    @Override
    public void onRevoke() {
        tunnelExecutor.execute(() -> {
            stopTunnel();
            sendStatus("VPN test disconnected by Android.");
            stopSelf();
        });
    }

    @Override
    public void onDestroy() {
        tunnelExecutor.shutdownNow();
        stopTunnel();
        sendStatus("VPN test stopped; Android VPN interface closed.");
        super.onDestroy();
    }
}
