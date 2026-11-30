---
name: Custom blocklist ownership
description: Account privacy rules for imported SafeNet DNS blocklists.
---

Custom SafeNet DNS blocklists are private to the account that imported them. Listing, creating, refreshing, enabling, and deleting a list all require that account's authenticated identity; active imported domains are included only in that owner's firewall configuration.

**Why:** The user chose account-private lists after discovering the prior implementation stored custom lists globally without an owner.

**How to apply:** Scope every list query and mutation by canonical user ID. Preserve any legacy rows without an owner but do not return or enforce them for any account until explicitly assigned.
