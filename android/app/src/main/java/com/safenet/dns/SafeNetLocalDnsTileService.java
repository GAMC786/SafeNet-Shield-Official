package com.safenet.dns;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** Quick Settings entry point for SafeNet's selected local DNS resolver. */
public final class SafeNetLocalDnsTileService extends TileService {
    public static final String ACTION_TOGGLE =
        "com.safenet.dns.TOGGLE_LOCAL_DNS_FROM_TILE";
    public static final String EXTRA_TOGGLE_LOCAL_DNS =
        "toggle_local_dns_from_tile";
    private static final int REQUEST_TOGGLE_LOCAL_DNS = 4;

    @Override
    public void onStartListening() {
        super.onStartListening();
        updateTileState();
    }

    @Override
    public void onClick() {
        super.onClick();
        Intent intent;
        if (AppLockManager.isEnabled(this) && !AppLockManager.isSessionAuthenticated()) {
            intent = new Intent(this, AppLockActivity.class)
                .putExtra(AppLockManager.EXTRA_MODE, AppLockManager.MODE_UNLOCK)
                .putExtra(AppLockManager.EXTRA_LOCKED_PACKAGE, getPackageName())
                .putExtra(AppLockManager.EXTRA_AFTER_UNLOCK_LOCAL_DNS_TILE, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        } else {
            intent = new Intent(this, MainActivity.class)
                .setAction(ACTION_TOGGLE)
                .putExtra(EXTRA_TOGGLE_LOCAL_DNS, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        }
        startActivityAndCollapseCompat(intent);
    }

    private void updateTileState() {
        Tile tile = getQsTile();
        if (tile == null) return;
        boolean active = SafeNetLocalVpnService.isRunningNow();
        tile.setLabel(getString(R.string.local_dns_tile_label));
        tile.setState(active ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.setSubtitle(getString(
                active ? R.string.local_dns_tile_active : R.string.local_dns_tile_inactive
            ));
        }
        tile.updateTile();
    }

    private void startActivityAndCollapseCompat(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                REQUEST_TOGGLE_LOCAL_DNS,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            startActivityAndCollapse(pendingIntent);
        } else {
            startActivityAndCollapse(intent);
        }
    }

    static void requestTileRefresh(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        TileService.requestListeningState(
            context,
            new ComponentName(context, SafeNetLocalDnsTileService.class)
        );
    }
}
