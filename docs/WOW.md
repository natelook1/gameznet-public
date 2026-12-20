# WoW Companion — Player Guide

The **WoW** tab is a shared guild dashboard for your group: roster, character
profiles, progression tracking, and a materials calculator, plus optional
live combat log pulls if you install the addon. A switch at the top changes
between **Retail** and **Forever**. Most of it works with no addon at all — Battle.net linking alone gets you a long way.

---

## Tabs

| Tab | What it shows |
|---|---|
| **Hub** | Your own characters at a glance, as a compact second-screen view |
| **Group** | Everyone's gold and item totals combined, grouped by player |
| **Characters** | The roster and everything about each character (pages below) |
| **Auction House** | Search and browse prices, what's rising or falling, and crafts worth making (Retail only) |
| **Pulls** | Per-encounter DPS/HPS, deaths, and party loadout, tailed live from the combat log (addon required) |
| **My Account** | Battle.net link status, your registered characters, and privacy controls |
| **Addons** | Desktop only: install and update the GamezNET addon and your other WoW addons |

The **Characters** tab has its own pages:

| Page | What it shows |
|---|---|
| **Overview** | Full roster, this week's affixes, and recent activity |
| **Collections** | Mounts, pets, decor, renown and reputations, per character |
| **Professions** | Profession skill and Knowledge, plus a materials calculator that shows recipe reagents and whether you're carrying enough of each (addon required for the calculator) |
| **PVE** | Gear, raid progress, Mythic+ score and runs, Great Vault tracker |
| **PVP** | Rating, conquest, PVP gear ilvl |
| **Progress** | Weekly digest across the whole roster: keystones held, keys run this week, Great Vault slots, raid lockouts |

---

## Getting set up

**Link Battle.net (recommended, no addon needed):** My Account → link your
Battle.net account. Your characters import automatically and stay synced.
This alone unlocks Overview, Collections, Professions' skill list, PVE, PVP,
and Group.

**Install the addon (optional, adds more):** the addon installs with the
GamezNET client. After your first login, run `/reload` once so WoW writes
its saved data. The addon adds:

- Bags, bank, currencies, played time
- Player Estate (owned houses, neighborhood, house favor — Blizzard's API
  doesn't expose this at all)
- Profession Knowledge points and the materials calculator's reagent data
- Great Vault, keystone, and raid lockout tracking (Progress tab)
- Weekly M+ keys-run count

Addon commands:

| Command | Effect |
|---|---|
| `/gzn` | Capture now and report what was stored |
| `/gzn log on` | Auto-enable combat logging on every login (plain `/combatlog` doesn't persist) |
| `/gzn log` | Show the addon setting and WoW's actual logging state |
| `/gzn reset` | Clear stored character data |

**Combat log pulls need two separate switches**, both on: `/gzn log on` in
game, *and* combat log tailing enabled in the GamezNET client itself. Either
one alone won't produce pulls.

---

## Progress tab — the weekly digest

One view of your whole roster's weekly state: who's holding a keystone,
Great Vault slots filled per character (raid / Mythic+ / World), how many
keys you've run this week, and active raid lockouts. Vault progress for
Mythic+ *is* your weekly key count — every timed dungeon banks one vault
slot, so there's nothing extra to track separately.

---

## Pulls — reading a pull card

Each card is one encounter or Mythic+ run:

- **Portrait** next to the boss name, when Blizzard's own encounter
  database has one. Very recent raid tiers sometimes don't have an entry
  yet — that's not a bug, it just hasn't been added on Blizzard's side. A
  generic raid/dungeon/delve icon shows in the meantime, and the app
  re-checks periodically in case Blizzard adds it later.
- **Difficulty badge** under the name (Normal, Heroic, Mythic, a delve
  tier, etc.), color-coded.
- Kill/Wipe and duration, top right.
- Expanding a card shows collapsible sections: **Damage Done** and
  **Healing Done** open by default; **Damage Taken**, **Deaths**, and
  **Party Loadout** start collapsed, since a big raid pull can have 30+
  damage-taken rows (every add hitting the raid) and a full gear list per
  raider.
- Meter bars are colored by class when known — either captured live for
  the pull, or (for any character registered in the roster) resolved from
  their known class either way, so your own name is always the same color
  everywhere. Untracked names (friends who haven't registered, NPCs,
  totems/pets) show a plain color instead.
- Gear rows flag **✨ missing enchant** or **💎 empty socket** — only on
  slots that can actually carry one; legs use a different mechanic
  (Tailoring/Leatherworking) and aren't flagged.

Open-world pulls (no boss, just "damage done") show total damage instead
of Kill/Wipe, since questing produces no encounter to key off of — only
real boss pulls and Mythic+ runs are recorded at all.

---

## Privacy

Each addon-captured field has its own visibility tier, set in **My Account**:

| Tier | Meaning |
|---|---|
| `private` | Only you see it |
| `aggregate` | Others see it folded into the group total, not your individual number |
| `public` | Visible to everyone, individually |

Defaults: gold/currencies/item counts start at `aggregate`, bag/bank
contents start `private`, played time and housing start `public`. Change
any of these any time from My Account — nothing here affects what Battle.net
account-linked data (gear, achievements, PVP rating) shows, since that's
already public Blizzard data with the same visibility as the in-game Armory.

---

## Main / alts

Alts nest under your main in the roster. Change your main any time with
**★ Set Main** on any character — no need to remove and re-add anyone.
