# Isolated SafeNet strongSwan prototype

This optional Android prototype app builds the already-vendored strongSwan
6.0.7 Android frontend and connects its outbound TUN packet hook to SafeNet's
DNS/firewall filter. It is deliberately not registered in the default Gradle
build and is not included in SafeNet APKs.

## Build

From the repository root, with the pinned Android SDK/NDK, Go toolchain, and Go
module dependencies available:

```sh
cd android
./gradlew -PincludeStrongSwanPrototype=true :strongswan-prototype:assembleDebug
```

The build emits a local-only prototype APK under
`android/strongswan-tunnel/build/outputs/apk/debug/`. Do not publish it or add
the prototype module to SafeNet's app dependencies.

## Current boundary

- The C hook is already present in the vendored strongSwan Android service; the
  optional Go shared library implements its filter API.
- Outbound plaintext packets are filtered before IKE encryption. DNS is routed
  to SafeNet's virtual resolver when a SafeNet resolver stamp is configured.
- The prototype accepts EAP username/password profiles in memory. A compatible
  full-tunnel IKEv2 server and device test are still required to prove live
  connectivity, DNS filtering, reconnection, and failure recovery.
- The native library is built for the app's four configured Android ABIs and
  requests 16 KB ELF page alignment. Verify the resulting binaries before any
  later release integration.
- strongSwan is GPL-2.0-or-later. Keep its source and notices together; obtain
  licensing review before distributing a combined application.
- See `LICENSING-REVIEW.md` for the current distribution boundary.
