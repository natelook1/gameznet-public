"""
GamezNET - Local Flask Backend
Manages WireGuard tunnel via WireGuard Windows CLI.
Runs as localhost:7734 — opened automatically by GamezNET.bat
"""

import os
import sys
import json
import ctypes
import secrets
import subprocess
import threading
import webbrowser
import time
import atexit
import re
import logging
import tempfile
# Imported at module level, not inside api_update()/api_reinstall(), on
# purpose: urllib.request.HTTPSHandler only gets defined if `import ssl`
# succeeded by the time urllib.request itself first runs (it's inside an
# `if _have_ssl:` guard in the stdlib source). PyInstaller's static import
# analysis reliably bundles/orders top-level imports; an import buried
# inside a route handler, only reachable via that specific request, is
# exactly the kind of thing that gets missed or mis-ordered in a frozen exe -
# confirmed live: NameError("name 'HTTPSHandler' is not defined") from inside
# urlopen() in the packaged app, while `import ssl; import urllib.request`
# works fine in every unfrozen environment. Importing both here forces ssl
# to be loaded and HTTPSHandler defined before anything can race it.
import ssl
import urllib.request
import urllib.parse
import mimetypes
# Windows' registry can map .mjs to text/plain, and browsers refuse module scripts
# served as text/plain (the WoW tab's preact.mjs failed to load in the desktop app).
mimetypes.add_type("text/javascript", ".mjs")
from logging.handlers import RotatingFileHandler
from io import BytesIO
from flask import Flask, request, jsonify, render_template, send_from_directory, Response, redirect

import game_addons
import wow_addon
import wow_addon_manager
import wow_addon_sources
import wow_combatlog
import poe2_filter
import poe2_log
import lol_client
import local_address
import reconnect
import procs
import icmp_ping
from outbox import Outbox

# ─── Logging ──────────────────────────────────────────────────────────────────

LOG_FILE = os.path.join(os.path.expanduser("~"), "gameznet.log")
_handler = RotatingFileHandler(LOG_FILE, maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
_handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", datefmt="%Y-%m-%d %H:%M:%S"))
logging.basicConfig(level=logging.DEBUG, handlers=[_handler])
log = logging.getLogger("gameznet")

# ─── Game Detection ───────────────────────────────────────────────────────────

# Fallback list for non-Steam launchers (Battle.net, Wargaming, EA, Ubisoft, Riot, Epic, Rockstar).
# Steam games are detected automatically via library scan — no need to add them here.
NON_STEAM_PROCESSES = {
    # ── Battle.net / Blizzard ──────────────────────────────────────────────────
    'Wow.exe': 'World of Warcraft',
    'Wow-64.exe': 'World of Warcraft',
    'WowClassic.exe': 'World of Warcraft Classic',
    'WowClassicT.exe': 'World of Warcraft Classic',
    'Overwatch.exe': 'Overwatch 2',
    'Diablo IV.exe': 'Diablo IV',
    'Diablo Immortal.exe': 'Diablo Immortal',
    'Diablo III.exe': 'Diablo III',
    'Hearthstone.exe': 'Hearthstone',
    'SC2_x64.exe': 'StarCraft II',
    'SC2.exe': 'StarCraft II',
    'HeroesOfTheStorm_x64.exe': 'Heroes of the Storm',
    'BlackOps6.exe': 'Call of Duty: Black Ops 6',
    'cod.exe': 'Call of Duty',
    'ModernWarfare3.exe': 'Call of Duty: Modern Warfare III',
    'Warzone.exe': 'Call of Duty: Warzone',

    # ── Wargaming ──────────────────────────────────────────────────────────────
    'WorldOfTanks.exe': 'World of Tanks',
    'WorldOfTanks64.exe': 'World of Tanks',
    'wotblitz.exe': 'World of Tanks Blitz',
    'WorldOfWarships.exe': 'World of Warships',
    'WorldOfWarships64.exe': 'World of Warships',
    'WorldOfWarplanes.exe': 'World of Warplanes',
    'WorldOfWarplanes64.exe': 'World of Warplanes',
    'WorldOfSeaBattleClient.exe': 'World of Sea Battle',

    # ── CCP (standalone launcher, so no Steam library path) ───────────────────
    'exefile.exe': 'EVE Online',

    # ── Riot Games ────────────────────────────────────────────────────────────
    'League of Legends.exe': 'League of Legends',
    'VALORANT-Win64-Shipping.exe': 'VALORANT',
    'TFT.exe': 'Teamfight Tactics',
    'LeagueofLegends.exe': 'League of Legends',
    'LegendofRuneterra.exe': 'Legends of Runeterra',
    'LoR.exe': 'Legends of Runeterra',

    # ── Epic Games ────────────────────────────────────────────────────────────
    'FortniteClient-Win64-Shipping.exe': 'Fortnite',
    'RocketLeague.exe': 'Rocket League',           # also on Steam
    'FallGuys_client_game.exe': 'Fall Guys',
    'Splitgate.exe': 'Splitgate',
    'Diabotical.exe': 'Diabotical',

    # ── EA App / Origin ───────────────────────────────────────────────────────
    'r5apex.exe': 'Apex Legends',
    'r5apex_dx12.exe': 'Apex Legends',
    'TS4_x64.exe': 'The Sims 4',
    'FIFA.exe': 'EA Sports FC',
    'EASFC25.exe': 'EA Sports FC 25',
    'EASFC24.exe': 'EA Sports FC 24',
    'Battlefield2042.exe': 'Battlefield 2042',
    'bf1.exe': 'Battlefield 1',
    'bfv.exe': 'Battlefield V',
    'bf4.exe': 'Battlefield 4',
    'NeedForSpeedHeat.exe': 'Need for Speed Heat',
    'NFS24.exe': 'Need for Speed Unbound',
    'StarWarsBattlefront.exe': 'Star Wars Battlefront II',
    'SwGame.exe': 'Star Wars Jedi: Survivor',
    'MassEffectLegendaryEdition.exe': 'Mass Effect Legendary Edition',
    'DragonAgeLegacy.exe': 'Dragon Age: The Veilguard',
    'Anthem.exe': 'Anthem',

    # ── Ubisoft Connect ───────────────────────────────────────────────────────
    'RainbowSix.exe': 'Rainbow Six Siege',
    'RainbowSix_DX11.exe': 'Rainbow Six Siege',
    'ACValhalla.exe': "Assassin's Creed Valhalla",
    'ACOdyssey.exe': "Assassin's Creed Odyssey",
    'ACOrigins.exe': "Assassin's Creed Origins",
    'ACMirage.exe': "Assassin's Creed Mirage",
    'FarCry6.exe': 'Far Cry 6',
    'FarCry5.exe': 'Far Cry 5',
    'TheDivision2.exe': 'Tom Clancy\'s The Division 2',
    'Division.exe': 'Tom Clancy\'s The Division',
    'Ghost_Recon_Breakpoint.exe': 'Ghost Recon Breakpoint',
    'GRWildlands.exe': 'Ghost Recon Wildlands',
    'WatchDogs2.exe': 'Watch Dogs 2',
    'WatchDogsLegion.exe': 'Watch Dogs: Legion',
    'ForHonor.exe': 'For Honor',
    'Crew2.exe': 'The Crew 2',
    'Crew_Motorfest.exe': 'The Crew Motorfest',
    'HyperScape.exe': 'Hyper Scape',
    'XDefiant.exe': 'XDefiant',

    # ── Rockstar Games Launcher ───────────────────────────────────────────────
    'GTA5.exe': 'Grand Theft Auto V',
    'GTAV.exe': 'Grand Theft Auto V',
    'RDR2.exe': 'Red Dead Redemption 2',
    'MaxPayne3.exe': 'Max Payne 3',
    'LASD.exe': 'L.A. Noire',

    # ── Minecraft (Microsoft/Mojang) ──────────────────────────────────────────
    'Minecraft.exe': 'Minecraft',
    'MinecraftLauncher.exe': 'Minecraft',

    # ── Xbox / Microsoft Store ────────────────────────────────────────────────
    'Halo-Win64-Shipping.exe': 'Halo Infinite',
    'haloinfinite.exe': 'Halo Infinite',
    'HaloInfinite.exe': 'Halo Infinite',
    'FlightSimulator.exe': 'Microsoft Flight Simulator',
    'FlightSimulator2024.exe': 'Microsoft Flight Simulator 2024',
    'Grounded.exe': 'Grounded',
    'Pentiment.exe': 'Pentiment',
    'Psychonauts2-WinGDK-Shipping.exe': 'Psychonauts 2',
}

_NON_STEAM_LOWER = {k.lower(): v for k, v in NON_STEAM_PROCESSES.items()}

# Cache of Steam installdir (lowercase) → game name, built once and refreshed periodically.
_steam_library_cache: dict = {}
_steam_library_cache_time: float = 0.0

def _build_steam_library_cache() -> dict:
    """
    Scan all Steam library folders for appmanifest_*.acf files and return a
    mapping of lowercase installdir name → (game name, appid). This lets us
    detect any installed Steam game by checking a process's exe path, and
    lets the UI render a real Steam capsule image for any of them.
    """
    import glob as _glob

    result: dict = {}
    # Same lookup as the addon installer: registry SteamPath too, since Steam is
    # often not under Program Files (Nora's is on D:).
    steam_roots = game_addons.steam_roots()

    for root in steam_roots:
        apps_dir = os.path.join(root, "steamapps")
        for acf in _glob.glob(os.path.join(apps_dir, "appmanifest_*.acf")):
            try:
                name = installdir = None
                appid_m = re.search(r'appmanifest_(\d+)\.acf$', acf)
                appid = int(appid_m.group(1)) if appid_m else None
                with open(acf, "r", encoding="utf-8", errors="ignore") as f:
                    for line in f:
                        m = re.search(r'"name"\s+"([^"]+)"', line)
                        if m:
                            name = m.group(1)
                        m2 = re.search(r'"installdir"\s+"([^"]+)"', line)
                        if m2:
                            installdir = m2.group(1)
                        if name and installdir:
                            break
                if name and installdir:
                    result[installdir.lower()] = (name, appid)
            except Exception:
                pass

    return result

def _get_steam_library_cache() -> dict:
    global _steam_library_cache, _steam_library_cache_time
    if time.time() - _steam_library_cache_time > 300:  # refresh every 5 min
        _steam_library_cache = _build_steam_library_cache()
        _steam_library_cache_time = time.time()
    return _steam_library_cache

_detect_hit = {"pid": None, "name": None, "game": None}

def _match_game(name, exe, steam_lib):
    """(game name, appid) for one process, else None."""
    exe_lower = (exe or '').lower().replace('/', '\\')
    proc_name = name or ''
    # 1. Steam library path: find "steamapps\common\<installdir>\" in exe path
    idx = exe_lower.find('steamapps\\common\\')
    if idx != -1:
        rest = exe_lower[idx + len('steamapps\\common\\'):]
        installdir = rest.split('\\')[0]
        if installdir and installdir in steam_lib:
            return steam_lib[installdir]
    # 2. Non-Steam launcher fallback (Battle.net, Wargaming, Riot, Epic)
    match = NON_STEAM_PROCESSES.get(proc_name) or _NON_STEAM_LOWER.get(proc_name.lower())
    # Forever ships the same Wow.exe as retail; only the install
    # folder (World of Warcraft\_forever_\) tells them apart.
    if match == 'World of Warcraft' and '\\_forever_\\' in exe_lower:
        match = 'World of Warcraft: Forever'
    return (match, None) if match else None

def detect_game() -> tuple[str, int | None] | None:
    """
    Detect the currently running game by:
    1. Checking process exe paths against the local Steam library (any installed game).
    2. Falling back to the NON_STEAM_PROCESSES list for Battle.net / Wargaming / etc.
    Returns (game_name, steam_appid) — appid is None for non-Steam games.

    Runs every heartbeat (3 s), so it stays cheap: while the game it found is still
    running it only checks that one process in the shared snapshot (procs.py), and file
    paths are looked up once per process, not for every process on every heartbeat.
    """
    try:
        hit = _detect_hit
        if hit["pid"] is not None and procs.alive(hit["pid"], hit["name"]):
            return hit["game"]
        hit["pid"] = hit["name"] = hit["game"] = None
        steam_lib = _get_steam_library_cache()
        for pid, name, exe in procs.with_exe():
            game = _match_game(name, exe, steam_lib)
            if game:
                hit["pid"], hit["name"], hit["game"] = pid, name, game
                return game
    except Exception:
        pass
    return None

def detect_game_steam(steam_id):
    """Query /api/steam/game on the backend for the player's current game via Steam API.
    Returns (game_name, steam_appid) or None."""
    import urllib.request
    try:
        url = f"{_backend_url()}/api/steam/game?steam_id={urllib.request.quote(steam_id)}"
        req = urllib.request.Request(url, headers={"User-Agent": "GamezNET"})
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode())
            game = data.get("game") or None
            return (game, data.get("game_appid")) if game else None
    except Exception:
        return None

# ─── Configuration ────────────────────────────────────────────────────────────

WORKER_URL = "https://gameznet.looknet.ca"
VPN_BACKEND_URL = "http://192.168.30.58:3000"  # Direct backend over VPN — bypasses DNS/Traefik
TUNNEL_NAME = "GamezNET"
VERSION = "1.23.20"
CONFIG_FILE = os.path.join(os.path.expanduser("~"), ".gameznet_config.json")

def _write_config(data):
    """Atomically write data to CONFIG_FILE via a temp file + rename."""
    dir_ = os.path.dirname(CONFIG_FILE)
    with tempfile.NamedTemporaryFile("w", dir=dir_, delete=False, suffix=".tmp") as tmp:
        json.dump(data, tmp)
        tmp_path = tmp.name
    os.replace(tmp_path, CONFIG_FILE)
SERVER_PUBLIC_KEY = "SLG8saonFoQ+B8x59SBeHCXouLTpVhyEYPqiUZoGqgI="
SERVER_ENDPOINT = "vpn.looknet.ca:51820"  # DNS-only, kept on the home WAN IP by the swarm ddns stack
ALLOWED_IPS = "192.168.8.0/24, 192.168.30.58/32"  # game-only: VPN subnet + gamez-vm (2026-12-17)
PING_TARGET = "192.168.30.58"  # gamez-vm; the router (.30.1) is closed to guests since 2026-12-14. Server can override via pingTarget.
_IPV4_RE = re.compile(r"^(?:\d{1,3}\.){3}\d{1,3}$")
PORT = 7734
# Random per-process secret, only ever known to the page Flask itself rendered
# (passed into the template, read from a JS global). Without this, any other
# local process could POST to the loopback API and trigger actions like RustDesk
# remote-control without the user ever seeing the GamezNET UI.
LOCAL_SECRET = secrets.token_hex(32)
RUSTDESK_VERSION = "1.4.6"  # RustDesk release version — do NOT bump with gameznet version
RUSTDESK_URL = f"https://github.com/rustdesk/rustdesk/releases/download/{RUSTDESK_VERSION}/rustdesk-{RUSTDESK_VERSION}-x86_64.exe"

# ─── Single-Instance Protection ───────────────────────────────────────────────

def ensure_single_instance():
    """
    Use a named Windows mutex to prevent multiple instances.
    If another instance is already running, bring its browser window
    to focus and exit cleanly.
    """
    mutex = ctypes.windll.kernel32.CreateMutexW(None, False, "Global\\GamezNET_SingleInstance")
    if ctypes.windll.kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
        log.info("Another instance is already running — opening browser and exiting.")
        webbrowser.open(_local_url())
        sys.exit(0)
    return mutex  # Must keep reference alive — GC releasing it would free the mutex

# ─── Utility ──────────────────────────────────────────────────────────────────

def resource_path(relative_path):
    """Works both for dev and PyInstaller."""
    try:
        base = sys._MEIPASS
    except AttributeError:
        base = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(base, relative_path)

def wg_exe():
    # Prefer system install first (contains required wintun.dll)
    system = r"C:\Program Files\WireGuard\wireguard.exe"
    if os.path.exists(system):
        return system
    # Fall back to local install dir only as a last resort
    local = resource_path("wireguard.exe")
    if os.path.exists(local):
        return local
    return None

def wg_cli():
    """
    Returns path to wg.exe — the WireGuard CLI utility used for 'wg show'.
    Separate from wireguard.exe (the GUI/service manager) which does NOT support /show.
    """
    system = r"C:\Program Files\WireGuard\wg.exe"
    if os.path.exists(system):
        return system
    return None

def tunnel_handshake_is_live(max_age_s=180):
    """
    Returns True only if the tunnel interface exists AND has a handshake younger
    than max_age_s. A running tunnel *service* with no recent handshake (e.g. a
    peer the UDM has since removed, or a session stale from before a reboot) is
    NOT considered live — the interface can be Up in Windows while passing no
    actual traffic to the peer.
    PersistentKeepalive=25s — a live tunnel handshakes every ~25s, so anything
    under 3 minutes means the peer is still responding.
    """
    wg = wg_cli()
    if not wg:
        return False
    try:
        CREATE_NO_WINDOW = 0x08000000
        out = subprocess.check_output(
            [wg, "show", TUNNEL_NAME],
            text=True, creationflags=CREATE_NO_WINDOW, timeout=5
        )
        h_match = re.search(r"latest handshake: (.+)", out)
        if not h_match:
            return False
        hs = h_match.group(1).strip().lower()
        age_s = 0
        m = re.search(r"(\d+)\s+minute", hs)
        if m: age_s += int(m.group(1)) * 60
        m = re.search(r"(\d+)\s+second", hs)
        if m: age_s += int(m.group(1))
        return age_s < max_age_s
    except Exception:
        return False

_autostart_cache = {"at": 0.0, "exists": False}

def autostart_task_exists():
    """Check whether the GamezNET Task Scheduler autostart entry is registered. Asked by
    every status check of an open window (every 2 s), so the answer is kept: schtasks ran
    about once a second for anyone without the task. Only the installer adds it, and the
    app restarts after that; a "no" is checked again after 10 minutes."""
    c = _autostart_cache
    if c["exists"] or time.time() - c["at"] < 600:
        return c["exists"]
    c["exists"], c["at"] = _autostart_task_query(), time.time()
    return c["exists"]

def _autostart_task_query():
    try:
        CREATE_NO_WINDOW = 0x08000000
        result = subprocess.run(
            ["schtasks", "/Query", "/TN", TUNNEL_NAME],
            capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=5
        )
        return result.returncode == 0
    except Exception:
        return False

def backend_reachable(timeout_s=3):
    """
    TCP-connect to the backend directly (bypassing DNS/Traefik), so a stale
    WireGuard handshake can't mask a dead route. PersistentKeepalive keeps the
    handshake fresh against the UDM peer even when routing to gamez-vm itself
    is broken past that hop, so handshake age alone is not a valid liveness
    signal for whether the backend is actually reachable.

    It tests the ROUTE, not the backend process: a refused connection means gamez-vm
    answered (backend restarting, e.g. during a release), so the tunnel is fine. Only
    timeouts count as dead, retried 5x (~15 s). Before 2026-11-29 a refusal counted as
    dead, so an auto-update landing during a backend restart tore down a working
    tunnel and dropped players from their game.
    """
    import socket
    host, port = "192.168.30.58", 3000
    for attempt in range(5):
        try:
            with socket.create_connection((host, port), timeout=timeout_s):
                return True
        except ConnectionRefusedError:
            return True
        except Exception:
            if attempt < 4:
                time.sleep(0.5)
    return False

def _local_url():
    """Address to open in the browser (see local_address.py)."""
    try:
        with open(CONFIG_FILE) as f:
            trusted = bool(json.load(f).get("trusted_address"))
    except Exception:
        trusted = False
    return local_address.url(PORT, trusted)

def _remember_trusted_address():
    """This PC's browser opened gameznet.localhost, so go straight there from now on."""
    try:
        with open(CONFIG_FILE) as f:
            cfg = json.load(f)
        if not cfg.get("trusted_address"):
            cfg["trusted_address"] = True
            _write_config(cfg)
    except Exception as e:
        log.warning("Could not save the new address: %s", e)

def ensure_hosts_entry():
    """Write 127.0.0.1 gameznet.local to the Windows hosts file if missing."""
    hosts_path = r"C:\Windows\System32\drivers\etc\hosts"
    try:
        with open(hosts_path, "r") as f:
            content = f.read()
        if "gameznet.local" in content:
            return
        with open(hosts_path, "a") as f:
            f.write("\n127.0.0.1 gameznet.local\n")
        log.info("Added gameznet.local to hosts file")
    except Exception as e:
        log.warning("Could not update hosts file: %s", e)

# ─── Dynamic Server Config ───────────────────────────────────────────────────

