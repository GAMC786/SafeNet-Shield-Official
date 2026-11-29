# strongSwan prototype licensing review

## Finding

The vendored strongSwan 6.0.7 core and Android frontend are marked GNU GPL
version 2 or later in `third_party/strongswan/COPYING` and the source notices.
The SafeNet `package.json` declares MIT, but there is no repository-root
`LICENSE` file in this checkout to establish the complete app's licensing
position.

The prototype APK packages strongSwan Java and native libraries together with
SafeNet's UI and packet-filter bridge. Distributing that combined APK may
trigger GPL obligations, including providing corresponding source and granting
recipients GPL rights in covered code. Whether the combined application must be
licensed as a whole is a legal question; this document is not a legal opinion.

## Safe boundary

- The prototype APK is for local evaluation only and is not part of the normal
  SafeNet Gradle build or release APK.
- Do not publish or distribute this prototype until a qualified licensing
  review approves the distribution model.
- Preserve strongSwan source, its full license, copyright notices, SafeNet's
  integration notes, and changes made to upstream source.
- Review all other bundled native and Go dependencies separately before any
  release integration.

## References

- [strongSwan license and commercial licensing options](https://www.strongswan.org/license.html)
- [GNU GPL version 2](https://www.gnu.org/licenses/old-licenses/gpl-2.0.en.html)
- Local notices: `licenses/strongSwan-NOTICE.md`,
  `third_party/strongswan/COPYING`, and
  `third_party/strongswan/SAFE-NET-INTEGRATION.md`.
