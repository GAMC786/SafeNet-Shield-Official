# SafeNet Firestack compatibility preflight

This opt-in Android app packages Firestack's published AAR separately from
SafeNet's shipping application. Its screen checks native loading and can start
a DNS-only VPN test using AdGuard's public DoH endpoint. The test reuses
SafeNet's DNS and network firewall evaluators against an isolated sample policy.

```sh
cd android
./gradlew -PincludeFirestackPrototype=true :firestack-prototype:assembleDebug
```

## Current boundary

- The default Gradle build does not include this module.
- The prototype APK uses only `arm64-v8a` and `x86_64`. The published
  Firestack AAR's `armeabi-v7a` and `x86` libraries have 4 KB ELF LOAD
  alignment, while its 64-bit libraries pass the 16 KB alignment check.
- The current SafeNet VPN is not replaced. Only SafeNet's virtual DNS addresses
  are routed to this test TUN; other phone traffic remains on its normal network.
- The test policy is an isolated fixture. It checks that SafeNet's existing
  DNS and IP/port evaluators can be called from Firestack callbacks; it does not
  load the signed-in user's production firewall snapshot.
- Firestack documents its Android APIs as unstable. Full integration still
  needs broader rule mapping and on-device validation across Android versions
  and network transitions.
- Firestack is MPL-2.0. Preserve its license and notices; review transitive
  dependencies before any release use.

The published AAR version is pinned in `build.gradle` so the compatibility
result is reproducible.
