package com.safenet.dns;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * Quick Settings entry point for SafeNet's Android Private DNS protection.
 *
 * Android does not allow ordinary applications to change the protected Private
 * DNS setting directly. The tile therefore applies the verified hostname only
 * when the user has explicitly granted protected access; otherwise it opens
 * the system settings screen when tapped.
 */
public class SafeNetPrivateDnsTileService extends TileService {
    private static final String PREFS_NAME = "safenet_private_dns_tile";
    private static final String EXPECTED_HOSTNAME_KEY = "expected_hostname";
    private static final int REQUEST_UNLOCK_PRIVATE_DNS = 1;
    private static final int REQUEST_PRIVATE_DNS_SETTINGS = 2;
    private static final int REQUEST_APP_SETTINGS = 3;

    public static void rememberExpectedHostname(Context context, String hostname) {
        String normalized = normalizeHostname(hostname);
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(EXPECTED_HOSTNAME_KEY, normalized == null ? "" : normalized)
            .apply();
        requestTileRefresh(context);
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        updateTileState();
    }

    @Override
    public void onClick() {
        super.onClick();
        if (AppLockManager.hasPin(this)) {
            Intent unlockIntent = new Intent(this, AppLockActivity.class)
                .putExtra(AppLockManager.EXTRA_MODE, AppLockManager.MODE_UNLOCK)
                .putExtra(AppLockManager.EXTRA_LOCKED_PACKAGE, getPackageName())
                .putExtra(AppLockManager.EXTRA_AFTER_UNLOCK_PRIVATE_DNS, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivityAndCollapseCompat(unlockIntent, REQUEST_UNLOCK_PRIVATE_DNS);
            return;
        }
        if (SafeNetPrivateDnsController.canWrite(this)
            && applyExpectedHostname()) {
            updateTileState();
            return;
        }
        openPrivateDnsSettings();
    }

    public boolean applyExpectedHostname() {
        String expectedHostname = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(EXPECTED_HOSTNAME_KEY, "");
        return SafeNetPrivateDnsController.apply(this, expectedHostname)
            == SafeNetPrivateDnsController.ApplyResult.APPLIED;
    }

    public static boolean applyExpectedHostname(Context context) {
        String expectedHostname = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(EXPECTED_HOSTNAME_KEY, "");
        return SafeNetPrivateDnsController.apply(context, expectedHostname)
            == SafeNetPrivateDnsController.ApplyResult.APPLIED;
    }

    private void openPrivateDnsSettings() {
        Intent settingsIntent = new Intent("android.settings.PRIVATE_DNS_SETTINGS")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivityAndCollapseCompat(settingsIntent, REQUEST_PRIVATE_DNS_SETTINGS);
        } catch (RuntimeException error) {
            Intent appSettingsIntent = new Intent(
                android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS
            )
                .setData(android.net.Uri.parse("package:" + getPackageName()))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivityAndCollapseCompat(appSettingsIntent, REQUEST_APP_SETTINGS);
        }
    }

    private void startActivityAndCollapseCompat(Intent intent, int requestCode) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            startActivityAndCollapse(pendingIntent);
            return;
        }
        startActivityAndCollapse(intent);
    }

    private void updateTileState() {
        Tile tile = getQsTile();
        if (tile == null) {
            return;
        }
        String expectedHostname = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getString(EXPECTED_HOSTNAME_KEY, "");
        boolean active = SafeNetProtectionStatus.isPrivateDnsActive(this, expectedHostname);
        tile.setLabel(getString(com.safenet.dns.R.string.private_dns_tile_label));
        tile.setState(active ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.setSubtitle(getString(
                active
                    ? com.safenet.dns.R.string.private_dns_tile_active
                    : com.safenet.dns.R.string.private_dns_tile_inactive
            ));
        }
        tile.updateTile();
    }

    private static void requestTileRefresh(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            return;
        }
        TileService.requestListeningState(
            context,
            new ComponentName(context, SafeNetPrivateDnsTileService.class)
        );
    }

    private static String normalizeHostname(String value) {
        if (value == null) {
            return null;
        }
        String normalized = value.trim().toLowerCase(java.util.Locale.US);
        while (normalized.endsWith(".")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        if (normalized.isEmpty() || normalized.contains("/") || normalized.contains(" ")) {
            return null;
        }
        if (normalized.matches("[^:]+:\\d{1,5}")) {
            normalized = normalized.substring(0, normalized.lastIndexOf(':'));
        }
        if (normalized.contains(":") || !normalized.matches("[a-z0-9.-]+")) {
            return null;
        }
        return normalized;
    }
}