def fetch_server_config():
    """
    Fetches live server config from the Cloudflare Worker.
    Falls back to hardcoded values if the Worker is unreachable.
    """
    import urllib.request
    try:
        req = urllib.request.Request(
            f"{WORKER_URL}/api/server-config",
            headers={"Cache-Control": "no-cache", "Pragma": "no-cache", "User-Agent": "GamezNET"}
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            raw = resp.read().decode()
            log.debug("fetch_server_config raw response: %s", raw)
            data = json.loads(raw)
            global PING_TARGET
            pt = str(data.get("pingTarget") or "").strip()
            if _IPV4_RE.match(pt):
                PING_TARGET = pt
            return {
                "endpoint":   data.get("endpoint",  SERVER_ENDPOINT),
                "public_key": data.get("publicKey", SERVER_PUBLIC_KEY),
                "allowed_ips": data.get("allowedIPs", ALLOWED_IPS)
            }
    except Exception as e:
        log.warning("fetch_server_config failed, using hardcoded fallback: %s", e)
        return {
            "endpoint":   SERVER_ENDPOINT,
            "public_key": SERVER_PUBLIC_KEY,
            "allowed_ips": ALLOWED_IPS
        }

# ─── Leaving signal ───────────────────────────────────────────────────────────
# Why a player left, for the backend (Discord alert, admin roster): their choice, quitting,
# or one of the app's own disconnects. Anything else is sent as "other".
LEAVE_REASONS = {"manual", "quit", "update", "sleep", "stale_tunnel", "dead_tunnel", "reconnect_try", "retoken", "reset"}

def _send_leaving(reason, tunnel_up=True):
    """Tell the backend the player is leaving, and why, before the tunnel goes down: over the
    VPN while it is up. When the tunnel already passes nothing (after a sleep, a dead tunnel),
    the public site gets the same short signal, the reason and nothing else (the token says
    who): without it the router keeps the peer and the server can't tell a sleep from a choice."""
    reason = str(reason or "manual").replace(" ", "_")
    if reason not in LEAVE_REASONS:
        reason = "other"
    try:
        with open(CONFIG_FILE, "r") as f:
            token = json.load(f).get("token", "")
    except Exception:
        return None
    if not token:
        return None
    body = json.dumps({"disconnecting": True, "reason": reason}).encode()
    # Only through the tunnel: with it down, 192.168.30.58 could be a device on the player's own network.
    for base, timeout in (((VPN_BACKEND_URL, 3),) if tunnel_up else ()) + ((WORKER_URL, 4),):
        try:
            urllib.request.urlopen(urllib.request.Request(
                f"{base}/api/heartbeat", data=body, method="POST",
                headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": token}), timeout=timeout)
            log.info("Leaving signal (%s) sent %s", reason, "over the VPN" if base == VPN_BACKEND_URL else "to the public site")
            return base
        except Exception as e:
            log.debug("Leaving signal (%s) to %s failed: %s", reason, base, e)
    return None

def _send_update_pause():
    """Just before the installer stops this app: tell the backend this is an update, not a
    leave. The tunnel is a Windows service (WireGuardTunnel$GamezNET) that keeps running
    while the app is replaced, and the new version adopts it at startup, so the server keeps
    the player online as "updating" for a few minutes instead of a disconnect and a connect.
    Over the VPN only; an older server takes it as an ordinary heartbeat."""
    global _update_pause_sent
    if not _connected:
        return False
    # From here on this app sends no more online signals: one from the old version after the
    # pause used to end it, and the player dropped off the list while the installer ran.
    _update_pause_sent = True
    try:
        with open(CONFIG_FILE, "r") as f:
            token = json.load(f).get("token", "")
        if not token:
            return False
        body = json.dumps({"pause": "update", "version": VERSION}).encode()
        urllib.request.urlopen(urllib.request.Request(
            f"{VPN_BACKEND_URL}/api/heartbeat", data=body, method="POST",
            headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": token}), timeout=3)
        log.info("Update pause sent: the tunnel stays up for the new version to adopt")
        return True
    except Exception as e:
        log.warning("Update pause signal failed (the server will time this out instead): %s", e)
        return False

# ─── Zombie Tunnel Prevention ─────────────────────────────────────────────────

def cleanup_tunnel():
    """
    Ensures the WireGuard tunnel drops when this Python script exits,
    even if the user forcibly closes the background command prompt window.
    """
    if _updating:
        # Leave the tunnel to the new version (it adopts a live one at startup); a
        # leftover from an update that failed is cleaned up by the next start.
        _send_update_pause()
        return
    if _connected:
        _send_leaving("quit")
    try:
        wg = wg_exe()
        if wg:
            CREATE_NO_WINDOW = 0x08000000
            subprocess.run(
                [wg, "/uninstalltunnelservice", TUNNEL_NAME],
                capture_output=True,
                creationflags=CREATE_NO_WINDOW
            )
    except Exception:
        pass

# Register the cleanup function to run when the script terminates
atexit.register(cleanup_tunnel)

def _register_shutdown_handler():
    """
    atexit does not fire on Windows shutdown/logoff (CTRL_SHUTDOWN_EVENT /
    CTRL_LOGOFF_EVENT) — only on normal interpreter exit. Without this, a
    tunnel left connected across a reboot is inherited by the WireGuard
    service's own auto-start, which can come back up handshake-dead and
    stay that way until the app is manually reconnected. Tearing the tunnel
    down here means the auto-started tunnel on the next boot starts clean
    instead of inheriting a stale session.
    Windows gives control handlers a short grace period before killing the
    process, so this must return quickly — cleanup_tunnel()'s heartbeat and
    uninstall calls are both already timeout-bounded.
    """
    CTRL_SHUTDOWN_EVENT = 6
    CTRL_LOGOFF_EVENT = 5
    CTRL_CLOSE_EVENT = 2

    def _handler(ctrl_type):
        if ctrl_type in (CTRL_SHUTDOWN_EVENT, CTRL_LOGOFF_EVENT, CTRL_CLOSE_EVENT):
            log.info("Shutdown/logoff signal received (type=%d) — tearing down tunnel", ctrl_type)
            cleanup_tunnel()
        return False  # let other handlers (incl. default) still run

    try:
        import win32api
        win32api.SetConsoleCtrlHandler(_handler, True)
    except Exception:
        try:
            HANDLER_ROUTINE = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_uint)
            global _ctrl_handler_ref
            _ctrl_handler_ref = HANDLER_ROUTINE(lambda t: bool(_handler(t)))
            ctypes.windll.kernel32.SetConsoleCtrlHandler(_ctrl_handler_ref, True)
        except Exception as e:
            log.debug("Could not register shutdown handler: %s", e)

_register_shutdown_handler()

# ─── Telemetry Engine ─────────────────────────────────────────────────────────

_telemetry = {
    "ping": "---",
    "received": "0 B",
    "sent": "0 B",
    "handshake": "Never",
    "motd": "",
    "alert": None,
    "session": None
}

def update_telemetry():
    """Background thread to poll ping and wg stats silently."""
    global _telemetry, _connected
    import urllib.request

    motd_timer = 0
    alert_timer = 0
    session_timer = 0
    last_session_id = None
    version_timer = 0

    while True:
        if _connected:
            # 1. Update MOTD every ~30 seconds
            if motd_timer <= 0:
                try:
                    req = urllib.request.Request(f"{_backend_url()}/api/motd", headers={'User-Agent': 'GamezNET'})
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        data = json.loads(resp.read().decode())
                        _telemetry["motd"] = data.get("message", "Connected to GamezNET")
                except Exception:
                    pass
                motd_timer = 15
            motd_timer -= 1

            # 1b. Update Alert every ~10 seconds
            if alert_timer <= 0:
                try:
                    req = urllib.request.Request(f"{_backend_url()}/api/alert", headers={'User-Agent': 'GamezNET'})
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        data = json.loads(resp.read().decode())
                        _telemetry["alert"] = data.get("alert", None)
                except Exception:
                    pass
                alert_timer = 5
            alert_timer -= 1

            # 1c. Poll session every ~30 seconds
            if session_timer <= 0:
                try:
                    req = urllib.request.Request(f"{_backend_url()}/api/session", headers={'User-Agent': 'GamezNET'})
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        data = json.loads(resp.read().decode())
                        _telemetry["session"] = data.get("session", None)
                except Exception:
                    pass
                session_timer = 15
            session_timer -= 1

        if _connected:
            # 2. Ping Latency (Targeting internal VPN Gateway to prove tunnel works)
            try:
                # Ping the game server (gamez-vm). Guests may not reach the router, so the
                # old ".1 of the last AllowedIPs subnet" target timed out for them.
                target = PING_TARGET
                try:
                    # Windows' ICMP API from inside this process: no cmd.exe and ping.exe
                    # every few seconds (each new program is a scan for antivirus).
                    ms = icmp_ping.ping_ms(target)
                    _telemetry["ping"] = f"{ms}ms" if ms is not None else "Timed Out"
                except icmp_ping.Unavailable:
                    CREATE_NO_WINDOW = 0x08000000
                    output = subprocess.check_output(
                        ["ping", "-n", "2", "-w", "1500", target],
                        creationflags=CREATE_NO_WINDOW,
                        timeout=10
                    ).decode()
                    all_pings = [int(m) for m in re.findall(r"time[=<](\d+)ms", output)]
                    _telemetry["ping"] = f"{min(all_pings)}ms" if all_pings else "Timed Out"
            except subprocess.CalledProcessError:
                _telemetry["ping"] = "Timed Out"
            except Exception:
                _telemetry["ping"] = "Error"

            # 3. WireGuard Stats (wg show via wg.exe, not wireguard.exe). Only the window shows
            # them, so wg.exe only runs while it is open, not every few seconds in a game.
            try:
                wg = wg_cli() if _ui_visible() else None
                if wg:
                    CREATE_NO_WINDOW = 0x08000000
                    output = subprocess.check_output(
                        [wg, "show", TUNNEL_NAME],
                        text=True,
                        creationflags=CREATE_NO_WINDOW,
                        timeout=5
                    )
                    
                    # Parse Handshake
                    h_match = re.search(r"latest handshake: (.*)", output)
                    if h_match: _telemetry["handshake"] = h_match.group(1).strip()
                    
                    # Parse Transfer
                    t_match = re.search(r"transfer: ([\d\.]+ \w+) received, ([\d\.]+ \w+) sent", output)
                    if t_match:
                        _telemetry["received"] = t_match.group(1)
                        _telemetry["sent"] = t_match.group(2)
            except Exception:
                pass
        else:
            _telemetry["ping"] = "---"
            _telemetry["handshake"] = "Never"
            _telemetry["received"] = "0 B"
            _telemetry["sent"] = "0 B"

        # Version check runs every ~60s regardless of connection state
        if version_timer <= 0:
            check_version()
            try:
                _maybe_background_auto_update()
            except Exception as e:
                log.warning("Background auto-update check failed: %s", e)
            version_timer = 30
        version_timer -= 1

        time.sleep(2)

# ─── Flask App ────────────────────────────────────────────────────────────────

app = Flask(__name__,
            template_folder=resource_path("templates"),
            static_folder=resource_path("static"))
app.config['MAX_CONTENT_LENGTH'] = 550 * 1024 * 1024  # 550MB max upload
_lock = threading.Lock()
_connected = False
_invisible = False
_quitting = False
icon_holder = {"icon": None}
_player_status = ""
_full_route = False
_update_required = False
_update_available = False
_latest_version = ""
_updating = False  # Set during update to suppress heartbeat auto-disconnect
_update_pause_sent = False  # the server was told "updating": no more heartbeats from this process
_heartbeat_fail_count = 0
_connecting = False  # True while api_connect is in progress — blocks auto-disconnect

def cleanup_stale_tunnel():
    """
    On startup, check if WireGuard tunnel is still running from a previous unclean shutdown.
    If so, uninstall it and flush DNS caches.
    """
    try:
        wg = wg_exe()
        if not wg:
            return

        CREATE_NO_WINDOW = 0x08000000

        # Check if tunnel service exists
        svc = subprocess.run(
            ["sc", "query", f"WireGuardTunnel${TUNNEL_NAME}"],
            capture_output=True, text=True,
            creationflags=CREATE_NO_WINDOW
        )

        if "does not exist" not in svc.stdout.lower() and svc.returncode == 0:
            log.warning("Found stale WireGuard tunnel from previous unclean shutdown — cleaning up")

            # Uninstall the tunnel
            subprocess.run(
                [wg, "/uninstalltunnelservice", TUNNEL_NAME],
                capture_output=True, creationflags=CREATE_NO_WINDOW,
                timeout=10
            )

            # Remove config file
            conf_path = os.path.join(os.path.expanduser("~"), f"{TUNNEL_NAME}.conf")
            if os.path.exists(conf_path):
                os.remove(conf_path)

            # Flush DNS cache
            subprocess.run(
                ["ipconfig", "/flushdns"],
                capture_output=True, creationflags=CREATE_NO_WINDOW,
                timeout=5
            )
            log.info("Stale tunnel cleaned up and DNS cache flushed")
    except Exception as e:
        log.debug("Stale tunnel cleanup failed (non-critical): %s", e)

# Player data only goes over the VPN. Off it, backend calls go to an address that fails at
# once on this PC: nothing the player does or plays leaves it, and nothing waits on a timeout.
# (Before 2026-12-20 they went to the public site instead.) The few calls that must work
# off the VPN name WORKER_URL themselves: the connect signal, the server settings, first-time
# setup (redeem, request access), the anonymous status and the leaving signal's fallback.
OFFLINE_URL = "gzn-offline:"

def _backend_url():
    """The backend over the VPN (direct IP, no DNS) while connected; off it, OFFLINE_URL."""
    return VPN_BACKEND_URL if _connected else OFFLINE_URL

def _vpn_backend_url():
    """For the game reporters: the VPN backend while connected, else None (they queue)."""
    return VPN_BACKEND_URL if _connected else None

# Setup steps a player takes before they have a VPN at all: the page reaches these through
# the public site. Nothing else does while disconnected.
_PUBLIC_WHILE_OFFLINE = {"redeem", "request-access"}

# The page polls /api/status every 2 s while it is open; the anonymous status call (and the
# update check that rides on it) only runs while it is, when the player isn't connected.
_ui_seen_at = 0.0
_public_status_cache = {"at": 0.0, "data": None}

def _ui_open():
    return time.time() - _ui_seen_at < 15

# Set only while the page is visible (not minimized or in a background tab): the WireGuard
# stats it shows are only read then.
_ui_visible_at = 0.0

def _ui_visible():
    return time.time() - _ui_visible_at < 15

def _public_status(max_age=60):
    """GET /api/public-status on the public site: no token, no name, no headers beyond a
    user agent. Server up, how many are online, and the version numbers. Cached."""
    c = _public_status_cache
    if c["data"] is not None and time.time() - c["at"] < max_age:
        return c["data"]
    try:
        req = urllib.request.Request(f"{WORKER_URL}/api/public-status", headers={"User-Agent": "GamezNET"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode())
        c["data"], c["at"] = (data if isinstance(data, dict) else None), time.time()
    except Exception as e:
        log.debug("Public status failed: %s", e)
        c["at"] = time.time()   # don't retry every poll while it's down
    return c["data"]

def _version_tuple(v):
    try:
        return tuple(int(x) for x in v.split('.'))
    except Exception:
        return (0,)

def check_version():
    global _update_required, _update_available, _latest_version
    import urllib.request
    try:
        # Connected: over the VPN. Not connected: only while the window is open, from the
        # one anonymous status call (it carries the version numbers too).
        if _connected:
            req = urllib.request.Request(f"{VPN_BACKEND_URL}/api/version", headers={'User-Agent': 'GamezNET'})
            with urllib.request.urlopen(req, timeout=5) as resp:
                data = json.loads(resp.read().decode())
        elif _ui_open():
            data = _public_status()
            if not data or "min_version" not in data:
                return
        else:
            return
        min_ver = data.get("min_version", "1.0.0")
        _latest_version = data.get("latest_version") or min_ver
        _update_required = _version_tuple(VERSION) < _version_tuple(min_ver)
        # Optional update: a newer installer exists but isn't mandatory.
        _update_available = _update_required or _version_tuple(VERSION) < _version_tuple(_latest_version)
        if _update_required:
            log.warning("Update required: client=%s min=%s", VERSION, min_ver)
    except Exception as e:
        log.warning("Version check failed: %s", e)

local_address.register(app, PORT, _remember_trusted_address)

@app.route("/")
def index():
    return render_template("index.html", connected=_connected, worker_url=WORKER_URL, local_secret=LOCAL_SECRET)

@app.route("/api/status", methods=["GET"])
def api_status():
    global _ui_seen_at, _ui_visible_at
    _ui_seen_at = time.time()
    if request.args.get("hidden") != "1":
        _ui_visible_at = _ui_seen_at
    offer_autostart = False
    try:
        with open(CONFIG_FILE) as f:
            _cfg = json.load(f)
        if not _cfg.get("autostart_prompted") and not autostart_task_exists():
            offer_autostart = True
    except Exception:
        pass
    return jsonify({
        "connected": _connected,
        "telemetry": _telemetry,
        "update_required": _update_required,
        "version": VERSION,
        "full_route": _full_route,
        "player_status": _player_status,
        "offer_autostart": offer_autostart,
        "auto_update": _auto_update_enabled(),
        "reconnect_after_sleep": _reconnect_after_sleep_enabled(),
        "reconnecting": _reconnector.active,
        "update_available": _update_available,
        "latest_version": _latest_version,
        "updating": _updating,
        "quitting": _quitting,
        "game_addon_updates": (_ga_auto_last.get("recent") or [])[-5:],
    })

def _player_token():
    """This install's player token, sent with backend calls so the server can identify
    us without trusting names or VPN IPs from the request."""
    try:
        with open(CONFIG_FILE) as f:
            return json.load(f).get("token", "") or ""
    except Exception:
        return ""

def _ensure_player_token():
    """Backfill the player token for installs provisioned before tokens were saved
    to config (pre-2026-03-25). Without it every heartbeat 401s (the backend has
    required X-Token since 2026-08-22): the tunnel handshakes but the player never
    shows online. Looks the token up by the stored WireGuard private key."""
    try:
        with open(CONFIG_FILE, "r") as f:
            data = json.load(f)
    except Exception:
        return ""
    if data.get("token"):
        return data["token"]
    private_key = data.get("private_key")
    if not private_key:
        return ""
    # Over the VPN when connected; the public site only when there is no tunnel yet (an old
    # install needs its token to connect at all).
    for base in ((VPN_BACKEND_URL,) if _connected else ()) + (WORKER_URL,):
        try:
            req = urllib.request.Request(
                f"{base}/api/token-migrate",
                data=json.dumps({"private_key": private_key}).encode(),
                headers={"Content-Type": "application/json", "User-Agent": "GamezNET"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                token = json.loads(resp.read().decode()).get("token")
            if token:
                data["token"] = token
                _write_config(data)
                log.info("Player token backfilled from %s", base)
                return token
        except Exception as e:
            log.warning("token-migrate via %s failed: %s", base, e)
    return ""

def _maybe_background_auto_update():
    """Auto-update from the app itself, so it works with the window in the
    background or closed to the tray (the page's timers are throttled or stopped
    there). One attempt per installed->target version pair, recorded in the
    config, so a failed install doesn't retry on every poll or relaunch."""
    if not _auto_update_enabled() or not _update_available or _updating or _connecting:
        return
    key = f"{VERSION}->{_latest_version or '?'}"
    try:
        with open(CONFIG_FILE) as f:
            cfg = json.load(f)
    except Exception:
        cfg = {}
    # An install that left us on the same version (e.g. GitHub served the previous
    # installer) gets retried: up to 3 tries per version pair, 10 minutes apart.
    prev = cfg.get("auto_update_attempt")
    if isinstance(prev, str):
        prev = {"key": prev, "count": 1, "at": 0}
    if isinstance(prev, dict) and prev.get("key") == key:
        if prev.get("count", 1) >= 3 or time.time() - prev.get("at", 0) < 600:
            return
        tries = prev.get("count", 1) + 1
    else:
        tries = 1
    cfg["auto_update_attempt"] = {"key": key, "count": tries, "at": time.time()}
    _write_config(cfg)
    log.info("Auto-update: installing %s (from %s) in the background", _latest_version, VERSION)
    _icon = icon_holder.get("icon")
    if _icon:
        try: _icon.notify(f"Updating GamezNET to v{_latest_version}", "GamezNET")
        except Exception: pass
    # Same code path as the Update button (download, silent install, relaunch).
    with app.test_request_context("/api/update", method="POST", json={"auto": True}):
        api_update()

def _auto_update_enabled():
    try:
        with open(CONFIG_FILE) as f:
            return bool(json.load(f).get("auto_update"))
    except Exception:
        return False

@app.route("/api/auto-update", methods=["POST"])
def api_auto_update():
    """Opt in/out of installing new releases as soon as they're detected."""
    if not _require_local_secret():
        return jsonify({"error": "forbidden"}), 403
    enabled = bool((request.json or {}).get("enabled"))
    try:
        with open(CONFIG_FILE) as f:
            cfg = json.load(f)
    except FileNotFoundError:
        cfg = {}
    except Exception as e:
        # Never replace an unreadable config with a settings-only one: that
        # silently drops the player's key and VPN IP.
        log.error("Auto-update: config unreadable, not saving: %s", e)
        return jsonify({"error": "config unreadable"}), 500
    cfg["auto_update"] = enabled
    _write_config(cfg)
    log.info("Auto-update %s", "enabled" if enabled else "disabled")
    return jsonify({"auto_update": enabled})

def _reconnect_after_sleep_enabled():
    """On unless the player turned it off: it only ever restores a connection they had."""
    try:
        with open(CONFIG_FILE) as f:
            return json.load(f).get("reconnect_after_sleep", True) is not False
    except Exception:
        return True

@app.route("/api/reconnect-after-sleep", methods=["POST"])
def api_reconnect_after_sleep():
    """Reconnect by itself after the app dropped the VPN (sleep, a stale or dead tunnel)."""
    if not _require_local_secret():
        return jsonify({"error": "forbidden"}), 403
    enabled = bool((request.json or {}).get("enabled"))
    try:
        with open(CONFIG_FILE) as f:
            cfg = json.load(f)
    except FileNotFoundError:
        cfg = {}
    except Exception as e:
        log.error("Reconnect setting: config unreadable, not saving: %s", e)   # never drop the key and VPN IP
        return jsonify({"error": "config unreadable"}), 500
    cfg["reconnect_after_sleep"] = enabled
    _write_config(cfg)
    if not enabled:
        _reconnector.cancel("setting turned off")
    log.info("Reconnect after sleep %s", "enabled" if enabled else "disabled")
    return jsonify({"reconnect_after_sleep": enabled})

_quit_event = threading.Event()

@app.route("/api/quit", methods=["GET"])
def api_quit():
    """?wait=N holds the request up to N s (max 30) until the tray's Exit is clicked, so a
    page needs one request every 25 s instead of one every half second."""
    try:
        wait = min(30.0, max(0.0, float(request.args.get("wait", 0))))
    except ValueError:
        wait = 0.0
    if wait and not _quitting:
        _quit_event.wait(wait)
    return jsonify({"quitting": _quitting})

@app.route("/api/connect", methods=["POST"])
def api_connect():
    global _connected, _connecting
    _connecting = True
    log.info("Connect requested")
    if not os.path.exists(CONFIG_FILE):
        log.error("No config file found at %s", CONFIG_FILE)
        return jsonify({"error": "No configuration found. Please redeem a token first."}), 400

    try:
        _ensure_player_token()
        with open(CONFIG_FILE, "r") as f:
            config_data = json.load(f)
        log.info("Config loaded — player=%s vpn_ip=%s", config_data.get("name"), config_data.get("vpn_ip"))
        if not config_data.get("private_key") or not config_data.get("vpn_ip"):
            log.error("Config has no WireGuard identity (keys: %s)", sorted(config_data))
            _connecting = False
            return jsonify({"error": "This install isn't set up yet. Enter your GamezNET token to sign in again."}), 400

        # Pre-connect heartbeat: tells backend to re-add UDM peer before tunnel installs
        try:
            import urllib.request as _ur
            # Public on purpose: the router only lets the tunnel in after this. It carries
            # the version and nothing else; the token says who, the server knows the address.
            _hb = json.dumps({"version": VERSION}).encode()
            _req = _ur.Request(f"{WORKER_URL}/api/heartbeat", data=_hb, headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": config_data.get("token", "")}, method="POST")
            _ur.urlopen(_req, timeout=5)
            log.info("Pre-connect heartbeat sent to public URL")
        except Exception as _e:
            log.warning("Pre-connect heartbeat failed: %s", _e)

        # Fetch live server config (falls back to hardcoded if Worker unreachable)
        srv = fetch_server_config()
        log.info("Server config — endpoint=%s public_key=%s allowed_ips=%s",
                 srv["endpoint"], srv["public_key"], srv["allowed_ips"])

        # Build the WireGuard config file
        allowed_ips = "0.0.0.0/0, ::/0" if _full_route else srv['allowed_ips']
        dns_line = "DNS = 1.1.1.1, 1.0.0.1\n" if _full_route else ""
        conf_content = f"""[Interface]
PrivateKey = {config_data['private_key']}
Address = {config_data['vpn_ip']}
MTU = 1360
{dns_line}
[Peer]
PublicKey = {srv['public_key']}
Endpoint = {srv['endpoint']}
AllowedIPs = {allowed_ips}
PersistentKeepalive = 25
"""
        conf_path = os.path.join(os.path.expanduser("~"), f"{TUNNEL_NAME}.conf")
        with open(conf_path, "w") as f:
            f.write(conf_content)
        log.info("WireGuard config written to %s", conf_path)

        # Install and start tunnel service
        wg = wg_exe()
        if not wg:
            log.error("wireguard.exe not found")
            return jsonify({"error": "WireGuard not found. Please run the installer again from https://gameznet.looknet.ca/install"}), 500
        log.info("Using wireguard.exe at %s", wg)
        CREATE_NO_WINDOW = 0x08000000

        # Clean up any leftover service from a previous failed attempt
        uninstall_pre = subprocess.run(
            [wg, "/uninstalltunnelservice", TUNNEL_NAME],
            capture_output=True, text=True,
            creationflags=CREATE_NO_WINDOW
        )
        log.debug("pre-connect uninstall: stdout=%r stderr=%r returncode=%s",
                  uninstall_pre.stdout, uninstall_pre.stderr, uninstall_pre.returncode)
        time.sleep(1)  # give SCM a moment to clean up

        install_result = subprocess.run(
            [wg, "/installtunnelservice", conf_path],
            capture_output=True, text=True, timeout=10,
            creationflags=CREATE_NO_WINDOW
        )
        log.info("installtunnelservice stdout=%r stderr=%r returncode=%s",
                 install_result.stdout, install_result.stderr, install_result.returncode)
        if install_result.returncode != 0:
            log.error("installtunnelservice FAILED — stdout=%r stderr=%r",
                      install_result.stdout, install_result.stderr)
            return jsonify({"error": f"WireGuard failed to install tunnel service (code {install_result.returncode}). Try running the GamezNET installer again."}), 503

        # Verify the tunnel interface actually came up (wg show returns valid output).
        # We do NOT require a handshake here — that needs the server to respond,
        # which is a server-side concern. The telemetry will show if traffic flows.
        wg_show = wg_cli()
        log.info("wg.exe path: %s", wg_show)
        tunnel_up = False
        for i in range(10):
            time.sleep(1)
            if wg_show:
                result = subprocess.run(
                    [wg_show, "show", TUNNEL_NAME],
                    capture_output=True, text=True,
                    creationflags=CREATE_NO_WINDOW
                )
                log.debug("wg show [%d] stdout=%r stderr=%r", i, result.stdout, result.stderr)
                if f"interface: {TUNNEL_NAME.lower()}" in result.stdout.lower():
                    tunnel_up = True
                    log.info("Tunnel interface confirmed on attempt %d", i + 1)
                    break
            else:
                # wg.exe not found — check Windows service state
                svc = subprocess.run(
                    ["sc", "query", f"WireGuardTunnel${TUNNEL_NAME}"],
                    capture_output=True, text=True,
                    creationflags=CREATE_NO_WINDOW
                )
                log.debug("sc query [%d]: %r", i, svc.stdout)
                if "RUNNING" in svc.stdout:
                    tunnel_up = True
                    log.info("Service RUNNING confirmed on attempt %d (no wg.exe)", i + 1)
                    break

        if not tunnel_up:
            log.warning("Tunnel interface did not appear after 10s — tearing down")
            subprocess.run(
                [wg, "/uninstalltunnelservice", TUNNEL_NAME],
                capture_output=True, creationflags=CREATE_NO_WINDOW
            )
            return jsonify({"error": "WireGuard tunnel failed to start. Try running the installer again."}), 503

        with _lock:
            _connected = True
            _heartbeat_fail_count = 0
        log.info("Connected successfully")
        return jsonify({"success": True, "connected": True})
    except Exception as e:
        log.exception("Unhandled error in api_connect")
        return jsonify({"error": str(e)}), 500
    finally:
        _connecting = False

def _auto_disconnect(reason):
    """Disconnect as the app, not the player: a waiting reconnect stays on."""
    global _connected
    try:
        urllib.request.urlopen(
            urllib.request.Request(
                f"http://127.0.0.1:{PORT}/api/disconnect", data=json.dumps({"auto": reason}).encode(),
                headers={"Content-Type": "application/json"}, method="POST"
            ), timeout=20
        )
    except Exception as e:
        log.warning("Auto-disconnect (%s) failed: %s", reason, e)
        _connected = False

def _reconnect_connect():
    """One reconnect try: True once the tunnel is up and the backend answers through it."""
    with app.test_request_context("/api/connect", method="POST"):
        out = api_connect()
    code = out[1] if isinstance(out, tuple) else 200
    if code != 200 or not _connected:
        return False
    # The tunnel installs even with no network yet (Wi-Fi still joining after a wake), so
    # wait for a handshake before calling it done; otherwise tear it down for the next try.
    for _ in range(10):
        time.sleep(2)
        if tunnel_handshake_is_live():
            if backend_reachable():
                return True
            break
    _auto_disconnect("reconnect try")
    return False

_reconnector = reconnect.Reconnector(
    connect=_reconnect_connect,
    connected=lambda: _connected,
    busy=lambda: _connecting or _updating or _quitting,
    enabled=_reconnect_after_sleep_enabled,
    log=log,
)

@app.route("/api/disconnect", methods=["POST"])
def api_disconnect():
    global _connected
    # The app's own disconnects (sleep, a stale or dead tunnel) say so; anything else is the
    # player's (button, tray, re-token, reset) and is never undone by a reconnect.
    body = request.get_json(silent=True) or {}
    if not body.get("auto"):
        _reconnector.cancel()
    if _connecting:
        log.warning("Disconnect requested while connect is in progress — ignoring")
        return jsonify({"error": "Connect in progress"}), 409
    with _lock:
        was_connected = _connected
        _connected = False  # Stop heartbeat failure counter immediately
    if was_connected:
        # Before the tunnel goes, so it travels over the VPN (see _send_leaving).
        _send_leaving(body.get("auto") or body.get("reason") or "manual")
    try:
        wg = wg_exe()
        CREATE_NO_WINDOW = 0x08000000
        if wg:
            subprocess.run(
                [wg, "/uninstalltunnelservice", TUNNEL_NAME],
                capture_output=True, text=True, timeout=10,
                creationflags=CREATE_NO_WINDOW
            )

            # Verify the tunnel interface is actually gone (mirrors connect's verification loop).
            # Without this, a slow SCM or silent uninstall failure leaves the adapter IP alive
            # and causes system-wide routing instability until reboot.
            wg_show = wg_cli()
            tunnel_down = False
            for i in range(10):
                time.sleep(1)
                if wg_show:
                    result = subprocess.run(
                        [wg_show, "show", TUNNEL_NAME],
                        capture_output=True, text=True,
                        creationflags=CREATE_NO_WINDOW
                    )
                    log.debug("wg show (disconnect verify) [%d] stdout=%r stderr=%r", i, result.stdout, result.stderr)
                    if f"interface: {TUNNEL_NAME.lower()}" not in result.stdout.lower():
                        tunnel_down = True
                        log.info("Tunnel interface confirmed down on attempt %d", i + 1)
                        break
                else:
                    # wg.exe not found — check Windows service state
                    svc = subprocess.run(
                        ["sc", "query", f"WireGuardTunnel${TUNNEL_NAME}"],
                        capture_output=True, text=True,
                        creationflags=CREATE_NO_WINDOW
                    )
                    if "does not exist" in svc.stdout.lower() or svc.returncode != 0:
                        tunnel_down = True
                        log.info("Service confirmed gone on attempt %d (no wg.exe)", i + 1)
                        break

            if not tunnel_down:
                log.warning("Tunnel interface still present after 10s — forcing second uninstall")
                subprocess.run(
                    [wg, "/uninstalltunnelservice", TUNNEL_NAME],
                    capture_output=True, creationflags=CREATE_NO_WINDOW
                )

        conf_path = os.path.join(os.path.expanduser("~"), f"{TUNNEL_NAME}.conf")
        if os.path.exists(conf_path):
            os.remove(conf_path)

        # Flush DNS and routing caches to clear any stale VPN routes
        try:
            CREATE_NO_WINDOW = 0x08000000
            subprocess.run(["ipconfig", "/flushdns"], capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=5)
            log.debug("DNS cache flushed")
        except Exception as flush_err:
            log.debug("DNS flush failed: %s", flush_err)

        return jsonify({"success": True, "connected": False})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/launch_game", methods=["POST"])
def api_launch_game():
    """Launch a Steam game directly via executable to bypass the steam:// arguments warning."""
    data = request.json or {}
    appid = data.get("appid")
    ip = data.get("ip")
    port = data.get("port")
    if not appid or not ip or not port:
        return jsonify({"error": "Missing parameters"}), 400

    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as key:
            steam_path = os.path.dirname(winreg.QueryValueEx(key, "SteamExe")[0])
            steam_exe = os.path.join(steam_path, "steam.exe")
    except Exception:
        steam_path = r"C:\Program Files (x86)\Steam"
        steam_exe = os.path.join(steam_path, "steam.exe")

    # Use steam:// URL via Windows shell — correctly signals the running Steam instance.
    # Conan Exiles Enhanced: launch clean with no args, Funcom launcher swallows them.
    try:
        if str(appid) == "108600":
            # Project Zomboid B42: +connect opens a login popup that can't read B42's saved
            # per-server accounts, so it always comes up empty. Launch plain instead and
            # let the player connect from Join > Favorites, where the account is saved.
            os.startfile(f"steam://run/{appid}")
        elif str(appid) == "526870":
            # Satisfactory has no command-line join: dedicated servers are joined from the
            # in-game Server Manager (added once by IP:port). Launch plain and put the
            # address on the clipboard for pasting there; '+open' was silently ignored.
            try:
                subprocess.run("clip", input=f"{ip}:{port}".encode("ascii", "ignore"), check=False,
                               creationflags=subprocess.CREATE_NO_WINDOW)
            except Exception:
                pass
            os.startfile(f"steam://run/{appid}")
            return jsonify({"success": True, "note": f"Satisfactory joins from its Server Manager: {ip}:{port} is on your clipboard"})
        elif str(appid) == "440900":  # Conan Exiles Enhanced
            # FLS auth requires FuncomLauncher to be running. Strategy:
            # 1. Launch launcher via Steam (-applaunch) so FLS session initializes
            # 2. Once launcher window is visible, launch Shipping exe directly
            # 3. Watch ConanSandbox.log for PS_MainMenu, then PostMessage directconnect
            try:
                import winreg as _wr2
                with _wr2.OpenKey(_wr2.HKEY_CURRENT_USER, r"Software\Valve\Steam") as _k2:
                    _steam_exe = _wr2.QueryValueEx(_k2, "SteamExe")[0]
            except Exception:
                _steam_exe = r"C:\Program Files (x86)\Steam\steam.exe"
            try:
                import winreg as _wr2b
                with _wr2b.OpenKey(_wr2b.HKEY_CURRENT_USER, r"Software\Valve\Steam") as _k2b:
                    _sp2b = os.path.dirname(_wr2b.QueryValueEx(_k2b, "SteamExe")[0])
            except Exception:
                _sp2b = r"C:\Program Files (x86)\Steam"
            _shipping_exe = os.path.join(_sp2b, "steamapps", "common", "Conan Exiles",
                                         "ConanSandbox", "Binaries", "Win64",
                                         "ConanSandbox-Win64-Shipping.exe")
            _dc_cmd = f"directconnect {ip} {port} natewinz"
            _conan_base = os.path.join(_sp2b, "steamapps", "common", "Conan Exiles", "ConanSandbox")
            _config_dir = os.path.join(_conan_base, "Saved", "Config", "Windows")

            # Write Command1 text to Game.ini
            _game_ini = os.path.join(_config_dir, "Game.ini")
            import re as _re4
            if os.path.exists(_game_ini):
                with open(_game_ini, "r", encoding="utf-8") as _f:
                    _gc = _f.read()
                if re.search(r"(?m)^Command1=", _gc):
                    _gc = re.sub(r"(?m)^Command1=.*$", f"Command1={_dc_cmd}", _gc)
                else:
                    _gc += f"\nCommand1={_dc_cmd}\n"
                with open(_game_ini, "w", encoding="utf-8") as _f:
                    _f.write(_gc)

            log.info("Conan: wrote Command1=%s to Game.ini", _dc_cmd)
            log.info("Launching FuncomLauncher via Steam for FLS auth")
            subprocess.Popen([_steam_exe, "-applaunch", "440900"])

            def _conan_autoconnect():
                import time, ctypes, os as _os
                _user32 = ctypes.windll.user32
                _log_path = _os.path.join(_sp2b, "steamapps", "common", "Conan Exiles",
                                          "ConanSandbox", "Saved", "Logs", "ConanSandbox.log")

                # Step 1: wait for FuncomLauncher window then FLS online confirmation in its log
                log.info("Conan: waiting for FuncomLauncher window...")
                _deadline = time.time() + 30
                while time.time() < _deadline:
                    time.sleep(1)
                    _lp = next((p for p in __import__('psutil').process_iter(['name', 'pid'])
                                if p.info['name'] == 'FuncomLauncher.exe'), None)
                    if _lp and _user32.FindWindowW(None, "Funcom Launcher"):
                        break

                # Wait for FLS to finish loading before launching game
                _launcher_log = _os.path.join(_os.path.expanduser("~"), "AppData", "Roaming",
                                              "FuncomLauncher", "logs", "main.log")
                log.info("Conan: waiting for FLS ready in launcher log...")
                _deadline = time.time() + 20
                while time.time() < _deadline:
                    time.sleep(0.5)
                    try:
                        with open(_launcher_log, "r", encoding="utf-8", errors="ignore") as _lf:
                            if "Finished loading web view" in _lf.read():
                                break
                    except Exception:
                        pass
                log.info("Conan: FLS ready, launching Shipping exe")

                # Step 2: launch Shipping exe, then wait for new log session to start
                __import__('subprocess').Popen([_shipping_exe], cwd=_os.path.dirname(_shipping_exe))

                # Step 3: tail log for PS_MainMenu
                _last_size = 0
                log.info("Conan: watching log for PS_MainMenu...")
                _deadline = time.time() + 180
                _ready = False
                while time.time() < _deadline:
                    time.sleep(0.5)
                    try:
                        _sz = _os.path.getsize(_log_path)
                        if _sz <= _last_size:
                            continue
                        with open(_log_path, "r", encoding="utf-8", errors="ignore") as _lf:
                            _lf.seek(_last_size)
                            _chunk = _lf.read()
                        _last_size = _sz
                        if 'FlsOfflineMode' in _chunk:
                            log.warning("Conan: FLS offline mode — aborting autoconnect")
                            return
                        if 'Presence: "" => "PS_MainMenu"' in _chunk:
                            _ready = True
                            break
                    except Exception:
                        pass

                if not _ready:
                    log.warning("Conan: PS_MainMenu not detected within timeout")
                    return

                log.info("Conan: main menu ready, waiting 3s for UI to settle...")
                time.sleep(3)

                # Step 5: send F9 via PostMessage — triggers Command1 = directconnect
                # Find window by process name since title may vary
                _pid = None
                for _proc in __import__('psutil').process_iter(['name', 'pid']):
                    if _proc.info['name'] == 'ConanSandbox-Win64-Shipping.exe':
                        _pid = _proc.info['pid']
                        break
                if not _pid:
                    log.warning("Conan: game process not found")
                    return

                _hwnds = []
                def _cb(hwnd, _):
                    _p = __import__('ctypes').wintypes.DWORD()
                    _user32.GetWindowThreadProcessId(hwnd, __import__('ctypes').byref(_p))
                    if _p.value == _pid and _user32.IsWindowVisible(hwnd):
                        _hwnds.append(hwnd)
                    return True
                import ctypes.wintypes
                _WNDENUMPROC = __import__('ctypes').WINFUNCTYPE(
                    __import__('ctypes').c_bool,
                    __import__('ctypes').wintypes.HWND,
                    __import__('ctypes').wintypes.LPARAM)
                _user32.EnumWindows(_WNDENUMPROC(_cb), 0)
                if not _hwnds:
                    log.warning("Conan: game window not found")
                    return

                _hwnd = _hwnds[0]
                # UE4 requires hardware-level SendInput — dwExtraInfo must be ULONG_PTR (c_size_t)
                _user32.SetForegroundWindow(_hwnd)
                # Poll until the game window is actually foreground before sending
                for _ in range(20):
                    time.sleep(0.1)
                    if _user32.GetForegroundWindow() == _hwnd:
                        break
                time.sleep(0.3)  # give UE4 input system time to settle after focus

                class _KEYBDINPUT(ctypes.Structure):
                    _fields_ = [('wVk', ctypes.c_ushort), ('wScan', ctypes.c_ushort),
                                 ('dwFlags', ctypes.c_ulong), ('time', ctypes.c_ulong),
                                 ('dwExtraInfo', ctypes.c_size_t)]
                class _INPUT(ctypes.Structure):
                    class _U(ctypes.Union):
                        _fields_ = [('ki', _KEYBDINPUT), ('padding', ctypes.c_byte * 28)]
                    _anonymous_ = ('_u',)
                    _fields_ = [('type', ctypes.c_ulong), ('_u', _U)]

                _dn = _INPUT(type=1); _dn.ki.wVk = 0x78; _dn.ki.wScan = 0x43; _dn.ki.dwFlags = 0x0008; _dn.ki.dwExtraInfo = 0  # F9
                _up = _INPUT(type=1); _up.ki.wVk = 0x78; _up.ki.wScan = 0x43; _up.ki.dwFlags = 0x000A; _up.ki.dwExtraInfo = 0

                # Send F9 then Enter — F9 opens Direct Connect dialog with data, Enter confirms it
                _dn_enter = _INPUT(type=1); _dn_enter.ki.wVk = 0x0D; _dn_enter.ki.wScan = 0x1C; _dn_enter.ki.dwFlags = 0x0008; _dn_enter.ki.dwExtraInfo = 0
                _up_enter = _INPUT(type=1); _up_enter.ki.wVk = 0x0D; _up_enter.ki.wScan = 0x1C; _up_enter.ki.dwFlags = 0x000A; _up_enter.ki.dwExtraInfo = 0

                # F key — opens/confirms Direct Connect dialog
                _dn_f = _INPUT(type=1); _dn_f.ki.wVk = 0x46; _dn_f.ki.wScan = 0x21; _dn_f.ki.dwFlags = 0x0008; _dn_f.ki.dwExtraInfo = 0
                _up_f = _INPUT(type=1); _up_f.ki.wVk = 0x46; _up_f.ki.wScan = 0x21; _up_f.ki.dwFlags = 0x000A; _up_f.ki.dwExtraInfo = 0

                # Sequence: F9 (fill fields) → F (open dialog) → Enter (connect)
                # Retry every 6s until PS_Wasteland confirms connect
                _connect_deadline = time.time() + 30
                while time.time() < _connect_deadline:
                    _user32.SendInput(1, ctypes.byref(_dn), ctypes.sizeof(_INPUT))
                    time.sleep(0.05)
                    _user32.SendInput(1, ctypes.byref(_up), ctypes.sizeof(_INPUT))
                    log.info("Conan: F9 sent (fill fields)")
                    time.sleep(1.5)
                    _user32.SendInput(1, ctypes.byref(_dn_f), ctypes.sizeof(_INPUT))
                    time.sleep(0.05)
                    _user32.SendInput(1, ctypes.byref(_up_f), ctypes.sizeof(_INPUT))
                    log.info("Conan: F sent (open dialog)")
                    time.sleep(1.0)
                    _user32.SendInput(1, ctypes.byref(_dn_enter), ctypes.sizeof(_INPUT))
                    time.sleep(0.05)
                    _user32.SendInput(1, ctypes.byref(_up_enter), ctypes.sizeof(_INPUT))
                    log.info("Conan: Enter sent (confirm connect)")
                    time.sleep(3)
                    try:
                        with open(_log_path, "r", encoding="utf-8", errors="ignore") as _lf:
                            if 'PS_Wasteland' in _lf.read():
                                log.info("Conan: PS_Wasteland confirmed — connected!")
                                break
                    except Exception:
                        pass

            import threading
            threading.Thread(target=_conan_autoconnect, daemon=True).start()
        else:
            os.startfile(f"steam://run/{appid}//+connect {ip}:{port}/")
        return jsonify({"success": True})
    except Exception as e:
        log.error("Game launch failed: %s", e)
        return jsonify({"error": str(e)}), 500

@app.route("/api/config", methods=["GET"])
def api_config():
    """Returns current provisioning state to the UI on load."""
    if not os.path.exists(CONFIG_FILE):
        return jsonify({"provisioned": False, "name": "", "client_ip": ""})
    try:
        with open(CONFIG_FILE, "r") as f:
            data = json.load(f)
        # A config with only settings in it (no WireGuard identity) is not
        # provisioned: show the redeem screen instead of a Connect that crashes.
        if not data.get("private_key") or not data.get("vpn_ip"):
            return jsonify({"provisioned": False, "name": "", "client_ip": ""})
        return jsonify({
            "provisioned": True,
            "name":      data.get("name", "Player"),
            "client_ip": data.get("vpn_ip", ""),
            "token":     data.get("token", "")
        })
    except Exception as e:
        return jsonify({"provisioned": False, "name": "", "client_ip": ""}), 500

def _player_token():
    """Read the player's API token from config, or None if not provisioned."""
    try:
        with open(CONFIG_FILE, "r") as f:
            return json.load(f).get("token") or None
    except Exception:
        return None


def _wow_path_override():
    try:
        with open(CONFIG_FILE, "r") as f:
            return json.load(f).get("wow_path") or None
    except Exception:
        return None


# ── Game addons (Addons tab) ────────────────────────────────────────────────
# The backend catalog (/api/addons) says which BepInEx plugins this player may have;
# game_addons.py does everything in the game folder. Every route needs X-Local-Secret.

def _https_ctx():
    import ssl
    try:
        ctx = ssl.create_default_context()
        ctx.load_default_certs()
        return ctx
    except Exception:
        try:
            import certifi
            return ssl.create_default_context(cafile=certifi.where())
        except Exception:
            return ssl.create_default_context()


def _ga_backend(path, method="GET", timeout=30):
    """Backend call with our player token. Returns (status, bytes)."""
    req = urllib.request.Request(_backend_url() + path, method=method, data=b"" if method == "POST" else None,
                                 headers={"X-Token": _player_token(), "User-Agent": "GamezNET"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_https_ctx()) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, b""


def _ga_fetch_github(url):
    if not url.startswith("https://github.com/"):
        raise ValueError("loader URL is not a GitHub release")
    req = urllib.request.Request(url, headers={"User-Agent": "GamezNET"})
    with urllib.request.urlopen(req, timeout=120, context=_https_ctx()) as r:
        return r.read(64 * 1024 * 1024 + 1)


def _ga_catalog():
    code, body = _ga_backend("/api/addons")
    if code == 404:
        return {"addons": [], "games": {}, "loaders": {}}
    if code != 200:
        raise RuntimeError(f"catalog unavailable ({code})")
    return json.loads(body)


def _ga_lookup(addon_id):
    cat = _ga_catalog()
    addon = next((a for a in cat["addons"] if a["id"] == addon_id), None)
    if not addon:
        return None, None, None, None
    game = cat["games"].get(str(addon["game"])) or {}
    game_dir = game_addons.find_game(addon["game"], game.get("exe", ""))
    loader = cat["loaders"].get(addon.get("requires") or "")
    return addon, game, game_dir, loader


@app.route("/api/game-addons", methods=["GET"])
def api_game_addons():
    if not _require_local_secret():
        return jsonify({"error": "Forbidden"}), 403
    try:
        cat = _ga_catalog()
    except Exception as e:
        return jsonify({"error": str(e)}), 502
    games = {}
    for appid, g in cat["games"].items():
        d = game_addons.find_game(appid, g.get("exe", ""))
        games[appid] = {
            "name": g.get("name"), "found": bool(d), "path": d,
            "running": bool(d) and game_addons.game_running(g.get("exe", "")),
            "loader": bool(d) and game_addons.loader_installed(d),
        }
    out = []
    for a in cat["addons"]:
        g = games.get(str(a["game"])) or {}
        st = game_addons.addon_state(a, g["path"]) if g.get("path") else {"installed": None, "modified": False, "config": False}
        out.append({**a, **st, "status": game_addons.status(a, st)})
    for appid, g in games.items():
        if g["path"]:
            ours = [os.path.join(g["path"], *a["installAs"].split("/")) for a in out if str(a["game"]) == appid and a["installed"]]
            g["other_plugins"] = game_addons.other_plugins(g["path"], ours)
    return jsonify({"addons": out, "games": games, "loaders": cat["loaders"]})


@app.route("/api/game-addons/<addon_id>/install", methods=["POST"])
def api_game_addon_install(addon_id):
    if not _require_local_secret():
        return jsonify({"error": "Forbidden"}), 403
    want_config = bool((request.get_json(silent=True) or {}).get("config"))
    try:
        body, code = _ga_install(addon_id, want_config)
        return jsonify(body), code
    except Exception as e:
        log.error("[ADDONS] install %s failed: %s", addon_id, e, exc_info=True)
        return jsonify({"error": str(e)}), 500


def _ga_install(addon_id, want_config):
    addon, game, game_dir, loader = _ga_lookup(addon_id)
    if not addon:
        return {"error": "Not available"}, 404
    if not game_dir:
        return {"error": f"{game.get('name') or 'The game'} was not found in your Steam libraries"}, 409
    if game_addons.game_running(game.get("exe", "")):
        return {"error": f"Close {game.get('name') or 'the game'} first"}, 409
    steps = []
    if addon.get("requires"):
        if not loader:
            return {"error": "Loader missing from the catalog"}, 502
        if not game_addons.loader_installed(game_dir):
            game_addons.install_loader(game_dir, loader, _ga_fetch_github)
            steps.append(f"Installed {loader['name']} {loader['version']}")
    code, data = _ga_backend(addon["download"], timeout=120)
    if code != 200:
        return {"error": f"Download failed ({code})"}, 502
    config_text = None
    if want_config and addon.get("configTemplate"):
        tpl = addon["configTemplate"]
        token = _player_token()
        if not token:
            return {"error": "No GamezNET token on this install"}, 409
        config_text = game_addons.render_config(tpl, tpl.get("url", ""), token)
    game_addons.install_addon(game_dir, addon, data, config_text)
    steps.append(f"Installed {addon['name']} {addon['version']}")
    if config_text:
        steps.append("Wrote its config with your GamezNET token")
    log.info("[ADDONS] %s", "; ".join(steps))
    return {"ok": True, "steps": steps}, 200


# Updates installed game addons (never installs new ones, never touches a file the
# player changed, keeps their config): shortly after start, whenever the catalog
# changes (checked every 10 min), and every 2 h. An update for a game that is open
# waits and goes in as soon as the game closes. On unless the player turns it off.
_ga_auto_last = {"at": None, "updated": [], "failed": [], "waiting": [], "recent": []}


def _ga_auto_enabled():
    try:
        with open(CONFIG_FILE, "r") as f:
            return json.load(f).get("game_addon_auto_update", True) is not False
    except Exception:
        return True


def _ga_auto_run(cat=None, install=None):
    global _ga_auto_last
    install = install or _ga_install
    now = int(time.time())
    run = {"at": now, "updated": [], "failed": [], "waiting": [], "recent": list(_ga_auto_last.get("recent") or [])}
    for p in game_addons.plan_updates(cat or _ga_catalog()):
        a = p["addon"]
        if p["wait"]:
            run["waiting"].append({"id": a["id"], "name": a["name"], "to": a["version"], "game": p["game_name"], "exe": p["exe"]})
            continue
        try:
            body, code = install(a["id"], False)
            if code == 200:
                u = {"id": a["id"], "name": a["name"], "from": p["from"], "to": a["version"], "at": now}
                run["updated"].append(u)
                run["recent"] = (run["recent"] + [u])[-10:]
            elif code == 409 and "Close" in str(body.get("error")):
                run["waiting"].append({"id": a["id"], "name": a["name"], "to": a["version"], "game": p["game_name"], "exe": p["exe"]})
            else:
                run["failed"].append({"id": a["id"], "error": body.get("error")})
        except Exception as e:
            run["failed"].append({"id": a["id"], "error": str(e)})
    if run["updated"] or run["failed"] or run["waiting"]:
        log.info("[ADDONS] game addon auto-update: %s", {k: run[k] for k in ("updated", "failed", "waiting")})
    _ga_auto_last = run
    return run


def _ga_auto_updater():
    time.sleep(20)
    state = {}
    while True:
        try:
            if _ga_auto_enabled():
                game_addons.auto_tick(state, time.time(), _ga_auto_last.get("waiting") or [], _ga_catalog, _ga_auto_run)
        except Exception as e:
            log.warning("[ADDONS] game addon auto-update failed: %s", e)
        time.sleep(30)


@app.route("/api/game-addons/auto", methods=["GET", "POST"])
def api_game_addons_auto():
    if not _require_local_secret():
        return jsonify({"error": "Forbidden"}), 403
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        try:
            with open(CONFIG_FILE, "r") as f:
                cfg = json.load(f)
        except Exception:
            cfg = {}
        cfg["game_addon_auto_update"] = bool(data.get("enabled"))
        _write_config(cfg)
        if cfg["game_addon_auto_update"]:
            threading.Thread(target=_ga_auto_run, daemon=True).start()
    return jsonify({"enabled": _ga_auto_enabled(), "last": _ga_auto_last})


@app.route("/api/game-addons/<addon_id>/remove", methods=["POST"])
def api_game_addon_remove(addon_id):
    if not _require_local_secret():
        return jsonify({"error": "Forbidden"}), 403
    try:
        addon, game, game_dir, _loader = _ga_lookup(addon_id)
        if not addon or not game_dir:
            return jsonify({"error": "Not installed"}), 404
        if game_addons.game_running(game.get("exe", "")):
            return jsonify({"error": f"Close {game.get('name') or 'the game'} first"}), 409
        removed = game_addons.remove_addon(game_dir, addon_id)
        log.info("[ADDONS] removed %s: %s", addon_id, removed)
        return jsonify({"ok": True, "removed": removed})
    except Exception as e:
        log.error("[ADDONS] remove %s failed: %s", addon_id, e, exc_info=True)
        return jsonify({"error": str(e)}), 500


@app.route("/api/game-addons/loader/<appid>/remove", methods=["POST"])
def api_game_addon_loader_remove(appid):
    if not _require_local_secret():
        return jsonify({"error": "Forbidden"}), 403
    try:
        cat = _ga_catalog()
        game = cat["games"].get(appid)
        loader = next((cat["loaders"].get(a.get("requires")) for a in cat["addons"]
                       if str(a["game"]) == appid and a.get("requires")), None)
        game_dir = game and game_addons.find_game(appid, game.get("exe", ""))
        if not game_dir or not loader:
            return jsonify({"error": "Not found"}), 404
        if game_addons.game_running(game.get("exe", "")):
            return jsonify({"error": f"Close {game.get('name')} first"}), 409
        removed = game_addons.remove_loader(game_dir, loader)
        log.info("[ADDONS] removed BepInEx from %s: %s", game_dir, removed)
        return jsonify({"ok": True, "removed": removed})
    except Exception as e:
        log.error("[ADDONS] loader remove failed: %s", e, exc_info=True)
        return jsonify({"error": str(e)}), 500


@app.route("/api/wow/addon/install", methods=["POST"])
def api_wow_addon_install():
    """Install or repair the bundled addon into every WoW install found."""
    data = request.get_json(silent=True) or {}
    result = wow_addon.install_addon(
        _wow_path_override(), force=bool(data.get("force")), log=log
    )
    if result.get("ok"):
        _set_addon_opt_out(False)
    return jsonify(result), (200 if result.get("ok") else 500)


def _set_addon_opt_out(value):
    """Remember that the player removed the addon, so launch doesn't reinstall it."""
    try:
        with open(CONFIG_FILE, "r") as f:
            cfg = json.load(f)
    except Exception:
        cfg = {}
    if bool(cfg.get("wow_addon_opt_out")) == value:
        return
    cfg["wow_addon_opt_out"] = value
    _write_config(cfg)


def _auto_install_wow_addon():
    """Install or update the bundled addon on launch (so also after every app
    update) wherever WoW is found, unless the player removed it from the panel.
    install_addon() is a no-op when the installed copy is already current."""
    try:
        with open(CONFIG_FILE, "r") as f:
            if json.load(f).get("wow_addon_opt_out"):
                return
    except Exception:
        pass
    try:
        override = _wow_path_override()
        if not wow_addon.addon_targets(override):
            return  # no WoW install on this PC
        wow_addon.install_addon(override, log=log)
    except Exception as e:
        log.warning("[WOW ADDON] auto-install failed: %s", e)


@app.route("/api/wow/addon/uninstall", methods=["POST"])
def api_wow_addon_uninstall():
    """Remove the addon. Pass purge=true to also drop SavedVariables + cache."""
    data = request.get_json(silent=True) or {}
    result = wow_addon.uninstall_addon(_wow_path_override(), log=log)
    _set_addon_opt_out(True)
    if data.get("purge"):
        result["purged"] = wow_addon.purge_saved_variables(_wow_path_override(), log=log)["removed"]
    return jsonify(result)


@app.route("/api/wow/addons/local", methods=["GET"])
def api_wow_addons_local():
    """Every WoW install with its addons and characters (addon manager)."""
    out = []
    for inst in wow_addon_manager.installs(_wow_path_override()):
        out.append({
            "id": inst["id"], "flavor": inst["flavor"], "path": inst["flavor_dir"],
            "interface": inst["interface"],
            "addons": wow_addon_manager.list_addons(inst),
            "characters": wow_addon_manager.characters(inst),
        })
    return jsonify({"installs": out, "wow_running": wow_addon_manager.wow_running()})


@app.route("/api/wow/addons/state", methods=["GET", "POST"])
def api_wow_addons_state():
    """GET ?install=&char=  -> {enabled}.  POST {install, chars:[...], changes:{folder: bool}}."""
    data = (request.get_json(silent=True) or {}) if request.method == "POST" else request.args
    inst = wow_addon_manager.find_install(data.get("install") or "", _wow_path_override())
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    try:
        if request.method == "GET":
            key = data.get("char") or ""
            if key != "*":
                return jsonify({"enabled": wow_addon_manager.enabled_state(inst, key)})
            # All characters: true/false when they agree, null when mixed.
            addons = wow_addon_manager.list_addons(inst)
            merged = {}
            for c in wow_addon_manager.characters(inst):
                for folder, on in wow_addon_manager.enabled_state(inst, c["key"], addons).items():
                    merged[folder] = on if folder not in merged or merged[folder] == on else None
            return jsonify({"enabled": merged})
        chars = data.get("chars") or []
        if not isinstance(chars, list) or not chars or not isinstance(data.get("changes"), dict):
            return jsonify({"error": "chars and changes required"}), 400
        written = wow_addon_manager.set_enabled(inst, chars, data["changes"])
        log.info("[ADDONS] %s: %d change(s) on %d character(s)", inst["flavor"], len(data["changes"]), len(written))
        return jsonify({"ok": True, "written": written})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except RuntimeError as e:
        return jsonify({"error": str(e)}), 409


def _addons_inst(data):
    return wow_addon_manager.find_install((data or {}).get("install") or "", _wow_path_override())


def _addons_call(fn):
    """Shared error mapping for the addon source routes."""
    try:
        return jsonify(fn())
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except RuntimeError as e:
        return jsonify({"error": str(e)}), 503
    except Exception as e:
        log.warning("[ADDONS] %s", e)
        return jsonify({"error": f"failed: {e}"}), 502


@app.route("/api/wow/addons/icon", methods=["GET"])
def api_wow_addons_icon():
    """An addon's own ## IconTexture (.blp/.tga) converted to PNG."""
    inst = _addons_inst(request.args)
    try:
        size = max(16, min(256, int(request.args.get("size") or 64)))
    except ValueError:
        size = 64
    data = wow_addon_manager.icon_png(inst, request.args.get("folder") or "", size) if inst else None
    if not data:
        return "", 404
    from flask import Response
    return Response(data, mimetype="image/png", headers={"Cache-Control": "max-age=3600"})


@app.route("/api/wow/addons/search", methods=["GET"])
def api_wow_addons_search():
    inst = _addons_inst(request.args)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    return _addons_call(lambda: {"results": wow_addon_sources.search(inst, request.args.get("q", ""))})


def _backend_json(method, path, body=None, timeout=6):
    """Small JSON call to the GamezNET backend with this player's token; None on failure."""
    import urllib.request as _ur
    try:
        data = json.dumps(body).encode() if body is not None else None
        req = _ur.Request(f"{_backend_url()}{path}", data=data, method=method, headers={
            "User-Agent": "GamezNET", "Content-Type": "application/json", "X-Token": _player_token() or ""})
        with _ur.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except Exception as e:
        log.debug("[ADDONS] backend %s %s: %s", method, path, e)
        return None


def _report_addon_versions(inst):
    """Tell the backend which addon versions this PC has (group-shared updates)."""
    mine = [{"folder": a["folder"], "version": a["version"], "title": a["title"]}
            for a in wow_addon_manager.list_addons(inst) if not a["parent"] and not a["locked"] and a["version"]]
    return _backend_json("POST", "/api/wow/addon-versions", {"game": inst["flavor"], "addons": mine,
                                                             "pc": os.environ.get("COMPUTERNAME", "")})


def _addon_version_reporter():
    """Report on launch and every 6 h, so a newer addon on this PC reaches the
    group without anyone opening the Addons tab. 2026-12-01."""
    time.sleep(60)  # let the VPN and token settle after launch
    while True:
        try:
            if _player_token():
                for inst in wow_addon_manager.installs(_wow_path_override()):
                    if inst["flavor"] in ("retail", "forever", "classic", "classic_era"):
                        _report_addon_versions(inst)
                        _upload_manual_addons(inst)
        except Exception as e:
            log.debug("[ADDONS] version report failed: %s", e)
        time.sleep(6 * 3600)


@app.route("/api/wow/addons/updates", methods=["GET"])
def api_wow_addons_updates():
    inst = _addons_inst(request.args)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    return _addons_call(lambda: _addon_status(inst))


def _addon_status(inst):
    """Update status for one install, with every source: WoWInterface, GitHub
    (built-in + admin picks), group cache and group-reported versions."""
    game = inst["flavor"]
    picks = (_backend_json("GET", "/api/wow/addon-picks") or {}).get("picks") or []
    repos = {p["folder"].lower(): p["repo"] for p in picks if p.get("source") == "github" and p.get("game") == game and p.get("repo")}
    _report_addon_versions(inst)
    # Upload newer manual copies now too, or the group sees "newer on a group
    # member's PC" for up to 6 h with nothing it can install.
    threading.Thread(target=_upload_manual_addons_safe, args=(inst,), daemon=True).start()
    shared =(_backend_json("GET", f"/api/wow/addon-versions?game={game}") or {}).get("versions") or {}
    cache = (_backend_json("GET", f"/api/wow/addon-cache?game={game}") or {}).get("cache") or {}
    return wow_addon_sources.status(inst, repos, shared, cache)


def _upload_manual_addons(inst):
    """Upload this PC's copy of each manual (CurseForge-only) addon that is newer
    than the group cache. Never WoWInterface/GitHub/API downloads."""
    import urllib.request as _ur
    game = inst["flavor"]
    cache = (_backend_json("GET", f"/api/wow/addon-cache?game={game}") or {}).get("cache")
    if cache is None:
        return
    st = wow_addon_sources.status(inst, None, None, cache)["addons"]
    for r in wow_addon_sources.uploads_due(inst, st):
        try:
            data = wow_addon_sources.zip_addon(inst, r["folder"])
            if len(data) > 140 * 1024 * 1024:
                continue
            req = _ur.Request(f"{_backend_url()}/api/wow/addon-cache/upload", data=data, method="POST", headers={
                "User-Agent": "GamezNET", "Content-Type": "application/zip", "X-Token": _player_token() or "",
                "X-Game": game, "X-Folder": r["folder"], "X-Version": r["installed_version"],
                "X-Title": (r.get("title") or "")[:80].encode("ascii", "ignore").decode(),
                "X-Folders": json.dumps(wow_addon_sources.addon_folders(inst, r["folder"])),
                "X-Pc": os.environ.get("COMPUTERNAME", "")})
            with _ur.urlopen(req, timeout=120) as resp:
                log.info("[ADDONS] cached %s/%s %s: %s", game, r["folder"], r["installed_version"], resp.read()[:120])
        except Exception as e:
            log.warning("[ADDONS] cache upload %s failed: %s", r["folder"], e)


_upload_lock = threading.Lock()


def _upload_manual_addons_safe(inst):
    if not _upload_lock.acquire(blocking=False):
        return
    try:
        _upload_manual_addons(inst)
    except Exception as e:
        log.debug("[ADDONS] cache upload failed: %s", e)
    finally:
        _upload_lock.release()


@app.route("/api/wow/addons/install-cache", methods=["POST"])
def api_wow_addons_install_cache():
    """Install/update a manual addon from the group copy on the GamezNET server."""
    import urllib.request as _ur
    data = request.get_json(silent=True) or {}
    inst = _addons_inst(data)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    folder = str(data.get("folder") or "")
    if not re.match(r"^[\w!.\- ]{1,64}$", folder):
        return jsonify({"error": "bad folder"}), 400
    return _addons_call(lambda: _with_deps(inst, _install_from_cache(inst, folder)))


def _install_deps(inst, folder):
    """Install the missing required deps of `folder` (None = every addon) for
    this install's flavor, from the group cache or WoWInterface."""
    cache = (_backend_json("GET", f"/api/wow/addon-cache?game={inst['flavor']}") or {}).get("cache") or {}
    res = wow_addon_sources.install_deps(inst, folder, cache, lambda f: _install_from_cache(inst, f))
    if res["installed"] or res["unresolved"]:
        log.info("[ADDONS] deps of %s in %s: %s", folder or "*", inst["flavor"], res)
    return res


def _with_deps(inst, result):
    """An install result plus the deps it pulled in. A dep failure never fails
    the install itself; the UI shows what is still missing."""
    try:
        result["deps"] = _install_deps(inst, result.get("main"))
    except Exception as e:
        result["deps"] = {"installed": [], "unresolved": [{"folder": "?", "error": str(e)}]}
    return result


@app.route("/api/wow/addons/install-deps", methods=["POST"])
def api_wow_addons_install_deps():
    data = request.get_json(silent=True) or {}
    inst = _addons_inst(data)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    folder = data.get("folder") or None
    return _addons_call(lambda: _install_deps(inst, folder))


def _install_from_cache(inst, folder):
    import urllib.request as _ur
    q = urllib.parse.urlencode({"game": inst["flavor"], "folder": folder})
    req = _ur.Request(f"{_backend_url()}/api/wow/addon-cache/file?{q}", headers={"User-Agent": "GamezNET", "X-Token": _player_token() or ""})
    with _ur.urlopen(req, timeout=180) as resp:
        body = resp.read(150 * 1024 * 1024 + 1)
        sha = resp.headers.get("X-Sha256") or ""
        version = urllib.parse.unquote(resp.headers.get("X-Version") or "")
    if len(body) > 150 * 1024 * 1024:
        raise ValueError("cached copy too large")
    log.info("[ADDONS] install cache %s %s into %s", folder, version, inst["flavor"])
    return wow_addon_sources.install_cache_bytes(inst, folder, body, sha, version)


# ─── Auto-update (opt-in per PC, 2026-12-01) ──────────────────────────────────
# Updates only: never installs an addon the PC doesn't have. Runs ~2 min after
# every app start (so after every app update too) and every 2 h, and skips a
# run while WoW is open so nothing changes under a live game.
_addon_auto_last = {"at": None, "updated": [], "failed": [], "skipped": None}


def _addon_auto_enabled():
    try:
        with open(CONFIG_FILE, "r") as f:
            return bool(json.load(f).get("addon_auto_update"))
    except Exception:
        return False


def _addon_auto_run():
    global _addon_auto_last
    run = {"at": int(time.time()), "updated": [], "failed": [], "skipped": None}
    if wow_addon_manager.wow_running():
        run["skipped"] = "WoW was running"
        _addon_auto_last = run
        return run
    for inst in wow_addon_manager.installs(_wow_path_override()):
        if inst["flavor"] not in ("retail", "forever", "classic", "classic_era"):
            continue
        try:
            rows = _addon_status(inst)["addons"]
        except Exception as e:
            run["failed"].append({"flavor": inst["flavor"], "folder": "*", "error": str(e)})
            continue
        for r in rows:
            if not r.get("update"):
                continue
            try:
                if r.get("cache"):
                    _install_from_cache(inst, r["folder"])
                elif r["source"] == "wowi":
                    wow_addon_sources.install_wowi(inst, r["id"])
                elif r["source"] == "github":
                    wow_addon_sources.install_github(inst, r["id"], r["folder"])
                else:
                    continue  # only reported by another PC, nothing to download
                _install_deps(inst, r["folder"])
                run["updated"].append({"flavor": inst["flavor"], "folder": r["folder"], "title": r.get("title"),
                                       "from": r.get("installed_version"), "to": r.get("latest_version")})
            except Exception as e:
                run["failed"].append({"flavor": inst["flavor"], "folder": r["folder"], "error": str(e)})
    if run["updated"] or run["failed"]:
        log.info("[ADDONS] auto-update: %d updated, %d failed", len(run["updated"]), len(run["failed"]))
    _addon_auto_last = run
    return run


def _addon_auto_updater():
    time.sleep(120)  # after launch: VPN, token and the version reporter first
    while True:
        try:
            if _addon_auto_enabled() and _player_token():
                _addon_auto_run()
        except Exception as e:
            log.warning("[ADDONS] auto-update run failed: %s", e)
        time.sleep(2 * 3600)


@app.route("/api/wow/addons/auto", methods=["GET", "POST"])
def api_wow_addons_auto():
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        try:
            with open(CONFIG_FILE, "r") as f:
                cfg = json.load(f)
        except Exception:
            cfg = {}
        cfg["addon_auto_update"] = bool(data.get("enabled"))
        _write_config(cfg)
        if cfg["addon_auto_update"] and data.get("run_now"):
            threading.Thread(target=_addon_auto_run, daemon=True).start()
    return jsonify({"enabled": _addon_auto_enabled(), "last": _addon_auto_last})


@app.route("/api/wow/addons/install-github", methods=["POST"])
def api_wow_addons_install_github():
    data = request.get_json(silent=True) or {}
    inst = _addons_inst(data)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    log.info("[ADDONS] install github %s into %s", data.get("repo"), inst["flavor"])
    return _addons_call(lambda: _with_deps(inst, wow_addon_sources.install_github(inst, data.get("repo") or "", data.get("main"))))


@app.route("/api/wow/addons/install", methods=["POST"])
def api_wow_addons_install():
    data = request.get_json(silent=True) or {}
    inst = _addons_inst(data)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    log.info("[ADDONS] install wowi %s into %s", data.get("id"), inst["flavor"])
    return _addons_call(lambda: _with_deps(inst, wow_addon_sources.install_wowi(inst, data.get("id"))))


@app.route("/api/wow/addons/install-zip", methods=["POST"])
def api_wow_addons_install_zip():
    inst = _addons_inst(request.form)
    f = request.files.get("file")
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    if not f or not (f.filename or "").lower().endswith(".zip"):
        return jsonify({"error": "pick a .zip file"}), 400
    fd, tmp = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    try:
        f.save(tmp)
        log.info("[ADDONS] install zip %s into %s", f.filename, inst["flavor"])
        out = _addons_call(lambda: _with_deps(inst, wow_addon_sources.install_zip_file(inst, tmp, os.path.basename(f.filename))))
        # Share the new copy with the group in the background.
        threading.Thread(target=lambda: _upload_manual_addons(inst), daemon=True).start()
        return out
    finally:
        os.remove(tmp)


@app.route("/api/wow/addons/uninstall", methods=["POST"])
def api_wow_addons_uninstall():
    data = request.get_json(silent=True) or {}
    inst = _addons_inst(data)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    log.info("[ADDONS] uninstall %s from %s", data.get("folder"), inst["flavor"])
    return _addons_call(lambda: wow_addon_sources.uninstall(inst, data.get("folder") or ""))


@app.route("/api/wow/addons/checked", methods=["POST"])
def api_wow_addons_checked():
    data = request.get_json(silent=True) or {}
    inst = _addons_inst(data)
    if not inst:
        return jsonify({"error": "unknown WoW install"}), 404
    def mark():
        wow_addon_sources.mark_checked(inst, data.get("folder") or "", data.get("version"))
        return {"ok": True}
    return _addons_call(mark)


@app.route("/api/wow/addon/installed", methods=["GET"])
def api_wow_addon_installed():
    """Per-install addon state, for rendering the install/uninstall button."""
    return jsonify(wow_addon.addon_status(_wow_path_override()))


def _combatlog_enabled():
    try:
        with open(CONFIG_FILE, "r") as f:
            return bool(json.load(f).get("wow_combatlog", False))
    except Exception:
        return False


@app.route("/api/wow/combatlog/status", methods=["GET"])
def api_wow_combatlog_status():
    """Whether tailing is on, and whether WoW is actually writing a log."""
    paths = wow_combatlog.find_combat_logs(_wow_path_override())
    # "enabled + found" only proves a file exists - it can be a stale log from a
    # previous session. Report its size and age so the UI can say "logging is
    # live, you just have not pulled a boss yet" instead of repeating setup
    # instructions the player has already followed.
    size = mtime_age = None
    if paths:
        try:
            st = os.stat(paths[0])
            size = st.st_size
            mtime_age = max(0, int(time.time() - st.st_mtime))
        except OSError:
            pass
    return jsonify({
        "enabled": _combatlog_enabled(),
        "logs": paths,
        "found": bool(paths),
        "size": size,
        # Seconds since WoW last wrote. Small value = actively logging.
        "ageSeconds": mtime_age,
        "live": bool(paths and mtime_age is not None and mtime_age < 300),
    })


@app.route("/api/wow/combatlog/toggle", methods=["POST"])
def api_wow_combatlog_toggle():
    """Opt in or out of live combat log reporting."""
    data = request.get_json(silent=True) or {}
    try:
        with open(CONFIG_FILE, "r") as f:
            cfg = json.load(f)
    except Exception:
        return jsonify({"error": "Not provisioned"}), 400
    cfg["wow_combatlog"] = bool(data.get("enabled"))
    _write_config(cfg)
    return jsonify({"ok": True, "enabled": cfg["wow_combatlog"]})


@app.route("/api/wow/addon/status", methods=["GET"])
def api_wow_addon_status():
    """Local addon state: where the SavedVariables file is and what we cached."""
    paths = wow_addon.find_saved_variables(_wow_path_override())
    cache = wow_addon.read_cache()
    return jsonify({
        "installed": bool(paths),
        "paths": paths,
        "schema": wow_addon.SCHEMA,
        "cached_chars": len(cache.get("chars") or {}),
        "updated": cache.get("updated", 0),
    })


@app.route("/api/wow/addon/local", methods=["GET"])
def api_wow_addon_local():
    """The full local snapshot - never filtered, never leaves this machine."""
    return jsonify(wow_addon.read_cache())


@app.route("/api/wow/addon/refresh", methods=["POST"])
def api_wow_addon_refresh():
    """Re-parse SavedVariables now and push to the backend."""
    try:
        payload, sync_result = wow_addon.refresh(
            _vpn_backend_url(), _player_token(), log, _wow_path_override()
        )
    except ValueError as e:
        return jsonify({"error": str(e)}), 409
    if payload is None:
        return jsonify({"error": "No GamezNET addon data found. Is the addon installed?"}), 404
    return jsonify({
        "ok": True,
        "synced": sync_result.get("ok", False),
        # None means the backend didn't report a count (older server, or the
        # push itself failed) - the UI should show "unknown", not "0 skipped".
        "stored": sync_result.get("stored"),
        "skipped": sync_result.get("skipped"),
        # Why the push failed, when it did. Without this the UI can only say
        # "not synced", which is indistinguishable from a dead addon.
        "sync_error": sync_result.get("error"),
        "chars": len(payload.get("chars") or {}),
        "updated": payload.get("updated"),
    })


@app.route("/api/wow/addon/path", methods=["POST"])
def api_wow_addon_path():
    """Set an explicit WoW install path for non-standard installs."""
    data = request.get_json(silent=True) or {}
    path = (data.get("path") or "").strip()
    try:
        with open(CONFIG_FILE, "r") as f:
            cfg = json.load(f)
    except Exception:
        return jsonify({"error": "Not provisioned"}), 400
    if path:
        cfg["wow_path"] = path
    else:
        cfg.pop("wow_path", None)
    _write_config(cfg)
    return jsonify({"ok": True, "paths": wow_addon.find_saved_variables(path or None)})


@app.route("/api/wow/addon/proxy", methods=["GET"])
def api_wow_addon_proxy():
    """Proxy the backend's group view (visibility filtering happens there)."""
    import urllib.request
    token = _player_token()
    if not token:
        return jsonify({"error": "Not provisioned"}), 401
    try:
        req = urllib.request.Request(
            f"{_backend_url()}/api/wow/addon/data",
            headers={"X-Token": token, "User-Agent": "GamezNET"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.read(), resp.status, {"Content-Type": "application/json"}
    except Exception as e:
        log.debug("wow addon proxy failed: %s", e)
        return jsonify({"error": str(e)}), 502


@app.route("/api/mobile-token", methods=["GET"])
def api_mobile_token():
    """Returns the player's token for mobile QR generation."""
    if not os.path.exists(CONFIG_FILE):
        return jsonify({"error": "Not provisioned"}), 404
    try:
        with open(CONFIG_FILE, "r") as f:
            data = json.load(f)
        token = data.get("token")
        if not token:
            # Auto-migrate: look up token from backend using stored private key
            private_key = data.get("private_key")
            if not private_key:
                return jsonify({"error": "Not provisioned"}), 404
            try:
                import urllib.request as _ur
                req_obj = _ur.Request(
                    f"{_backend_url()}/api/token-migrate",
                    data=json.dumps({"private_key": private_key}).encode(),
                    headers={"Content-Type": "application/json", "User-Agent": "GamezNET"}
                )
                with _ur.urlopen(req_obj, timeout=5) as resp:
                    result = json.loads(resp.read().decode())
                token = result.get("token")
                if token:
                    data["token"] = token
                    _write_config(data)
            except Exception as e:
                log.warning("token-migrate failed: %s", e)
                return jsonify({"error": "Could not retrieve token automatically. Re-provision to enable mobile QR."}), 404
        return jsonify({"token": token})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/mobile-status", methods=["GET"])
def api_mobile_status():
    """Returns whether the player has an active mobile session."""
    if not os.path.exists(CONFIG_FILE):
        return jsonify({"error": "Not provisioned"}), 404
    try:
        with open(CONFIG_FILE, "r") as f:
            data = json.load(f)
        token = data.get("token")
        if not token:
            return jsonify({"error": "Not provisioned"}), 404
        import urllib.request as _ur
        req_obj = _ur.Request(
            f"{_backend_url()}/api/mobile/session-status",
            data=b"{}",
            headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": token},
            method="POST"
        )
        with _ur.urlopen(req_obj, timeout=5) as resp:
            return jsonify(json.loads(resp.read().decode()))
    except Exception as e:
        log.warning("mobile-status failed: %s", e)
        return jsonify({"active": False, "session_at": None})


@app.route("/api/mobile-revoke", methods=["POST"])
def api_mobile_revoke():
    """Revokes the player's active mobile session."""
    if not os.path.exists(CONFIG_FILE):
        return jsonify({"error": "Not provisioned"}), 404
    try:
        with open(CONFIG_FILE, "r") as f:
            data = json.load(f)
        token = data.get("token")
        if not token:
            return jsonify({"error": "Not provisioned"}), 404
        import urllib.request as _ur
        req_obj = _ur.Request(
            f"{_backend_url()}/api/mobile/revoke",
            data=b"{}",
            headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": token},
            method="POST"
        )
        with _ur.urlopen(req_obj, timeout=5) as resp:
            return jsonify(json.loads(resp.read().decode()))
    except Exception as e:
        log.warning("mobile-revoke failed: %s", e)
        return jsonify({"error": str(e)}), 500


@app.route("/api/provision", methods=["POST"])
def api_provision():
    """Saves provisioned credentials after a successful token redemption."""
    data = request.json
    if not data or 'private_key' not in data or 'client_ip' not in data:
        return jsonify({"error": "Invalid payload"}), 400
    try:
        config = {
            "private_key": data["private_key"],
            "vpn_ip":      data["client_ip"],
            "name":        data.get("name", "Player")
        }
        if data.get("steam_id"):
            config["steam_id"] = data["steam_id"]
        if data.get("token"):
            config["token"] = data["token"]
        _write_config(config)
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/save_config", methods=["POST"])
def api_save_config():
    """Legacy alias for /api/provision — kept for backwards compatibility."""
    data = request.json
    if not data or 'private_key' not in data or 'vpn_ip' not in data:
        return jsonify({"error": "Invalid payload"}), 400
    try:
        _write_config({
            "private_key": data["private_key"],
            "vpn_ip":      data["vpn_ip"],
            "name":        data.get("name", "Player")
        })
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/rename", methods=["POST"])
def api_rename():
    """Change display name — validated server-side by vpn_ip + old_name."""
    data = request.json or {}
    new_name = (data.get("new_name") or "").strip()
    if not new_name:
        return jsonify({"error": "Name is required"}), 400
    try:
        with open(CONFIG_FILE) as f:
            config = json.load(f)
    except Exception:
        return jsonify({"error": "Not provisioned"}), 400
    old_name = config.get("name", "")
    vpn_ip   = config.get("vpn_ip", "")
    import urllib.request as _ur2
    body = json.dumps({"old_name": old_name, "new_name": new_name, "vpn_ip": vpn_ip}).encode()
    req = _ur2.Request(f"{_backend_url()}/api/rename", data=body, headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": _player_token()})
    try:
        with _ur2.urlopen(req, timeout=5) as r:
            resp = json.loads(r.read().decode())
    except _ur2.HTTPError as e:
        try:
            resp = json.loads(e.read().decode())
        except Exception:
            resp = {"error": f"Backend error {e.code}"}
        return jsonify(resp), e.code
    except Exception as e:
        return jsonify({"error": str(e)}), 502
    if not resp.get("success"):
        return jsonify(resp), 400
    config["name"] = resp["name"]
    _write_config(config)
    return jsonify({"success": True, "name": resp["name"]})

@app.route("/api/reset", methods=["POST"])
def api_reset():
    """Clear provisioned credentials (for re-setup)."""
    if os.path.exists(CONFIG_FILE):
        os.remove(CONFIG_FILE)
    return jsonify({"success": True})

@app.route("/api/reinstall", methods=["POST"])
def api_reinstall():
    """
    Download the latest installer and launch it interactively (not /VERYSILENT)
    so the user goes through the real wizard — lets them repair a broken
    install or revisit options like autostart, unlike the silent in-app update.
    """
    if not getattr(sys, "frozen", False):
        return jsonify({"error": "Reinstall is only available in the packaged app"}), 400

    import urllib.request
    import ssl
    try:
        ctx = ssl.create_default_context()
        ctx.load_default_certs()
    except Exception:
        try:
            import certifi
            ctx = ssl.create_default_context(cafile=certifi.where())
        except Exception:
            # certifi missing: use the system CA store, never an unverified context.
            ctx = ssl.create_default_context()

    try:
        tmp = os.path.join(tempfile.gettempdir(), "GamezNET-Setup.exe")
        log.info("Downloading installer for interactive reinstall from %s", INSTALLER_URL)
        req = urllib.request.Request(INSTALLER_URL, headers={"User-Agent": "GamezNET"})
        with urllib.request.urlopen(req, timeout=60, context=ctx) as resp:
            with open(tmp, "wb") as f:
                f.write(resp.read())
    except Exception as e:
        log.error("Installer download failed: %r", e, exc_info=True)
        return jsonify({"error": f"Failed to download installer: {repr(e)}"}), 500

    try:
        # shellexec (via "runas"-capable ShellExecuteW) since the installer
        # requests admin elevation itself — a plain Popen would fail to elevate.
        ctypes.windll.shell32.ShellExecuteW(None, "open", tmp, None, None, 1)
    except Exception as e:
        log.error("Failed to launch installer: %r", e, exc_info=True)
        return jsonify({"error": f"Failed to launch installer: {repr(e)}"}), 500

    return jsonify({"success": True})

@app.route("/api/logs", methods=["GET"])
def api_logs():
    """Return the last 100 lines of the log file for debugging."""
    try:
        if not os.path.exists(LOG_FILE):
            return jsonify({"log": "No log file yet."})
        with open(LOG_FILE, "r") as f:
            lines = f.readlines()
        return jsonify({"log": "".join(lines[-100:])})
    except Exception as e:
        return jsonify({"log": f"Error reading log: {e}"})

@app.route("/api/report", methods=["POST"])
def api_report():
    """Collect log tail and send an error report to the Worker."""
    import urllib.request
    data = request.json or {}
    error_message = data.get("error_message", "") or "No error message provided"

    # Collect the last 150 lines of the log file
    log_tail = ""
    try:
        if os.path.exists(LOG_FILE):
            with open(LOG_FILE, "r") as f:
                lines = f.readlines()
            log_tail = "".join(lines[-150:])
    except Exception as e:
        log_tail = f"Could not read log: {e}"

    # Read player config for identification
    player_name = "Unknown"
    vpn_ip = ""
    try:
        if os.path.exists(CONFIG_FILE):
            with open(CONFIG_FILE, "r") as f:
                cfg = json.load(f)
            player_name = cfg.get("name", "") or "Unknown"
            vpn_ip = cfg.get("vpn_ip", "")
    except Exception:
        pass

    report = {"player": player_name, "vpn_ip": vpn_ip, "error_message": error_message, "log_tail": log_tail}
    # Over the VPN only. Not connected (or it didn't get through): it waits on this PC and
    # goes the next time the player is connected.
    if _connected and _send_report(report):
        log.info("Error report sent for player=%s error=%s", player_name, error_message)
        return jsonify({"success": True})
    _reports.add([report])
    log.info("Error report saved, to send once connected (%d waiting)", len(_reports))
    return jsonify({"success": True, "queued": True})

# Error reports wait here while the player isn't connected; the newest few are kept.
_reports = Outbox(os.path.join(os.path.expanduser("~"), ".gameznet_reports_outbox.json"), max_items=5, log=log)

def _send_report(report):
    try:
        req = urllib.request.Request(f"{VPN_BACKEND_URL}/api/report", data=json.dumps(report).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": _player_token()})
        with urllib.request.urlopen(req, timeout=10):
            return True
    except Exception as e:
        log.warning("Error report not sent: %s", e)
        return False

def _flush_reports():
    """Once connected: send the reports saved while the player wasn't."""
    while _connected and len(_reports):
        first = _reports.peek(1)
        if not first or not _send_report(first[0]):
            return
        _reports.drop(1)
        log.info("Saved error report sent")

@app.route("/api/public-status", methods=["GET"])
def api_public_status():
    """For the disconnected screen: how many are online, from the anonymous status call."""
    data = _public_status() or {}
    return jsonify({"up": bool(data.get("up")), "online": data.get("online")})

@app.route("/api/online", methods=["GET"])
def api_online():
    """Proxy to Worker /api/online so the client UI can call it locally."""
    import urllib.request
    try:
        req = urllib.request.Request(f"{_backend_url()}/api/online", headers={'User-Agent': 'GamezNET', 'X-Token': _player_token()})
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.read(), resp.status, {'Content-Type': 'application/json'}
    except Exception as e:
        log.debug("api_online proxy failed: %s", e)
        return jsonify([])

@app.route("/api/fullroute", methods=["GET", "POST"])
def api_fullroute():
    global _full_route
    data = request.get_json(silent=True) or {}
    if "enabled" in data and _connected:
        return jsonify({"error": "Disconnect first to change routing mode"}), 400
    if "enabled" in data:
        _full_route = bool(data["enabled"])
    return jsonify({"full_route": _full_route})

@app.route("/api/chat", methods=["GET"])
def api_chat():
    """Proxy GET /api/chat?since= to backend."""
    import urllib.request
    since = request.args.get("since", "")
    channel = request.args.get("channel", "general")
    try:
        url = f"{_backend_url()}/api/chat?since={urllib.request.quote(since)}&channel={urllib.request.quote(channel)}"
        # The page's own token first: _player_token() can be empty on installs where
        # the token lives only in the page, and the backend 401s chat without one.
        _chat_tok = request.headers.get("X-Token") or _player_token()
        req = urllib.request.Request(url, headers={"User-Agent": "GamezNET", "X-Token": _chat_tok})
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.read(), resp.status, {"Content-Type": "application/json"}
    except Exception as e:
        log.warning("api_chat proxy failed: %s", e)
        return jsonify([])

@app.route("/api/chat/send", methods=["POST"])
def api_chat_send():
    """Proxy POST /api/chat/send to backend."""
    import urllib.request
    try:
        data = request.get_json(silent=True) or {}
        payload = json.dumps(data).encode()
        # Forward the player token (the backend 401s chat sends without one); the
        # page's header first, the stored token as a fallback.
        tok = request.headers.get("X-Token") or _player_token()
        hdrs = {"Content-Type": "application/json", "User-Agent": "GamezNET"}
        if tok:
            hdrs["X-Token"] = tok
        req = urllib.request.Request(
            f"{_backend_url()}/api/chat/send",
            data=payload,
            headers=hdrs,
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.read(), resp.status, {"Content-Type": "application/json"}
    except urllib.error.HTTPError as e:
        body = e.read()
        log.warning("api_chat_send proxy HTTP %s: %s", e.code, body[:200])
        return body, e.code, {"Content-Type": "application/json"}
    except Exception as e:
        log.warning("api_chat_send proxy failed: %s", e)
        return jsonify({"error": str(e)}), 500

@app.route("/api/invisible", methods=["GET", "POST"])
def api_invisible():
    global _invisible
    if request.method == "POST":
        data = request.json or {}
        new_val = bool(data.get("invisible", False))
        try:
            with open(CONFIG_FILE) as f:
                cfg = json.load(f)
            token = cfg.get("token")
            if token:
                import urllib.request as _ur
                body = json.dumps({"invisible": new_val, "token": token}).encode()
                req = _ur.Request(f"{_backend_url()}/api/invisible", data=body,
                                  headers={"Content-Type": "application/json", "User-Agent": "GamezNET"},
                                  method="POST")
                _ur.urlopen(req, timeout=5)
        except Exception as e:
            log.warning("Invisible proxy failed: %s", e)
        _invisible = new_val
        log.info("Invisible mode set to: %s", _invisible)
        return jsonify({"invisible": _invisible})
    return jsonify({"invisible": _invisible})

@app.route("/api/status/set", methods=["POST"])
def api_status_set():
    global _player_status
    data = request.json or {}
    new_status = str(data.get("status", ""))
    if len(new_status) > 40:
        return jsonify({"error": "Status too long (max 40 characters)"}), 400
    _player_status = new_status
    log.info("Player status set to: %r", _player_status)
    try:
        with open(CONFIG_FILE) as f:
            cfg = json.load(f)
        cfg["status"] = new_status
        _write_config(cfg)
    except Exception:
        pass
    return jsonify({"success": True})

@app.route("/minecraft")
def play_minecraft():
    """Serve Eaglercraft, downloading it on-demand first if missing."""
    install_dir = os.path.dirname(os.path.abspath(__file__))
    template_dir = os.path.join(install_dir, "templates")
    static_dir = os.path.join(install_dir, "static")
    os.makedirs(static_dir, exist_ok=True)
    mc_file = os.path.join(static_dir, "eaglercraft.html")

    if not os.path.exists(mc_file):
        try:
            import urllib.request
            import shutil
            
            # Try central server first, fallback to raw GitHub repo
            urls = [
                "https://pub-aa3ac1ad195f45e9b7872a5b32d6ebbd.r2.dev/eaglercraft.html",
            ]
            
            for url in urls:
                try:
                    log.info("Downloading Eaglercraft from %s", url)
                    req = urllib.request.Request(url, headers={'User-Agent': 'GamezNET'})
                    with urllib.request.urlopen(req, timeout=60) as resp, open(mc_file, 'wb') as out_file:
                        shutil.copyfileobj(resp, out_file)
                    log.info("Eaglercraft downloaded successfully.")
                    return send_from_directory(static_dir, "eaglercraft.html")
                except Exception as e:
                    log.warning("Failed to download from %s: %s", url, e)
            raise Exception("Could not download eaglercraft.html from R2.")
        except Exception as e:
            log.error("Failed to download Eaglercraft: %s", e)
            if os.path.exists(mc_file): os.remove(mc_file)
            return f"<h2 style='font-family:sans-serif;color:#ff3366;'>Download Failed</h2><p style='font-family:sans-serif;'>Could not fetch Minecraft client from the central server. Ensure eaglercraft.html is placed in the backend data/public folder! Error: {e}</p>", 500

    return send_from_directory(static_dir, "eaglercraft.html")

@app.route("/api/minecraft/prepare", methods=["POST"])
def api_minecraft_prepare():
    """Pre-downloads Eaglercraft so the UI can show a loading state."""
    install_dir = os.path.dirname(os.path.abspath(__file__))
    template_dir = os.path.join(install_dir, "templates")
    static_dir = os.path.join(install_dir, "static")
    os.makedirs(static_dir, exist_ok=True)
    mc_file = os.path.join(static_dir, "eaglercraft.html")

    if os.path.exists(mc_file) or os.path.exists(os.path.join(template_dir, "eaglercraft.html")):
        return jsonify({"success": True, "source": "bundled"})

    try:
        import urllib.request
        import shutil
        urls = [
            "https://pub-aa3ac1ad195f45e9b7872a5b32d6ebbd.r2.dev/eaglercraft.html",
        ]

        for url in urls:
            try:
                req = urllib.request.Request(url, headers={'User-Agent': 'GamezNET'})
                with urllib.request.urlopen(req, timeout=60) as resp, open(mc_file, 'wb') as out_file:
                    shutil.copyfileobj(resp, out_file)
                return jsonify({"success": True})
            except Exception as e:
                pass
        raise Exception("Could not download eaglercraft.html from R2.")
    except Exception as e:
        if os.path.exists(mc_file): os.remove(mc_file)
        return jsonify({"error": f"Failed to download client: {e}"}), 500

def _watch_rustdesk_process(name_to_end):
    """Background thread that tracks RustDesk by executable name instead of a volatile PID."""
    def watcher():
        import psutil
        import urllib.request
        import json
        try:
            # Give RustDesk time to fully launch and spawn its child processes
            time.sleep(5)

            # Wait until we see at least 2 rustdesk.exe processes (base + connection window)
            # then watch for the count to drop — when connection window closes, kill the remaining base window
            peak_count = 0
            for _ in range(20):  # wait up to 60s for multi-process state
                procs = [p for p in psutil.process_iter(['name']) if (p.info.get('name') or '').lower() == 'rustdesk.exe']
                peak_count = max(peak_count, len(procs))
                if peak_count >= 2:
                    break
                time.sleep(3)

            log.info(f"[RUSTDESK TRACKER] Peak rustdesk.exe count: {peak_count}. Now watching for session close...")

            # Poll until count drops below peak (connection window closed), then kill all remaining
            while True:
                procs = [p for p in psutil.process_iter(['name']) if (p.info.get('name') or '').lower() == 'rustdesk.exe']
                count = len(procs)
                if count == 0:
                    break  # fully gone
                if peak_count >= 2 and count < peak_count:
                    # Connection window closed — kill the remaining base window(s)
                    log.info(f"[RUSTDESK TRACKER] Count dropped {peak_count}->{count}. Killing remaining rustdesk.exe...")
                    for p in procs:
                        try: p.kill()
                        except Exception: pass
                    break
                if peak_count < 2:
                    # Never saw multi-process state — fall back to waiting for zero
                    time.sleep(3)
                    continue
                time.sleep(3)

            log.info(f"[RUSTDESK TRACKER] RustDesk session ended. Ending session for '{name_to_end}'...")
            _body = json.dumps({"name": name_to_end}).encode()
            _req = urllib.request.Request(f"{_backend_url()}/api/remote/end", data=_body, headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": _player_token() or ""})
            urllib.request.urlopen(_req, timeout=5)
            # Also run local cleanup in case the UI didn't (e.g. RustDesk closed without CANCEL)
            _approve_mode_stop.set()
            subprocess.run(["taskkill", "/F", "/IM", "rustdesk.exe"], capture_output=True, creationflags=0x08000000)
        except Exception as e:
            log.debug(f"[RUSTDESK TRACKER] Watcher finished or failed: {e}")

    threading.Thread(target=watcher, daemon=True).start()


_host_lock = threading.Lock()
_helper_lock = threading.Lock()

# Tracks in-progress start-host background threads: requester -> {"status": "running"|"done"|"error", ...}
_host_start_status: dict = {}

def _rustdesk_encrypt_password(plaintext: str) -> str:
    """Encrypt a plaintext password the same way RustDesk does for RustDesk.toml storage.
    RustDesk uses XSalsa20-Poly1305 (libsodium secretbox) with:
      key  = machine UUID bytes, zero-padded to 32 bytes
      nonce = 24 zero bytes
    Output format: '00' + base64(ciphertext)
    """
    import nacl.secret
    import base64
    import winreg
    reg = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography")
    uuid_str, _ = winreg.QueryValueEx(reg, "MachineGuid")
    winreg.CloseKey(reg)
    uuid_bytes = uuid_str.encode("utf-8")
    keybuf = (uuid_bytes + b"\x00" * 32)[:32]
    box = nacl.secret.SecretBox(keybuf)
    nonce = b"\x00" * 24
    ct = box.encrypt(plaintext.encode("utf-8"), nonce=nonce)
    return "00" + base64.b64encode(ct[24:]).decode()


# Event set by cleanup/session-end to stop the approve_mode guardian thread
_approve_mode_stop = threading.Event()


def _approve_mode_guardian(config_path: str, enc_password: str) -> None:
    """Watch RustDesk.toml and restore password + approve_mode if RustDesk flushes them."""
    _approve_mode_stop.clear()
    log.info("[RUSTDESK TRACKER] approve_mode guardian started.")
    while not _approve_mode_stop.wait(timeout=1.0):
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                content = f.read()
            needs_fix = (
                f"password = '{enc_password}'" not in content or
                "approve_mode = 'password'" not in content
            )
            if needs_fix:
                content = re.sub(r"^password\s*=.*\n?", "", content, flags=re.MULTILINE)
                content = re.sub(r"^approve_mode\s*=.*\n?", "", content, flags=re.MULTILINE)
                inject = f"password = '{enc_password}'\napprove_mode = 'password'\n"
                fs = re.search(r"^\[", content, flags=re.MULTILINE)
                if fs:
                    content = content[:fs.start()] + inject + "\n" + content[fs.start():]
                else:
                    content = content.rstrip("\n") + "\n" + inject
                with open(config_path, "w", encoding="utf-8") as f:
                    f.write(content)
                log.debug("[RUSTDESK TRACKER] guardian restored password + approve_mode in RustDesk.toml")
        except Exception:
            pass
    log.info("[RUSTDESK TRACKER] approve_mode guardian stopped.")


def _download_rustdesk(rustdesk_exe: str) -> None:
    """Download rustdesk.exe with a timeout. Raises on failure."""
    import urllib.request as _ur
    log.info("[RUSTDESK TRACKER] Downloading RustDesk from %s...", RUSTDESK_URL)
    req = _ur.Request(RUSTDESK_URL, headers={"User-Agent": "GamezNET"})
    with _ur.urlopen(req, timeout=30) as r, open(rustdesk_exe, "wb") as f:
        f.write(r.read())
    with open(rustdesk_exe + ".version", "w") as f:
        f.write(RUSTDESK_VERSION)
    log.info("[RUSTDESK TRACKER] RustDesk downloaded.")


def _ensure_rustdesk(rustdesk_exe: str) -> None:
    """Download rustdesk.exe if missing or if cached version stamp doesn't match RUSTDESK_VERSION."""
    stamp = rustdesk_exe + ".version"
    cached_version = ""
    if os.path.exists(stamp):
        try:
            with open(stamp) as f:
                cached_version = f.read().strip()
        except Exception:
            pass
    if not os.path.exists(rustdesk_exe) or cached_version != RUSTDESK_VERSION:
        if os.path.exists(rustdesk_exe):
            log.info("[RUSTDESK TRACKER] Cached rustdesk.exe is version '%s', expected '%s' — re-downloading...", cached_version, RUSTDESK_VERSION)
            try:
                os.remove(rustdesk_exe)
            except Exception:
                pass
        _download_rustdesk(rustdesk_exe)


def _wait_for_rustdesk_daemon(max_wait: float = 10.0) -> bool:
    """Poll psutil until rustdesk.exe appears or timeout expires. Returns True if found."""
    import psutil
    deadline = time.monotonic() + max_wait
    while time.monotonic() < deadline:
        for proc in psutil.process_iter(['name']):
            if (proc.info.get('name') or '').lower() == 'rustdesk.exe':
                return True
        time.sleep(0.3)
    return False


def _do_start_host(requester: str, password: str) -> None:
    """Background worker for start-host. Updates _host_start_status[requester] when done."""
    import urllib.request as _ur2
    import psutil
    try:
        install_dir = os.path.dirname(os.path.abspath(__file__))
        rustdesk_exe = os.path.join(install_dir, "rustdesk.exe")
        id_log_path = os.path.join(os.path.expanduser("~"), "AppData", "Roaming", "RustDesk", "log", "get-id", "rustdesk_rCURRENT.log")

        _ensure_rustdesk(rustdesk_exe)

        subprocess.run(["taskkill", "/F", "/IM", "rustdesk.exe"], capture_output=True, creationflags=0x08000000)
        # Wait for the process to fully die before writing config (event-driven, not fixed sleep)
        kill_deadline = time.monotonic() + 3.0
        while time.monotonic() < kill_deadline:
            if not any((p.info.get('name') or '').lower() == 'rustdesk.exe' for p in psutil.process_iter(['name'])):
                break
            time.sleep(0.2)

        config_dir = os.path.join(os.path.expanduser("~"), "AppData", "Roaming", "RustDesk", "config")
        os.makedirs(config_dir, exist_ok=True)
        config2_path = os.path.join(config_dir, "RustDesk2.toml")
        config_path = os.path.join(config_dir, "RustDesk.toml")

        # Encrypt password before launch so we can write full config pre-launch.
        log.info("[RUSTDESK TRACKER] Encrypting password and writing config before launch...")
        enc_password = _rustdesk_encrypt_password(password)

        # Write RustDesk2.toml (server config) before launch.
        toml2 = "rendezvous_server = '192.168.30.58:21116'\nnat_type = 1\nserial = 0\n\n[options]\ncustom-rendezvous-server = '192.168.30.58'\nrelay-server = '192.168.30.58'\napi-server = ''\nkey = 'SxmcYEwpZmrBiOTTkmuyZnaGAfh3nyMJ69FU+mjZtQ0='\n"
        with open(config2_path, "w", encoding="utf-8") as f:
            f.write(toml2)

        # Patch RustDesk.toml with password + approve_mode before launch so RustDesk reads them at startup.
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                toml_content = f.read()
        except OSError:
            toml_content = ""
        toml_content = re.sub(r"^password\s*=.*\n?", "", toml_content, flags=re.MULTILINE)
        toml_content = re.sub(r"^approve_mode\s*=.*\n?", "", toml_content, flags=re.MULTILINE)
        # Insert at top-level (before any [section]) so TOML parses them as global fields
        first_section = re.search(r"^\[", toml_content, flags=re.MULTILINE)
        inject = f"password = '{enc_password}'\napprove_mode = 'password'\n"
        if first_section:
            toml_content = toml_content[:first_section.start()] + inject + "\n" + toml_content[first_section.start():]
        else:
            toml_content = toml_content.rstrip("\n") + "\n" + inject
        with open(config_path, "w", encoding="utf-8") as f:
            f.write(toml_content)
        log.info("[RUSTDESK TRACKER] Password and approve_mode written to RustDesk.toml before launch.")

        # Launch RustDesk — it reads both TOMLs fresh with our settings already in place.
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 6  # SW_MINIMIZE
        log.info("[RUSTDESK TRACKER] Launching rustdesk.exe minimized...")
        subprocess.Popen([rustdesk_exe], startupinfo=si)

        if not _wait_for_rustdesk_daemon(max_wait=10.0):
            raise RuntimeError("RustDesk daemon did not appear within 10s")

        # Aggressively hold RustDesk2.toml to our server config for 5s after launch.
        # RustDesk writes its default (public) server on startup — we restore instantly
        # so it never registers with the public hbbs.
        toml2_hold_deadline = time.monotonic() + 5.0
        while time.monotonic() < toml2_hold_deadline:
            time.sleep(0.05)
            try:
                current2 = open(config2_path, "r", encoding="utf-8").read()
                if "192.168.30.58" not in current2:
                    with open(config2_path, "w", encoding="utf-8") as f:
                        f.write(toml2)
                    log.debug("[RUSTDESK TRACKER] RustDesk2.toml restored to self-hosted server.")
            except OSError:
                pass
        log.info("[RUSTDESK TRACKER] RustDesk2.toml hold complete.")

        os.makedirs(os.path.dirname(id_log_path), exist_ok=True)
        if os.path.exists(id_log_path):
            try:
                os.remove(id_log_path)
            except Exception:
                pass

        # Retry --get-id until IPC responds (replaces fixed sleep after --password)
        rustdesk_id = None
        for attempt in range(20):
            get_id_result = subprocess.run(
                [rustdesk_exe, "--get-id"], capture_output=True, text=True,
                errors="ignore", timeout=15, creationflags=0x08000000
            )
            for line in reversed((get_id_result.stdout + get_id_result.stderr).splitlines()):
                if re.match(r'^\d{6,12}$', line.strip()):
                    rustdesk_id = line.strip()
                    break
            if rustdesk_id:
                break
            log.info("[RUSTDESK TRACKER] --get-id attempt %d returned no ID, retrying...", attempt + 1)
            time.sleep(0.5)

        # Fallback: poll log files
        if not rustdesk_id:
            log.info("[RUSTDESK TRACKER] --get-id exhausted, polling log files...")
            id_log_dir = os.path.dirname(id_log_path)
            for _ in range(20):
                time.sleep(0.5)
                if not os.path.exists(id_log_dir):
                    continue
                log_files = sorted(
                    [os.path.join(id_log_dir, f) for f in os.listdir(id_log_dir) if f.endswith(".log")],
                    key=os.path.getmtime, reverse=True
                )
                for lf in log_files:
                    try:
                        with open(lf, "r", errors="ignore") as f:
                            for line in reversed(f.readlines()):
                                m = re.search(r"Generated id (\d+)", line)
                                if m:
                                    rustdesk_id = m.group(1)
                                    break
                    except Exception:
                        pass
                    if rustdesk_id:
                        break
                if rustdesk_id:
                    break

        if not rustdesk_id:
            raise RuntimeError("Could not read RustDesk ID after all retries")

        # Ensure password + approve_mode are in the file right now before posting ready.
        # RustDesk's startup write may have wiped them; restore and verify before Nikki connects.
        for attempt in range(10):
            try:
                with open(config_path, "r", encoding="utf-8") as f:
                    current = f.read()
                if f"password = '{enc_password}'" in current and "approve_mode = 'password'" in current:
                    log.info("[RUSTDESK TRACKER] Config verified: password + approve_mode present.")
                    break
                current = re.sub(r"^password\s*=.*\n?", "", current, flags=re.MULTILINE)
                current = re.sub(r"^approve_mode\s*=.*\n?", "", current, flags=re.MULTILINE)
                inject = f"password = '{enc_password}'\napprove_mode = 'password'\n"
                fs = re.search(r"^\[", current, flags=re.MULTILINE)
                if fs:
                    current = current[:fs.start()] + inject + "\n" + current[fs.start():]
                else:
                    current = current.rstrip("\n") + "\n" + inject
                with open(config_path, "w", encoding="utf-8") as f:
                    f.write(current)
                log.info("[RUSTDESK TRACKER] Config restored (attempt %d), re-verifying...", attempt + 1)
                time.sleep(0.3)
            except Exception as e:
                log.warning("[RUSTDESK TRACKER] Config verify/restore failed: %s", e)
                time.sleep(0.3)

        # Brief wait for RustDesk to re-register with hbbs after the --option server switch.
        time.sleep(2)

        log.info(f"[RUSTDESK TRACKER] RustDesk ID acquired: {rustdesk_id}. Posting /api/remote/ready...")
        _body = json.dumps({"requester": requester, "rustdesk_id": rustdesk_id, "password": password}).encode()
        _req = _ur2.Request(f"{_backend_url()}/api/remote/ready", data=_body, headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": _player_token() or ""})
        with _ur2.urlopen(_req, timeout=5) as resp:
            log.info(f"[RUSTDESK TRACKER] /api/remote/ready post success: {resp.status}")

        threading.Thread(target=_approve_mode_guardian, args=(config_path, enc_password), daemon=True).start()

        _host_start_status[requester] = {"status": "done", "rustdesk_id": rustdesk_id}
        _watch_rustdesk_process(requester)
        log.info("[RUSTDESK TRACKER] Host start complete.")

    except Exception as e:
        log.error("[RUSTDESK TRACKER] _do_start_host failed: %s", repr(e), exc_info=True)
        _host_start_status[requester] = {"status": "error", "error": str(e)}
    finally:
        _host_lock.release()


_LOCAL_HOSTS = {"127.0.0.1", "localhost", "gameznet.local", "gameznet.localhost"}


@app.before_request
def _block_cross_site_writes():
    """
    Reject state-changing requests sent by some other website (SonarQube S4502, 2026-12-18).
    The local server listens on 127.0.0.1 with no CSRF tokens, so without this any page the
    player has open could POST here (install an addon zip, send chat, reset the app). Our own
    pages send Origin http://127.0.0.1:7734 or http://gameznet.local:7734 (Sec-Fetch-Site
    same-origin); local tools send no Origin at all. OAuth callbacks (/auth/) are left alone.
    """
    if request.method in ("GET", "HEAD", "OPTIONS") or request.path.startswith("/auth/"):
        return None
    site = request.headers.get("Sec-Fetch-Site", "")
    origin = request.headers.get("Origin", "")
    if site in ("", "same-origin", "none") and not origin:
        return None
    try:
        host = urllib.parse.urlsplit(origin).hostname or ""
    except Exception:
        host = ""
    if origin and host in _LOCAL_HOSTS:
        return None
    if not origin and site in ("same-origin", "none"):
        return None
    return jsonify({"error": "cross-site request blocked"}), 403


def _require_local_secret():
    """
    Gate on LOCAL_SECRET for loopback endpoints that take an active outbound
    action (launching/controlling RustDesk) rather than just reading local
    state — without this, any other local process could POST here and pull
    the machine into an attacker-chosen remote-desktop session with no UI
    interaction at all.
    """
    sent = request.headers.get("X-Local-Secret", "")
    return secrets.compare_digest(sent, LOCAL_SECRET)

@app.route("/api/remote/start-host", methods=["POST"])
def api_remote_start_host():
    """
    Kick off host setup in a background thread and return immediately.
    The frontend polls /api/remote/status for the 'ready' state transition.
    """
    if not _require_local_secret():
        return jsonify({"error": "Unauthorized"}), 401
    data = request.json or {}
    password = data.get("password", "")
    requester = data.get("requester", "")

    log.info(f"[RUSTDESK TRACKER] Local start-host triggered by: {requester}")

    if not password or not requester:
        return jsonify({"error": "Missing password or requester"}), 400

    if not _host_lock.acquire(blocking=False):
        log.info("[RUSTDESK TRACKER] Ignoring duplicate start-host request (already running)")
        return jsonify({"success": True, "queued": True}), 200

    _host_start_status[requester] = {"status": "running"}
    threading.Thread(target=_do_start_host, args=(requester, password), daemon=True).start()
    return jsonify({"success": True, "queued": True})


@app.route("/api/steam/link", methods=["POST"])
def api_steam_link():
    """Open Steam OpenID login in the default browser to link the player's Steam account."""
    if not os.path.exists(CONFIG_FILE):
        return jsonify({"error": "Not provisioned"}), 404
    with open(CONFIG_FILE, "r") as f:
        cfg = json.load(f)
    token = cfg.get("token")
    if not token:
        return jsonify({"error": "Not provisioned"}), 404
    import webbrowser
    webbrowser.open(f"{WORKER_URL}/auth/steam?token={token}")
    return jsonify({"success": True})


@app.route("/api/bnet/link", methods=["POST"])
def api_bnet_link():
    """Open Battle.net login in the default browser (same flow as the WoW tab's popup)."""
    if not os.path.exists(CONFIG_FILE):
        return jsonify({"error": "Not provisioned"}), 404
    with open(CONFIG_FILE, "r") as f:
        token = json.load(f).get("token")
    if not token:
        return jsonify({"error": "Not provisioned"}), 404
    import webbrowser
    webbrowser.open(f"{WORKER_URL}/auth/battlenet?token={token}")
    return jsonify({"success": True})


@app.route("/discord-link")
def discord_link_page():
    """Discord's Linked Roles page (m.gameznet discord-link.html) sends desktop users here:
    the browser has no m.gameznet sign-in, but this app knows the player's token."""
    token = None
    if os.path.exists(CONFIG_FILE):
        with open(CONFIG_FILE, "r") as f:
            token = json.load(f).get("token")
    if not token:
        return "GamezNET isn't set up on this PC yet. Open the GamezNET app and sign in first.", 404
    return redirect(f"{WORKER_URL}/auth/discord-link?token={token}")


@app.route("/api/discord/link", methods=["POST"])
def api_discord_link():
    """Open Discord's approve screen in the default browser to link the player's Discord."""
    if not os.path.exists(CONFIG_FILE):
        return jsonify({"error": "Not provisioned"}), 404
    with open(CONFIG_FILE, "r") as f:
        token = json.load(f).get("token")
    if not token:
        return jsonify({"error": "Not provisioned"}), 404
    import webbrowser
    webbrowser.open(f"{WORKER_URL}/auth/discord-link?token={token}")
    return jsonify({"success": True})


def _notify_connected(helper):
    """Tell the backend the helper has launched RustDesk so the host modal can advance."""
    if not helper:
        return
    log.info(f"[RUSTDESK TRACKER] Notifying server that helper '{helper}' connected...")
    try:
        import urllib.request as _ur3
        _body = json.dumps({"helper": helper}).encode()
        _req = _ur3.Request(f"{_backend_url()}/api/remote/connected", data=_body, headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": _player_token() or ""})
        with _ur3.urlopen(_req, timeout=5) as resp:
            log.info(f"[RUSTDESK TRACKER] /api/remote/connected post success: {resp.status}")
    except Exception as _e:
        log.warning("[RUSTDESK TRACKER] remote/connected notify failed: %s", repr(_e))


@app.route("/api/remote/start-helper", methods=["POST"])
def api_remote_start_helper():
    """
    Download RustDesk (if needed) and attempt to connect to the requester.
    """
    if not _require_local_secret():
        return jsonify({"error": "Unauthorized"}), 401
    if not _helper_lock.acquire(blocking=False):
        log.info("[RUSTDESK TRACKER] Ignoring duplicate start-helper request")
        return jsonify({"success": True, "ignored": True}), 200

    try:
        data = request.json or {}
        target_id = data.get("rustdesk_id", "")
        password = data.get("password", "")
        helper = data.get("helper", "")

        log.info(f"[RUSTDESK TRACKER] Local start-helper triggered. Helper: {helper}, Target ID: {target_id}")

        if not target_id or not password:
            log.warning("[RUSTDESK TRACKER] Local start-helper missing rustdesk_id or password")
            return jsonify({"error": "Missing rustdesk_id or password"}), 400

        install_dir = os.path.dirname(os.path.abspath(__file__))
        rustdesk_exe = os.path.join(install_dir, "rustdesk.exe")
        _ensure_rustdesk(rustdesk_exe)

        log.info(f"[RUSTDESK TRACKER] Attempting CLI connect to {target_id}")
        
        # Failsafe: Copy password to clipboard
        try:
            subprocess.run(['clip'], input=password, text=True, creationflags=0x08000000)
            log.info("[RUSTDESK TRACKER] Session password copied to Windows clipboard.")
        except Exception:
            pass

        subprocess.run(["taskkill", "/F", "/IM", "rustdesk.exe"], capture_output=True, creationflags=0x08000000)
        # Wait for process to fully die before writing config (event-driven, not fixed sleep)
        import psutil as _psutil
        kill_deadline = time.monotonic() + 3.0
        while time.monotonic() < kill_deadline:
            if not any((p.info.get('name') or '').lower() == 'rustdesk.exe' for p in _psutil.process_iter(['name'])):
                break
            time.sleep(0.2)

        config_dir = os.path.join(os.path.expanduser("~"), "AppData", "Roaming", "RustDesk", "config")
        os.makedirs(config_dir, exist_ok=True)
        config2_path = os.path.join(config_dir, "RustDesk2.toml")

        # Launch bare daemon so RustDesk performs its startup TOML rewrite first.
        # We must wait until RustDesk finishes writing before we overwrite.
        log.info("[RUSTDESK TRACKER] Launching bare daemon to trigger startup TOML write...")
        si_h = subprocess.STARTUPINFO()
        si_h.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si_h.wShowWindow = 6
        subprocess.Popen([rustdesk_exe], startupinfo=si_h)

        # Poll until RustDesk2.toml has content (i.e. RustDesk finished its startup write)
        import psutil as _psutil
        toml2_deadline = time.monotonic() + 10.0
        last_size = -1
        stable_count = 0
        while time.monotonic() < toml2_deadline:
            time.sleep(0.3)
            try:
                size = os.path.getsize(config2_path)
                if size > 0 and size == last_size:
                    stable_count += 1
                    if stable_count >= 2:  # stable for 0.6s — write is done
                        break
                else:
                    stable_count = 0
                last_size = size
            except OSError:
                pass
        log.info("[RUSTDESK TRACKER] RustDesk startup write done. Overwriting with self-hosted relay...")

        # Now overwrite with our server settings
        toml2 = "rendezvous_server = '192.168.30.58:21116'\nnat_type = 1\nserial = 0\n\n[options]\ncustom-rendezvous-server = '192.168.30.58'\nrelay-server = '192.168.30.58'\napi-server = ''\nkey = 'SxmcYEwpZmrBiOTTkmuyZnaGAfh3nyMJ69FU+mjZtQ0='\n"
        with open(config2_path, "w", encoding="utf-8") as f:
            f.write(toml2)
        log.info("[RUSTDESK TRACKER] RustDesk2.toml overwritten:\n%s", toml2)

        # Inject via --option IPC so settings are also applied to the running daemon
        log.info("[RUSTDESK TRACKER] Injecting server options via --option IPC...")
        for opt_key, opt_val in [
            ("custom-rendezvous-server", "192.168.30.58"),
            ("relay-server", "192.168.30.58"),
            ("api-server", ""),
            ("key", "SxmcYEwpZmrBiOTTkmuyZnaGAfh3nyMJ69FU+mjZtQ0="),
        ]:
            subprocess.run([rustdesk_exe, "--option", opt_key, opt_val], capture_output=True, creationflags=0x08000000)

        # Wipe stale peer config so RustDesk doesn't auto-try an old invalid password
        peer_path = os.path.join(config_dir, "peers", f"{target_id}.toml")
        if os.path.exists(peer_path):
            try:
                os.remove(peer_path)
            except Exception:
                pass

        # Call --connect on the already-running daemon (do NOT kill and relaunch —
        # relaunching triggers another startup TOML overwrite that reverts our server config)
        log.info("[RUSTDESK TRACKER] Sending --connect to running daemon...")
        subprocess.Popen([rustdesk_exe, "--connect", target_id, "--password", password])

        log.info("[RUSTDESK TRACKER] CLI Connect successfully initiated connection window.")
        _notify_connected(helper)
        
        _watch_rustdesk_process(helper)
        return jsonify({"success": True, "mode": "connected"})

    except Exception as e:
        log.error("[RUSTDESK TRACKER] remote start-helper failed: %s", repr(e), exc_info=True)
        return jsonify({"error": str(e)}), 500
    finally:
        _helper_lock.release()


@app.route("/api/remote/cleanup", methods=["POST"])
def api_remote_cleanup():
    """Kill RustDesk and clear the session password from config."""
    log.info("[RUSTDESK TRACKER] Local cleanup triggered. Killing processes...")
    _approve_mode_stop.set()  # Stop the approve_mode guardian if running
    config_path = os.path.join(os.path.expanduser("~"), "AppData", "Roaming", "RustDesk", "config", "RustDesk.toml")
    killed = []
    try:
        import psutil
        for proc in psutil.process_iter(['name', 'pid']):
            if (proc.info.get('name') or '').lower() == 'rustdesk.exe':
                proc.kill()
                killed.append(proc.info.get('pid'))
    except Exception as e:
        log.warning("[RUSTDESK TRACKER] psutil kill error: %s", e)
    log.info("[RUSTDESK TRACKER] psutil killed PIDs: %s", killed)
    # Fallback: taskkill catches any processes psutil missed
    result = subprocess.run(["taskkill", "/F", "/IM", "rustdesk.exe"], capture_output=True, creationflags=0x08000000)
    log.info("[RUSTDESK TRACKER] taskkill exit=%d stdout=%s stderr=%s", result.returncode, result.stdout.decode(errors='replace').strip(), result.stderr.decode(errors='replace').strip())
    # Clear password from config
    try:
        if os.path.exists(config_path):
            with open(config_path, "r") as f:
                toml = f.read()
            toml = re.sub(r"^password\s*=.*$", "password = ''", toml, flags=re.MULTILINE)
            with open(config_path, "w") as f:
                f.write(toml)
    except Exception:
        pass
    log.info("[RUSTDESK TRACKER] RustDesk session cleaned up.")
    return jsonify({"success": True})


@app.route("/api/remote/pending")
def api_remote_pending():
    """Proxy /api/remote/pending and trigger beep if a pending request exists for this user."""
    import urllib.request as _ur
    name = request.args.get("name", "")
    url = f"{_backend_url()}/api/remote/pending?name={_ur.quote(name)}"
    try:
        req = _ur.Request(url, headers={"User-Agent": "GamezNET", "X-Token": _player_token() or ""})
        with _ur.urlopen(req, timeout=5) as resp:
            body = resp.read()
            try:
                items = json.loads(body)
                if any(i.get("status") == "pending" for i in items):
                    _start_beep_alert()
                else:
                    _stop_beep_alert()
            except Exception:
                pass
            return body, resp.status, {"Content-Type": "application/json"}
    except Exception as e:
        return jsonify([]), 200

@app.route("/api/remote/stop-beep", methods=["POST"])
def api_remote_stop_beep():
    _stop_beep_alert()
    return jsonify({"ok": True})


@app.route("/api/remote/<path:endpoint>", methods=["GET", "POST"])
def proxy_remote_api(endpoint):
    """
    Proxy missing remote endpoints (status, pending, request, end) to the central server.
    Specific routes like start-host and start-helper are matched first by Flask.
    """
    import urllib.request
    import urllib.error
    url = f"{_backend_url()}/api/remote/{endpoint}"
    
    # Forward query parameters (e.g., ?name=User)
    if request.query_string:
        url += "?" + request.query_string.decode('utf-8')
        
    log.info(f"[RUSTDESK TRACKER] Proxying request to: {url} [{request.method}]")
        
    try:
        req = urllib.request.Request(url, method=request.method)
        req.add_header("User-Agent", "GamezNET-Proxy")
        if _player_token():
            req.add_header("X-Token", _player_token())
        
        if request.method == "POST":
            req.add_header("Content-Type", "application/json")
            if request.data:
                req.data = request.data
                log.info(f"[RUSTDESK TRACKER] Outgoing payload: {request.get_data(as_text=True)}")
                
        with urllib.request.urlopen(req, timeout=5) as response:
            content_type = response.headers.get('Content-Type', 'application/json')
            body = response.read()
            # Log a small snippet of the response body to avoid spamming the log if it's huge
            log.info(f"[RUSTDESK TRACKER] Response from server ({response.status}): {body.decode()[:150]}")
            return body, response.status, {'Content-Type': content_type}
            
    except urllib.error.HTTPError as e:
        content_type = e.headers.get('Content-Type', 'application/json')
        body = e.read()
        log.warning(f"[RUSTDESK TRACKER] Server returned HTTP Error ({e.code}): {body.decode()[:150]}")
        return body, e.code, {'Content-Type': content_type}
    except Exception as e:
        log.error("[RUSTDESK TRACKER] Proxy error to %s: %s", url, repr(e))
        return jsonify({"error": str(e)}), 500

INSTALLER_URL = "https://github.com/natelook1/gameznet-public/releases/latest/download/GamezNET-Setup.exe"

@app.route("/api/update", methods=["POST"])
def api_update():
    """Update GamezNET. Exe builds download the installer directly; bat/dev builds
    pull the latest source zip first so the new bat can bootstrap the installer."""
    global _updating
    _updating = True
    import urllib.request
    import ssl
    import tempfile

    # One-time autostart offer: only mark it "asked" if the frontend that
    # called us actually showed the dialog (autostart_prompt_shown=true).
    # A stale/pre-feature frontend (e.g. a page still open from before this
    # update landed) won't send that flag — if we set autostart_prompted
    # unconditionally here, its silent default-declined call would burn the
    # one-time offer without the user ever having seen it.
    _update_body = request.json or {}
    enable_autostart = bool(_update_body.get("enable_autostart"))
    if _update_body.get("autostart_prompt_shown"):
        try:
            with open(CONFIG_FILE) as f:
                _cfg = json.load(f)
            _cfg["autostart_prompted"] = True
            _write_config(_cfg)
        except Exception:
            pass

    # Prefer Windows cert store; fall back to certifi; last resort skip verify
    try:
        ctx = ssl.create_default_context()
        ctx.load_default_certs()
    except Exception:
        try:
            import certifi
            ctx = ssl.create_default_context(cafile=certifi.where())
        except Exception:
            # certifi missing: use the system CA store, never an unverified context.
            ctx = ssl.create_default_context()

    # ── Path A: running as compiled exe ───────────────────────────────────────
    if getattr(sys, "frozen", False):
        try:
            tmp = os.path.join(tempfile.gettempdir(), "GamezNET-Setup.exe")
            # Prefer the exact release: GitHub's /latest/ redirect lags a fresh release by
            # a minute or so and handed out the previous installer (2026-11-28, v1.15.20).
            urls = [INSTALLER_URL]
            if _latest_version:
                urls.insert(0, INSTALLER_URL.replace("/latest/download/", f"/download/v{_latest_version}/"))
            last_err = None
            for url in urls:
                try:
                    log.info("Downloading installer from %s", url)
                    req = urllib.request.Request(url, headers={"User-Agent": "GamezNET"})
                    with urllib.request.urlopen(req, timeout=60, context=ctx) as resp:
                        data = resp.read()
                    with open(tmp, "wb") as f:
                        f.write(data)
                    last_err = None
                    break
                except Exception as e:
                    last_err = e
                    log.warning("Installer download from %s failed: %r", url, e)
            if last_err:
                raise last_err
        except Exception as e:
            log.error("Installer download failed: %r", e, exc_info=True)
            _updating = False   # no update after all: normal disconnect and quit rules again
            return jsonify({"error": f"Failed to download installer: {repr(e)}"}), 500

        exe_path = os.path.join(os.environ.get("LOCALAPPDATA", ""), "GamezNET", "GamezNET.exe")

        def _install_and_relaunch():
            time.sleep(0.8)
            _send_update_pause()
            try:
                ctypes.windll.kernel32.ReleaseMutex(_instance_mutex)
                ctypes.windll.kernel32.CloseHandle(_instance_mutex)
            except Exception:
                pass
            log.info("Running installer — Inno Setup CurStepChanged will taskkill us to release file locks")
            # Block on the installer. Inno Setup's CurStepChanged runs:
            #   taskkill /F /IM GamezNET.exe
            # which kills this process mid-wait, releasing all DLL locks.
            # The installer continues as an independent process, installs files,
            # then its [Run] section (no postinstall flag) launches the new exe.
            # /TASKS must be passed explicitly either way: Inno Setup applies each
            # task's own default-checked state on a silent install when /TASKS is
            # omitted, so a bare /VERYSILENT would create the autostart task
            # regardless of what the user answered in the in-app prompt.
            task_arg = "/TASKS=autostart" if enable_autostart else "/TASKS=!autostart"
            install_args = [tmp, "/VERYSILENT", "/NORESTART", task_arg]
            subprocess.run(install_args, creationflags=subprocess.CREATE_NO_WINDOW)
            os._exit(0)

        threading.Thread(target=_install_and_relaunch, daemon=True).start()
        return jsonify({"success": True})

    # ── Path B: running as python/bat — pull source zip then relaunch via bat ─
    install_dir = os.path.dirname(os.path.abspath(__file__))
    try:
        import zipfile
        import io
        zip_url = "https://github.com/natelook1/gameznet-public/archive/refs/heads/main.zip"
        log.info("Downloading source update from %s", zip_url)
        req = urllib.request.Request(zip_url, headers={"User-Agent": "GamezNET"})
        with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
            with zipfile.ZipFile(io.BytesIO(resp.read())) as z:
                for member in z.namelist():
                    if not member.startswith("gameznet-public-main/"):
                        continue
                    relative_path = member.replace("gameznet-public-main/", "", 1)
                    if not relative_path:
                        continue
                    if relative_path.lower().endswith(('.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico')):
                        continue
                    target_path = os.path.join(install_dir, relative_path)
                    if member.endswith('/'):
                        os.makedirs(target_path, exist_ok=True)
                        continue
                    os.makedirs(os.path.dirname(target_path), exist_ok=True)
                    with open(target_path, "wb") as f:
                        f.write(z.read(member))
        log.info("Source update extracted. Relaunching via Python.")
    except Exception as e:
        log.error("Source update failed: %r", e, exc_info=True)
        _updating = False   # no update after all: normal disconnect and quit rules again
        return jsonify({"error": f"Failed to download update: {repr(e)}"}), 500

    def _relaunch():
        time.sleep(0.8)
        _send_update_pause()
        try:
            ctypes.windll.kernel32.ReleaseMutex(_instance_mutex)
            ctypes.windll.kernel32.CloseHandle(_instance_mutex)
        except Exception:
            pass
        args = [sys.executable] + sys.argv
        if "--no-browser" not in args:
            args.append("--no-browser")
        subprocess.Popen(args, cwd=install_dir,
                         creationflags=subprocess.CREATE_NO_WINDOW)
        os._exit(0)
    threading.Thread(target=_relaunch, daemon=True).start()
    return jsonify({"success": True})


@app.route("/conan-exiles")
def conan_exiles():
    return send_from_directory("static", "conan-exiles.html")

@app.route("/zomboid")
def zomboid():
    return send_from_directory("static", "zomboid.html")

@app.route("/zomboid-iso")
def zomboid_iso():
    return send_from_directory("static", "zomboid-iso.html")

@app.route("/poe2")
def poe2_page():
    return send_from_directory("static", "poe2.html")

# The Loot Filter tab: writes GamezNET.filter into the game's settings folder when the player saves.
poe2_filter.register(app, os.path.join(os.path.expanduser("~"), ".gameznet_poe2_filter"), _https_ctx, log)

@app.route("/lol")
def lol_page():
    return send_from_directory("static", "lol.html")

@app.route("/poe2-art/<path:name>")
def poe2_art(name):
    return send_from_directory(os.path.join(app.static_folder, "poe2-art"), name)

# The LoL page banner and logo (same relative-path setup as poe2-art).
@app.route("/lol-art/<path:name>")
def lol_art(name):
    return send_from_directory(os.path.join(app.static_folder, "lol-art"), name)

@app.route("/zomboid-art/<path:name>")
def zomboid_art(name):
    return send_from_directory(os.path.join(app.static_folder, "zomboid-art"), name)

@app.route("/satisfactory-art/<path:name>")
def satisfactory_art(name):
    return send_from_directory(os.path.join(app.static_folder, "satisfactory-art"), name)

@app.route("/satisfactory")
def satisfactory_page():
    return send_from_directory("static", "satisfactory.html")

@app.route("/showroom")
@app.route("/showroom/d/<dress_id>")
def showroom_page(dress_id=None):
    # The live page from our CF Pages site, so viewer fixes ship without a desktop build;
    # the bundled copy when it can't be reached. It runs in desktop mode either way (the
    # page picks its API by hostname). Cached for a minute.
    html = _showroom_live()
    if html:
        resp = Response(html, mimetype="text/html")
        resp.headers["Cache-Control"] = "no-store"
    else:
        resp = send_from_directory("static", "showroom.html")
    resp.headers["X-Robots-Tag"] = "noindex, nofollow"
    return resp


_showroom_cache = {"t": 0.0, "html": None}

def _showroom_live():
    now = time.time()
    if now - _showroom_cache["t"] < 60:
        return _showroom_cache["html"]
    html = None
    try:
        import urllib.request as _ur
        req = _ur.Request("https://m.gameznet.looknet.ca/showroom", headers={"User-Agent": "GamezNET"})
        with _ur.urlopen(req, timeout=4) as r:
            body = r.read(4 * 1024 * 1024).decode("utf-8", "replace")
        if "<title>Showroom" in body and "const API =" in body:
            html = body
    except Exception as e:
        log.info("[SHOWROOM] live page unavailable, using bundled copy: %s", e)
    _showroom_cache.update(t=now, html=html)
    return html

@app.route("/static/map-tiles/<path:tile_path>")
def map_tiles_proxy(tile_path):
    import urllib.request as _ur
    try:
        url = f"{_backend_url()}/static/map-tiles/{tile_path}"
        req = _ur.Request(url, headers={"User-Agent": "GamezNET"})
        with _ur.urlopen(req, timeout=10) as resp:
            return resp.read(), resp.status, {"Content-Type": "image/png"}
    except Exception:
        return "", 404

@app.route("/api/alert", methods=["GET"])
def api_alert():
    """Proxy GET to Worker /api/alert and return the JSON."""
    import urllib.request as _urllib_request
    try:
        req = _urllib_request.Request(f"{_backend_url()}/api/alert", headers={'User-Agent': 'GamezNET'})
        with _urllib_request.urlopen(req, timeout=5) as resp:
            return resp.read(), resp.status, {'Content-Type': 'application/json'}
    except Exception as e:
        log.debug("api_alert proxy failed: %s", e)
        return jsonify({"alert": None})


_beep_alert_stop = threading.Event()
_beep_alert_thread = None

_BEEP_ALERT_MAX_S = 62  # a help request times out after 60 s; never ring past that
_remote_pages = {"n": 0}  # open GamezNET pages holding the remote-help stream
_remote_hint = {"at": 0.0, "data": None}   # the last heartbeat's remote-help answer

def _beep_alert_loop():
    import winsound
    started = time.time()
    while not _beep_alert_stop.is_set() and time.time() - started < _BEEP_ALERT_MAX_S:
        winsound.Beep(880, 200)
        winsound.Beep(660, 200)
        _beep_alert_stop.wait(timeout=2.6)

def _start_beep_alert():
    global _beep_alert_thread
    _beep_alert_stop.clear()
    if _beep_alert_thread and _beep_alert_thread.is_alive():
        return
    _beep_alert_thread = threading.Thread(target=_beep_alert_loop, daemon=True)
    _beep_alert_thread.start()

def _stop_beep_alert():
    _beep_alert_stop.set()

def _remote_stream_gen(name):
    """Backend /api/remote/stream, passed through; rings locally on a pending request."""
    import urllib.request as _ur
    url = f"{_backend_url()}/api/remote/stream?name={_ur.quote(name)}"
    def _generate():
        import socket as _socket
        buf = b""
        try:
            req = _ur.Request(url, headers={"User-Agent": "GamezNET", "Accept": "text/event-stream", "X-Token": _player_token() or ""})
            _prev_timeout = _socket.getdefaulttimeout()
            _socket.setdefaulttimeout(30)
            try:
                with _ur.urlopen(req, timeout=30) as resp:
                    while True:
                        chunk = (getattr(resp, "read1", None) or resp.read)(1024)  # read1: return what has arrived; read(1024) held events until 1 KB
                        if not chunk:
                            break
                        buf += chunk
                        # Parse SSE events to trigger local beep without browser autoplay restrictions
                        while b"\n\n" in buf:
                            msg_bytes, buf = buf.split(b"\n\n", 1)
                            if msg_bytes.startswith(b"data:"):
                                try:
                                    ev = json.loads(msg_bytes[5:].strip())
                                    if ev.get("status") == "pending":
                                        _start_beep_alert()
                                    elif ev.get("status") in ("none", "accepted", "connected"):
                                        _stop_beep_alert()
                                except Exception:
                                    pass
                        yield chunk
            finally:
                _socket.setdefaulttimeout(_prev_timeout)
        except Exception as e:
            # Don't silence the ring here: a dropped page stream is not an
            # answer. remote_help_watcher owns stopping it.
            yield f"data: {json.dumps({'error': str(e)})}\n\n".encode()
    def _counted():
        _remote_pages["n"] += 1
        try:
            yield from _generate()
        finally:
            _remote_pages["n"] -= 1
    return _counted()


@app.route("/api/remote/stream")
def api_remote_stream():
    """SSE proxy for real-time remote assistance events. Triggers winsound beep on pending requests."""
    from flask import Response, stream_with_context
    return Response(stream_with_context(_remote_stream_gen(request.args.get("name", ""))), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _chat_stream_gen(name):
    """Backend /api/chat/stream, passed through; tray notice when a game server comes up."""
    import urllib.request as _ur
    # channels=1: this client understands chat channels (older ones only get Global)
    url = f"{_backend_url()}/api/chat/stream?name={_ur.quote(name)}&channels=1"
    def _generate():
        import socket as _socket
        buf = b""
        try:
            req = _ur.Request(url, headers={"User-Agent": "GamezNET", "Accept": "text/event-stream", "X-Token": _player_token() or ""})
            _prev_timeout = _socket.getdefaulttimeout()
            _socket.setdefaulttimeout(30)
            try:
                with _ur.urlopen(req, timeout=30) as resp:
                    while True:
                        chunk = (getattr(resp, "read1", None) or resp.read)(1024)  # read1: return what has arrived; read(1024) held events until 1 KB
                        if not chunk:
                            break
                        buf += chunk
                        while b"\n\n" in buf:
                            msg_bytes, buf = buf.split(b"\n\n", 1)
                            if msg_bytes.startswith(b"data:"):
                                try:
                                    msg = json.loads(msg_bytes[5:].strip())
                                    if msg.get("type") == "server_state":
                                        _name = msg.get("name", "Server")
                                        _state = msg.get("state", "")
                                        if _state in ("running", "stopping"):
                                            _label = "is now online" if _state == "running" else "is stopping"
                                            _icon = icon_holder.get("icon")
                                            if _icon:
                                                try: _icon.notify(f"{_name} {_label}", "GamezNET")
                                                except Exception: pass
                                except Exception:
                                    pass
                            yield msg_bytes + b"\n\n"
            finally:
                _socket.setdefaulttimeout(_prev_timeout)
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n".encode()
    return _generate()


@app.route("/api/chat/stream")
def api_chat_stream():
    """SSE proxy for real-time chat — keeps connection alive through the VPN path."""
    from flask import Response, stream_with_context
    return Response(stream_with_context(_chat_stream_gen(request.args.get("name", ""))), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

@app.route("/api/pz/stream")
@app.route("/api/conan-exiles/stream")
@app.route("/api/satisfactory/live/stream")
@app.route("/api/events/stream")
def api_pz_stream():
    """SSE proxy for the Zomboid and Conan pages' live updates. The backend needs
    the player token (game data is players-only since 2026-11-25), and
    EventSource can't send headers, so the pages stream through here and we add it."""
    from flask import Response, stream_with_context
    return Response(stream_with_context(_token_stream_gen(request.path, dict(request.args))), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _token_stream_gen(path, args):
    import urllib.request as _ur
    tok = _player_token() or ""
    # Pass the page's own query (e.g. the Satisfactory map's q=sd|hd) along with our token.
    extra = "&".join(f"{_ur.quote(k)}={_ur.quote(v)}" for k, v in args.items() if k != "token")
    url = f"{_backend_url()}{path}?token={_ur.quote(tok)}" + (f"&{extra}" if extra else "")
    def _generate():
        import zlib as _zlib
        try:
            # Ask for a gzipped stream (backend 2026-11-29+: ~10x less over the VPN; the
            # Factory map was ~100 MB/h raw). Decompress here; the page gets plain SSE.
            # A backend that ignores the header sends it plain, which passes through.
            req = _ur.Request(url, headers={"User-Agent": "GamezNET", "Accept": "text/event-stream",
                                            "Accept-Encoding": "gzip", "X-GZN-SSE-Gzip": "1"})
            with _ur.urlopen(req, timeout=60) as resp:
                gz = "gzip" in (resp.headers.get("Content-Encoding") or "").lower()
                dec = _zlib.decompressobj(16 + _zlib.MAX_WBITS) if gz else None
                while True:
                    chunk = (getattr(resp, "read1", None) or resp.read)(16384)
                    if not chunk:
                        break
                    if dec:
                        chunk = dec.decompress(chunk)
                        if not chunk:
                            continue
                    yield chunk
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n".encode()
    return _generate()


@app.route("/api/home/stream")
def api_home_stream():
    """Home's three streams (events, chat, remote help) on ONE browser connection.
    Browsers allow 6 HTTP/1.1 connections per host and gameznet.local is plain HTTP, so
    every stream a page holds open is one less for a second window (2026-12-17). The
    upstreams are opened here, in Python, where no such limit applies. Each upstream
    event is renamed "<src>.<event>" ("message" when it had no name); the page's
    HomeStream splits them back out."""
    from flask import Response, stream_with_context
    import queue as _queue
    name = request.args.get("name", "")
    srcs = {"events": lambda: _token_stream_gen("/api/events/stream", {}),
            "chat": lambda: _chat_stream_gen(name), "remote": lambda: _remote_stream_gen(name)}
    q, stop = _queue.Queue(maxsize=2000), threading.Event()

    def pump(src, make):
        # Re-open a dropped upstream after a pause, until the page goes away.
        while not stop.is_set():
            buf = b""
            gen = make()
            try:
                for chunk in gen:
                    if stop.is_set():
                        break
                    buf += chunk.replace(b"\r\n", b"\n")
                    while b"\n\n" in buf:
                        msg, buf = buf.split(b"\n\n", 1)
                        lines, ev, out = msg.split(b"\n"), b"message", []
                        for ln in lines:
                            if ln.startswith(b"event:"):
                                ev = ln[6:].strip() or b"message"
                            elif ln.startswith(b"data:") or ln.startswith(b"id:") or ln.startswith(b"retry:"):
                                out.append(ln)
                        if out:   # comments (keep-alive pings) stay upstream
                            try:
                                q.put_nowait(b"event: " + src.encode() + b"." + ev + b"\n" + b"\n".join(out) + b"\n\n")
                            except _queue.Full:
                                pass   # the page stopped reading; stop is about to be set
            except Exception:
                pass
            finally:
                try:
                    gen.close()
                except Exception:
                    pass
            if stop.wait(3):
                break

    for src, make in srcs.items():
        threading.Thread(target=pump, args=(src, make), daemon=True).start()

    def _generate():
        try:
            yield b": home stream\n\n"
            while True:
                try:
                    yield q.get(timeout=20)
                except _queue.Empty:
                    yield b": ping\n\n"   # also how we notice the page has gone
        finally:
            stop.set()
    return Response(stream_with_context(_generate()), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

@app.route("/api/<path:subpath>", methods=["GET", "POST"])
def api_proxy(subpath):
    """Catch-all proxy for unhandled /api/* routes — forwards to backend."""
    import urllib.request as _ur
    import urllib.error as _ue
    if not _connected and subpath not in _PUBLIC_WHILE_OFFLINE:
        return jsonify({"error": "Connect to GamezNET first.", "offline": True}), 503
    try:
        qs = request.query_string.decode()
        base = _backend_url() if _connected else WORKER_URL
        url = f"{base}/api/{subpath}" + (f"?{qs}" if qs else "")
        body = request.get_data() or None
        ct = request.content_type or "application/json"
        # Forward auth headers so token-gated routes (WoW, mobile, etc.) work
        fwd_headers = {"User-Agent": "GamezNET", "Content-Type": ct}
        # If-None-Match: the big Satisfactory map layers revalidate by ETag (304 = keep the cached copy).
        for h in ("X-Token", "X-Session", "X-Filename", "X-Description", "X-Admin-Password", "X-Allowed-Users", "X-Blueprint-Folder", "If-None-Match"):
            val = request.headers.get(h) or request.headers.get(h.lower())
            if val:
                fwd_headers[h] = val
        if "X-Token" not in fwd_headers and _player_token():
            fwd_headers["X-Token"] = _player_token()
        # Ask for gzip when the page accepts it and pass it through untouched:
        # without this the Satisfactory map layers crossed the VPN uncompressed
        # (several MB instead of ~0.8 MB), painfully slow for players far away.
        if "gzip" in (request.headers.get("Accept-Encoding") or ""):
            fwd_headers["Accept-Encoding"] = "gzip"

        # Debug: log file upload headers
        if 'files/upload' in url:
            log.debug(f"[API Proxy] File upload to {url} - Received headers: {dict(request.headers)}")
            log.debug(f"[API Proxy] File upload - Forwarding headers: {fwd_headers}")
        req = _ur.Request(url, data=body, headers=fwd_headers, method=request.method)
        # Slow backend routes: Satisfactory map layers (~8 s cold), the save
        # parser (map-data), backup downloads and the game API player query.
        timeout = 120 if subpath == "satisfactory/map-data" or subpath.startswith(("files/", "dresses")) else 60 if subpath.startswith("satisfactory/") else 10
        with _ur.urlopen(req, timeout=timeout) as resp:
            out_headers = {"Content-Type": resp.headers.get("Content-Type", "application/json")}
            if resp.headers.get("Content-Disposition"):   # backup downloads keep their file name
                out_headers["Content-Disposition"] = resp.headers["Content-Disposition"]
            if resp.headers.get("Content-Encoding"):      # gzip body passed through as-is
                out_headers["Content-Encoding"] = resp.headers["Content-Encoding"]
            for h in ("ETag", "Cache-Control", "Vary", "X-Robots-Tag", "X-Content-Type-Options"):
                if resp.headers.get(h):
                    out_headers[h] = resp.headers[h]
            return resp.read(), resp.status, out_headers
    except _ue.HTTPError as e:
        if e.code == 304:   # not modified: urllib raises it, but it's a normal answer
            out = {h: e.headers[h] for h in ("ETag", "Cache-Control", "Vary") if e.headers.get(h)}
            return b"", 304, out
        body = e.read()
        log.error("api proxy HTTP %s for %s: %s", e.code, subpath, body)
        return body, e.code, {"Content-Type": e.headers.get("Content-Type", "application/json")}
    except Exception as e:
        log.error("api proxy failed for %s: %s", subpath, e)
        return jsonify({"error": str(e)}), 502

@app.route("/auth/<path:subpath>", methods=["GET", "POST"])
def auth_proxy(subpath):
    """Proxy /auth/* routes to backend (YouTube OAuth)."""
    import urllib.request as _ur
    qs = request.query_string.decode()
    url = f"{WORKER_URL}/auth/{subpath}" + (f"?{qs}" if qs else "")
    from flask import redirect
    return redirect(url)

# ─── Heartbeat Thread ─────────────────────────────────────────────────────────

def heartbeat_loop():
    """Send presence heartbeat to the Worker every 3 seconds while connected."""
    import urllib.request
    global _connected, _heartbeat_fail_count
    _steam_counter = 10  # start at threshold so first heartbeat polls Steam immediately
    _last_steam_game = None
    _MAX_FAILS = 10       # ~30s of consecutive failures before checking if tunnel is actually dead
    _stale_tunnel_count = 0  # times we've seen "tunnel alive but heartbeat failing"
    _MAX_STALE = 10       # ~5min of stale state before forcing a reconnect
    def _unbiased_ticks():
        # QueryUnbiasedInterruptTime returns 100ns intervals excluding suspend time.
        # Unlike time.monotonic() (GetTickCount64), it freezes during sleep/hibernate,
        # so the gap between two readings tells us how much CPU-active time elapsed.
        t = ctypes.c_ulonglong(0)
        ctypes.windll.kernel32.QueryUnbiasedInterruptTime(ctypes.byref(t))
        return t.value / 1e7  # convert to seconds

    _last_unbiased = _unbiased_ticks()
    while True:
        time.sleep(3)
        now_unbiased = _unbiased_ticks()
        unbiased_elapsed = now_unbiased - _last_unbiased
        _last_unbiased = now_unbiased
        if _connected and unbiased_elapsed < 1.5:
            # QueryUnbiasedInterruptTime advanced less than 1.5s despite a 3s sleep —
            # the machine was suspended for most or all of that interval.
            log.warning("Detected suspend/resume (only %.2fs unbiased elapsed) — auto-disconnecting", unbiased_elapsed)

            _heartbeat_fail_count = 0
            _stale_tunnel_count = 0
            _auto_disconnect("sleep")
            _reconnector.start("sleep")   # if the setting is on: back on once the network is
            continue
        if _update_pause_sent:
            continue   # the installer is about to close this app; the new version takes over
        if _connected and os.path.exists(CONFIG_FILE):
            try:
                with open(CONFIG_FILE, "r") as f:
                    cfg = json.load(f)
                # Local process scan runs every heartbeat — detects any installed Steam game
                # or non-Steam launcher game instantly without any network call.
                game_info = detect_game()
                # Steam API poll every 30s as a supplement: picks up games running on other
                # devices or games where local process detection isn't available.
                steam_id = cfg.get("steam_id")
                if steam_id:
                    _steam_counter += 1
                    if _steam_counter >= 10:
                        _steam_counter = 0
                        _last_steam_game = detect_game_steam(steam_id)
                    if not game_info:
                        game_info = _last_steam_game
                game, game_appid = game_info if game_info else (None, None)
                payload = json.dumps({
                    "name": cfg.get("name", ""),
                    "vpn_ip": cfg.get("vpn_ip", ""),
                    "game": game,
                    "game_appid": game_appid,
                    "hidden": _invisible,
                    "ping": _telemetry.get("ping", None),
                    "version": VERSION,
                    "status": _player_status
                }).encode()
                # Use VPN backend URL for heartbeat while connected (proves tunnel is alive)
                req = urllib.request.Request(
                    f"{VPN_BACKEND_URL}/api/heartbeat",
                    data=payload,
                    headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": cfg.get("token", "")},
                    method="POST"
                )
                with urllib.request.urlopen(req, timeout=5) as _hb_resp:
                    try:
                        _hb = json.loads(_hb_resp.read() or b"{}")
                    except ValueError:
                        _hb = {}
                if isinstance(_hb, dict) and "remote" in _hb:
                    # Servers from 2026-12-20 answer with this player's remote-help request,
                    # so the tray doesn't ask for it separately every 2 s.
                    _remote_hint.update(at=time.time(), data=_hb.get("remote"))
                _heartbeat_fail_count = 0
                if len(_reports):
                    _flush_reports()   # saved while the player wasn't connected
            except Exception as e:
                _heartbeat_fail_count += 1
                log.warning("Heartbeat failed (%d/%d): %s", _heartbeat_fail_count, _MAX_FAILS, e)
                if _heartbeat_fail_count >= _MAX_FAILS and not _updating and not _connecting:
                    # Before auto-disconnecting, verify the tunnel is actually dead.
                    # A healthy tunnel with a recent handshake means routing is just
                    # temporarily unstable (e.g. just connected, transient packet loss).
                    # Only auto-disconnect if the interface is gone or handshake is stale.
                    tunnel_dead = True
                    try:
                        wg = wg_cli()
                        if wg:
                            CREATE_NO_WINDOW = 0x08000000
                            out = subprocess.check_output(
                                [wg, "show", TUNNEL_NAME],
                                text=True, creationflags=CREATE_NO_WINDOW, timeout=5
                            )
                            h_match = re.search(r"latest handshake: (.+)", out)
                            if h_match:
                                hs = h_match.group(1).strip().lower()
                                # Parse handshake age into seconds.
                                # wg show format: "2 minutes, 14 seconds ago" / "47 seconds ago" / "1 minute, 3 seconds ago"
                                # PersistentKeepalive=25s — live tunnel handshakes every ~25s.
                                # Anything under 3 minutes means the peer is still responding.
                                age_s = 0
                                m = re.search(r"(\d+)\s+minute", hs)
                                if m: age_s += int(m.group(1)) * 60
                                m = re.search(r"(\d+)\s+second", hs)
                                if m: age_s += int(m.group(1))
                                if age_s < 180:
                                    tunnel_dead = False
                                    log.info("Heartbeat failed but tunnel handshake is recent (%s, %ds) — routing unstable, not disconnecting", hs, age_s)
                    except Exception as we:
                        log.debug("wg show during heartbeat check failed: %s", we)

                    if tunnel_dead:
                        log.warning("Heartbeat failed %d times and tunnel is dead — auto-disconnecting", _MAX_FAILS)
                        _heartbeat_fail_count = 0
                        _stale_tunnel_count = 0
                        _auto_disconnect("dead tunnel")
                        _reconnector.start("a dead tunnel")
                    else:
                        # Tunnel is alive but backend unreachable — likely post-sleep routing lag.
                        # Reset fail count to keep retrying, but if this persists too long it means
                        # the tunnel is stale (handshake frozen, no actual traffic) — force reconnect.
                        _heartbeat_fail_count = 0
                        _stale_tunnel_count += 1
                        if _stale_tunnel_count >= _MAX_STALE:
                            log.warning("Tunnel handshake present but heartbeat failing for %d cycles — forcing reconnect", _stale_tunnel_count)
                            _stale_tunnel_count = 0
                            _auto_disconnect("stale tunnel")
                            _reconnector.start("a stale tunnel")   # this used to only disconnect
        else:
            _heartbeat_fail_count = 0
            _stale_tunnel_count = 0

# ─── Entry Point ──────────────────────────────────────────────────────────────

def open_browser():
    time.sleep(1.2)
    webbrowser.open(_local_url())

def ensure_admin():
    """Re-launch with admin rights if needed."""
    try:
        is_admin = ctypes.windll.shell32.IsUserAnAdmin()
    except Exception:
        is_admin = False
    if not is_admin:
        ctypes.windll.shell32.ShellExecuteW(
            None, "runas", sys.executable, " ".join(sys.argv), None, 1
        )
        sys.exit()

def hide_console():
    """Hide the console window completely."""
    try:
        import win32console, win32gui
        win32gui.ShowWindow(win32console.GetConsoleWindow(), 0)
    except Exception:
        # Fallback using ctypes if pywin32 not available
        try:
            hwnd = ctypes.windll.kernel32.GetConsoleWindow()
            if hwnd:
                ctypes.windll.user32.ShowWindow(hwnd, 0)
        except Exception:
            pass

def make_tray_icon(connected=False):
    """
    Tray icon using the real gameznet.png:
      - Disconnected: desaturated + dimmed
      - Connected:    full colour + small green dot in the bottom-right corner
    """
    try:
        from PIL import Image, ImageDraw, ImageEnhance
    except ImportError:
        return None

    size = 64
    icon_path = resource_path(os.path.join("static", "gameznet.png"))
    try:
        img = Image.open(icon_path).convert("RGBA").resize((size, size), Image.LANCZOS)
    except Exception:
        # Fallback: plain coloured circle so the tray still works
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        color = (0, 180, 220, 255) if connected else (30, 48, 70, 255)
        ImageDraw.Draw(img).ellipse([2, 2, size - 2, size - 2], fill=color)
        return img

    if not connected:
        # Desaturate then dim while preserving the alpha channel
        r, g, b, a = img.split()
        rgb = Image.merge("RGB", (r, g, b))
        rgb = ImageEnhance.Color(rgb).enhance(0.2)
        rgb = ImageEnhance.Brightness(rgb).enhance(0.5)
        r2, g2, b2 = rgb.split()
        img = Image.merge("RGBA", (r2, g2, b2, a))
    else:
        # Green connected dot — dark border ring for contrast against any background
        draw = ImageDraw.Draw(img)
        dr = 10
        cx, cy = size - dr - 2, size - dr - 2
        draw.ellipse([cx - dr - 2, cy - dr - 2, cx + dr + 2, cy + dr + 2],
                     fill=(7, 9, 15, 210))
        draw.ellipse([cx - dr, cy - dr, cx + dr, cy + dr],
                     fill=(0, 232, 122, 255))

    return img

def run_tray(flask_thread):
    """Run the system tray icon. Blocking — runs on main thread."""
    try:
        import pystray
        from PIL import Image
    except ImportError:
        # pystray/Pillow not available — fall back to visible console
        flask_thread.join()
        return

    def refresh_icon():
        img = make_tray_icon(_connected)
        if img and icon_holder["icon"]:
            icon_holder["icon"].icon = img

    def on_open(icon, item):
        webbrowser.open(_local_url())

    def on_disconnect(icon, item):
        if _connected:
            try:
                import urllib.request
                urllib.request.urlopen(
                    urllib.request.Request(
                        f"http://127.0.0.1:{PORT}/api/disconnect",
                        method="POST"
                    ), timeout=5
                )
            except Exception:
                pass
            refresh_icon()

    def on_connect(icon, item):
        if not _connected:
            try:
                import urllib.request
                urllib.request.urlopen(
                    urllib.request.Request(
                        f"http://127.0.0.1:{PORT}/api/connect",
                        method="POST"
                    ), timeout=15
                )
            except Exception:
                pass
            refresh_icon()

    def on_exit(icon, item):
        global _quitting
        _quitting = True
        _quit_event.set()   # answers the pages' waiting /api/quit at once
        time.sleep(0.3)  # give the frontend a moment to see quitting=true
        cleanup_tunnel()
        icon.stop()
        os._exit(0)

    def build_menu():
        status = "● Connected" if _connected else "○ Disconnected"
        return pystray.Menu(
            pystray.MenuItem(status, None, enabled=False),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Open GamezNET", on_open, default=True),
            pystray.MenuItem("Connect", on_connect, visible=lambda item: not _connected),
            pystray.MenuItem("Disconnect", on_disconnect, visible=lambda item: _connected),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Exit", on_exit),
        )

    img = make_tray_icon(_connected)
    if not img:
        flask_thread.join()
        return

    tray = pystray.Icon(
        "GamezNET",
        img,
        "GamezNET",
        menu=build_menu()
    )
    icon_holder["icon"] = tray

    # Poll connection state and update icon
    def state_watcher():
        last = None
        while True:
            time.sleep(2)
            if _connected != last:
                last = _connected
                tray.icon = make_tray_icon(_connected)
                tray.title = "GamezNET — Connected" if _connected else "GamezNET"
                tray.menu = build_menu()
    threading.Thread(target=state_watcher, daemon=True).start()

    # Notify when friends come online
    def presence_watcher():
        """Joined/left pop-ups. Listens on the backend's live players stream (over the VPN),
        which only sends when something changes, instead of asking for the whole list every
        5 s. A server without the stream gets the old poll, every 15 s."""
        import urllib.request as _ur
        # A player who drops off the list and is back within LEFT_GRACE s (a backend restart,
        # an update, a blip) gets no pop-ups at all; "left" shows only once they've been gone
        # that long. Joins show at once.
        LEFT_GRACE = 20
        state = {"known": None, "me": None, "gone": {}}   # gone: name -> when they dropped off
        lock = threading.Lock()

        def notify(text):
            try:
                tray.notify(text, "GamezNET")
            except Exception:
                pass

        def handle(players):
            if state["me"] is None and os.path.exists(CONFIG_FILE):
                with open(CONFIG_FILE) as f:
                    state["me"] = json.load(f).get("name", "")
            online = {p["name"] for p in players if p.get("name") != state["me"] and p.get("online") and not p.get("mobile")}
            with lock:
                known, gone = state["known"], state["gone"]
                if known is not None:
                    for name in online - known:
                        if gone.pop(name, None) is None:
                            notify(f"{name} joined GamezNET")   # back within the grace: nothing
                    for name in known - online:
                        gone.setdefault(name, time.time())
                state["known"] = online

        def left_checker():
            while True:
                time.sleep(5)
                with lock:
                    if state["known"] is None:
                        state["gone"].clear()
                        continue
                    for name, at in list(state["gone"].items()):
                        if time.time() - at >= LEFT_GRACE:
                            del state["gone"][name]
                            notify(f"{name} left GamezNET")
        threading.Thread(target=left_checker, daemon=True).start()

        stream_ok = True
        while True:
            if not _connected:
                state["known"] = None
                time.sleep(5)
                continue
            if stream_ok:
                try:
                    req = _ur.Request(f"{VPN_BACKEND_URL}/api/events/stream",
                                      headers={"User-Agent": "GamezNET", "X-Token": _player_token(), "Accept": "text/event-stream"})
                    # The server writes a keep-alive every 25 s, so a 60 s read timeout only fires on a dead link.
                    with _ur.urlopen(req, timeout=60) as resp:
                        event, data = None, []
                        for raw in resp:
                            if not _connected:
                                break
                            line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                            if line.startswith("event:"):
                                event = line[6:].strip()
                            elif line.startswith("data:"):
                                data.append(line[5:].lstrip())
                            elif not line:
                                if event == "players" and data:
                                    try:
                                        handle(json.loads("\n".join(data)))
                                    except Exception:
                                        pass
                                event, data = None, []
                except urllib.error.HTTPError as e:
                    if e.code in (404, 405):
                        stream_ok = False   # an older server: poll instead
                        log.info("Players stream not on this server; polling for join/leave pop-ups")
                except Exception:
                    pass
                time.sleep(5)   # reconnect after a drop
                continue
            try:
                req = _ur.Request(f"{_backend_url()}/api/online", headers={"User-Agent": "GamezNET", "X-Token": _player_token()})
                with _ur.urlopen(req, timeout=5) as resp:
                    handle(json.loads(resp.read()))
            except Exception:
                pass
            time.sleep(15)
    threading.Thread(target=presence_watcher, daemon=True).start()

    # Ring for incoming remote-help requests whether or not a page is open
    # (window closed to the tray, or only a browser tab). Rings until the
    # request is answered or its 60 s timeout passes; opens the page for the
    # Accept/Decline popup when none is open.
    def remote_help_watcher():
        import urllib.request as _ur
        seen_ts = None      # ts of the request we already alerted for
        first_seen = 0.0
        ringing = False
        my_name, name_at = "", 0.0
        while True:
            time.sleep(2)
            try:
                if not _connected:
                    raise RuntimeError("offline")
                if time.time() - name_at > 60:   # not a config read every 2 s
                    with open(CONFIG_FILE) as f:
                        my_name = json.load(f).get("name", "")
                    name_at = time.time()
                if not my_name:
                    continue
                if time.time() - _remote_hint["at"] < 10:
                    # Rides on the heartbeat (every 3 s): no request of its own.
                    sd = _remote_hint["data"] or {"status": "none"}
                else:
                    url = f"{_backend_url()}/api/remote/status?name={_ur.quote(my_name)}"
                    req = _ur.Request(url, headers={"User-Agent": "GamezNET", "X-Token": _player_token()})
                    with _ur.urlopen(req, timeout=5) as resp:
                        sd = json.loads(resp.read())
                incoming = sd.get("status") == "pending" and sd.get("helper") == my_name
                if incoming:
                    if sd.get("ts") != seen_ts:
                        seen_ts, first_seen = sd.get("ts"), time.time()
                        who = sd.get("requester") or "Someone"
                        log.info("[REMOTE HELP] Incoming request from %s (pages open: %d)", who, _remote_pages["n"])
                        try: tray.notify(f"{who} needs your help: open GamezNET to accept", "GamezNET")
                        except Exception: pass
                        if _remote_pages["n"] == 0:
                            webbrowser.open(_local_url())
                    if time.time() - first_seen < 60:
                        _start_beep_alert()  # idempotent; restarts if a page stream dropped it
                        ringing = True
                    elif ringing:
                        _stop_beep_alert(); ringing = False
                elif ringing:
                    _stop_beep_alert(); ringing = False
            except Exception:
                if ringing:
                    _stop_beep_alert(); ringing = False
    threading.Thread(target=remote_help_watcher, daemon=True).start()

    # Notify when admin broadcasts an alert
    def alert_watcher():
        import urllib.request as _ur
        last_alert_id = None
        while True:
            time.sleep(5)
            if not _connected:
                continue
            try:
                # The telemetry loop already asks for the alert every 10 s; this only reads it.
                alert = _telemetry.get("alert")
                if alert and alert.get("id") != last_alert_id:
                    last_alert_id = alert["id"]
                    try:
                        tray.notify(alert.get("message", "Admin alert"), "GamezNET")
                    except Exception:
                        pass
                elif not alert:
                    last_alert_id = None
            except Exception:
                pass
    threading.Thread(target=alert_watcher, daemon=True).start()

    # Notify when a session is scheduled
    def session_watcher():
        import urllib.request as _ur
        last_id = None
        while True:
            time.sleep(5)
            if not _connected:
                continue
            try:
                # The telemetry loop already asks for the session every 30 s; this only reads it.
                session = _telemetry.get("session")
                if session and session.get("id") != last_id:
                    last_id = session["id"]
                    t = session.get("scheduled_time", "")
                    try:
                        import datetime as _dt, re as _re
                        t_clean = _re.sub(r'\.\d+', '', t.replace("Z", "+00:00"))
                        dt = _dt.datetime.fromisoformat(t_clean)
                        dt = dt.astimezone()  # convert UTC → local
                        time_str = dt.strftime("%b %d at %I:%M %p")
                    except Exception:
                        time_str = t
                    try:
                        tray.notify(f"{session.get('host','Someone')} scheduled {session.get('game','')} · {time_str}", "GamezNET Session")
                    except Exception:
                        pass
                elif not session:
                    last_id = None
            except Exception:
                pass
    threading.Thread(target=session_watcher, daemon=True).start()

    tray.run()

if __name__ == "__main__":
    # Tell Windows this is a distinct app, not just "Python", so notifications are branded correctly
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("GamezNET")
    except Exception:
        pass

    _instance_mutex = ensure_single_instance()   # ← single-instance guard (must be first)
    ensure_admin()
    hide_console()
    ensure_hosts_entry()                          # ← repair hosts entry if missing

    # Restore persisted status from config
    try:
        with open(CONFIG_FILE) as f:
            _player_status = json.load(f).get("status", "")
    except Exception:
        pass

    # Startup WireGuard cleanup: the tunnel is a Windows service (AUTO_START) and
    # comes back up on every boot independently of this app — before this code
    # even runs. A running service is NOT proof the tunnel actually works: the
    # peer may have no live handshake (UDM rejected/removed it while the PC was
    # off, or the session went stale across the reboot), in which case the
    # interface sits "Up" in Windows while passing no real traffic. Only adopt
    # the tunnel as connected if the handshake is actually live; otherwise tear
    # it down the same way api_disconnect does, so the app starts clean instead
    # of silently timing out against a dead tunnel until the user manually
    # connects/disconnects.
    try:
        CREATE_NO_WINDOW = 0x08000000
        wg_show = wg_cli()
        if wg_show:
            result = subprocess.run([wg_show, "show", TUNNEL_NAME], capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=3)
            if result.returncode == 0 and result.stdout.strip():
                if os.path.exists(CONFIG_FILE) and tunnel_handshake_is_live() and backend_reachable():
                    try:
                        with open(CONFIG_FILE, "r") as f:
                            _cfg = json.load(f)
                        import urllib.request as _ur
                        _hb = json.dumps({"version": VERSION}).encode()
                        _req = _ur.Request(f"{VPN_BACKEND_URL}/api/heartbeat", data=_hb, headers={"Content-Type": "application/json", "User-Agent": "GamezNET", "X-Token": _cfg.get("token", "")}, method="POST")
                        _ur.urlopen(_req, timeout=5)
                        log.info("Startup pre-connect heartbeat sent (tunnel was already running with a live handshake)")
                    except Exception as _e:
                        log.warning("Startup heartbeat failed: %s", _e)
                    _connected = True
                else:
                    if not os.path.exists(CONFIG_FILE):
                        reason = "no config found"
                    elif not tunnel_handshake_is_live():
                        reason = "no live handshake (stale/dead peer)"
                    else:
                        reason = "handshake live but backend unreachable (dead route past the tunnel peer)"
                    wg_uninstall = wg_exe()
                    if wg_uninstall:
                        subprocess.run([wg_uninstall, "/uninstalltunnelservice", TUNNEL_NAME], capture_output=True, creationflags=CREATE_NO_WINDOW)
                    log.info("Stale tunnel uninstalled on startup (%s)", reason)
                    # Flush DNS after uninstalling stale/orphaned tunnel
                    try:
                        subprocess.run(["ipconfig", "/flushdns"], capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=5)
                        log.debug("DNS cache flushed after stale tunnel cleanup")
                    except Exception as _flush_err:
                        log.debug("DNS flush failed: %s", _flush_err)
                    # The Windows-auto-started tunnel service can come up dead (no
                    # handshake ever) when it races network adapter init at boot —
                    # a plain teardown leaves the user disconnected until they
                    # manually hit reconnect. Recreate it the same way a manual
                    # reconnect does, now that the app itself (and networking) is
                    # fully up, so the user never has to intervene by hand.
                    if os.path.exists(CONFIG_FILE):
                        try:
                            log.info("Recreating tunnel from startup (dead boot-time tunnel)")
                            with app.test_request_context():
                                api_connect()
                        except Exception as _reconnect_err:
                            log.warning("Startup tunnel recreation failed: %s", _reconnect_err)
    except Exception:
        pass

    # Auto-migrate: if running as python and exe not installed, silently install it
    if not getattr(sys, "frozen", False):
        def _auto_migrate():
            exe_path = os.path.join(os.environ.get("LOCALAPPDATA", ""), "GamezNET", "GamezNET.exe")
            if os.path.exists(exe_path):
                return
            time.sleep(8)
            log.info("Running as python without native install — auto-migrating to exe")
            try:
                import urllib.request, ssl, certifi, tempfile
                ctx = ssl.create_default_context(cafile=certifi.where())
                tmp = os.path.join(tempfile.gettempdir(), "GamezNET-Setup.exe")
                req = urllib.request.Request(INSTALLER_URL, headers={"User-Agent": "GamezNET"})
                with urllib.request.urlopen(req, timeout=60, context=ctx) as resp:
                    with open(tmp, "wb") as f:
                        f.write(resp.read())
                subprocess.run([tmp, "/VERYSILENT", "/NORESTART"],
                               creationflags=subprocess.CREATE_NO_WINDOW)
                os._exit(0)
            except Exception as e:
                log.error("Auto-migration failed: %s", e)
        threading.Thread(target=_auto_migrate, daemon=True).start()

    # Start Telemetry Thread
    threading.Thread(target=update_telemetry, daemon=True).start()

    threading.Thread(target=_ensure_player_token, daemon=True).start()

    # Start Heartbeat Thread
    threading.Thread(target=heartbeat_loop, daemon=True).start()

    # Keep the addon installed and current (opt-out: remove it in the addon panel)
    threading.Thread(target=_auto_install_wow_addon, daemon=True).start()

    # Watch WoW SavedVariables for GamezNET addon exports
    # Game reporters: VPN only. Off it they keep reading and queue (see outbox.py).
    wow_addon.start_watcher(_vpn_backend_url, _player_token, log, _wow_path_override)
    threading.Thread(target=_addon_version_reporter, daemon=True).start()
    threading.Thread(target=_addon_auto_updater, daemon=True).start()
    threading.Thread(target=_ga_auto_updater, daemon=True).start()

    # Live combat log tail. Opt-in: WoW only writes the file after /combatlog,
    # and the watcher no-ops when disabled or when no log exists.
    wow_combatlog.start_watcher(
        _vpn_backend_url,
        _player_token,
        log,
        _wow_path_override,
        is_enabled=_combatlog_enabled,
    )

    # Path of Exile 2 presence from Client.txt (no-op when POE2 is not installed)
    poe2_log.start_watcher(_vpn_backend_url, _player_token, log)
    # League of Legends presence from the local League client (no-op when it isn't running)
    lol_client.start_watcher(_vpn_backend_url, _player_token, log)

    # Start Flask in background thread
    # Use waitress instead of Flask dev server for better frozen app stability
    try:
        from waitress import serve
        flask_thread = threading.Thread(
            target=lambda: serve(app, host="127.0.0.1", port=PORT, _quiet=True, threads=16),
            daemon=True
        )
    except ImportError:
        # Fallback to Flask dev server if waitress unavailable
        log.warning("waitress not available, using Flask development server")
        flask_thread = threading.Thread(
            target=lambda: app.run(host="127.0.0.1", port=PORT, debug=False, use_reloader=False),
            daemon=True
        )
    flask_thread.start()

    # Open browser after Flask is up (skip on silent update — existing tab reloads itself)
    if "--no-browser" not in sys.argv:
        threading.Thread(target=open_browser, daemon=True).start()

    # After an update, say so with a tray toast (silent updates stay in the tray
    # and open no tab, so this is how the user finds out).
    def _announce_update():
        try:
            with open(CONFIG_FILE) as f:
                cfg = json.load(f)
        except Exception:
            cfg = {}
        prev = cfg.get("last_run_version")
        if prev == VERSION:
            return
        cfg["last_run_version"] = VERSION
        try:
            _write_config(cfg)
        except Exception:
            pass
        if not prev:
            return   # first run of this feature: nothing to announce
        for _ in range(30):   # the tray icon appears shortly after startup
            _icon = icon_holder.get("icon")
            if _icon:
                try: _icon.notify(f"Updated to v{VERSION}", "GamezNET")
                except Exception: pass
                return
            time.sleep(1)
    threading.Thread(target=_announce_update, daemon=True).start()

    # Run tray icon on main thread (blocks until Exit clicked)
    run_tray(flask_thread)