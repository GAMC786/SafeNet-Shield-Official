---
name: Android Quick Settings activity launches
description: Use the supported activity-launch API for tiles targeting Android 14 and newer.
---

For apps targeting API 34 or higher, `TileService.startActivityAndCollapse(Intent)` throws. Use `startActivityAndCollapse(PendingIntent)` on Android 14+ and retain the Intent overload only for older Android versions.

**Why:** SafeNet targets SDK 36; the legacy launch call prevented its Private DNS tile from opening Android settings on current devices.

**How to apply:** When a Quick Settings tile launches an activity, branch by Android version and use an immutable, explicit PendingIntent on API 34+.
