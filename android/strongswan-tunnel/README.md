# Isolated SafeNet strongSwan prototype

This optional Android library builds the already-vendored strongSwan 6.0.7
Android frontend and connects its outbound TUN packet hook to SafeNet's existing
DNS/firewall packet filter. It is deliberately not a dependency of `:app`, is
not registered in the default Gradle build, and is not included in SafeNet APKs.

## Build

From the repository root, with the pinned Android SDK/NDK, Go toolchain, and Go
module dependencies available:

```sh
cd android
./gradlew -PincludeStrongSwanPrototype=true :strongswan-prototype:assembleDebug
```

The build emits a prototype AAR under
`android/strongswan-tunnel/build/outputs/aar/`. Do not add it to SafeNet's app
dependencies or publish it.

## Current boundary

- The C hook is already present in the vendored strongSwan Android service; the
  optional Go shared library implements its filter API.
- Only outbound plaintext packets are filtered before IKE encryption. Inbound
  packets are not inspected by this prototype.
- The existing SafeNet VPN UI/profile controller is unchanged. A compatible
  IKEv2 server profile and a device test are still required to prove a live
  tunnel, resolver behavior, reconnection, and failure recovery.
- The native library is built for the app's four configured Android ABIs and
  requests 16 KB ELF page alignment. Verify the resulting binaries before any
  later release integration.
- strongSwan is GPL-2.0-or-later. Keep its source and notices together; obtain
  licensing review before distributing a combined application.
