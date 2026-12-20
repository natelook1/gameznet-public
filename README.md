# GamezNET

**A private, invite-only network for playing games with friends. One command to join.**

![GamezNET Home](static/ss-home.webp)

<sub>The players, characters and addresses in these screenshots are made up.</sub>

---

## What is GamezNET?

GamezNET lets a group of friends use private game servers as if everyone were on the same local network. Nobody has to open ports, and the game servers are never exposed to the internet.

Your PC joins over an encrypted **WireGuard** tunnel. The app sits in your system tray, and connecting is one click. Around that it adds what the group uses every day: who's online and what they're playing, chat, Discord, file sharing, scheduled sessions, and a page for each game.

**For players:** you get a one-time invite token from the admin, run one install command, and you're in.

**For the admin:** every player has their own token and VPN credentials, and either can be revoked at any time.

> **The desktop app is for Windows 10 and 11.** On a phone or tablet, use the [mobile web app](#-mobile).

**On this page:** [Install](#-install) · [First-time setup](#-first-time-setup) · [Daily use](#-daily-use) · [Home](#-home) · [Chat](#-chat) · [Discord](#-discord) · [Files](#-files) · [Game pages](#-game-pages) · [Your account](#-your-account) · [Remote help](#-remote-help) · [Mobile](#-mobile) · [Troubleshooting](#-troubleshooting)

---

## ⚡ Install

Press **Win + R**, type `powershell`, and press Enter. Paste this and press Enter:

```powershell
irm https://gameznet.looknet.ca/install | iex
```

> **What does that command do?**
> `irm` downloads the GamezNET install script and `iex` runs it, the same way tools like Scoop and Chocolatey install.
> To read the script first, paste only the `irm ...` part.

Windows asks for Administrator access. Click **Yes**: the VPN needs it to create the tunnel.

The installer adds WireGuard if you don't have it, creates a **GamezNET** shortcut on your desktop and Start Menu, and opens the app. You don't need Python, Git or anything else.

---

## 🔑 First-Time Setup

1. Enter the invite token the admin sent you
2. Click **Activate Token**. Your credentials are saved, so you won't need the token again on this PC
3. Click **Connect to Server**
4. Launch your game

---

## 🎮 Daily Use

1. Open **GamezNET** from your desktop
2. Click **Connect to Server**
3. Play

While you're connected, a green **CONNECTED** pill in the tab bar shows your VPN address and session time. Click it for ping and traffic details, or to disconnect. You can also disconnect from the tray icon.

You get a Windows notification when a friend comes online or leaves, when someone schedules a session, and when the admin posts an alert.

**Buttons in the footer**

| Button | What it does |
|---|---|
| **AFK / BRB / Gaming**, or type your own and click **SET** | Sets the status shown next to your name |
| **GAME ONLY** | By default only game traffic uses the VPN. Click to send all your internet traffic through it instead; reconnect to apply |
| **VISIBLE** | Click to hide yourself from Who's Online while staying connected |
| **Change Token** | Enter a new invite token |

**Updates:** click the version badge at the top right to update. The app installs the new version and reopens by itself. Hover over the badge to turn on automatic updates.

---

## 🏠 Home

- **Game Servers**: every hosted server, with running ones in green and how many people are playing.
- **Who's Online**: what each person is playing, their ping and time online, plus their Steam level and most-played games if they linked Steam.
- **Steam**: your Steam friends, recently played games, and news for the games the group plays.

The numbers on the tabs show how many people are in each game right now. Drag the dotted handle at the top of a column to rearrange the page.

### Joining a server

Click a server for its details. You can copy the address or port, or click **STEAM JOIN** to launch the game and connect, where the game supports it.

![Server details](static/ss-server-modal.webp)

### Scheduled sessions

Anyone can plan a game night. Click **+ Schedule Session**, pick a game, set the time (in your own time zone) and add a message. Everyone sees the card with a live countdown on desktop and phone, and connected players get a notification.

There is one session at a time. Only the person who scheduled it, or the admin, can change or cancel it. It clears itself two hours after the start time.

---

## 💬 Chat

![Chat](static/ss-chat.webp)

Chat floats over whatever page you're on. Drag it anywhere, resize it, or minimize it to a small button that shows unread messages.

- **Channels**: everyone is in Global. Click **+** to join a channel for a game.
- **Direct messages**: right-click a player in Who's Online.
- Reactions, images, link previews and search.

---

## 🎧 Discord

![Discord panel](static/ss-discord.webp)

The Discord icon at the top right opens the group's Discord server in a side panel. You don't need a Discord account to read or post there.

- Read channels, pinned messages, and who is in each voice channel
- Post messages, which appear under your GamezNET name and avatar
- See who's online and what they're playing

Link your own Discord account from your profile to join the server and get the **GamezNET Player** role.

---

## 📁 Files

![Files panel](static/ss-files.webp)

The folder icon at the top right opens a shared drop folder. Upload files up to 500 MB, with an optional description.

- **Public** files are visible to every player. **Private** files are visible only to you and the players you pick.
- Files are deleted after 7 days. Satisfactory **Blueprints** have their own tab and are kept.

---

## 🎲 Game Pages

Each game has its own tab. Game pages have a **Full screen** button.

### League of Legends

![Live League of Legends scoreboard](static/ss-lol.webp)

Link your Riot ID (and any alt accounts) to see:

- Rank, recent games, stats for each mode, and champion mastery
- **Live scoreboard** while someone plays: kills, items, ranks, estimated gold, and dragon and Baron timers
- A victory or defeat screen when the game ends
- Full match details with a build timeline for each player
- A side-by-side comparison of two players

### Project Zomboid

![Project Zomboid players](static/ss-zomboid.webp)

Live data from the group's server: survivors with their skills, wounds and gear, survival and kill records, past lives, vehicles, what's in storage, and a map of the world.

### Satisfactory

![Satisfactory power page](static/ss-satisfactory.webp)

The **Factory** tab shows the group's factory live:

| Page | What it shows |
|---|---|
| **Factory** | Map of the whole factory, with players and vehicles |
| **How to join** | Steps for joining the server |
| **Overview** | Progress and what's happening now |
| **Alerts** | Problems that need attention |
| **Power** | Use, capacity, generators and history |
| **Production** | What's being made and how fast |
| **Shipping** | Trains, trucks, drones and stations |
| **Players** | Who's on and what they've been building |
| **Saves** | Backups of the world |

### Path of Exile 2

![Path of Exile 2 overview](static/ss-poe2.webp)

- **Overview**: who's playing, playtime, level-ups and deaths, and who plays together
- **Leveling**: a step-by-step campaign guide that ticks itself off as you play, and a chart comparing everyone's progress
- **Builds**: a shared library with the passive tree, skills and gear for each build. Pick one, and the guide shows what to use at your level
- **Economy**: what each currency is for and what it's worth
- **Loot Filter**: choose a strictness and style, preview real drops, highlight or hide what you like, and highlight gear for your build. It saves as a separate GamezNET filter that you turn on in the game's options

Character data comes from the game's own log file on your PC. The app never sends input to the game. Chat lines in that log are ignored and never leave your PC. You choose which of your characters others can see.

![Leveling guide](static/ss-poe2-leveling.webp)

![Loot filter editor](static/ss-poe2-lootfilter.webp)

<sub>Loot filters are based on [NeverSink's filter](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2). Prices come from poe.ninja. This product isn't affiliated with or endorsed by Grinding Gear Games in any way.</sub>

### World of Warcraft

![World of Warcraft roster](static/ss-wow.webp)

Link Battle.net and your characters appear for the group, for both **Retail** and **Forever**: gear, raids, Mythic+, PvP, collections, professions and auction house prices. The optional GamezNET addon adds bags, bank, housing, the weekly Great Vault, and damage and healing for each pull. The **Addons** tab installs and updates your other WoW addons too.

**[Read the WoW guide](docs/WOW.md)** for every tab, addon setup and privacy settings.

---

## 👤 Your Account

Your profile card on Home has buttons to link **Steam**, **Battle.net** and **Discord**. Each opens that service's own sign-in page, so GamezNET never sees your password. You can unlink at any time.

To change your name, click the pencil next to it. Names are 2 to 24 characters: letters, numbers, spaces and dashes.

---

## 🛟 Remote Help

Stuck? Click **HELP** in Who's Online, pick a player and describe the problem. If they accept, they can see and control your screen through **RustDesk**, a free remote desktop tool that comes with GamezNET. The connection goes over the private VPN, and either of you can end it at any time.

---

## 📱 Mobile

<img src="static/ss-mobile.webp" alt="GamezNET on a phone" width="320">

Open **[m.gameznet.looknet.ca](https://m.gameznet.looknet.ca)** on any phone or tablet and enter the same token you use on your PC. There is nothing to install.

You get who's online, server status, scheduled sessions, chat, direct messages, Discord, files, and the League, Zomboid, Factory, PoE2 and WoW pages.

Connecting to the VPN, joining game servers and remote help need the Windows app.

---

## 🔧 Troubleshooting

**The app didn't open after installing**
Run the install command again. It's safe to repeat.

**"Invalid token"**
Copy the whole token, dashes included. It looks like `XXXX-XXXX-XXXX-XXXX`.

**"Token already redeemed"**
Ask the admin for a new one.

**The app won't start, or the tray icon is missing**
Open **GamezNET** from the Start Menu. If that doesn't work, run the install command again.

**Connected, but the game server doesn't respond**
Wait 10 seconds and try again. Check on Home that the server is green. If it still fails, tell the admin.

**Uninstalling**
Go to **Settings → Apps → GamezNET → Uninstall**. This removes the app, its data and the VPN tunnel. WireGuard stays, because other apps may use it.

Anything else: message the admin.

---

<details>
<summary>⚙️ Admin and developer reference</summary>

### How it fits together

| Part | Role |
|---|---|
| Windows app (Python, Flask) | Runs locally, manages the WireGuard tunnel and shows the interface |
| Backend (Node.js, Express, SQLite) | Accounts, presence, chat, files, game data and the admin panel. Runs on Docker Swarm |
| Mobile app (Cloudflare Pages) | Static web app that uses the same backend |
| Traefik and Cloudflare Tunnel | Public access to the website and API without open web ports |
| WireGuard on a UniFi gateway | The VPN. The backend adds and removes players automatically |
| Pterodactyl | Runs the game servers |

Outside services: Discord, Steam, Battle.net, Raider.IO, Riot Games, poe.ninja and YouTube.

### Adding a player

1. Open the admin panel at `https://gameznet.looknet.ca/admin`
2. In **Users**, enter their name, VPN address and key, and create a token. The backend adds them to the gateway
3. Send them the token and the install command

### Admin panel

| Tab | What it's for |
|---|---|
| **Overview** | Who's online, message of the day, alerts and reported problems |
| **Users** | Tokens, mobile access, access requests and VPN peers |
| **Servers** | Start, stop and restart game servers |
| **WoW**, **POE2**, **League** | Manage linked characters and accounts for each game |
| **Settings** | VPN settings, required app version, and API keys for Discord, Steam, Battle.net and YouTube |
| **Files** | Every shared file, with delete |

### Configuration

Secrets are read from Docker secrets first, then environment variables. Keys saved in the admin panel's Settings tab take priority over both.

| Variable | Description |
|---|---|
| `ADMIN_PASSWORD` | Admin panel password |
| `DB_ENCRYPTION_KEY` | Encrypts VPN private keys in the database |
| `PTERODACTYL_API_KEY` | Game server status and control |
| `UDM_SSH_PASS`, `WG_INTERFACE` | Gateway access for managing VPN peers |
| `DISCORD_BOT_TOKEN` | Discord panel, role and notifications |
| `DISCORD_ALERTS_CHANNEL_ID`, `DISCORD_SUPPORT_CHANNEL_ID` | Where alerts and help requests are posted |
| `STEAM_API_KEY` | Steam profiles and games |
| `RIOT_API_KEY` | League of Legends |
| `YOUTUBE_API_KEY` | Videos |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Storage for Satisfactory saves and backups |

### Building the Windows app

```bash
pip install pyinstaller pillow flask psutil pystray certifi web-push
python build.py
# Output: dist/GamezNET-Setup.exe
```

This also needs [Inno Setup 6](https://jrsoftware.org/isdl.php). `build.py` runs PyInstaller (`gameznet.spec`) and then packages the installer (`gameznet.iss`).

### Releasing

```powershell
.\release.ps1 -Bump patch              # app, mobile and backend
.\release.ps1 -Bump patch -SkipDeploy  # leaves the backend as it is
```

The script sets the version, builds the installer, pushes the code, publishes the installer to GitHub Releases and updates the backend. Players get the new version from the update badge.

### Main API endpoints

Most endpoints need a player token in the `X-Token` header. Admin endpoints need the admin password.

| Area | Endpoints |
|---|---|
| App | `/api/version`, `/api/server-config`, `/api/redeem`, `/api/heartbeat`, `/api/online`, `/api/events/stream` |
| Sessions | `GET /api/session`, `POST /api/session/set`, `POST /api/session/clear` |
| Chat | `/api/chat`, `/api/chat/send`, `/api/chat/channels`, `/api/chat/dm/*`, `/api/chat/stream` |
| Files | `/api/files`, `/api/files/upload`, `/api/files/:id` |
| Discord | `/api/discord/channels`, `/messages`, `/send`, `/presence`, `/voice`, `/pins` |
| Steam | `/api/steam/profile`, `/friends`, `/recent`, `/news` |
| League | `/api/lol/players`, `/player/:name`, `/match/:id`, `/ingame` |
| Zomboid | `/api/pz/*` |
| Satisfactory | `/api/satisfactory/*` |
| Path of Exile 2 | `/api/poe2/*` |
| WoW | `/api/wow/*` |
| Remote help | `/api/remote/*` |
| Sign-in | `/auth/steam`, `/auth/battlenet`, `/auth/discord-link`, `/auth/youtube` |

### Security

- Game servers are reachable only through the VPN.
- Each invite token works once and belongs to one player.
- Passwords are compared in constant time, and VPN private keys are encrypted in the database.
- The local app refuses changes requested by other websites.

</details>

---

License: MIT
