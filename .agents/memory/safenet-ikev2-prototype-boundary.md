---
name: SafeNet IKEv2 prototype boundary
description: User-approved isolation and release gate for SafeNet's strongSwan experiment.
---

The user approved a strongSwan prototype but chose to keep it out of SafeNet release builds. The project already vendors strongSwan under GPL-2.0-or-later, so an opt-in experiment must remain separate from the app's normal build and APK until licensing is reviewed and live IKEv2 behavior is validated.

**Why:** The user selected an isolated prototype after being told strongSwan's GPL licensing could affect distributing a combined app, and no IKEv2 test profile was available for end-to-end verification.

**How to apply:** Keep experimental modules excluded from the default Gradle project and app dependencies. Require an explicit user decision before adding the prototype to release APKs.
