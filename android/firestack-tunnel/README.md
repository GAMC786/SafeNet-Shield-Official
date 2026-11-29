# SafeNet Firestack compatibility preflight

This opt-in Android app packages Firestack's published AAR separately from
SafeNet's shipping application. It checks that the native bindings load, that
Firestack can initialize its built-in DNS transport, and that the published
API exposes the expected TUN, DNS resolver, and firewall route types.

```sh
cd android
./gradlew -PincludeFirestackPrototype=true :firestack-prototype:assembleDebug
```

## Current boundary

- The default Gradle build does not include this module.
- The prototype APK uses only `arm64-v8a` and `x86_64`. The published
  Firestack AAR's `armeabi-v7a` and `x86` libraries have 4 KB ELF LOAD
  alignment, while its 64-bit libraries pass the 16 KB alignment check.
- The current SafeNet VPN, DNS settings, and firewall are not replaced or
  connected to this probe. This is an artifact and runtime-API preflight, not
  proof of packet forwarding or policy compatibility.
- Firestack documents its Android APIs as unstable. A later integration step
  needs a deliberate mapping from SafeNet's firewall decisions to Firestack's
  callbacks, plus on-device VPN and DNS tests.
- Firestack is MPL-2.0. Preserve its license and notices; review transitive
  dependencies before any release use.

The published AAR version is pinned in `build.gradle` so the compatibility
result is reproducible.
