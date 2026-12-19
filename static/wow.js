import { h } from './vendor/preact.mjs';
import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from './vendor/hooks.mjs';
import htm from './vendor/htm.mjs';
const html = htm.bind(h);

// Host configuration. Mobile/CF-Pages are served from a different origin than
// the backend, so they need the absolute URL. The desktop client proxies /api/
// through its local Flask server (which picks VPN-direct vs public per
// connection state), so it MUST use a relative base and MUST supply its own
// token - it stores it under a different localStorage key than mobile does.
const HOST = (typeof window !== 'undefined' && window.GZN_WOW_HOST) || {};

const API = HOST.apiBase != null ? HOST.apiBase : 'https://gameznet.looknet.ca';
const RIO = 'https://raider.io/api/v1';

// Blizzard's official class colours, keyed the way the addon sends them
// (uppercase, no spaces). Used for names, card edges and spec accents so a
// character reads as itself at a glance instead of as a row of gold text.
const CLASS_COLOR = {
  DEATHKNIGHT: '#C41E3A', DEMONHUNTER: '#A330C9', DRUID:   '#FF7C0A',
  EVOKER:      '#33937F', HUNTER:      '#AAD372', MAGE:    '#3FC7EB',
  MONK:        '#00FF98', PALADIN:     '#F48CBA', PRIEST:  '#FFFFFF',
  ROGUE:       '#FFF468', SHAMAN:      '#0070DD', WARLOCK: '#8788EE',
  WARRIOR:     '#C69B6D',
};

// WoW's real quality colors - was previously only defined inline inside the
// gear paper-doll component; hoisted to module scope 2026-09-11 for the AH
// tab's gear rows/detail view to share the same values rather than
// duplicating the literal a second time.
const WOW_QUALITY_COLOR = { POOR: '#9d9d9d', COMMON: '#ffffff', UNCOMMON: '#1eff00', RARE: '#0070dd', EPIC: '#a335ee', LEGENDARY: '#ff8000', ARTIFACT: '#e6cc80', HEIRLOOM: '#00ccff' };

// AH Browse category icons (2026-09-11 explicit ask, then "can we not use
// wow icons" -> real Blizzard art, not emoji). No generic "category icon"
// endpoint exists in Blizzard's API (checked live/researched - the actual
// in-game AH buttons use Blizzard's internal client texture atlas, which
// isn't exposed through the public Game Data API), so this uses the real
// icon of one well-known, permanent representative item per category
// instead - same pattern the in-game AH's own category buttons follow
// conceptually, just sourced via the public /data/wow/media/item/{id}
// endpoint already used everywhere else in this file. Every id below was
// verified live 2026-09-11 to actually belong to the category it
// represents (Blizzard's own item_class.name matched exactly, not
// assumed) - covers every category confirmed live in this server's real
// category list, scoped to top-level only per explicit direction (no
// subcategory icons for now - Cloth/Leather/Axe/Sword/etc still show plain
// text). Icon URLs are Blizzard's permanent render CDN - same "resolve
// once, cache forever" reasoning wow_item_icons/wow_recipe_icons already
// document elsewhere, hardcoded here since there are only 16 of them and
// an item's icon never changes.
const WOW_AH_CATEGORY_ICON = {
  Armor: 'https://render.worldofwarcraft.com/us/icons/56/135009.jpg', // Recruit's Shirt
  Weapon: 'https://render.worldofwarcraft.com/us/icons/56/135274.jpg', // Worn Shortsword
  'Battle Pets': 'https://render.worldofwarcraft.com/us/icons/56/132599.jpg', // Pet Cage
  Consumable: 'https://render.worldofwarcraft.com/us/icons/56/134829.jpg', // Minor Healing Potion
  Container: 'https://render.worldofwarcraft.com/us/icons/56/133634.jpg', // Small Brown Pouch
  Gem: 'https://render.worldofwarcraft.com/us/icons/56/132886.jpg', // Void Sphere
  Glyph: 'https://render.worldofwarcraft.com/us/icons/56/254301.jpg', // Glyph of the Luminous Charger
  Housing: 'https://render.worldofwarcraft.com/us/icons/56/7422327.jpg', // Shadowforge Sconce
  'Item Enhancement': 'https://render.worldofwarcraft.com/us/icons/56/133611.jpg', // Light Armor Kit
  Key: 'https://render.worldofwarcraft.com/us/icons/56/134889.jpg', // Ethereum Prison Key
  Miscellaneous: 'https://render.worldofwarcraft.com/us/icons/56/134414.jpg', // Hearthstone
  Profession: 'https://render.worldofwarcraft.com/us/icons/56/4374706.jpg', // Draconium Blacksmith's Toolbox
  Quest: 'https://render.worldofwarcraft.com/us/icons/56/134332.jpg', // Green Hills of Stranglethorn - Page 1
  Reagent: 'https://render.worldofwarcraft.com/us/icons/56/132841.jpg', // Weak Anima Mote
  Recipe: 'https://render.worldofwarcraft.com/us/icons/56/133739.jpg', // Book of Glyph Mastery
  Tradeskill: 'https://render.worldofwarcraft.com/us/icons/56/134341.jpg', // Goretusk Liver
};

// Zamimg class icons. All 13 classes follow classicon_<class> exactly - verified
// against the CDN - so this derives the name instead of hand-mapping it, and a
// new class would work without a code change.
// Shared identity strip. PVE/PVP/World render stats for the selected character
// but never name it - the char bar was the only cue, so once you scrolled the
// page was "a level 80 something". This puts the character back on its own data.
// Slot layout for the paper doll. Left column, right column, then the weapon
// row underneath - the arrangement every armory site uses, so it reads without
// a legend.
const DOLL_LEFT  = ['HEAD','NECK','SHOULDER','BACK','CHEST','WRIST'];
const DOLL_RIGHT = ['HANDS','WAIST','LEGS','FEET','FINGER_1','FINGER_2'];
const DOLL_BOTTOM = ['MAIN_HAND','OFF_HAND','TRINKET_1','TRINKET_2'];

const DOLL_NAMES = {
  HEAD:'Head', NECK:'Neck', SHOULDER:'Shoulders', BACK:'Cloak', CHEST:'Chest',
  WRIST:'Bracers', HANDS:'Gloves', WAIST:'Belt', LEGS:'Legs', FEET:'Boots',
  FINGER_1:'Ring 1', FINGER_2:'Ring 2', TRINKET_1:'Trinket 1',
  TRINKET_2:'Trinket 2', MAIN_HAND:'Weapon', OFF_HAND:'Off Hand',
};
// Shoulders, Bracers, Gloves, Legs, Boots are plural: "Boots have no enchant".
const dollHas = slot => /s$/.test(DOLL_NAMES[slot] || '') ? 'have' : 'has';

// One gear slot. The <a data-wowhead> is what gives us a real item icon and the
// hover tooltip - Wowhead's power.js rewrites it, so no extra API calls per item.
// One gear slot. The icon anchor is deliberately empty and marked
// data-wh-icon-size: Wowhead's power.js is configured with renameLinks and
// iconizeLinks on the desktop host, so any text inside an <a data-wowhead>
// gets replaced by the item name AND an icon - which collided with the name
// this component renders itself. Keeping the anchor childless lets the tooltip
// work while we control the layout.
// Enchantable slots as of Midnight (12.0) - confirmed live 2026-09-11 against
// a real /api/wow/profile equipment payload plus Wowhead/wow-professions
// guides. Midnight added Helm/Shoulder and removed Cloak/Bracer versus the
// prior expansion, so this list is expansion-specific and will drift again -
// Legs is deliberately excluded even though "leg enhancements" still exist,
// because those are a separate Tailoring/Leatherworking mechanic (Spellthreads/
// Armor Kits) whose payload shape wasn't verified against a real item.
const ENCHANTABLE_SLOTS = new Set(['HEAD', 'SHOULDER', 'CHEST', 'FINGER_1', 'FINGER_2', 'FEET', 'MAIN_HAND', 'OFF_HAND']);

function DollSlot({ slot, item, side }) {
  const ilvl = item?.level?.value;
  const col = item ? qColor(item.quality?.type) : 'var(--wow-border2)';
  const dur = item?.durability?.value;
  // Both fields are simply absent when empty (confirmed live against a real
  // equipment payload) - no need to inspect their inner shape, just presence.
  const missingEnchant = item && ENCHANTABLE_SLOTS.has(slot) && !(item.enchantments && item.enchantments.length);
  const emptySockets = item?.sockets ? item.sockets.filter(s => !s.item).length : 0;
  if (!item) {
    return html`
      <div class="doll-slot empty ${side}">
        <span class="doll-icon empty"></span>
        <span class="doll-slot-name">${DOLL_NAMES[slot]}</span>
      </div>`;
  }
  return html`
    <div class="doll-slot ${side}">
      <span class="doll-icon" style="border-color:${col};">
        ${item.iconUrl ? html`<img src=${item.iconUrl} alt="" loading="lazy"
             onError=${e => { e.target.style.display = 'none'; }} />` : ''}
      </span>
      <span class="doll-body">
        <span class="doll-slot-name">${DOLL_NAMES[slot]}</span>
        <a class="doll-item" style="color:${col};"
           href=${`https://www.wowhead.com/item=${item.item.id}`}
           data-wowhead=${wowItemAttr(item, ilvl)}
           data-wh-icon-size="0" target="_blank" rel="noopener">${item.name}</a>
      </span>
      <span class="doll-nums">
        <i class="doll-warn ${missingEnchant ? 'on' : ''}"
           title=${missingEnchant ? `${DOLL_NAMES[slot]} ${dollHas(slot)} no enchant` : ''}
           aria-label=${missingEnchant ? 'missing enchant' : ''}>${missingEnchant ? '✨' : ''}</i>
        <i class="doll-warn ${emptySockets > 0 ? 'on' : ''}"
           title=${emptySockets > 0 ? `${DOLL_NAMES[slot]} ${dollHas(slot)} ${emptySockets} empty socket${emptySockets === 1 ? '' : 's'}` : ''}
           aria-label=${emptySockets > 0 ? `${emptySockets} empty sockets` : ''}>${emptySockets > 0 ? '💎' : ''}</i>
        <i class="doll-dur ${dur != null && dur <= 60 ? 'on' : ''}"
           style=${dur != null && dur <= 60 ? `color:${durColor(dur)};` : ''}
           title=${dur != null && dur <= 60 ? `${DOLL_NAMES[slot]} at ${dur}% durability — needs repair` : ''}
           aria-label=${dur != null && dur <= 60 ? `${dur}% durability` : ''}>${dur != null && dur <= 60 ? '⚒' : ''}</i>
        <b class="doll-ilvl">${ilvl || '—'}</b>
      </span>
    </div>
  `;
}

// Shared gear frame for PVE and PVP. The supporting content differs per tab and
// is passed in as children, so the two pages stay one layout with two bodies.
function WowGearFrame({ character, bnet, children }) {
  const equipped = bnet?.equipment?.equipped_items || [];
  const slotMap = {};
  equipped.forEach(i => { if (i.slot?.type) slotMap[i.slot.type] = i; });

  const ilvl = bnet?.profile?.equipped_item_level
            || bnet?.equipment?.character?.equipped_item_level;
  const render = (bnet?.media?.assets || []).find(a => a.key === 'main-raw')?.value;
  const col = classColor(character?.class);

  if (!equipped.length) {
    return html`
      <div class="doll-wrap">
        <div class="doll loading">
          <div class="doll-col">${DOLL_LEFT.map(k => html`<${DollSlot} slot=${k} side="l" />`)}</div>
          <div class="doll-mid">
            <div class="doll-ilvl-wrap">
              <div class="doll-ilvl-big" style="color:${col};">—</div>
              <div class="doll-ilvl-lbl">equipped ilvl</div>
            </div>
          </div>
          <div class="doll-col">${DOLL_RIGHT.map(k => html`<${DollSlot} slot=${k} side="r" />`)}</div>
        </div>
        <div class="doll-bottom">
          ${DOLL_BOTTOM.map(k => html`<${DollSlot} slot=${k} side="b" />`)}
        </div>
        <div class="doll-hint">Equipment comes from the Blizzard API and may take a moment on first open.</div>
        ${children}
      </div>`;
  }

  return html`
    <div class="doll-wrap">
      <div class="doll" style="--cc:${col};">
        <div class="doll-col">${DOLL_LEFT.map(s => html`<${DollSlot} slot=${s} item=${slotMap[s]} side="l" />`)}</div>
        <div class="doll-mid ${render ? 'has-render' : ''}" style="--cc:${col};">
          <div class="doll-bg" aria-hidden="true"></div>
          ${classIcon(character?.class) ? html`<img class="doll-emblem" src=${classIcon(character?.class)} alt=""
               aria-hidden="true" onError=${e => { e.target.style.display = 'none'; }} />` : ''}
          ${render ? html`<img class="doll-render" src=${render} alt="" loading="lazy"
                              onError=${e => { e.target.closest('.doll-mid')?.classList.remove('has-render'); e.target.style.display = 'none'; }} />` : ''}
          <div class="doll-ilvl-wrap">
            <div class="doll-ilvl-big" style="color:${col};">${ilvl ? Math.round(ilvl) : '—'}</div>
            <div class="doll-ilvl-lbl">equipped ilvl</div>
          </div>
        </div>
        <div class="doll-col">${DOLL_RIGHT.map(s => html`<${DollSlot} slot=${s} item=${slotMap[s]} side="r" />`)}</div>
      </div>
      <div class="doll-bottom">
        ${DOLL_BOTTOM.map(s => html`<${DollSlot} slot=${s} item=${slotMap[s]} side="b" />`)}
      </div>
      ${children}
    </div>
  `;
}

// World is about progression, not gear, so it gets a one-line gear summary
// rather than the full doll - enough to keep the three tabs a family.
function WowGearStrip({ character, bnet }) {
  const equipped = bnet?.equipment?.equipped_items || [];
  if (!equipped.length) return null;
  const ilvl = bnet?.profile?.equipped_item_level
            || bnet?.equipment?.character?.equipped_item_level;
  const worst = equipped.reduce((w, i) => {
    const v = i.durability?.value;
    return (v != null && (w == null || v < w)) ? v : w;
  }, null);
  return html`
    <div class="gear-strip" style="--cc:${classColor(character?.class)};">
      <span class="gear-strip-lbl">item level</span>
      <span class="gear-strip-ilvl">${ilvl ? Math.round(ilvl) : '—'}</span>
      ${worst != null ? html`
        <span class="gear-strip-sep">·</span>
        <span class="gear-strip-lbl">durability</span>
        <span class="gear-strip-dur" style="color:${durColor(worst)};">${worst}%</span>` : ''}
    </div>
  `;
}

// Display labels shared by every character row. Forever characters have a
// surname where retail has a realm (stored in the realm slot, lowercase), and
// Forever's spec lookup can return the class name, so these keep the name,
// class and realm from being shown twice or as raw tokens ("Mage MAGE ky").
function wowSurname(c) {
  if (!c || c.flavor !== 'forever' || !c.realm || c.realm === 'nosurname') return '';
  return String(c.realm).split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
function wowFullName(c) {
  const n = c?.display_name || c?.name || '';
  const sur = wowSurname(c);
  return sur ? `${n} ${sur}` : n;
}
const WOW_CLASS_NAMES = { DEATHKNIGHT: 'Death Knight', DEMONHUNTER: 'Demon Hunter' };
function wowClassLine(c) {
  const raw = String(c?.class || '');
  const cls = WOW_CLASS_NAMES[raw.toUpperCase().replace(/\s/g, '')]
    || raw.toLowerCase().replace(/(^|\s)\w/g, m => m.toUpperCase());
  const spec = c?.spec && c.spec.toLowerCase() !== cls.toLowerCase() ? c.spec : '';
  return [spec, cls].filter(Boolean).join(' ');
}
function wowRealmLabel(c) {
  return c?.flavor === 'forever' ? '' : (c?.realm || '');
}

function WowCharIdent({ character }) {
  if (!character) return null;
  const col = classColor(character.class);
  const icon = classIcon(character.class);
  return html`
    <div class="char-ident" style="--cc:${col};">
      ${icon ? html`<img class="char-ident-icon" src=${icon} alt="" loading="lazy"
                        onError=${e => { e.target.style.visibility = 'hidden'; }} />` : ''}
      <span class="char-ident-name" style="color:${col};">${wowFullName(character)}</span>
      <span class="char-ident-meta">${wowClassLine(character)}</span>
      ${wowRealmLabel(character) ? html`<span class="char-ident-realm">${wowRealmLabel(character)}</span>` : ''}
      ${character.level ? html`<span class="char-ident-lvl">lv ${character.level}</span>` : ''}
    </div>
  `;
}

// Icons by Blizzard file data ID come straight from Blizzard's render CDN
// (the addon stores file IDs, not names). Named icons still go to Wowhead's
// mirror, which only understands names.
function blizzIcon(icon, size = 'medium') {
  if (icon == null || icon === '') return null;
  if (/^\d+$/.test(String(icon))) return `https://render.worldofwarcraft.com/us/icons/56/${icon}.jpg`;
  return `https://wow.zamimg.com/images/wow/icons/${size}/${String(icon).toLowerCase()}.jpg`;
}

// Class crests from Blizzard's CDN (classicon file IDs; Forever's own class
// media returns the same IDs, e.g. mage 626001).
const CLASS_ICON_IDS = {
  warrior: 626008, paladin: 626003, hunter: 626000, rogue: 626005, priest: 626004,
  deathknight: 135771, shaman: 626006, mage: 626001, warlock: 626007, monk: 626002,
  druid: 625999, demonhunter: 1260827, evoker: 4574311,
};
function classIcon(cls) {
  const k = String(cls || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!k) return null;
  return CLASS_ICON_IDS[k] ? blizzIcon(CLASS_ICON_IDS[k]) : `https://wow.zamimg.com/images/wow/icons/medium/classicon_${k}.jpg`;
}

// specId -> class name, confirmed live 2026-09-11 against warcraft.wiki.gg
// (Havoc 577 cross-checked against a real captured combatant's Spec ID in
// this session). Combat log COMBATANT_INFO only reports specId, never a
// class string, so this is the only way to get a class color/icon for the
// Pulls meter rows - initial/starter spec ids (145x-1480) are omitted since
// a raiding combatant is never on one.
const SPEC_TO_CLASS = {
  250: 'Death Knight', 251: 'Death Knight', 252: 'Death Knight',
  577: 'Demon Hunter', 581: 'Demon Hunter',
  102: 'Druid', 103: 'Druid', 104: 'Druid', 105: 'Druid',
  1467: 'Evoker', 1468: 'Evoker', 1473: 'Evoker',
  253: 'Hunter', 254: 'Hunter', 255: 'Hunter',
  62: 'Mage', 63: 'Mage', 64: 'Mage',
  268: 'Monk', 269: 'Monk', 270: 'Monk',
  65: 'Paladin', 66: 'Paladin', 70: 'Paladin',
  256: 'Priest', 257: 'Priest', 258: 'Priest',
  259: 'Rogue', 260: 'Rogue', 261: 'Rogue',
  262: 'Shaman', 263: 'Shaman', 264: 'Shaman',
  265: 'Warlock', 266: 'Warlock', 267: 'Warlock',
  71: 'Warrior', 72: 'Warrior', 73: 'Warrior',
};

function classColor(cls) {
  if (!cls) return 'var(--wow-gold)';
  return CLASS_COLOR[String(cls).toUpperCase().replace(/[^A-Z]/g, '')] || 'var(--wow-gold)';
}

// Status ramps: a value is only useful if you can see at a glance whether it
// needs you. Returns a colour, not a label, so callers stay terse.
function ilvlColor(v) {
  if (v == null) return 'var(--wow-muted)';
  if (v >= 200) return 'var(--wow-green)';
  if (v >= 130) return 'var(--wow-gold)';
  return 'var(--wow-muted)';
}
function bagColor(freePct) {
  if (freePct == null) return 'var(--wow-muted)';
  if (freePct <= 10) return 'var(--wow-red)';
  if (freePct <= 25) return 'var(--wow-warn)';
  return 'var(--wow-green)';
}

// Absolute public origin, for things that cannot be relative: OAuth popups and
// EventSource. Desktop's API base is relative, so fall back to the public URL.
//
// MUST stay gameznet.looknet.ca, not api-gamez.looknet.ca, even though
// gameznet.looknet.ca is a CF Pages custom domain that would otherwise serve
// the landing page for /auth/battlenet (confirmed live 2026-09-12) - the
// Battle.net OAuth app's registered redirect URI is
// https://gameznet.looknet.ca/auth/battlenet/callback. Sending the OAuth
// flow through api-gamez.looknet.ca instead would build a different
// redirect_uri and Blizzard would reject it outright (redirect_uri_mismatch)
// rather than silently failing. The actual fix for the landing-page problem
// is cf-pages/_worker.js proxying /auth/* the same way it already proxies
// /api/* - both requests still present as gameznet.looknet.ca to
// server.js/Blizzard, just no longer served by Pages' static assets.
const PUBLIC_ORIGIN = HOST.publicOrigin || (API || 'https://gameznet.looknet.ca');

// Static assets live at the root on CF Pages but under /static on desktop.
const ASSETS = HOST.assetBase != null ? HOST.assetBase : '';

function authPair() {
  if (HOST.getAuth) return HOST.getAuth() || {};
  return {
    token:   localStorage.getItem('gzn_token'),
    session: localStorage.getItem('gzn_session')
  };
}

function req(path, opts = {}) {
  const { token, session } = authPair();
  return fetch(API + path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token   ? { 'X-Token':   token   } : {}),
      ...(session ? { 'X-Session': session } : {}),
      ...(opts.headers || {})
    }
  });
}

function charAvatar(c, charCacheRef) {
  if (c && c.thumbnail) return c.thumbnail;
  if (c && charCacheRef) {
    const ck = `${c.region}-${c.realm}-${c.name}`;
    if (charCacheRef.current[ck]?.thumbnail_url) return charCacheRef.current[ck].thumbnail_url;
  }
  return 'https://render.worldofwarcraft.com/us/icons/56/inv_misc_questionmark.jpg';
}

// ── CSS injection (runs once on first WowTab mount) ──────────────────────────
function injectWowAssets() {
  if (document.getElementById('wow-styles')) return;

  // Inject Google Fonts
  const fonts = document.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=Rajdhani:wght@400;500;600;700&family=Share+Tech+Mono&family=Exo+2:wght@300;400;600&display=swap';
  document.head.appendChild(fonts);

  // Wowhead: only inject what the host page has not already provided. The
  // desktop client sets its own richer whTooltips (iconizeLinks/renameLinks on,
  // which mobile turns off for small screens) and loads power.js in its <head>.
  // Re-injecting would redeclare whTooltips and silently downgrade desktop.
  if (typeof window.whTooltips === 'undefined') {
    const whCfg = document.createElement('script');
    whCfg.text = 'var whTooltips = {colorLinks:true, iconizeLinks:false, renameLinks:false};';
    document.head.appendChild(whCfg);
  }

  if (!document.getElementById('wowhead-widget') &&
      !document.querySelector('script[src*="wow.zamimg.com/widgets/power.js"]')) {
    const whScript = document.createElement('script');
    whScript.id = 'wowhead-widget';
    whScript.src = 'https://wow.zamimg.com/widgets/power.js';
    document.head.appendChild(whScript);
  }

  // Inject Scoped CSS
  const style = document.createElement('style');
  style.id = 'wow-styles';
  style.textContent = `
    .wow-wrap {
      --wow-bg: #07090f;
      --wow-surface: #0f1623;
      --wow-surface2:   #1a1e2a;
      --wow-border: #162030;
      --wow-border2: #1e3048;
      --wow-accent: #f0b429;
      --wow-frost:      #00c8ff;
      --wow-accent-dim: rgba(240,180,41,0.14);
      --wow-gold:       #f0b429;
      --wow-gold-dim:   rgba(240,180,41,0.15);
      --wow-green:      #22c55e;
      --wow-green-dim:  rgba(34,197,94,0.12);
      --wow-red:        #ef4444;
      --wow-red-dim:    rgba(239,68,68,0.12);
      --wow-purple:     #a855f7;
      --wow-text: #c0d4e8;
      --wow-muted:      #64748b;
      --wow-dim:        #94a3b8;
      --wow-radius:     6px;
      --wow-mono:       'Share Tech Mono', monospace;
      --wow-sans:       'Exo 2', sans-serif;
      --wow-display:    'Rajdhani', sans-serif;
      background:       var(--wow-bg);
      color:            var(--wow-text);
      font-family:      var(--wow-sans);
      min-height:       100%;
      font-size: 13px;
    }
    /* Every tab must stay visible and clickable - never silently pushed off
       the right edge (confirmed live 2026-09-11: a 12th tab pushed the
       host-appended Addon tab past the viewport with no visible scroll
       affordance, on a plain overflow-x:auto strip). Three hard tiers by
       viewport width, each showing exactly one of tab-label/tab-label-short/
       icon-only - NOT flex-shrink + text-overflow:ellipsis, which was tried
       first and landed every tab in an unreadable 3-letter zone
       ("OVERVI...", "GRO...") at nearly every width in between the full and
       icon-only tiers (confirmed live via screenshot). tab-label-short is a
       hand-picked abbreviation per tab (see the 'short' field on 'tabs'
       below), not a CSS truncation, so it reads correctly at every width
       that tier applies to. Below ~600px even icon-only tabs can't all fit
       at a usable tap size, so that's the point horizontal scroll takes
       over instead of shrinking further. */
    .wow-wrap .wow-nav-tabs {
      background: var(--wow-surface);
      border-bottom: 1px solid var(--wow-border);
      display: flex;
      align-items: center;
      padding: 0 20px;
      position: sticky;
      top: 82px;
      z-index: 185;
      min-height: 40px;
    }
    .wow-wrap .wow-nav-tab {
      font-family: var(--wow-display);
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 1.5px;
      text-transform: uppercase;
      padding: 12px 18px;
      color: var(--wow-muted);
      cursor: pointer;
      border-bottom: 3px solid transparent;
      transition: all 0.15s;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      user-select: none;
      white-space: nowrap;
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
    }
    /* Tier 1 (default, wide): full label. */
    .wow-wrap .wow-nav-tab .tab-label-short { display: none; }
    .wow-wrap .wow-sub-tabs { background: linear-gradient(rgba(0,0,0,.25), rgba(0,0,0,.25)), var(--wow-surface); border-top: 1px solid var(--wow-border); z-index: 184; }
    .wow-wrap .wow-sub-tabs .wow-nav-tab { padding-top: 9px; padding-bottom: 9px; font-size: 11px; }
    /* Tier 2 (mid width): swap to the fixed short abbreviation - no
       ellipsis, no free shrinking. */
    @media (max-width: 1150px) and (min-width: 821px) {
      .wow-wrap .wow-nav-tab { padding: 12px 10px; }
      .wow-wrap .wow-nav-tab .tab-label { display: none; }
      .wow-wrap .wow-nav-tab .tab-label-short { display: inline; }
    }
    /* Tier 3 (narrow desktop): icon only. Native title tooltip (set on the
       tab itself) keeps it discoverable. */
    @media (max-width: 820px) and (min-width: 601px) {
      .wow-wrap .wow-nav-tab { padding: 12px 10px; }
      .wow-wrap .wow-nav-tab .tab-label,
      .wow-wrap .wow-nav-tab .tab-label-short { display: none; }
    }
    /* Tier 4 (mobile): even icon-only can't fit 12 tabs at a tappable size -
       fall back to the horizontal-scroll strip instead of shrinking icons
       past a usable tap target. */
    @media (max-width: 600px) {
      .wow-wrap .wow-nav-tabs {
        overflow-x: auto;
        scrollbar-width: none;
        -webkit-overflow-scrolling: touch;
      }
      .wow-wrap .wow-nav-tabs::-webkit-scrollbar { display: none; }
      .wow-wrap .wow-nav-tab {
        flex: 0 0 auto;
      }
      .wow-wrap .wow-nav-tab .tab-label,
      .wow-wrap .wow-nav-tab .tab-label-short { display: none; }
    }
    .wow-wrap .wow-nav-tab:hover { color: var(--wow-dim); }
    .wow-wrap .wow-nav-tab.active { color: var(--wow-text); border-bottom-color: var(--wow-accent); }
    .wow-wrap .wow-nav-tab.active.tab-world { border-bottom-color: var(--wow-green); color: var(--wow-green); }
    .wow-wrap .wow-nav-tab.active.tab-pve { border-bottom-color: var(--wow-accent); color: var(--wow-accent); }
    .wow-wrap .wow-nav-tab.active.tab-pvp { border-bottom-color: var(--wow-purple); color: var(--wow-purple); }
    .wow-wrap .wow-nav-tab.active.tab-account { border-bottom-color: var(--wow-gold); color: var(--wow-gold); }
    .wow-wrap .tab-icon { font-size: 14px; }
    .wow-wrap .layout-full { padding: 16px 20px; max-width: 1400px; margin: 0 auto; }
    .wow-wrap .wow-card { background: var(--wow-surface); border: 1px solid var(--wow-border); border-radius: var(--wow-radius); overflow: hidden; }
    .wow-wrap .card-header {
      padding: 10px 14px;
      border-bottom: 1px solid var(--wow-border);
      display: flex; align-items: center; justify-content: space-between;
      background: var(--wow-surface2);
    }
    .wow-wrap .card-title {
      font-family: var(--wow-display); font-size: 13px; font-weight: 700;
      letter-spacing: 1.5px; text-transform: uppercase; color: var(--wow-dim);
      display: flex; align-items: center; gap: 8px;
    }
    .wow-wrap .card-title .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--wow-accent); box-shadow: 0 0 6px var(--wow-accent); }
    .wow-wrap .card-title .dot-gold { background: var(--wow-gold); box-shadow: 0 0 6px var(--wow-gold); }
    .wow-wrap .card-body { padding: 14px; }
    .wow-wrap .wow-badge {
      font-family: var(--wow-mono); font-size: 10px; padding: 2px 8px;
      border-radius: 3px; letter-spacing: 1px;
    }
    .wow-wrap .badge-free { background: var(--wow-green-dim); color: var(--wow-green); border: 1px solid rgba(34,197,94,0.3); }
    .wow-wrap .badge-gold { background: var(--wow-gold-dim); color: var(--wow-gold); border: 1px solid rgba(240,180,41,0.3); }
    .wow-wrap .badge-purple { background: rgba(168,85,247,0.12); color: var(--wow-purple); border: 1px solid rgba(168,85,247,0.3); }
    .wow-wrap .badge-dim { background: var(--wow-surface2); color: var(--wow-muted); border: 1px solid var(--wow-border2); }
    .wow-wrap .btn { padding: 7px 14px; border-radius: 4px; border: none; cursor: pointer; font-family: var(--wow-display); font-size: 12px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; transition: all 0.15s; }
    .wow-wrap .btn-accent { background: var(--wow-accent); color: #000; }
    .wow-wrap .btn-accent:hover { background: #33d1ff; }
    .wow-wrap .btn-ghost { background: transparent; border: 1px solid var(--wow-border2); color: var(--wow-muted); }
    .wow-wrap .btn-ghost:hover { border-color: var(--wow-accent); color: var(--wow-accent); }
    .wow-wrap .admin-input {
      width: 100%; background: var(--wow-bg); border: 1px solid var(--wow-border2); border-radius: 4px;
      padding: 7px 10px; color: var(--wow-text); font-family: var(--wow-mono); font-size: 12px;
      outline: none; transition: border-color 0.15s;
    }
    .wow-wrap .admin-input:focus { border-color: var(--wow-accent); }
    .wow-wrap .admin-input::placeholder { color: var(--wow-muted); }
    .wow-wrap .char-list { display: flex; flex-direction: column; gap: 6px; }
    .wow-wrap .char-list-row {
      display: flex; align-items: center; gap: 10px;
      background: var(--wow-surface2); border: 1px solid var(--wow-border2); border-radius: 4px; padding: 8px 12px;
    }
    .wow-wrap .char-list-avatar { width: 32px; height: 32px; border-radius: 3px; object-fit: cover; background: var(--wow-bg); border: 1px solid var(--wow-border2); flex-shrink: 0; }
    .wow-wrap .char-list-name { flex: 1; font-family: var(--wow-display); font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* Two action buttons plus a long character name overflow a narrow phone;
       let the buttons drop to their own line instead of crushing the name. */
    @media (max-width: 420px) {
      .wow-wrap .char-list-row { flex-wrap: wrap; }
      .wow-wrap .char-list-row > button { margin-left: auto; }
      .wow-wrap .char-list-row > button ~ button { margin-left: 0; }
    }
    .wow-wrap .char-list-realm { font-size: 10px; color: var(--wow-muted); }
    .wow-wrap .char-list-del { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-red); cursor: pointer; padding: 2px 6px; border: 1px solid rgba(239,68,68,0.3); border-radius: 3px; }
    .wow-wrap .char-list-del:hover { background: rgba(239,68,68,0.12); }
    .wow-wrap .empty { text-align: center; padding: 24px; color: var(--wow-muted); font-family: var(--wow-mono); font-size: 11px; letter-spacing: 1px; }
    .wow-wrap .info-box { background: var(--wow-bg); border: 1px solid var(--wow-border); border-left: 3px solid var(--wow-accent); border-radius: 4px; padding: 10px 12px; font-size: 11px; color: var(--wow-muted); line-height: 1.7; margin-bottom: 12px; }
    .wow-wrap .info-box strong { color: var(--wow-text); }
    .wow-wrap .info-box.gold { border-left-color: var(--wow-gold); }
    
    .wow-wrap .score-display { text-align: center; padding: 14px 0 6px; }
    .wow-wrap .score-big { font-family: var(--wow-mono); font-size: 52px; font-weight: 700; color: var(--wow-accent); line-height: 1; text-shadow: 0 0 30px rgba(0,200,255,0.3); }
    .wow-wrap .score-lbl { font-size: 10px; color: var(--wow-muted); letter-spacing: 3px; margin-top: 4px; }
    .wow-wrap .score-season { font-size: 11px; color: var(--wow-muted); margin-top: 6px; }
    .wow-wrap .score-roles { display: grid; grid-template-columns: repeat(3,1fr); gap: 6px; margin-top: 14px; }
    .wow-wrap .role-box { background: var(--wow-surface2); border: 1px solid var(--wow-border2); border-radius: 4px; padding: 8px; text-align: center; }
    .wow-wrap .role-val { font-family: var(--wow-mono); font-size: 16px; font-weight: 700; }
    .wow-wrap .role-lbl { font-size: 9px; color: var(--wow-muted); letter-spacing: 1.5px; margin-top: 2px; }
    .wow-wrap .run-list { display: flex; flex-direction: column; gap: 5px; }
    .wow-wrap .run-row { display: flex; align-items: center; gap: 10px; background: var(--wow-surface2); border: 1px solid var(--wow-border); border-radius: 4px; padding: 8px 12px; transition: border-color 0.15s; }
    .wow-wrap .run-row:hover { border-color: var(--wow-border2); }
    .wow-wrap .run-key { font-family: var(--wow-mono); font-size: 14px; font-weight: 700; width: 30px; text-align: center; flex-shrink: 0; }
    .wow-wrap .run-key.high { color: var(--wow-purple); }
    .wow-wrap .run-key.mid  { color: var(--wow-accent); }
    .wow-wrap .run-key.low  { color: var(--wow-dim); }
    .wow-wrap .run-dungeon  { flex: 1; }
    .wow-wrap .run-dname    { font-family: var(--wow-display); font-size: 13px; font-weight: 600; }
    .wow-wrap .run-dshort   { font-size: 10px; color: var(--wow-muted); margin-top: 1px; }
    .wow-wrap .run-time { font-family: var(--wow-mono); font-size: 11px; }
    .wow-wrap .run-time.timed    { color: var(--wow-green); }
    .wow-wrap .run-time.depleted { color: var(--wow-red); }
    .wow-wrap .run-score { font-family: var(--wow-mono); font-size: 12px; color: var(--wow-gold); width: 48px; text-align: right; }
    .wow-wrap .boss-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 130px), 1fr)); gap: 6px; }
    .wow-wrap .boss-pip { background: var(--wow-surface2); border: 1px solid var(--wow-border); border-radius: 4px; padding: 7px 10px; display: flex; align-items: center; gap: 7px; }
    .wow-wrap .boss-pip.killed-n { border-color: rgba(34,197,94,0.35); }
    .wow-wrap .boss-pip.killed-h { border-color: rgba(0,200,255,0.35); }
    .wow-wrap .boss-pip.killed-m { border-color: rgba(168,85,247,0.4); }
    .wow-wrap .boss-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    .wow-wrap .boss-dot.n { background: var(--wow-green); box-shadow: 0 0 4px var(--wow-green); }
    .wow-wrap .boss-dot.h { background: var(--wow-accent); box-shadow: 0 0 4px var(--wow-accent); }
    .wow-wrap .boss-dot.m { background: var(--wow-purple); box-shadow: 0 0 4px var(--wow-purple); }
    .wow-wrap .boss-dot.x { background: var(--wow-border2); }
    .wow-wrap .boss-name { font-family: var(--wow-display); font-size: 11px; font-weight: 600; color: var(--wow-dim); }
    .wow-wrap .raid-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
    .wow-wrap .raid-name   { font-family: var(--wow-display); font-size: 16px; font-weight: 700; }
    .wow-wrap .diff-pill { font-family: var(--wow-mono); font-size: 10px; padding: 3px 8px; border-radius: 3px; letter-spacing: 1px; }
    .wow-wrap .diff-n { background: var(--wow-green-dim); color: var(--wow-green); border: 1px solid rgba(34,197,94,0.4); }
    .wow-wrap .diff-h { background: var(--wow-accent-dim); color: var(--wow-accent); border: 1px solid rgba(0,200,255,0.4); }
    .wow-wrap .diff-m { background: rgba(168,85,247,0.12); color: var(--wow-purple); border: 1px solid rgba(168,85,247,0.4); }
    .wow-wrap .weekly-run { display: flex; align-items: center; gap: 10px; padding: 8px 10px; background: var(--wow-surface2); border: 1px solid var(--wow-border); border-radius: 4px; margin-bottom: 5px; }
    .wow-wrap .wk-key  { font-family: var(--wow-mono); font-size: 16px; font-weight: 700; color: var(--wow-gold); width: 28px; text-align: center; flex-shrink: 0; }
    .wow-wrap .wk-name { flex: 1; font-family: var(--wow-display); font-size: 13px; font-weight: 600; }
    .wow-wrap .wk-time { font-family: var(--wow-mono); font-size: 11px; color: var(--wow-muted); }
    .wow-wrap .pvp-coming { background: var(--wow-surface2); border: 1px solid var(--wow-border); border-radius: var(--wow-radius); padding: 20px; }
    .wow-wrap .pvp-stat-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 1fr)); gap: 10px; margin-bottom: 14px; }
    .wow-wrap .pvp-stat-box { background: var(--wow-bg); border: 1px solid var(--wow-border2); border-radius: 5px; padding: 14px; text-align: center; }
    .wow-wrap .pvp-stat-val { font-family: var(--wow-mono); font-size: 26px; font-weight: 700; color: var(--wow-purple); line-height: 1; }
    .wow-wrap .pvp-stat-lbl { font-size: 9px; color: var(--wow-muted); letter-spacing: 2px; margin-top: 4px; text-transform: uppercase; }
    .wow-wrap .pvp-note { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); text-align: center; letter-spacing: 1px; padding: 12px; border: 1px dashed var(--wow-border2); border-radius: 4px; }
    .wow-wrap .conquest-bar-wrap { background: var(--wow-bg); border: 1px solid var(--wow-border); border-radius: 4px; height: 12px; overflow: hidden; margin: 8px 0 4px; }
    .wow-wrap .conquest-bar-fill { height: 100%; background: linear-gradient(90deg, var(--wow-purple), #7c3aed); border-radius: 4px; transition: width 0.8s ease; }
    .wow-wrap .wow-topbar { display: flex; align-items: center; justify-content: space-between; padding: 12px 20px; background: var(--wow-surface); border-bottom: 1px solid var(--wow-border); position: sticky; top: 0; z-index: 190; min-height: 48px; box-sizing: border-box; }
    .wow-wrap .reset-banner { background: linear-gradient(90deg, transparent 0%, rgba(240,180,41,0.06) 50%, transparent 100%), var(--wow-surface); border-bottom: 1px solid rgba(240,180,41,0.2); padding: 6px 20px; display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px 14px; position: sticky; top: 48px; z-index: 188; min-height: 34px; box-sizing: border-box; }
    .wow-wrap .reset-label   { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); text-transform: uppercase; letter-spacing: 2px; }
    .wow-wrap .reset-time    { font-family: var(--wow-mono); font-size: 15px; color: var(--wow-gold); font-weight: 700; letter-spacing: 3px; }
    .wow-wrap .reset-divider { color: var(--wow-border2); }
    .wow-wrap .wow-token-chip { display: inline-flex; align-items: center; gap: 6px; cursor: help; }
    .wow-wrap .wow-roster-count { display: inline-flex; align-items: center; gap: 6px; }
    .wow-wrap .wow-game-switch { display: inline-flex; border: 1px solid var(--wow-border2); border-radius: 6px; overflow: hidden; }
    .wow-wrap .wow-game-switch button { background: transparent; border: 0; color: var(--wow-muted); font-family: var(--wow-mono); font-size: 11px; letter-spacing: 1px; text-transform: uppercase; padding: 3px 10px 3px 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
    .wow-wrap .wow-game-switch button img { width: 18px; height: 18px; opacity: .55; filter: grayscale(.6); transition: opacity .15s, filter .15s; }
    .wow-wrap .wow-game-switch button.on img, .wow-wrap .wow-game-switch button:hover img { opacity: 1; filter: none; }
    .wow-wrap .wow-game-switch button + button { border-left: 1px solid var(--wow-border2); }
    .wow-wrap .wow-game-switch button.on { background: var(--wow-gold); color: #111; font-weight: 700; }
    .wow-wrap .wow-roster-count svg { width: 13px; height: 13px; opacity: 0.75; flex-shrink: 0; }
    .wow-wrap .wow-token-icon { width: 13px; height: 13px; opacity: 0.9; }
    .wow-wrap .wow-token-label { font-family: var(--wow-mono); font-size: 10px; letter-spacing: 1px; text-transform: uppercase; color: var(--wow-muted); }
    .wow-wrap .wow-token-price { font-family: var(--wow-mono); font-size: 11px; font-weight: 600; color: var(--wow-gold); }
    .wow-wrap .wow-topbar #wow-host-controls { display: flex; align-items: center; gap: 8px; }
    .wow-wrap .level-hero { background: var(--wow-surface2); border: 1px solid var(--wow-border2); border-radius: var(--wow-radius); padding: 20px; display: flex; align-items: center; gap: 20px; }
    .wow-wrap .level-big { font-family: var(--wow-mono); font-size: 64px; font-weight: 700; color: var(--wow-green); line-height: 1; text-shadow: 0 0 30px rgba(34,197,94,0.3); flex-shrink: 0; }
    .wow-wrap .level-info { flex: 1; }
    .wow-wrap .level-label { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); letter-spacing: 3px; text-transform: uppercase; margin-bottom: 8px; }
    .wow-wrap .level-bar-wrap { background: var(--wow-bg); border: 1px solid var(--wow-border); border-radius: 4px; height: 10px; overflow: hidden; margin-bottom: 6px; }
    .wow-wrap .level-bar-fill { height: 100%; background: linear-gradient(90deg, var(--wow-green), #16a34a); border-radius: 4px; transition: width 0.8s ease; }
    .wow-wrap .level-xp { font-family: var(--wow-mono); font-size: 11px; color: var(--wow-muted); }
    .wow-wrap .level-max-note { font-size: 11px; color: var(--wow-muted); margin-top: 4px; }

    @media (max-width: 768px) {
      .wow-wrap .level-hero { flex-direction: column; text-align: center; padding: 16px; gap: 10px; }
      .wow-wrap .wow-nav-tabs { padding: 0 6px; }
      /* Phones cannot fit reset + timer + token on one row, and a wrapped bar
         has no fixed height for the bars below it to stick under. Let the
         header stack scroll away on mobile and keep only the nav pinned. */
      .wow-wrap .wow-topbar { position: static; height: auto; padding: 10px 14px; }
      .wow-wrap .reset-banner { position: static; padding: 7px 12px; gap: 4px 10px; }
      .wow-wrap .reset-time { font-size: 13px; letter-spacing: 1.5px; }
      .wow-wrap .reset-label { letter-spacing: 1px; }
      .wow-wrap .wow-nav-tabs { position: sticky; top: 0; }
      .wow-wrap .char-bar { top: 40px; }
      .wow-wrap .wow-nav-tab { padding: 12px 14px; font-size: 12px; }
      .wow-wrap .wow-layout, .wow-wrap .layout-full { padding: 12px 10px; }
      .wow-wrap .card-header, .wow-wrap .card-body { padding: 10px; }
    }
    .wow-wrap .char-ident { display: flex; align-items: center; gap: 9px; padding: 8px 14px; background: var(--wow-surface); border-bottom: 1px solid var(--wow-border); border-left: 3px solid var(--cc, var(--wow-gold)); }
    .wow-wrap .char-ident-icon { width: 22px; height: 22px; border-radius: 3px; border: 1px solid var(--cc, var(--wow-border2)); flex-shrink: 0; }
    .wow-wrap .char-ident-name { font-family: var(--wow-display); font-size: 16px; font-weight: 700; letter-spacing: 0.4px; }
    .wow-wrap .char-ident-meta { font-family: var(--wow-mono); font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: var(--wow-dim); }
    .wow-wrap .char-ident-realm { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); }
    .wow-wrap .char-ident-lvl { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); margin-left: auto; }

    /* ── Paper doll (shared by PVE / PVP) ─────────────────────────────────── */
    .wow-wrap .doll-wrap { padding: 0 12px 14px; }
    .wow-wrap .doll { display: grid; grid-template-columns: minmax(0,290px) minmax(260px,420px) minmax(0,290px); gap: 14px; align-items: start; justify-content: center; margin: 0 auto; }
    .wow-wrap .doll-col { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .wow-wrap .doll-mid { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; height: 260px; overflow: hidden; }
    /* Class-coloured ground behind the figure: a soft radial in the class
       colour with the class emblem faint on top of it. Both key off --cc, so
       every class works without a per-class asset. */
    .wow-wrap .doll-bg { position: absolute; inset: 0; pointer-events: none;
      background: radial-gradient(ellipse 70% 60% at 50% 42%, rgba(255,255,255,0.07), transparent 72%);
      background: radial-gradient(ellipse 70% 60% at 50% 42%, color-mix(in srgb, var(--cc) 26%, transparent), transparent 72%); }
    .wow-wrap .doll-emblem { position: absolute; left: 50%; top: 44%; width: 62%; max-width: 230px;
      transform: translate(-50%,-50%); opacity: 0.07; pointer-events: none; filter: grayscale(1) contrast(1.2); }
    .wow-wrap .doll-render { position: absolute; left: 50%; top: 0; width: 144%; max-width: none; display: block; margin: 0; transform: translateX(-50%) translateY(-25.9%); filter: drop-shadow(0 8px 26px rgba(0,0,0,0.65)); }
    /* Overlaid on the art, with a fade behind it so the digits stay legible
       whatever the render happens to be doing at that height. */
    .wow-wrap .doll-mid.has-render .doll-ilvl-wrap { position: absolute; left: 50%; bottom: 0; transform: translateX(-50%);
      padding: 5px 20px 6px; border-radius: 8px; border: 1px solid var(--wow-border2);
      background: rgba(7,9,15,0.78); backdrop-filter: blur(4px); box-shadow: 0 4px 20px rgba(0,0,0,0.6);
      pointer-events: none; }
    .wow-wrap .doll-ilvl-wrap { text-align: center; }
    .wow-wrap .doll-ilvl-big { font-family: var(--wow-display); font-size: 46px; font-weight: 700; line-height: 1; text-shadow: 0 2px 10px rgba(0,0,0,0.8); }
    .wow-wrap .doll-ilvl-lbl { font-family: var(--wow-mono); font-size: 9px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--wow-dim); margin-top: 3px; }

    .wow-wrap .doll-slot { display: flex; align-items: center; gap: 11px; background: var(--wow-surface); border: 1px solid var(--wow-border); border-radius: 4px; padding: 4px 8px; min-width: 0; }
    .wow-wrap .doll-slot.r { flex-direction: row-reverse; }
    .wow-wrap .doll-slot.r .doll-body { text-align: right; }
    .wow-wrap .doll-slot.r .doll-nums { margin-left: 0; margin-right: auto; }
    .wow-wrap .doll-slot.empty { opacity: 0.4; }
    .wow-wrap .doll-slot.b { gap: 13px; padding: 5px 10px; }
    .wow-wrap .doll-icon { width: 30px; height: 30px; border-radius: 3px; border: 1px solid var(--wow-border2); background: var(--wow-bg); flex-shrink: 0; display: block; overflow: hidden; }
    .wow-wrap .doll-icon img { width: 100%; height: 100%; display: block; }
    .wow-wrap .doll-icon.empty { border-style: dashed; }
    .wow-wrap .doll-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; overflow: hidden; }
    .wow-wrap .doll-slot-name { font-family: var(--wow-mono); font-size: 8px; letter-spacing: 1.2px; text-transform: uppercase; color: var(--wow-muted); }
    .wow-wrap .doll-item { font-family: var(--wow-display); font-size: 11.5px; font-weight: 600; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; display: block; }
    .wow-wrap .doll-item:hover { text-decoration: underline; }
    /* Wowhead's iconizeLinks is on globally for the other views; inside the
       doll we draw our own icon, so drop the one power.js injects rather
       than let it crowd the name. */
    .wow-wrap .doll-item .icon-added,
    .wow-wrap .doll-item ins, .wow-wrap .doll-item del,
    .wow-wrap .doll-item [class^="icon"], .wow-wrap .doll-item [class*=" icon"] { display: none !important; }
    .wow-wrap .doll-item { text-indent: 0 !important; padding-left: 0 !important; background-image: none !important; }
    /* Same power.js landmine hits the profession recipe chips: it injects
       an icon into a tight inline-flex row with no room for it, producing
       an unreadable overlap of icon and recipe name. Recipe names are exact
       already (they came straight from the Blizzard API), so there is
       nothing power.js's icon adds here - suppress it rather than fight it
       for layout space, same fix as .doll-item above. */
    .wow-wrap .recipe-link .icon-added,
    .wow-wrap .recipe-link ins, .wow-wrap .recipe-link del,
    .wow-wrap .recipe-link [class^="icon"], .wow-wrap .recipe-link [class*=" icon"] { display: none !important; }
    .wow-wrap .recipe-link { text-indent: 0 !important; padding-left: 2px !important; background-image: none !important; }
    .wow-wrap .doll-nums { display: flex; align-items: baseline; gap: 6px; flex-shrink: 0; margin-left: auto; }
    .wow-wrap .doll-ilvl { font-family: var(--wow-mono); font-size: 12px; font-weight: 700; color: var(--wow-text); min-width: 26px; text-align: right; }
    .wow-wrap .doll-dur { font-size: 11px; font-style: normal; width: 12px; text-align: center; flex-shrink: 0; cursor: help; line-height: 1; }
    .wow-wrap .doll-warn { font-size: 11px; font-style: normal; width: 12px; text-align: center; flex-shrink: 0; cursor: help; line-height: 1; }

    .wow-wrap .doll-bottom { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 6px; margin: 10px auto 0; max-width: 1028px; }
    .wow-wrap .doll.loading { opacity: 0.45; }
    .wow-wrap .doll-hint { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); text-align: center; padding: 8px 0 0; }
    .wow-wrap .doll-none { font-family: var(--wow-mono); font-size: 11px; color: var(--wow-muted); background: var(--wow-surface); border: 1px solid var(--wow-border); border-radius: 5px; padding: 14px; line-height: 1.6; }

    /* World keeps a one-line gear summary instead of the full doll. */
    .wow-wrap .gear-strip { display: flex; align-items: baseline; gap: 7px; padding: 7px 14px; background: var(--wow-surface); border-bottom: 1px solid var(--wow-border); border-left: 3px solid var(--cc, var(--wow-gold)); }
    .wow-wrap .gear-strip-lbl { font-family: var(--wow-mono); font-size: 9px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--wow-muted); }
    .wow-wrap .gear-strip-ilvl { font-family: var(--wow-display); font-size: 17px; font-weight: 700; color: var(--wow-text); }
    .wow-wrap .gear-strip-sub { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); }
    .wow-wrap .gear-strip-dur { font-family: var(--wow-mono); font-size: 12px; font-weight: 600; }
    .wow-wrap .gear-strip-sep { color: var(--wow-border2); }

    /* Phones: one column, render on top. A 3-column doll at 390px gives each
       slot ~110px, which truncates every item name to nothing. */
    @media (max-width: 768px) {
      .wow-wrap .doll-wrap { padding: 0 8px 12px; }
      .wow-wrap .doll { grid-template-columns: 1fr; gap: 4px; }
      .wow-wrap .doll-mid { order: -1; margin-bottom: 8px; height: 240px; padding-bottom: 0; }
      .wow-wrap .doll-render { width: 132%; transform: translateX(-50%) translateY(-24%); }
      .wow-wrap .doll-slot { gap: 10px; padding: 5px 8px; }
      .wow-wrap .doll-slot.b { gap: 10px; }
      .wow-wrap .doll-ilvl-big { font-size: 34px; }
      .wow-wrap .doll-mid.has-render .doll-ilvl-wrap { padding: 5px 16px 6px; bottom: 2px; }
      .wow-wrap .doll-slot.r { flex-direction: row; }
      .wow-wrap .doll-slot.r .doll-body { text-align: left; }
      .wow-wrap .doll-bottom { grid-template-columns: 1fr; margin-top: 4px; }
    }

    .wow-wrap .chardetail { max-width: 1100px; margin: 0 auto; }

    /* ── Character overview ───────────────────────────────────────────────── */
    .wow-wrap .ov-ident { display: flex; align-items: center; gap: 11px; margin: 12px 12px 0; padding: 10px 13px; background: var(--wow-surface); border: 1px solid var(--wow-border); border-left: 3px solid var(--cc, var(--wow-gold)); border-radius: 6px; }
    .wow-wrap .ov-ident-icon { width: 34px; height: 34px; border-radius: 4px; border: 1px solid var(--cc, var(--wow-border2)); flex-shrink: 0; }
    .wow-wrap .ov-ident-body { min-width: 0; }
    .wow-wrap .ov-ident-name { font-family: var(--wow-display); font-size: 18px; font-weight: 700; letter-spacing: 0.4px; line-height: 1.2; }
    .wow-wrap .ov-ident-meta { font-family: var(--wow-mono); font-size: 10px; text-transform: uppercase; letter-spacing: 0.6px; color: var(--wow-muted); margin-top: 2px; }
    .wow-wrap .ov-guild { margin-left: auto; font-family: var(--wow-display); font-size: 12px; color: var(--wow-dim); white-space: nowrap; }
    .wow-wrap .ov-login { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); white-space: nowrap; }
    .wow-wrap .ov-guild + .ov-login { margin-left: 10px; }
    .wow-wrap .ov-login:first-of-type { margin-left: auto; }

    .wow-wrap .ov-title { font-family: var(--wow-display); font-size: 12px; font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; color: var(--wow-gold); margin-bottom: 9px; }
    .wow-wrap .ov-hint { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); margin-top: 9px; line-height: 1.6; }
    .wow-wrap .ov-hint b { color: var(--wow-green); }

    .wow-wrap .ov-coll { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 10px; }
    .wow-wrap .ov-coll-item { display: flex; flex-direction: column; gap: 2px; }
    .wow-wrap .ov-coll-item b { font-family: var(--wow-display); font-size: 20px; font-weight: 700; color: var(--wow-text); line-height: 1; }
    .wow-wrap .ov-coll-item i { font-family: var(--wow-mono); font-size: 9px; letter-spacing: 1px; text-transform: uppercase; color: var(--wow-muted); font-style: normal; }

    .wow-wrap .ov-curr { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 6px 14px; }
    .wow-wrap .ov-curr-item { display: flex; align-items: center; gap: 7px; min-width: 0; cursor: help; }
    .wow-wrap .ov-curr-item img { width: 18px; height: 18px; border-radius: 3px; flex-shrink: 0; }
    .wow-wrap .ov-curr-amt { font-family: var(--wow-mono); font-size: 12px; font-weight: 700; color: var(--wow-text); flex-shrink: 0; }
    .wow-wrap .ov-curr-name { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* Collections carry their own colour so the card is not four identical
       numbers, and the two that lead somewhere say so. */
    .wow-wrap .ov-coll-item.ach b   { color: var(--wow-gold); }
    .wow-wrap .ov-coll-item.mounts b { color: var(--wow-accent); }
    .wow-wrap .ov-coll-item.pets b  { color: var(--wow-green); }
    .wow-wrap .ov-coll-item.house b { color: var(--wow-purple, #a855f7); }
    .wow-wrap .ov-coll-item.link { cursor: pointer; border-radius: 4px; margin: -4px -6px; padding: 4px 6px; transition: background 0.12s; }
    .wow-wrap .ov-coll-item.link:hover { background: var(--wow-surface2); }

    .wow-wrap .ov-links { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px; margin: 12px; }
    .wow-wrap .ov-link { display: flex; align-items: center; gap: 8px; padding: 9px 12px; background: var(--wow-surface); border: 1px solid var(--wow-border); border-left: 3px solid var(--wow-border2); border-radius: 5px; cursor: pointer; font-family: var(--wow-display); font-size: 13px; font-weight: 600; color: var(--wow-text); transition: border-color 0.12s, background 0.12s; }
    .wow-wrap .ov-link:hover { background: var(--wow-surface2); }
    .wow-wrap .ov-link b { font-size: 15px; font-weight: 400; }
    .wow-wrap .ov-link i { font-family: var(--wow-mono); font-size: 9px; font-style: normal; color: var(--wow-muted); margin-left: auto; text-align: right; }
    .wow-wrap .ov-link.pve:hover   { border-left-color: var(--wow-accent); }
    .wow-wrap .ov-link.pvp:hover   { border-left-color: var(--wow-purple, #a855f7); }
    .wow-wrap .ov-link.world:hover { border-left-color: var(--wow-green); }
    .wow-wrap .ov-link.professions:hover { border-left-color: var(--wow-warn, #f59e0b); }
    .wow-wrap .ov-link.keys:hover  { border-left-color: var(--wow-gold); }

    .wow-wrap .ov-prof { display: flex; align-items: center; gap: 10px; padding: 4px 0; }
    .wow-wrap .ov-prof-name { flex: 0 1 150px; font-family: var(--wow-mono); font-size: 11px; color: var(--wow-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wow-wrap .ov-prof-bar { flex: 1; max-width: 220px; height: 5px; border-radius: 3px; background: var(--wow-bg); border: 1px solid var(--wow-border); overflow: hidden; }
    .wow-wrap .ov-prof-fill { display: block; height: 100%; background: var(--wow-accent); }
    .wow-wrap .ov-prof-rank { font-family: var(--wow-mono); font-size: 11px; color: var(--wow-accent); min-width: 62px; text-align: right; }

    @media (max-width: 768px) {
      .wow-wrap .ov-guild, .wow-wrap .ov-login { display: none; }
      .wow-wrap .ov-prof-name { flex-basis: 100px; }
    }

    /* ── Group ────────────────────────────────────────────────────────────── */
    .wow-wrap .group { padding: 10px 12px 16px; max-width: 1100px; margin: 0 auto; }
    .wow-wrap .group-bar { display: flex; align-items: center; gap: 8px; padding: 2px 2px 10px; font-family: var(--wow-mono); font-size: 10px; letter-spacing: 1px; text-transform: uppercase; color: var(--wow-muted); }
    .wow-wrap .group-stat b { font-family: var(--wow-display); font-size: 13px; font-weight: 700; color: var(--wow-text); margin-right: 3px; }
    .wow-wrap .group-stat.gold b { color: var(--wow-gold); }
    .wow-wrap .group-sep { color: var(--wow-border2); }
    .wow-wrap .group-reload { margin-left: auto; font-size: 13px; cursor: pointer; padding: 4px 6px; border-radius: 4px; }
    .wow-wrap .group-reload:hover { color: var(--wow-accent); background: var(--wow-surface2); }
    .wow-wrap .group-rank { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-dim); background: var(--wow-surface); border: 1px solid var(--wow-border); border-left: 3px solid var(--wow-gold); border-radius: 5px; padding: 8px 11px; margin-bottom: 10px; line-height: 1.7; }
    .wow-wrap .group-rank b { color: var(--wow-gold); font-family: var(--wow-display); font-size: 12px; }
    .wow-wrap .group-rank i { display: block; color: var(--wow-muted); font-style: normal; font-size: 9px; margin-top: 2px; }

    .wow-wrap .g-owner { margin-bottom: 12px; }
    .wow-wrap .g-owner-head { display: flex; align-items: baseline; gap: 8px; padding: 0 2px 6px; }
    .wow-wrap .g-owner-name { font-family: var(--wow-display); font-size: 13px; font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; color: var(--wow-dim); }
    .wow-wrap .g-owner-name.mine { color: var(--wow-gold); }
    .wow-wrap .g-owner-count { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); }
    .wow-wrap .g-owner-house { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); padding: 0 2px 6px; }
    .wow-wrap .g-owner-house b { color: var(--wow-gold); font-weight: 600; }
    .wow-wrap .g-rows { display: flex; flex-direction: column; gap: 5px; }

    .wow-wrap .g-row { background: var(--wow-surface); border: 1px solid var(--wow-border); border-left: 3px solid var(--cc, var(--wow-gold)); border-radius: 5px; padding: 7px 11px; }
    .wow-wrap .g-row-unsynced { border-left-color: var(--wow-border2); opacity: 0.75; }
    .wow-wrap .g-row-top { display: flex; align-items: center; gap: 9px; }
    .wow-wrap .g-icon { width: 18px; height: 18px; border-radius: 3px; flex-shrink: 0; }
    .wow-wrap .g-name { font-family: var(--wow-display); font-size: 14px; font-weight: 700; white-space: nowrap; }
    .wow-wrap .g-spec { font-family: var(--wow-mono); font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px; color: var(--wow-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wow-wrap .g-gap { flex: 1; }
    .wow-wrap .g-tag { font-family: var(--wow-mono); font-size: 10px; padding: 1px 7px; border-radius: 3px; white-space: nowrap; flex-shrink: 0; }
    .wow-wrap .g-tag.key { background: var(--wow-accent-dim); color: var(--wow-accent); border: 1px solid rgba(240,180,41,0.3); }
    .wow-wrap .g-tag.lock { background: var(--wow-surface2); color: var(--wow-muted); border: 1px solid var(--wow-border2); }

    .wow-wrap .g-row-stats { display: flex; flex-wrap: wrap; gap: 5px 16px; margin-top: 6px; padding-left: 27px; }
    .wow-wrap .g-stat { display: inline-flex; align-items: baseline; gap: 5px; min-width: 0; }
    .wow-wrap .g-stat i { font-family: var(--wow-mono); font-size: 8px; letter-spacing: 1px; text-transform: uppercase; color: var(--wow-muted); font-style: normal; }
    .wow-wrap .g-stat b { font-family: var(--wow-mono); font-size: 11px; font-weight: 600; color: var(--wow-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wow-wrap .g-stat b.gold { color: var(--wow-gold); }

    .wow-wrap .group-card { background: var(--wow-surface); border: 1px solid var(--wow-border); border-radius: 6px; padding: 11px 13px; }
    .wow-wrap .group-title { font-family: var(--wow-display); font-size: 12px; font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; color: var(--wow-gold); margin-bottom: 9px; }
    .wow-wrap .g-items { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 2px 16px; }
    .wow-wrap .g-item { display: flex; align-items: baseline; gap: 8px; padding: 3px 0; }
    .wow-wrap .g-item a { flex: 1; min-width: 0; font-family: var(--wow-mono); font-size: 10px; color: var(--wow-dim); text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wow-wrap .g-item a:hover { color: var(--wow-accent); }
    .wow-wrap .g-item-total { font-family: var(--wow-display); font-size: 12px; font-weight: 700; color: var(--wow-text); }
    .wow-wrap .g-item-holders { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); }

    @media (max-width: 768px) {
      .wow-wrap .group { padding: 8px 8px 14px; }
      .wow-wrap .g-spec { display: none; }
      .wow-wrap .g-row-stats { padding-left: 0; gap: 4px 12px; }
    }

    /* ── Keys & Lockouts ──────────────────────────────────────────────────── */
    .wow-wrap .keys { padding: 10px 12px 16px; max-width: 1100px; margin: 0 auto; }
    .wow-wrap .keys-bar { display: flex; align-items: center; gap: 8px; padding: 2px 2px 10px; font-family: var(--wow-mono); font-size: 10px; letter-spacing: 1px; text-transform: uppercase; color: var(--wow-muted); }
    .wow-wrap .keys-stat b { font-family: var(--wow-display); font-size: 13px; font-weight: 700; color: var(--wow-text); margin-right: 3px; }
    .wow-wrap .keys-sep { color: var(--wow-border2); }
    .wow-wrap .keys-reload { margin-left: auto; font-size: 13px; cursor: pointer; padding: 4px 6px; border-radius: 4px; }
    .wow-wrap .keys-reload:hover { color: var(--wow-accent); background: var(--wow-surface2); }

    .wow-wrap .keys-card { background: var(--wow-surface); border: 1px solid var(--wow-border); border-radius: 6px; padding: 11px 13px; margin-bottom: 10px; }
    .wow-wrap .keys-title { font-family: var(--wow-display); font-size: 12px; font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; color: var(--wow-gold); margin-bottom: 9px; }
    .wow-wrap .keys-none { font-family: var(--wow-mono); font-size: 11px; color: var(--wow-muted); }
    .wow-wrap .keys-rows { display: flex; flex-direction: column; gap: 5px; }

    .wow-wrap .k-who { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
    .wow-wrap .k-icon { width: 17px; height: 17px; border-radius: 3px; flex-shrink: 0; }
    .wow-wrap .k-name { font-family: var(--wow-display); font-size: 13px; font-weight: 700; white-space: nowrap; }
    .wow-wrap .k-owner { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); text-transform: uppercase; letter-spacing: 0.5px; }

    .wow-wrap .k-row { display: flex; align-items: center; gap: 10px; background: var(--wow-surface2); border-left: 3px solid var(--cc, var(--wow-gold)); border-radius: 4px; padding: 7px 10px; }
    .wow-wrap .k-dungeon { flex: 1; min-width: 0; font-family: var(--wow-mono); font-size: 10px; color: var(--wow-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wow-wrap .k-level { font-family: var(--wow-display); font-size: 17px; font-weight: 700; color: var(--wow-muted); flex-shrink: 0; }
    .wow-wrap .k-level.mid { color: var(--wow-accent); }
    .wow-wrap .k-level.high { color: var(--wow-gold); text-shadow: 0 0 10px rgba(240,180,41,0.35); }

    .wow-wrap .k-vault, .wow-wrap .k-lock { background: var(--wow-surface2); border-left: 3px solid var(--cc, var(--wow-gold)); border-radius: 4px; padding: 7px 10px; }
    .wow-wrap .k-vault-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .wow-wrap .k-ready { margin-left: auto; font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); }
    .wow-wrap .k-ready.on { color: var(--wow-green); }
    .wow-wrap .k-weekly-keys { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-accent); }

    .wow-wrap .k-slots { display: flex; flex-wrap: wrap; gap: 4px 14px; }
    .wow-wrap .k-group { display: inline-flex; align-items: center; gap: 4px; }
    .wow-wrap .k-group-lbl { font-family: var(--wow-mono); font-size: 8px; letter-spacing: 1px; text-transform: uppercase; color: var(--wow-muted); margin-right: 1px; }
    .wow-wrap .k-pip { font-family: var(--wow-mono); font-size: 9px; min-width: 30px; text-align: center; padding: 2px 5px; border-radius: 3px; background: var(--wow-bg); border: 1px solid var(--wow-border); color: var(--wow-muted); cursor: help; }
    .wow-wrap .k-pip.part { border-color: var(--wow-border2); color: var(--wow-dim); }
    .wow-wrap .k-pip.done { background: var(--wow-green-dim); border-color: rgba(34,197,94,0.35); color: var(--wow-green); font-weight: 700; }

    .wow-wrap .k-lo { display: flex; align-items: center; gap: 8px; padding: 3px 0 3px 24px; }
    .wow-wrap .k-lo-name { flex: 0 1 auto; max-width: 260px; min-width: 0; font-family: var(--wow-mono); font-size: 10px; color: var(--wow-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wow-wrap .k-lo-spacer { flex: 1; }
    .wow-wrap .k-lo-name i { color: var(--wow-muted); font-style: normal; }
    .wow-wrap .k-lo-bar { width: 54px; height: 4px; border-radius: 2px; background: var(--wow-bg); border: 1px solid var(--wow-border); overflow: hidden; flex-shrink: 0; }
    .wow-wrap .k-lo-fill { display: block; height: 100%; background: var(--cc, var(--wow-accent)); }
    .wow-wrap .k-lo-count { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-text); min-width: 30px; text-align: right; }
    .wow-wrap .k-lo-reset { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); min-width: 46px; text-align: right; }
    .wow-wrap .k-lo.done .k-lo-fill { background: var(--wow-green); }
    .wow-wrap .k-lo.done .k-lo-count { color: var(--wow-green); }
    .wow-wrap .k-lo.done .k-lo-name { color: var(--wow-muted); }

    @media (max-width: 768px) {
      .wow-wrap .keys { padding: 8px 8px 14px; }
      .wow-wrap .k-dungeon { display: none; }
      .wow-wrap .k-lo { padding-left: 8px; }
      .wow-wrap .k-lo-bar { display: none; }
    }

    /* ── Hub (2026-12-03: card layout shared with Group, .gp/.gp-pc/.gp-cols) ── */
    .wow-wrap .hub .gp-stack > .wow-card, .wow-wrap .hub-even > .wow-card { margin: 0 !important; }
    .wow-wrap .gp-cols.hub-even { grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); }
    .wow-wrap .hub-pc { cursor: pointer; align-items: flex-start; min-height: 84px; transition: border-color 0.12s, filter 0.12s; }
    .wow-wrap .hub-pc:hover, .wow-wrap .hub-pc:focus-visible { border-color: var(--cc, var(--wow-border2)); filter: brightness(1.08); outline: none; }
    .wow-wrap .hub-pc .gp-av { margin-top: 2px; }
    .wow-wrap .hub-lv { position: absolute; right: -6px; bottom: -6px; min-width: 18px; padding: 1px 3px; box-sizing: border-box; text-align: center; border-radius: 9px; background: #06080c; border: 1px solid var(--cc, var(--wow-border2)); font-family: var(--wow-mono); font-size: 9px; font-weight: 700; color: var(--wow-text); line-height: 13px; }
    .wow-wrap .hub-pc-main { flex: 1; min-width: 0; padding-right: 90px; }
    .wow-wrap .hub-pc .gp-who { display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; }
    .wow-wrap .hub-pc .gp-meta { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
    .wow-wrap .hub-pc-stats { display: flex; flex-wrap: wrap; gap: 3px 14px; margin-top: 6px; }
    .wow-wrap .hub-xp { position: relative; height: 4px; margin-top: 7px; max-width: 260px; background: rgba(0,0,0,.55); border-radius: 2px; overflow: hidden; }
    .wow-wrap .hub-xp i { position: absolute; inset: 0 auto 0 0; background: linear-gradient(90deg, #5a2fa8, #8f5bd9); }
    .wow-wrap .hub-xp i.rest { background: #2c4f9e; opacity: .7; }
    .wow-wrap .hub-pill { font-family: var(--wow-mono); font-size: 9px; letter-spacing: 1px; text-transform: uppercase; padding: 2px 8px; border-radius: 999px; margin-left: auto; }
    .wow-wrap .hub-pill.ok   { background: var(--wow-green-dim); color: var(--wow-green); border: 1px solid rgba(34,197,94,0.3); }
    .wow-wrap .hub-pill.warn { background: var(--wow-gold-dim);  color: var(--wow-gold);  border: 1px solid rgba(240,180,41,0.35); }
    .wow-wrap .hub-alert { display: flex; align-items: center; gap: 9px; padding: 7px 10px; margin: 0 -4px 4px; background: var(--wow-surface2); border-left: 3px solid var(--cc, var(--wow-gold)); border-radius: 0 4px 4px 0; cursor: pointer; }
    .wow-wrap .hub-alert:last-child { margin-bottom: 0; }
    .wow-wrap .hub-alert:hover { filter: brightness(1.15); }
    .wow-wrap .hub-alert-icon { font-size: 13px; flex-shrink: 0; }
    .wow-wrap .hub-alert-text { flex: 1; font-size: 12px; color: var(--wow-text); }
    .wow-wrap .hub-chev { font-family: var(--wow-mono); font-size: 15px; color: var(--wow-border2); }
    .wow-wrap .hub-alert:hover .hub-chev { color: var(--wow-accent); }
    .wow-wrap .hub-tag { font-family: var(--wow-mono); font-size: 10px; font-weight: 400; padding: 1px 6px; border-radius: 3px; white-space: nowrap; }
    .wow-wrap .hub-tag.key   { background: var(--wow-accent-dim); color: var(--wow-accent); border: 1px solid rgba(240,180,41,0.3); }
    .wow-wrap .hub-tag.vault { background: var(--wow-green-dim);  color: var(--wow-green);  border: 1px solid rgba(34,197,94,0.3); }
    .wow-wrap .hub-tag.up    { background: rgba(30,255,0,.08); color: #1eff00; border: 1px solid rgba(30,255,0,.3); }
    .wow-wrap .hub-tag.train { background: rgba(255,209,0,.1); color: #ffd100; border: 1px solid rgba(255,209,0,.3); }
    .wow-wrap .hub-where { color: var(--wow-dim); }
    .wow-wrap .hub-go { display: flex; gap: 5px; margin-top: 7px; }
    .wow-wrap .hub-go button { font-family: var(--wow-display); font-size: 11px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; padding: 2px 9px; border-radius: 3px; cursor: pointer;
      background: rgba(0,0,0,.45); color: var(--wow-dim); border: 1px solid var(--wow-border2); transition: color .12s, border-color .12s; }
    .wow-wrap .hub-go button:hover, .wow-wrap .hub-go button:focus-visible { color: var(--wow-gold); border-color: var(--wow-gold); outline: none; }
    .wow-wrap .hub-tag.lock  { background: var(--wow-surface2);   color: var(--wow-muted);  border: 1px solid var(--wow-border2); }
    .wow-wrap .hub-stat { display: inline-flex; align-items: baseline; gap: 5px; }
    .wow-wrap .hub-stat i { font-family: var(--wow-mono); font-size: 9px; letter-spacing: 1px; text-transform: uppercase; color: var(--wow-muted); font-style: normal; }
    .wow-wrap .hub-stat b { font-family: var(--wow-mono); font-size: 12px; font-weight: 600; color: var(--wow-text); }
    .wow-wrap .hub-stat b.gold { color: var(--wow-gold); }
    @media (max-width: 768px) {
      .wow-wrap .hub-pc-main { padding-right: 60px; }
    }

    .wow-wrap .dungeon-list { display: flex; flex-direction: column; gap: 5px; }
    /* Forever skills, all-characters view: compact strip -> expanded (hover on PC, tap on touch) -> profession page. */
    .wow-wrap .fsk-char { margin-bottom: 8px; }
    .wow-wrap .fsk-strip { display: flex; align-items: center; gap: 14px; padding: 10px 14px; cursor: pointer; }
    .wow-wrap .fsk-strip .nm { width: 170px; flex-shrink: 0; font-family: var(--wow-display); font-size: 14px; font-weight: 700; }
    .wow-wrap .fsk-strip .nm small { display: block; font-family: var(--wow-mono); font-size: 10px; font-weight: 400; color: var(--wow-muted); }
    .wow-wrap .fsk-chips { display: flex; gap: 10px; flex-wrap: wrap; flex: 1; }
    .wow-wrap .fsk-chip { position: relative; width: 36px; text-align: center; }
    .wow-wrap .fsk-chip img { width: 32px; height: 32px; border-radius: 4px; border: 1px solid #000; box-shadow: 0 0 0 1px rgba(255,209,0,.35); display: block; margin: 0 auto; }
    .wow-wrap .fsk-chip span { display: block; font-family: var(--wow-mono); font-size: 10px; color: #f4e7c5; margin-top: 2px; }
    .wow-wrap .fsk-chip.cap img { box-shadow: 0 0 0 1px #ff6b4a, 0 0 6px rgba(255,107,74,.6); }
    .wow-wrap .fsk-chip.train img { box-shadow: 0 0 0 1px #ffd100, 0 0 6px rgba(255,209,0,.6); }
    .wow-wrap .fsk-more { font-size: 18px; color: var(--wow-muted); transition: transform .2s; }
    .wow-wrap .fsk-exp { max-height: 0; overflow: hidden; transition: max-height .3s ease; }
    .wow-wrap .fsk-char.open .fsk-exp { max-height: 2000px; }
    .wow-wrap .fsk-char.open .fsk-more { transform: rotate(180deg); }
    @media (hover: hover) and (pointer: fine) {
      .wow-wrap .fsk-char:hover .fsk-exp { max-height: 2000px; transition-delay: .25s; }
      .wow-wrap .fsk-char:hover .fsk-more { transform: rotate(180deg); }
    }
    /* Forever Leveling Guide route (2026-12-01). */
    .wow-wrap .fg-route { margin: 8px 0 4px; }
    .wow-wrap .fg-head { font-size: 11px; color: var(--wow-muted); margin-bottom: 5px; } .wow-wrap .fg-head b { color: #ffd100; font-weight: 600; }
    .wow-wrap .fg-bar { position: relative; display: flex; gap: 2px; height: 30px; }
    .wow-wrap .fg-leg { min-width: 0; border-radius: 3px; background: rgba(255,255,255,.05); border: 1px solid var(--wow-border); padding: 2px 5px; overflow: hidden; display: flex; flex-direction: column; justify-content: center; }
    .wow-wrap .fg-leg span { font-size: 10px; color: var(--wow-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .wow-wrap .fg-leg small { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); }
    .wow-wrap .fg-leg.done { opacity: .5; } .wow-wrap .fg-leg.now { border-color: #ffd100; background: rgba(255,209,0,.1); }
    .wow-wrap .fg-pin { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #ffd100; box-shadow: 0 0 6px #ffd100; transform: translateX(-1px); }
    /* Group page (2026-12-01). */
    .wow-wrap .gp-link { cursor: pointer; } .wow-wrap .gp-link:hover, .wow-wrap .gp-link:focus-visible { text-decoration: underline; outline: none; }
    .wow-wrap .gp { padding: 12px; }
    .wow-wrap .gp-presence { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 8px; margin-bottom: 12px; }
    .wow-wrap .gp-pc > div:last-child { min-width: 0; padding-right: 90px; }
    .wow-wrap .gp-pc .gp-meta { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .wow-wrap .gp-pc { position: relative; overflow: hidden; display: flex; gap: 10px; align-items: center; min-height: 66px; border: 1px solid var(--wow-border); border-radius: 6px; padding: 9px 12px;
      background: radial-gradient(ellipse 60% 120% at 88% 40%, color-mix(in srgb, var(--cc) 28%, transparent), transparent 70%), var(--wow-surface); }
    .wow-wrap .gp-pc > * { position: relative; z-index: 1; }
    .wow-wrap .gp-pc > .gp-art { position: absolute; inset: 0; z-index: 0; background: var(--body) no-repeat; 
      -webkit-mask-image: linear-gradient(90deg, transparent 55%, #000 85%); mask-image: linear-gradient(90deg, transparent 55%, #000 85%); opacity: .95; }
    .wow-wrap .gp-av { position: relative; width: 42px; height: 42px; border-radius: 50%; border: 2px solid; background: rgba(0,0,0,.4); flex-shrink: 0; }
    .wow-wrap .gp-av > img:first-child { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block; }
        .wow-wrap .gp-av i { position: absolute; right: -2px; bottom: -2px; width: 11px; height: 11px; border-radius: 50%; background: #3a4457; border: 2px solid var(--wow-surface); }
    .wow-wrap .gp-av i.live { background: var(--wow-green); box-shadow: 0 0 6px var(--wow-green); }
    .wow-wrap .gp-who { font-family: var(--wow-display); font-weight: 700; font-size: 14px; }
    .wow-wrap .gp-meta, .wow-wrap .gp-sub { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); }
    .wow-wrap .card-header .gp-sub { margin-left: auto; }
    .wow-wrap .gp-fac { font-family: var(--wow-mono); font-size: 9px; padding: 1px 5px; border-radius: 3px; margin-left: 6px; vertical-align: 2px; }
    .wow-wrap .gp-fac.H { color: #e0584e; border: 1px solid #e0584e; } .wow-wrap .gp-fac.A { color: #4f8fef; border: 1px solid #4f8fef; }
    .wow-wrap .gp-cols { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); gap: 12px; align-items: start; }
    @media (max-width: 1000px) { .wow-wrap .gp-cols { grid-template-columns: 1fr; } }
    .wow-wrap .gp-stack { display: grid; gap: 12px; min-width: 0; }
    .wow-wrap .gp-stack > .wow-card { margin: 0; }
    .wow-wrap .gp-warn { font-size: 12px; border-left: 3px solid var(--wow-red); background: rgba(255,107,74,.07); padding: 8px 10px; border-radius: 0 4px 4px 0; margin-bottom: 10px; }
    .wow-wrap .gp-pf { border: 1px solid var(--wow-border2); border-radius: 5px; padding: 9px 11px; background: var(--wow-surface2); margin-bottom: 8px; }
    .wow-wrap .gp-pf-top { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; } .wow-wrap .gp-pf-top b { font-family: var(--wow-display); font-size: 15px; } .wow-wrap .gp-pf-top span { font-size: 11px; color: var(--wow-muted); }
    .wow-wrap .gp-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .wow-wrap .gp-chip { font-size: 11px; background: rgba(0,0,0,.3); border: 1px solid var(--wow-border2); border-radius: 4px; padding: 3px 8px; } .wow-wrap .gp-chip em { font-style: normal; color: #4aa3ff; }
    .wow-wrap .gp-race { display: grid; gap: 9px; }
    .wow-wrap .gp-rr { display: grid; grid-template-columns: 120px 1fr 150px; gap: 10px; align-items: center; }
    @media (max-width: 600px) { .wow-wrap .gp-rr { grid-template-columns: 96px 1fr; } .wow-wrap .gp-rate { grid-column: 1 / -1; text-align: left !important; } }
    .wow-wrap .gp-nm { font-family: var(--wow-display); font-weight: 700; font-size: 14px; } .wow-wrap .gp-nm small { display: block; font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); font-weight: 400; }
    .wow-wrap .gp-bar { position: relative; height: 18px; background: #06080c; border: 1px solid #3a3020; border-radius: 3px; overflow: hidden; }
    .wow-wrap .gp-bar i { position: absolute; inset: 0 auto 0 0; background: linear-gradient(180deg, #8f5bd9, #5a2fa8); } .wow-wrap .gp-bar i.rest { background: linear-gradient(180deg, #4f7bd9, #1a3a8f); opacity: .55; }
    .wow-wrap .gp-bar span { position: absolute; inset: 0; display: grid; place-items: center; font-family: var(--wow-mono); font-size: 10px; font-weight: 700; color: #fff; text-shadow: 0 1px 2px #000; }
    .wow-wrap .gp-rate { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); text-align: right; } .wow-wrap .gp-rate b { color: var(--wow-text); }
    .wow-wrap .gp-mx { border-collapse: collapse; width: 100%; font-size: 12px; font-variant-numeric: tabular-nums; }
    .wow-wrap .gp-mx th, .wow-wrap .gp-mx td { padding: 5px 8px; text-align: center; border-bottom: 1px solid var(--wow-border); white-space: nowrap; }
    .wow-wrap .gp-mx th { font-family: var(--wow-display); font-size: 11px; letter-spacing: 1px; }
    .wow-wrap .gp-mx th:first-child, .wow-wrap .gp-mx td:first-child { text-align: left; }
    .wow-wrap .gp-mx td.v { font-family: var(--wow-mono); font-weight: 600; } .wow-wrap .gp-mx td.hi { color: #ffd100; } .wow-wrap .gp-mx td.train { color: #ffd100; background: rgba(255,209,0,.12); } .wow-wrap .gp-mx td.none { color: #2f3b4f; }
    .wow-wrap .gp-mx tr.gap td { color: var(--wow-red); font-size: 11px; }
    .wow-wrap .gp-ico { width: 18px; height: 18px; border-radius: 3px; vertical-align: -4px; margin-right: 6px; border: 1px solid #000; } .wow-wrap .gp-ico.lg { width: 28px; height: 28px; margin: 0; flex-shrink: 0; box-shadow: 0 0 0 1px rgba(255,209,0,.3); } .wow-wrap .gp-ico-ph { display: inline-block; background: var(--wow-surface2); }
    .wow-wrap .gp-search { width: 100%; background: #06080c; border: 1px solid var(--wow-border2); border-radius: 5px; color: var(--wow-text); font-size: 13px; padding: 8px 10px; }
    .wow-wrap .gp-ri { display: flex; gap: 10px; align-items: center; padding: 6px 0; border-top: 1px solid var(--wow-border); font-size: 13px; }
    .wow-wrap .gp-hold { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); }
    .wow-wrap .gp-q { font-family: var(--wow-mono); font-weight: 600; font-size: 12px; } .wow-wrap .gp-val { font-family: var(--wow-mono); font-size: 10px; color: #ffd100; }
    .wow-wrap .gp-big { font-family: var(--wow-display); font-size: 28px; font-weight: 700; color: #ffd100; line-height: 1; }
    .wow-wrap .gp-kv { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; padding: 5px 0; border-bottom: 1px solid var(--wow-border); } .wow-wrap .gp-kv span:last-child { font-family: var(--wow-mono); font-size: 11px; text-align: right; }
    .wow-wrap .gp-fi { display: grid; grid-template-columns: 92px 1fr; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--wow-border); font-size: 12px; } .wow-wrap .gp-fi time { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); }
    /* Forever profession page (2026-11-30). */
    .wow-wrap .fpr-back { background: none; border: none; color: #ffd100; font-family: var(--wow-display); font-size: 13px; cursor: pointer; padding: 0 0 10px; }
    .wow-wrap .fpr-hero { display: flex; gap: 18px; align-items: center; padding: 18px 20px; border-radius: 6px; border: 1px solid rgba(255,209,0,.3);
      background: radial-gradient(ellipse at 20% 0%, rgba(255,209,0,.12), transparent 60%), linear-gradient(180deg, #1a1712, #0d0c0a); box-shadow: inset 0 0 30px rgba(0,0,0,.6); margin-bottom: 14px; }
    .wow-wrap .fpr-hero img { width: 72px; height: 72px; border-radius: 6px; border: 2px solid #000; box-shadow: 0 0 0 1px #ffd100, 0 0 18px rgba(255,209,0,.25); }
    .wow-wrap .fpr-h1 { font-family: var(--wow-display); font-size: 26px; font-weight: 700; color: #ffd100; text-shadow: 0 2px 4px #000; line-height: 1.1; }
    .wow-wrap .fpr-sub { color: #c8b98f; font-size: 13px; margin: 2px 0 10px; }
    .wow-wrap .fpr-hero .fsk-bar { height: 20px; }
    .wow-wrap .fpr-hero .fsk-num { font-size: 12px; }
    .wow-wrap .fpr-ranks { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 10px; }
    .wow-wrap .fpr-rank { padding: 6px 8px; border-radius: 4px; border: 1px solid rgba(255,255,255,.08); background: rgba(0,0,0,.3); font-size: 11px; color: #8a8a8a; }
    .wow-wrap .fpr-rank b { display: block; font-family: var(--wow-display); font-size: 12px; color: #bdbdbd; }
    .wow-wrap .fpr-rank.done { border-color: rgba(95,209,106,.4); } .wow-wrap .fpr-rank.done b { color: #5fd16a; }
    .wow-wrap .fpr-rank.now { border-color: #ffd100; background: rgba(255,209,0,.08); } .wow-wrap .fpr-rank.now b { color: #ffd100; }
    .wow-wrap .fpr-cols { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 14px; }
    @media (max-width: 1000px) { .wow-wrap .fpr-cols { grid-template-columns: 1fr; } .wow-wrap .fpr-ranks { grid-template-columns: repeat(2, 1fr); } }
    .wow-wrap .fpr-step { display: flex; gap: 10px; padding: 10px; border-radius: 5px; border: 1px solid rgba(255,255,255,.07); background: linear-gradient(180deg, rgba(255,255,255,.03), rgba(0,0,0,.2)); margin-bottom: 8px; }
    .wow-wrap .fpr-step.past { opacity: .45; }
    .wow-wrap .fpr-step.now { border-color: #ffd100; box-shadow: 0 0 0 1px rgba(255,209,0,.35), 0 0 16px rgba(255,209,0,.12); }
    .wow-wrap .fpr-step > img { width: 40px; height: 40px; border-radius: 4px; border: 1px solid #000; box-shadow: 0 0 0 1px rgba(255,209,0,.3); flex-shrink: 0; }
    .wow-wrap .fpr-st { font-size: 14px; color: #f4e7c5; } .wow-wrap .fpr-st a { color: #1eff00; text-decoration: none; }
    .wow-wrap .fpr-range { font-family: var(--wow-mono); font-size: 10px; color: #9d9d9d; }
    .wow-wrap .fpr-mats { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .wow-wrap .fpr-mat { display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px 2px 2px; border-radius: 4px; background: rgba(0,0,0,.35); border: 1px solid rgba(255,255,255,.08); font-size: 11px; color: #ddd; text-decoration: none; }
    .wow-wrap .fpr-mat img { width: 20px; height: 20px; border-radius: 3px; }
    .wow-wrap .fpr-have { font-family: var(--wow-mono); font-size: 10px; }
    .wow-wrap .fpr-li { display: flex; gap: 8px; align-items: baseline; padding: 6px 0; border-top: 1px solid rgba(255,255,255,.06); font-size: 12px; }
    .wow-wrap .fpr-li .who { color: #f4e7c5; } .wow-wrap .fpr-li .where { color: #9d9d9d; font-size: 11px; }
    /* Forever skills, styled after the in-game Skills frame (2026-11-30). */
    .wow-wrap .fsk-sec { font-family: var(--wow-display); font-size: 13px; font-weight: 700; color: #ffd100; letter-spacing: .5px; margin: 14px 0 8px; padding-bottom: 4px; border-bottom: 1px solid rgba(255,209,0,.25); text-shadow: 0 1px 2px #000; }
    .wow-wrap .fsk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 8px; }
    .wow-wrap .fsk-row { display: flex; align-items: center; gap: 10px; padding: 6px 8px; background: linear-gradient(180deg, rgba(255,255,255,.035), rgba(0,0,0,.25)); border: 1px solid rgba(255,255,255,.07); border-radius: 4px; }
    .wow-wrap .fsk-row.dim { opacity: .55; }
    .wow-wrap .fsk-ico { width: 38px; height: 38px; flex-shrink: 0; border-radius: 4px; border: 1px solid #000; box-shadow: 0 0 0 1px rgba(255,209,0,.35), inset 0 0 6px rgba(0,0,0,.6); display: block; }
    .wow-wrap .fsk-row.small .fsk-ico { width: 28px; height: 28px; }
    .wow-wrap .fsk-main { flex: 1; min-width: 0; }
    .wow-wrap .fsk-name { display: flex; align-items: baseline; gap: 8px; font-size: 13px; color: #f4e7c5; text-shadow: 0 1px 1px #000; margin-bottom: 4px; }
    .wow-wrap .fsk-title { font-size: 11px; color: #9d9d9d; }
    .wow-wrap .fsk-tag { margin-left: auto; font-family: var(--wow-mono); font-size: 10px; letter-spacing: .5px; }
    .wow-wrap .fsk-bar { position: relative; height: 16px; background: #0a0a0a; border: 1px solid #5a4a2a; border-radius: 2px; box-shadow: inset 0 1px 3px rgba(0,0,0,.9); overflow: hidden; }
    .wow-wrap .fsk-row.small .fsk-bar { height: 13px; }
    .wow-wrap .fsk-fill { position: absolute; inset: 0 auto 0 0; background: linear-gradient(180deg, #4f7bd9 0%, #2850b8 45%, #1a3a8f 100%); box-shadow: inset 0 1px 0 rgba(255,255,255,.35); }
    .wow-wrap .fsk-fill.cap { background: linear-gradient(180deg, #d9a74f 0%, #b8862a 45%, #8f621a 100%); }
    .wow-wrap .fsk-fill.max { background: linear-gradient(180deg, #5fd16a 0%, #2f9a3c 45%, #1f6e2a 100%); }
    .wow-wrap .fsk-num { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; color: #fff; text-shadow: 0 0 2px #000, 0 1px 1px #000; }
    .wow-wrap .dungeon-row { display: flex; align-items: center; gap: 10px; background: var(--wow-surface2); border: 1px solid var(--wow-border); border-radius: 4px; padding: 8px 12px; }
    .wow-wrap .dungeon-icon { font-size: 16px; flex-shrink: 0; }
    .wow-wrap .dungeon-name { flex: 1; font-family: var(--wow-display); font-size: 13px; font-weight: 600; }
    .wow-wrap .dungeon-status { font-family: var(--wow-mono); font-size: 10px; padding: 2px 6px; border-radius: 3px; }
    .wow-wrap .ds-unlocked { background: var(--wow-green-dim); color: var(--wow-green); border: 1px solid rgba(34,197,94,0.3); }
    .wow-wrap .ds-locked   { background: var(--wow-surface); color: var(--wow-muted); border: 1px solid var(--wow-border); }
    .wow-wrap .ds-current  { background: var(--wow-accent-dim); color: var(--wow-accent); border: 1px solid rgba(0,200,255,0.3); }
    
    .wow-wrap .char-bar { background: var(--wow-surface2); border-bottom: 1px solid var(--wow-border); padding: 0 20px; display: flex; align-items: stretch; position: sticky; top: 122px; z-index: 180; overflow: hidden; }
    .wow-wrap .char-bar-overview { display: flex; align-items: center; flex-shrink: 0; padding: 0 14px 0 0; margin-right: 4px; border-right: 1px solid var(--wow-border2); }
    .wow-wrap .char-bar-scroll { display: flex; align-items: center; gap: 0; overflow-x: auto; flex: 1; scrollbar-width: none; -ms-overflow-style: none; }
    .wow-wrap .char-bar-scroll::-webkit-scrollbar { display: none; }
    .wow-wrap .char-group { display: flex; align-items: stretch; flex-shrink: 0; border-right: 1px solid var(--wow-border); padding: 0 4px; }
    .wow-wrap .char-group:last-child { border-right: none; }
    .wow-wrap .char-group-inner { display: flex; flex-direction: column; justify-content: center; gap: 0; }
    .wow-wrap .char-group-label { font-family: var(--wow-mono); font-size: 8px; color: var(--wow-muted); letter-spacing: 1.5px; text-transform: uppercase; padding: 4px 8px 0; line-height: 1; }
    .wow-wrap .char-group-chips { display: flex; align-items: center; gap: 3px; padding: 4px 4px 4px; }
    .wow-wrap .char-chip { display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 4px; border: 1px solid transparent; background: transparent; cursor: pointer; transition: all 0.15s; font-family: var(--wow-display); font-size: 13px; font-weight: 600; color: var(--wow-muted); white-space: nowrap; flex-shrink: 0; }
    .wow-wrap .char-chip:hover { border-color: var(--wow-border2); color: var(--wow-text); background: var(--wow-bg); }
    .wow-wrap .char-chip.active { border-color: var(--wow-accent); color: var(--wow-text); background: var(--wow-accent-dim); box-shadow: 0 0 8px rgba(0,200,255,0.1); }
    .wow-wrap .char-chip.is-main.active { border-color: var(--wow-gold); background: var(--wow-gold-dim); }
    .wow-wrap .char-chip.is-alt { font-size: 12px; opacity: 0.75; }
    .wow-wrap .char-chip.is-alt:hover, .wow-wrap .char-chip.is-alt.active { opacity: 1; }
    .wow-wrap .char-chip .chip-avatar { width: 20px; height: 20px; border-radius: 3px; object-fit: cover; background: var(--wow-border2); flex-shrink: 0; }
    .wow-wrap .char-chip.is-main .chip-avatar { width: 24px; height: 24px; border-radius: 4px; }
    .wow-wrap .char-chip .chip-dot { width: 5px; height: 5px; border-radius: 50%; flex-shrink: 0; }
    .wow-wrap .char-chip .chip-dot.online { background: var(--wow-green); box-shadow: 0 0 4px var(--wow-green); }
    .wow-wrap .char-chip .chip-dot.offline { background: var(--wow-border2); }
    .wow-wrap .overview-chip { display: flex; align-items: center; gap: 7px; padding: 8px 12px; font-family: var(--wow-display); font-size: 13px; font-weight: 600; color: var(--wow-muted); cursor: pointer; border-radius: 4px; transition: all 0.15s; white-space: nowrap; border: 1px solid transparent; }
    .wow-wrap .overview-chip:hover, .wow-wrap .overview-chip.active { color: var(--wow-text); border-color: var(--wow-border2); background: var(--wow-bg); }
    
    .wow-wrap .skel { background: linear-gradient(90deg, var(--wow-surface2) 25%, var(--wow-border) 50%, var(--wow-surface2) 75%); background-size: 200% 100%; animation: wow-shimmer 1.4s infinite; border-radius: 4px; }
    @keyframes wow-shimmer { 0%{background-position:200% 0} 100%{background-position:-200% 0} }
    @keyframes ptr-spin { 0%{transform:rotate(0deg)} 100%{transform:rotate(360deg)} }
    .wow-ptr { display:flex; align-items:center; justify-content:center; overflow:hidden; transition:height 0.15s ease, opacity 0.15s ease; }
    .wow-ptr-icon { font-size:18px; color:var(--wow-muted); transition:transform 0.15s; }
    .wow-ptr-icon.ready { color:var(--wow-accent); }
    .wow-ptr-icon.spinning { animation:ptr-spin 0.8s linear infinite; color:var(--wow-accent); }
    .wow-wrap .col-main { display: flex; flex-direction: column; gap: 14px; flex: 1; min-width: 0; }
    .wow-wrap .col-side { display: flex; flex-direction: column; gap: 14px; width: 340px; flex-shrink: 0; }
    .wow-wrap .wow-layout { display: flex; gap: 16px; padding: 16px 20px; max-width: 1400px; margin: 0 auto; }
    @media (max-width: 1000px) { .wow-wrap .wow-layout { flex-direction: column; } .wow-wrap .col-side { width: 100%; order: -1; } }
    
    .wow-wrap .affix-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .wow-wrap .affix-pill { display: flex; align-items: center; gap: 10px; background: var(--wow-surface2); border: 1px solid var(--wow-border2); border-radius: 4px; padding: 8px 12px; flex: 1; min-width: 160px; }
    .wow-wrap .affix-icon { width: 34px; height: 34px; border-radius: 4px; border: 1px solid var(--wow-border2); object-fit: cover; flex-shrink: 0; background: var(--wow-bg); }
    .wow-wrap .affix-name { font-family: var(--wow-display); font-size: 14px; font-weight: 600; }
    .wow-wrap .affix-desc { font-size: 10px; color: var(--wow-muted); margin-top: 2px; line-height: 1.4; }
    
    .wow-wrap .roster-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 12px; }
    .wow-wrap .player-card { background: var(--wow-surface2); border: 1px solid var(--wow-border2); border-radius: var(--wow-radius); overflow: hidden; transition: border-color 0.15s; }
    .wow-wrap .player-card:hover { border-color: var(--wow-border); }
    .wow-wrap .player-card-bar { height: 3px; }
    .wow-wrap .player-card-bar.dk { background: linear-gradient(90deg,#C41E3A,#8B0000); box-shadow: 0 0 8px rgba(196,30,58,0.4); }
    .wow-wrap .player-card-bar.mage { background: linear-gradient(90deg,#3FC7EB,#1a8fa8); }
    .wow-wrap .player-card-bar.hunter { background: linear-gradient(90deg,#AAD372,#6a9a3a); }
    .wow-wrap .player-card-bar.paladin { background: linear-gradient(90deg,#F48CBA,#c45a8a); }
    .wow-wrap .player-card-bar.warrior { background: linear-gradient(90deg,#C69B3A,#8a6a1a); }
    .wow-wrap .player-card-bar.priest { background: linear-gradient(90deg,#FFFFFF,#aaaaaa); }
    .wow-wrap .player-card-bar.druid { background: linear-gradient(90deg,#FF7C0A,#c04a00); }
    .wow-wrap .player-card-bar.rogue { background: linear-gradient(90deg,#FFF468,#c0b030); }
    .wow-wrap .player-card-bar.shaman { background: linear-gradient(90deg,#0070DD,#004a99); }
    .wow-wrap .player-card-bar.warlock { background: linear-gradient(90deg,#8788EE,#5555bb); }
    .wow-wrap .player-card-bar.monk { background: linear-gradient(90deg,#00FF98,#009955); }
    .wow-wrap .player-card-bar.dh { background: linear-gradient(90deg,#A330C9,#6a0099); }
    .wow-wrap .player-card-bar.evoker { background: linear-gradient(90deg,#33937F,#1a6055); }
    .wow-wrap .player-card-bar.default { background: var(--wow-border2); }
    
    .wow-wrap .player-main { padding: 12px 14px; display: flex; align-items: center; gap: 12px; cursor: pointer; transition: background 0.15s; }
    .wow-wrap .player-main:hover { background: rgba(255,255,255,0.03); }
    .wow-wrap .player-main-avatar { width: 52px; height: 52px; border-radius: 5px; object-fit: cover; flex-shrink: 0; background: var(--wow-bg); border: 1px solid var(--wow-border2); }
    .wow-wrap .player-main-info { flex: 1; min-width: 0; }
    .wow-wrap .player-name-row { display: flex; align-items: center; gap: 8px; margin-bottom: 1px; }
    .wow-wrap .player-name { font-family: var(--wow-mono); font-size: 10px; color: var(--wow-muted); letter-spacing: 2px; text-transform: uppercase; }
    .wow-wrap .player-online-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--wow-green); box-shadow: 0 0 4px var(--wow-green); flex-shrink: 0; }
    .wow-wrap .player-online-dot.offline { background: var(--wow-border2); box-shadow: none; }
    .wow-wrap .char-name { font-family: var(--wow-display); font-size: 18px; font-weight: 700; line-height: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .wow-wrap .char-sub { font-size: 11px; color: var(--wow-muted); margin-top: 3px; }
    .wow-wrap .char-stats { display: flex; gap: 5px; margin-top: 7px; flex-wrap: wrap; }
    .wow-wrap .cs { font-family: var(--wow-mono); font-size: 10px; padding: 2px 7px; border-radius: 3px; }
    .wow-wrap .cs-ilvl { background: var(--wow-gold-dim); color: var(--wow-gold); border: 1px solid rgba(240,180,41,0.3); }
    .wow-wrap .cs-score { background: var(--wow-accent-dim); color: var(--wow-accent); border: 1px solid rgba(0,200,255,0.3); }
    .wow-wrap .cs-raid { background: var(--wow-green-dim); color: var(--wow-green); border: 1px solid rgba(34,197,94,0.3); }
    
    .wow-wrap .main-nav-btn { display: flex; flex-direction: column; gap: 4px; flex-shrink: 0; }
    .wow-wrap .nav-btn { font-family: var(--wow-mono); font-size: 9px; letter-spacing: 1px; padding: 4px 8px; border-radius: 3px; border: 1px solid var(--wow-border2); color: var(--wow-muted); cursor: pointer; transition: all 0.15s; text-align: center; white-space: nowrap; }
    .wow-wrap .nav-btn:hover { border-color: var(--wow-accent); color: var(--wow-accent); background: var(--wow-accent-dim); }
    .wow-wrap .nav-btn.pve:hover { border-color: var(--wow-accent); color: var(--wow-accent); }
    .wow-wrap .nav-btn.pvp:hover { border-color: var(--wow-purple); color: var(--wow-purple); background: rgba(168,85,247,0.08); }
    .wow-wrap .nav-btn.lvl:hover { border-color: var(--wow-green); color: var(--wow-green); background: var(--wow-green-dim); }
    
    .wow-wrap .player-alts { border-top: 1px solid var(--wow-border); padding: 8px 14px; display: flex; align-items: center; gap: 6px; background: rgba(0,0,0,0.15); flex-wrap: wrap; }
    .wow-wrap .alts-label { font-family: var(--wow-mono); font-size: 9px; color: var(--wow-muted); letter-spacing: 1.5px; text-transform: uppercase; flex-shrink: 0; margin-right: 2px; }
    .wow-wrap .alt-chip { display: flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 3px; border: 1px solid var(--wow-border); background: var(--wow-bg); cursor: pointer; font-family: var(--wow-display); font-size: 11px; font-weight: 600; color: var(--wow-muted); transition: all 0.15s; }
    .wow-wrap .alt-chip:hover { border-color: var(--wow-border2); color: var(--wow-text); }
    .wow-wrap .alt-chip img { width: 16px; height: 16px; border-radius: 2px; object-fit: cover; }
  `;
  document.head.appendChild(style);
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function lastSeenStr(cacheEntry) {
  const ts = cacheEntry?._bnet?.charStatus?.last_login_timestamp;
  if (!ts) return null;
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// Per-browser "have I looked at this" watermark for Recent Activity - not
// shared/synced state, just enough to stop re-highlighting the same items
// every time the card re-renders. Kept outside the component so remounting
// WowOverview (e.g. switching away and back to Overview) does not reset it
// mid-session; only a real page load re-reads it from localStorage.
let wowActivitySeenAt = null;
function loadWowActivitySeenAt() {
  if (wowActivitySeenAt != null) return wowActivitySeenAt;
  try {
    wowActivitySeenAt = Number(localStorage.getItem('gzn_wow_activity_seen_at')) || 0;
  } catch (e) {
    wowActivitySeenAt = 0;
  }
  return wowActivitySeenAt;
}

// ── Sub-components ───────────────────────────────────────────────────────────
function WowOverview({ characters, charCacheRef, affixCacheRef, onSelectChar, onSubTab, dataTick, addon, isForever = false }) {
  // Addon rows are keyed "Name-Realm"; roster rows carry name + realm separately.
  const addonBy = {};
  for (const ac of (addon?.characters || [])) {
    if (ac.name && ac.realm) addonBy[`${ac.name}-${ac.realm}`.toLowerCase()] = ac;
  }
  const players = {};
  characters.forEach((c, i) => {
    const p = c.player_name || c.display_name;
    if (!players[p]) players[p] = { main: null, alts: [] };
    if (c.is_main) players[p].main = { c, i };
    else           players[p].alts.push({ c, i });
  });

  Object.values(players).forEach(p => {
    if (!p.main && p.alts.length) p.main = p.alts.shift();
  });

  const getClassBarKey = (cls) => {
    if (!cls) return 'default';
    const c = cls.toLowerCase();
    if (c.includes('death knight')) return 'dk';
    if (c.includes('demon hunter')) return 'dh';
    if (c.includes('evoker'))       return 'evoker';
    return c.split(' ')[0] || 'default';
  };

  const renderRosterCard = ([playerName, { main, alts }]) => {
    if (!main) return null;
    const { c, i } = main;
    const cacheKey = `${c.region}-${c.realm}-${c.name}`;
    const rio = charCacheRef.current[cacheKey];

    const ilvl = rio?.gear?.item_level_equipped ?? '—';
    const score = rio?.mythic_plus_scores_by_season?.[0]?.scores?.all;
    const lastSeen = lastSeenStr(charCacheRef.current[cacheKey]);
    const title = charCacheRef.current[cacheKey]?._bnet?.profile?.active_title?.display_string;

    const raidSummary = (prog) => {
      if (!prog) return '—';
      const raids = Object.entries(prog);
      for (let i = raids.length - 1; i >= 0; i--) {
        const data = raids[i][1];
        if (data.mythic_bosses_killed > 0) return `${data.mythic_bosses_killed}/${data.total_bosses}M`;
        if (data.heroic_bosses_killed > 0) return `${data.heroic_bosses_killed}/${data.total_bosses}H`;
        if (data.normal_bosses_killed > 0) return `${data.normal_bosses_killed}/${data.total_bosses}N`;
      }
      return '—';
    };
    const raid = raidSummary(rio?.raid_progression);
    const ad = addonBy[`${c.display_name}-${c.realm}`.toLowerCase()];
    const barKey = getClassBarKey(c.class);
    const achieveMeta = rio?.raid_achievement_meta || {};
    const latestRaidKey = Object.keys(achieveMeta).pop();
    const latestMeta = latestRaidKey ? achieveMeta[latestRaidKey] : null;

    return html`
      <div class="player-card">
        <div class="player-card-bar ${barKey}"></div>
        <div class="player-main" onClick=${() => { onSelectChar(i); onSubTab('world'); }}>
          <img class="player-main-avatar" src=${charAvatar(c, charCacheRef)} onError=${e => e.target.style.opacity='0.3'} />
          <div class="player-main-info">
            <div class="player-name-row">
              <div class="player-name">${playerName}</div>
              <div class="player-online-dot offline" title=${lastSeen ? `Last online ${lastSeen}` : 'Last login unknown'}></div>
              ${lastSeen ? html`<span style="font-size:10px;color:var(--wow-muted);margin-left:4px;">${lastSeen}</span>` : ''}
            </div>
            <div class="char-name">
              ${c.display_name} ${c.is_main ? html`<span style="font-size:12px;color:var(--wow-gold);">★</span>` : ''}
              ${latestMeta?.has_ce ? html`<span title="Cutting Edge" style="font-size:9px;padding:1px 4px;border-radius:2px;background:linear-gradient(135deg,#a335ee,#ff8000);color:#fff;font-weight:700;margin-left:4px;">CE</span>` : (latestMeta?.has_aotc ? html`<span title="Ahead of the Curve" style="font-size:9px;padding:1px 4px;border-radius:2px;background:rgba(0,200,255,0.15);border:1px solid var(--wow-accent);color:var(--wow-accent);font-weight:700;margin-left:4px;">AotC</span>` : '')}
            </div>
            ${title ? html`<div style="font-size:10px;color:var(--wow-gold);opacity:0.8;margin-bottom:2px;font-style:italic;">${title.replace('{name}', c.display_name)}</div>` : ''}
            <div class="char-sub">${c.spec||''} ${c.class||''} · ${c.realm}</div>
            <div class="char-stats">
              <span class="cs cs-ilvl">${ilvl} ilvl</span>
              ${score ? html`<span class="cs cs-score">${Math.round(score)} M+</span>` : ''}
              ${raid !== '—' ? html`<span class="cs cs-raid">${raid}</span>` : ''}
              ${ad?.gold != null ? html`<span class="cs cs-gold" style="color:var(--wow-gold);">${goldStr(ad.gold)} g</span>` : ''}
              ${ad?.keystone?.level ? html`<span class="cs cs-key" style="color:var(--wow-accent);">🗝 +${ad.keystone.level}</span>` : ''}
            </div>
          </div>
          <div class="main-nav-btn">
            <div class="nav-btn pve" onClick=${e => { e.stopPropagation(); onSelectChar(i); onSubTab('pve'); }}>⚔ PVE</div>
            <div class="nav-btn pvp" onClick=${e => { e.stopPropagation(); onSelectChar(i); onSubTab('pvp'); }}>🏆 PVP</div>
            <div class="nav-btn lvl" onClick=${e => { e.stopPropagation(); onSelectChar(i); onSubTab('world'); }}>🌍 COLL</div>
          </div>
        </div>
        ${alts.length > 0 ? html`
          <div class="player-alts">
            <div class="alts-label">Alts</div>
            ${alts.map(({ c: ac, i: ai }) => html`
              <div class="alt-chip" onClick=${(e) => { e.stopPropagation(); onSelectChar(ai); onSubTab('world'); }} title="${ac.display_name} · ${ac.spec||''} ${ac.class||''} · ${ac.realm}">
                <img src=${charAvatar(ac, charCacheRef)} onError=${e => e.target.style.display='none'} />
                ${ac.display_name}
              </div>
            `)}
          </div>
        ` : ''}
      </div>
    `;
  };

  const affixes = affixCacheRef.current?.affix_details || [];

  const activities = [];
  characters.forEach(c => {
    const cacheKey = `${c.region}-${c.realm}-${c.name}`;
    const cache = charCacheRef.current[cacheKey];
    if (!cache) return;
    
    if (cache.mythic_plus_recent_runs) {
      cache.mythic_plus_recent_runs.forEach(run => {
        if (run.completed_at) {
          activities.push({ type: 'mplus', char: c, ts: new Date(run.completed_at).getTime(), run });
        }
      });
    }
    if (cache._bnet?.achievements?.recent_events) {
      cache._bnet.achievements.recent_events.forEach(ev => {
        activities.push({ type: 'achievement', char: c, ts: ev.timestamp, achievement: ev.achievement });
      });
    }
  });
  activities.sort((a, b) => b.ts - a.ts);
  const recentActivities = activities.slice(0, 15);
  // Compare against the watermark from BEFORE this render marks it seen below -
  // otherwise the very item that just arrived would never get to flash as new.
  const seenAt = loadWowActivitySeenAt();

  // Mark everything currently showing as seen once it's actually been
  // rendered (not on every re-render from an unrelated dataTick bump) - a
  // ref that only fires the localStorage write when the newest timestamp
  // actually advances.
  const newestTs = recentActivities[0]?.ts || 0;
  const lastMarkedRef = useRef(0);
  useEffect(() => {
    if (newestTs > lastMarkedRef.current) {
      lastMarkedRef.current = newestTs;
      wowActivitySeenAt = newestTs;
      try { localStorage.setItem('gzn_wow_activity_seen_at', String(newestTs)); } catch (e) {}
    }
  }, [newestTs]);

  const renderActivity = (act) => {
    const diffMs = Date.now() - act.ts;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    let timeStr = 'Just now';
    if (diffDays > 0) timeStr = `${diffDays}d ago`;
    else if (diffHours > 0) timeStr = `${diffHours}h ago`;
    else if (diffMins > 0) timeStr = `${diffMins}m ago`;

    const isNew = act.ts > seenAt;
    const rowStyle = `display:flex;align-items:center;gap:10px;padding:8px 10px;background:${isNew ? 'var(--wow-accent-dim)' : 'var(--wow-surface2)'};border:1px solid ${isNew ? 'var(--wow-accent)' : 'var(--wow-border2)'};border-radius:4px;margin-bottom:6px;`;
    const newPill = isNew ? html`<div style="font-family:var(--wow-mono);font-size:9px;font-weight:700;letter-spacing:1px;color:var(--wow-bg);background:var(--wow-accent);border-radius:3px;padding:2px 5px;">NEW</div>` : '';

    if (act.type === 'mplus') {
      const timed = act.run.num_keystone_upgrades > 0;
      return html`<div style="${rowStyle}"><div style="width:24px;height:24px;border-radius:3px;background:var(--wow-bg);display:flex;align-items:center;justify-content:center;font-size:12px;">🗝️</div><div style="flex:1;min-width:0;"><div style="font-family:var(--wow-display);font-size:12px;font-weight:600;"><span style="color:var(--wow-accent);cursor:pointer;" onClick=${() => { onSelectChar(characters.indexOf(act.char)); onSubTab('pve'); }}>${act.char.display_name}</span> completed +${act.run.mythic_level} ${act.run.dungeon}</div><div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${timeStr}</div></div>${newPill}<div style="font-size:12px;color:${timed ? 'var(--wow-green)' : 'var(--wow-red)'};">${timed ? '✓' : '✗'}</div></div>`;
    } else if (act.type === 'achievement') {
      return html`<div style="${rowStyle}"><div style="width:24px;height:24px;border-radius:3px;background:var(--wow-bg);display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 0 6px rgba(240,180,41,0.2);">🏆</div><div style="flex:1;min-width:0;"><div style="font-family:var(--wow-display);font-size:12px;font-weight:600;"><span style="color:var(--wow-accent);cursor:pointer;" onClick=${() => { onSelectChar(characters.indexOf(act.char)); onSubTab('world'); }}>${act.char.display_name}</span> earned <a href="https://www.wowhead.com/achievement=${act.achievement.id}" target="_blank" style="color:var(--wow-gold);text-decoration:none;" data-wowhead="achievement=${act.achievement.id}">${act.achievement.name}</a></div><div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${timeStr}</div></div>${newPill}</div>`;
    }
  };

  return html`
    <div class="wow-layout">
      <div class="col-main">
        ${!isForever && html`<div class="wow-card">
          <div class="card-header">
            <div class="card-title"><div class="dot"></div> This Week's Affixes</div>
          </div>
          <div class="card-body">
            <div class="affix-row">
              ${affixes.length > 0 ? affixes.slice(0,4).map(a => html`
                <div class="affix-pill">
                  <img class="affix-icon" src="https://wow.zamimg.com/images/wow/icons/medium/${a.icon}.jpg" onError=${e => e.target.style.display='none'} />
                  <div>
                    <div class="affix-name">${a.name}</div>
                    <div class="affix-desc">${(a.description||'').slice(0,65)}${(a.description||'').length>65?'…':''}</div>
                  </div>
                </div>
              `) : html`
                <div class="affix-pill skel" style="height:52px;"></div>
                <div class="affix-pill skel" style="height:52px;"></div>
                <div class="affix-pill skel" style="height:52px;"></div>
              `}
            </div>
          </div>
        </div>`}

        <div class="wow-card">
          <div class="card-header">
            <div class="card-title"><div class="dot"></div> Roster</div>
          </div>
          <div class="card-body">
            <div class="roster-grid">
              ${Object.keys(players).length > 0 ? Object.entries(players).map(renderRosterCard) : html`
                <div class="empty" style="grid-column: 1/-1;">No characters found. Add some in My Account!</div>
              `}
            </div>
          </div>
        </div>
      </div>
      
      <div class="col-side">
        <div class="wow-card">
          <div class="card-header">
            <div class="card-title"><div class="dot"></div> Quick Stats</div>
          </div>
          <div class="card-body">
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;margin-bottom:6px;">
              <span style="font-family:var(--wow-display);font-size:12px;font-weight:600;">Players</span>
              <span style="font-family:var(--wow-mono);font-size:14px;color:var(--wow-text);">${Object.keys(players).length}</span>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;margin-bottom:6px;">
              <span style="font-family:var(--wow-display);font-size:12px;font-weight:600;">Characters</span>
              <span style="font-family:var(--wow-mono);font-size:14px;color:var(--wow-text);">${characters.length}</span>
            </div>
          </div>
        </div>
        <div class="wow-card">
          <div class="card-header">
            <div class="card-title"><div class="dot"></div> Recent Activity</div>
          </div>
          <div class="card-body" style="max-height:480px;overflow-y:auto;padding:10px;">
            ${Object.keys(charCacheRef.current).length === 0 && characters.length > 0 ? html`
              <div class="skel" style="height:48px;margin-bottom:8px;border-radius:4px;"></div>
              <div class="skel" style="height:48px;margin-bottom:8px;border-radius:4px;"></div>
              <div class="skel" style="height:48px;margin-bottom:8px;border-radius:4px;"></div>
            ` : (recentActivities.length > 0 ? recentActivities.map(renderActivity) : html`<div class="empty">No recent activity found.</div>`)}
          </div>
        </div>
      </div>
    </div>
  `;
}

// WoW Forever is vanilla-based: zone and dungeon level ranges as in the
// original game. Forever's new zones (Mount Hyjal, Zephras Isle, Riverglades)
// and its new dungeons/raids are left out until their level ranges are known.
// Dungeon art: tile images from Blizzard's Classic dungeon journal
// (journal-expansion 68, media/journal-instance), served by their render CDN.
const ZT = 'https://render.worldofwarcraft.com/us/zones/';
// Forever's new content (Zephras Isle, Riverglades, Shen'dralas, Mount Hyjal,
// Krol'dok Stronghold, Hyjal Summit, Barrow Deeps): ranges from community
// guides 2026-11 (Wowhead, outputlag, vaultalts), not yet from Blizzard data.
const FOREVER_ZONES = [
  { name: 'Starting zones', min: 1, max: 10 },
  { name: 'Zephras Isle (Skyborne start)', min: 1, max: 12, isNew: true },
  { name: 'Westfall · Loch Modan · Darkshore · The Barrens · Silverpine Forest', min: 10, max: 20 },
  { name: 'Redridge Mountains', min: 15, max: 25 },
  { name: 'Ashenvale · Stonetalon Mountains', min: 18, max: 30 },
  { name: 'Wetlands · Duskwood · Hillsbrad Foothills', min: 20, max: 30 },
  { name: 'Thousand Needles', min: 25, max: 35 },
  { name: 'Arathi Highlands · Alterac Mountains · Desolace', min: 30, max: 40 },
  { name: 'Stranglethorn Vale', min: 30, max: 45 },
  { name: 'Riverglades', min: 35, max: 45, isNew: true },
  { name: 'Dustwallow Marsh · Badlands · Swamp of Sorrows', min: 35, max: 45 },
  { name: "Shen'dralas", min: 38, max: 45, isNew: true },
  { name: 'Tanaris · Feralas · The Hinterlands', min: 40, max: 50 },
  { name: 'Searing Gorge', min: 43, max: 50 },
  { name: "Un'Goro Crater · Azshara · Blasted Lands · Felwood", min: 48, max: 55 },
  { name: 'Burning Steppes', min: 50, max: 58 },
  { name: 'Winterspring · Western Plaguelands', min: 53, max: 60 },
  { name: 'Mount Hyjal', min: 55, max: 60, isNew: true },
  { name: 'Eastern Plaguelands · Silithus', min: 55, max: 60 },
];
// Dungeons: names and ranges from the Forever client build 1.60.1.71139 (as packaged in the
// Forever Leveling Guide addon's wowF_Mazmorras.lua, 2026-11-30), except Razorfen Downs and
// Uldaman: the client lists 25-46 and 30-51 (entry level, not a sensible "go now" range),
// so they keep the community ranges. faction: 'H'/'A' = that side only.
const FOREVER_DUNGEONS = [
  { name: 'Ragefire Chasm', min: 13, max: 18, faction: 'H', tile: ZT + 'ragefire-chasm-small.jpg' },
  { name: 'Hall of Thanes', min: 13, max: 20, isNew: true },
  { name: 'Ruins of Lordaeron', min: 15, max: 22, isNew: true },
  { name: 'Wailing Caverns', min: 15, max: 24, tile: ZT + 'wailing-caverns-small.jpg' },
  { name: 'The Deadmines', min: 17, max: 26, tile: ZT + 'deadmines-small.jpg' },
  { name: 'Shadowfang Keep', min: 20, max: 30, tile: ZT + 'shadowfang-keep-small.jpg' },
  { name: 'Blackfathom Deeps', min: 24, max: 32, tile: ZT + 'blackfathom-deeps-small.jpg' },
  { name: 'The Stockade', min: 24, max: 32, faction: 'A', tile: ZT + 'the-stockade-small.jpg' },
  { name: 'Excavation Site: Wetlands', min: 26, max: 31, isNew: true },
  { name: 'City of Dalaran', min: 28, max: 35, isNew: true },
  { name: 'Gnomeregan', min: 29, max: 38, tile: ZT + 'gnomeregan-small.jpg' },
  { name: 'Razorfen Kraul', min: 29, max: 38, tile: ZT + 'razorfen-kraul-small.jpg' },
  { name: 'Scarlet Monastery: Graveyard', min: 30, max: 38, tile: ZT + 'scarlet-monastery-small.jpg' },
  { name: 'Scarlet Monastery: Library', min: 33, max: 41, tile: ZT + 'scarlet-monastery-small.jpg' },
  { name: 'The Drowned City', min: 35, max: 42, isNew: true },
  { name: 'Scarlet Monastery: Armory', min: 36, max: 44, tile: ZT + 'scarlet-monastery-small.jpg' },
  { name: 'Razorfen Downs', min: 37, max: 46, tile: ZT + 'razorfen-downs-small.jpg' },
  { name: 'Scarlet Monastery: Cathedral', min: 38, max: 46, tile: ZT + 'scarlet-monastery-small.jpg' },
  { name: "Krol'dok Stronghold", min: 40, max: 47, isNew: true },
  { name: 'Uldaman', min: 41, max: 51, tile: ZT + 'uldaman-small.jpg' },
  { name: "Zul'Farrak", min: 44, max: 54, tile: ZT + 'zulfarrak-small.jpg' },
  { name: 'Maraudon', min: 46, max: 55, tile: ZT + 'maraudon-small.jpg' },
  { name: 'Alcaz Prison', min: 48, max: 55, isNew: true },
  { name: 'Sunken Temple', min: 50, max: 60, tile: ZT + 'the-temple-of-atalhakkar-small.jpg' },
  { name: 'Blackrock Depths', min: 52, max: 60, tile: ZT + 'blackrock-depths-small.jpg' },
  { name: 'Dire Maul: East', min: 54, max: 60, tile: ZT + 'dire-maul-small.jpg' },
  { name: 'Blackmaw Hold', min: 55, max: 60, isNew: true },
  { name: 'Lower Blackrock Spire', min: 55, max: 60, tile: ZT + 'lower-blackrock-spire-small.jpg' },
  { name: 'Dire Maul: North', min: 56, max: 60, tile: ZT + 'dire-maul-small.jpg' },
  { name: 'Dire Maul: West', min: 56, max: 60, tile: ZT + 'dire-maul-small.jpg' },
  { name: 'Scholomance', min: 58, max: 60, tile: ZT + 'scholomance-small.jpg' },
  { name: 'Stratholme', min: 58, max: 60, tile: ZT + 'stratholme-small.jpg' },
  { name: "The Shaper's Terrace", min: 58, max: 60, isNew: true },
  { name: 'Upper Blackrock Spire', min: 59, max: 60, tile: ZT + 'lower-blackrock-spire-small.jpg' },
  { name: 'Barrow Deeps (10-player raid)', min: 60, max: 60, raid: true, isNew: true },
  { name: 'Hyjal Summit (20-player raid)', min: 60, max: 60, raid: true, isNew: true },
  { name: "Onyxia's Lair", min: 60, max: 60, raid: true },
  { name: "Zul'Gurub", min: 60, max: 60, raid: true },
  { name: 'Molten Core', min: 60, max: 60, raid: true, tile: ZT + 'molten-core-small.jpg' },
  { name: 'Blackwing Lair', min: 60, max: 60, raid: true, tile: ZT + 'blackwing-lair-small.jpg' },
  { name: "Ruins of Ahn'Qiraj", min: 60, max: 60, raid: true, tile: ZT + 'ruins-of-ahnqiraj-small.jpg' },
  { name: "Temple of Ahn'Qiraj", min: 60, max: 60, raid: true, tile: ZT + 'temple-of-ahnqiraj-small.jpg' },
  { name: 'Naxxramas', min: 60, max: 60, raid: true },
];
// Zones and dungeons that fit a level right now (Hub "where to level").
function foreverSuggestions(lvl, faction) {
  const side = /^h/i.test(faction || '') ? 'H' : /^a/i.test(faction || '') ? 'A' : null;
  const fits = r => lvl >= r.min - 1 && lvl <= r.max && !(side && r.faction && r.faction !== side);
  return {
    zones: FOREVER_ZONES.filter(fits).slice(-3),
    dungeons: FOREVER_DUNGEONS.filter(d => !d.raid && fits(d)).slice(-3),
  };
}
function getForeverZoneProgress(lvl) {
  return FOREVER_ZONES.map(z => ({ ...z, name: z.isNew ? `${z.name} · NEW` : z.name, done: lvl >= z.max }));
}
function getForeverDungeonUnlocks(lvl) {
  return FOREVER_DUNGEONS.map(d => {
    const status = lvl < d.min ? 'ds-locked' : lvl <= d.max ? 'ds-current' : 'ds-unlocked';
    const label = lvl < d.min ? `LVL ${d.min}` : lvl <= d.max ? 'GOOD NOW' : 'OUTLEVELED';
    return { name: `${d.name}${d.raid ? '' : ` (${d.min}–${d.max})`}${d.faction ? (d.faction === 'H' ? ' · Horde' : ' · Alliance') : ''}${d.isNew ? ' · NEW' : ''}`, icon: d.raid ? '🏰' : '🗡️', tile: d.tile, status, label };
  });
}

function getZoneProgress(lvl) {
  return [
    { name: 'The War Within — Isle of Dorn',      min: 70, max: 72, done: lvl >= 72 },
    { name: 'The War Within — The Ringing Deeps', min: 72, max: 74, done: lvl >= 74 },
    { name: 'The War Within — Hallowfall',        min: 74, max: 76, done: lvl >= 76 },
    { name: 'The War Within — Azj-Kahet',         min: 76, max: 80, done: lvl >= 80 },
  ];
}

function getDungeonUnlocks(lvl) {
  const status = (min) => lvl >= min ? (lvl === min ? 'ds-current' : 'ds-unlocked') : 'ds-locked';
  const label  = (min) => lvl >= min ? (lvl === min ? 'IN PROGRESS' : 'UNLOCKED') : 'LOCKED';
  return [
    { name: 'Normal Dungeons',  icon: '🗡️', status: status(10),  label: label(10)  },
    { name: 'Heroic Dungeons',  icon: '⚔️',  status: status(70),  label: label(70)  },
    { name: 'Mythic Dungeons',  icon: '💀',  status: status(70),  label: label(70)  },
    { name: 'Delves',           icon: '⛏️',  status: status(70),  label: label(70)  },
    { name: 'Mythic+ (Season)', icon: '🔑',  status: status(90),  label: label(90)  },
    { name: 'LFR Raid',         icon: '🏰',  status: status(90),  label: label(90)  },
    { name: 'Normal Raid',      icon: '🏰',  status: status(90),  label: label(90)  },
    { name: 'Heroic Raid',      icon: '🏰',  status: status(90),  label: label(90)  },
    { name: 'Mythic Raid',      icon: '👑',  status: status(90),  label: label(90)  },
  ];
}

// Professions + the materials calculator - split out of WowWorld (2026-09-11)
// once Collections grew to 9 cards; this one is a self-contained subsystem
// (its own recipe-detail fetch, its own expand/search state) and deserved a
// tab of its own rather than another card in an already-thick list.
// Forever professions come from the addon's skill lines (C_SkillInfo):
// vanilla-style ranks with trainer caps at 75/150/225/300. A skill at its cap
// below 300 needs the next rank from a trainer, flagged so it isn't missed.
// Icons from Blizzard's render CDN (same names as in-game / Wowhead).
const FSK_ICON = {
  'Alchemy': 'trade_alchemy', 'Blacksmithing': 'trade_blacksmithing', 'Enchanting': 'trade_engraving', 'Engineering': 'trade_engineering',
  'Herbalism': 'trade_herbalism', 'Leatherworking': 'trade_leatherworking', 'Mining': 'trade_mining', 'Skinning': 'inv_misc_pelt_wolf_01',
  'Tailoring': 'trade_tailoring', 'Jewelcrafting': 'inv_misc_gem_01', 'Inscription': 'inv_inscription_tradeskill01',
  'Cooking': 'inv_misc_food_15', 'First Aid': 'spell_holy_sealofsacrifice', 'Fishing': 'trade_fishing', 'Riding': 'spell_nature_swiftness',
  'Lockpicking': 'spell_nature_moonkey', 'Poisons': 'trade_brewpoison', 'Comprehension': 'inv_misc_book_09',
  'Axes': 'inv_axe_01', 'Two-Handed Axes': 'inv_axe_09', 'Swords': 'inv_sword_04', 'Two-Handed Swords': 'inv_sword_06',
  'Maces': 'inv_mace_01', 'Two-Handed Maces': 'inv_hammer_05', 'Daggers': 'inv_weapon_shortblade_05', 'Staves': 'inv_staff_08',
  'Polearms': 'inv_spear_06', 'Fist Weapons': 'inv_gauntlets_04', 'Unarmed': 'ability_golemthunderclap', 'Bows': 'inv_weapon_bow_05',
  'Guns': 'inv_weapon_rifle_01', 'Crossbows': 'inv_weapon_crossbow_01', 'Thrown': 'inv_throwingknife_02', 'Wands': 'inv_wand_01',
  'Defense': 'inv_shield_06',
};
const fskIcon = n => `https://render.worldofwarcraft.com/us/icons/56/${FSK_ICON[n] || 'inv_misc_questionmark'}.jpg`;
// Vanilla trainer ranks: cap, title, and what the NEXT rank needs (skill + level).
const FSK_RANKS = [
  { cap: 75, title: 'Apprentice', next: 'Journeyman', skill: 50, lvl: 10 },
  { cap: 150, title: 'Journeyman', next: 'Expert', skill: 125, lvl: 20 },
  { cap: 225, title: 'Expert', next: 'Artisan', skill: 200, lvl: 35 },
  { cap: 300, title: 'Artisan', next: null },
];
function WowForeverSkills({ characters, activeChar, addon }) {
  const ch = characters[activeChar];
  const all = (addon?.characters || []).filter(a => (a.flavor || 'retail') === 'forever' && a.skills?.length);
  const list = ch ? all.filter(a => (a.name || '').toLowerCase() === (ch.display_name || ch.name || '').toLowerCase()) : all;
  const order = ['Professions', 'Secondary Skills', 'Weapon Skills'];
  const [openProf, setOpenProf] = useState(null);
  const [openChar, setOpenChar] = useState(null);
  const [, setLoaded] = useState(!!foreverProfData);
  useEffect(() => { if (!foreverProfData) loadForeverProfs().then(() => setLoaded(true)); }, []);
  if (!list.length) return html`<div class="empty" style="padding:20px;">No skill data yet. It arrives with the addon's next sync after a /reload.</div>`;
  if (openProf) {
    const c = list.find(x => x.char_key === openProf.char) || list[0];
    return html`<${WowForeverProfession} profId=${openProf.id} c=${c} onBack=${() => setOpenProf(null)} />`;
  }
  const trade = (k, c) => {
    const max = k.max || 0, rank = k.rank || 0, r = FSK_RANKS.find(x => x.cap >= max) || FSK_RANKS[3];
    const pct = max ? Math.min(100, rank / max * 100) : 0;
    const canTrain = r.next && rank >= r.skill && (c.level || 0) >= r.lvl;
    const capped = r.next && rank >= max && !wowLevelScaled(k, c.level);
    const tag = capped ? html`<span class="fsk-tag" style="color:#ff6b4a;">Capped: train ${r.next}</span>`
      : canTrain ? html`<span class="fsk-tag" style="color:#ffd100;">Can train ${r.next}</span>`
      : r.next && rank < r.skill ? html`<span class="fsk-tag" style="color:var(--wow-muted);">${r.next} at ${r.skill}${(c.level || 0) < r.lvl ? `, lvl ${r.lvl}` : ''}</span>`
      : rank >= 300 ? html`<span class="fsk-tag" style="color:#5fd16a;">Maxed</span>` : null;
    const prof = Object.values(foreverProfData?.professions || {}).find(p => p.name === k.name);
    return html`<div class="fsk-row" style=${prof ? 'cursor:pointer;' : ''} title=${prof ? 'Open the profession page' : ''} onClick=${prof ? () => setOpenProf({ id: prof.id, char: c.char_key }) : null}>
      <img class="fsk-ico" src=${fskIcon(k.name)} alt="" loading="lazy" />
      <div class="fsk-main">
        <div class="fsk-name">${k.name}<span class="fsk-title">${r.title}</span>${tag}</div>
        <div class="fsk-bar"><div class="fsk-fill ${capped || canTrain ? 'cap' : rank >= 300 ? 'max' : ''}" style="width:${pct}%"></div><div class="fsk-num">${rank} / ${max}</div></div>
      </div>
    </div>`;
  };
  const weapon = (k, c) => {
    const max = k.max || 0, rank = k.rank || 0, pct = max ? Math.min(100, rank / max * 100) : 0;
    const full = max && rank >= max, low = max && rank / max < 0.1;
    return html`<div class="fsk-row small ${low ? 'dim' : ''}">
      <img class="fsk-ico" src=${fskIcon(k.name)} alt="" loading="lazy" />
      <div class="fsk-main">
        <div class="fsk-name" style="margin-bottom:3px;">${k.name}${full ? html`<span class="fsk-tag" style="color:#5fd16a;">Maxed for level</span>` : low ? html`<span class="fsk-tag" style="color:var(--wow-muted);">Unused</span>` : null}</div>
        <div class="fsk-bar"><div class="fsk-fill ${full ? 'max' : ''}" style="width:${pct}%"></div><div class="fsk-num">${rank} / ${max}</div></div>
      </div>
    </div>`;
  };
  const body = (c) => {
    const groups = {};
    for (const k of c.skills) (groups[k.group || 'Other'] ||= []).push(k);
    return order.filter(g => groups[g]?.length).map(g => html`
      <div class="fsk-sec">${g}</div>
      <div class="fsk-grid">${groups[g].slice().sort((a, b) => g === 'Weapon Skills' ? (b.rank || 0) - (a.rank || 0) : 0).map(k => g === 'Weapon Skills' ? weapon(k, c) : trade(k, c))}</div>
    `);
  };
  // Several characters: compact strips (icons + rank), expanded on hover (PC) or
  // tap (touch), profession page on click. One character: everything expanded.
  if (list.length > 1) {
    return html`<div class="wow-layout"><div class="col-main">
      ${list.map(c => {
        const trades = c.skills.filter(k => k.group === 'Professions' || k.group === 'Secondary Skills');
        return html`<div class="wow-card fsk-char ${openChar === c.char_key ? 'open' : ''}" key=${c.char_key}>
          <div class="fsk-strip" onClick=${() => setOpenChar(openChar === c.char_key ? null : c.char_key)}>
            <div class="nm" style="color:${classColor(c.class)};">${c.name}<small>level ${c.level ?? '?'} ${c.class || ''}</small></div>
            <div class="fsk-chips">${trades.map(k => {
              const r = FSK_RANKS.find(x => x.cap >= (k.max || 0)) || FSK_RANKS[3];
              const cls = r.next && (k.rank || 0) >= (k.max || 0) ? 'cap' : r.next && (k.rank || 0) >= r.skill && (c.level || 0) >= r.lvl ? 'train' : '';
              const prof = Object.values(foreverProfData?.professions || {}).find(p => p.name === k.name);
              return html`<div class="fsk-chip ${cls}" title=${`${k.name} ${k.rank}/${k.max}`} style=${prof ? 'cursor:pointer;' : ''}
                onClick=${prof ? (e) => { e.stopPropagation(); setOpenProf({ id: prof.id, char: c.char_key }); } : null}>
                <img src=${fskIcon(k.name)} alt="" loading="lazy" /><span>${k.rank}</span></div>`;
            })}</div>
            <div class="fsk-more">⌄</div>
          </div>
          <div class="fsk-exp"><div class="card-body" style="padding-top:0;">${body(c)}${wowClassSkillCards(c)}</div></div>
        </div>`;
      })}
    </div></div>`;
  }
  return html`
    <div class="wow-layout"><div class="col-main">
      ${list.map(c => {
        const groups = {};
        for (const k of c.skills) (groups[k.group || 'Other'] ||= []).push(k);
        const names = order.filter(g => groups[g]?.length);
        return html`
          <div class="wow-card" key=${c.char_key}>
            <div class="card-header"><div class="card-title"><div class="dot dot-gold"></div><span style="color:${classColor(c.class)};">${c.name}</span> · level ${c.level ?? '?'}</div></div>
            <div class="card-body">
              ${names.map(g => html`
                <div class="fsk-sec">${g}</div>
                <div class="fsk-grid">${groups[g].slice().sort((a, b) => g === 'Weapon Skills' ? (b.rank || 0) - (a.rank || 0) : 0).map(k => g === 'Weapon Skills' ? weapon(k, c) : trade(k, c))}</div>
              `)}
              ${wowClassSkillCards(c)}
            </div>
          </div>`;
      })}
    </div></div>`;
}

// Profession page (click a profession on the Forever skills view). Data:
// static/forever-professions.json (tools/forever-professions/build.js, from the
// Forever Leveling Guide addon's data): leveling route, trainers, material
// sources, gathering zones. Bag counts only when the viewer may see them.
let foreverProfData = null, foreverProfLoad = null;
function loadForeverProfs() {
  if (foreverProfData) return Promise.resolve(foreverProfData);
  return foreverProfLoad ||= fetch(`${ASSETS}/forever-professions.json`).then(r => r.json()).then(j => (foreverProfData = j)).catch(() => { foreverProfLoad = null; return null; });
}
const fprIcon = icon => `https://render.worldofwarcraft.com/us/icons/56/${icon || 'inv_misc_questionmark'}.jpg`;
const fprItemUrl = id => `https://www.wowhead.com/forever/item=${id}`;
// Highest level of beast a skinner can skin at a given skill (classic rule).
const fprSkinLevel = s => s >= 100 ? Math.floor(s / 5) : Math.floor(s / 10) + 10;

function WowForeverProfession({ profId, c, onBack }) {
  const D = foreverProfData;
  const p = D?.professions?.[profId];
  if (!p) return html`<div class="empty" style="padding:20px;">Loading…</div>`;
  const sk = (c.skills || []).find(k => k.name === p.name) || (c.professions || []).find(k => k.name === p.name) || {};
  const rank = sk.rank || 0, max = sk.max || sk.maxRank || 75, lvl = c.level || 1;
  const side = /^h/i.test(c.faction || '') ? 'H' : /^a/i.test(c.faction || '') ? 'A' : null;
  const forSide = x => !(side && x.faction && x.faction !== side);
  const item = id => D.items[id] || { name: `Item ${id}`, icon: null };
  const haveMap = {};
  for (const src of ['bags', 'bank', 'reagentBank']) for (const it of c[src] || []) if (it?.id != null) haveMap[it.id] = (haveMap[it.id] || 0) + (it.count || 0);
  const canSeeBags = !!(c.bags || c.bank);
  const R = FSK_RANKS.find(x => x.cap >= max) || FSK_RANKS[3];
  const ranks = FSK_RANKS.map((r, i) => {
    const lo = i ? FSK_RANKS[i - 1].cap : 1;
    const need = i ? `Skill ${FSK_RANKS[i - 1].skill}, level ${FSK_RANKS[i - 1].lvl}` : 'Any trainer';
    const st = max > r.cap ? 'done' : max === r.cap ? 'now' : '';
    return html`<div class="fpr-rank ${st}"><b>${r.title}</b>${lo}–${r.cap}<br />${st === 'done' ? 'Learned' : st === 'now' ? 'Current' : need}</div>`;
  });
  const matChip = (m, mult = 1) => {
    const it = item(m.id), need = m.n * mult, have = haveMap[m.id] || 0;
    // A span, not an <a>: the desktop app's Wowhead script (iconizeLinks/renameLinks)
    // rewrites wowhead links, which garbled these chips. data-wowhead keeps the tooltip.
    return html`<span class="fpr-mat" style="cursor:pointer;" onClick=${() => window.open(fprItemUrl(m.id), '_blank', 'noopener')} data-wowhead=${`item=${m.id}&domain=forever`}>
      <img src=${fprIcon(it.icon)} alt="" loading="lazy" />${it.name} ×${need}
      ${canSeeBags && html`<span class="fpr-have" style="color:${have >= need ? '#5fd16a' : have ? '#ffd100' : '#8a8a8a'};">${have}/${need}</span>`}
    </span>`;
  };
  // Recipes the guide saw this character learn (names and spell ids).
  const knownSet = new Set((c.guide?.recipes || []).map(String));
  const steps = p.steps || [];
  const cur = steps.find(s => rank >= s.from && rank < s.to) || steps.find(s => s.from > rank);
  const route = steps.map(s => {
    const st = rank >= s.to ? 'past' : s === cur ? 'now' : '';
    const it = item(s.item);
    const src = s.source === 'trainer' ? 'Trainer recipe' : s.source === 'vendor' ? `${s.recipe || 'Recipe'} from a vendor${s.newInForever ? ' (new in Forever)' : ''}` : s.source === 'drop' ? 'Recipe drops' : s.source === 'unavailable' ? 'Recipe not in Forever yet' : '';
    return html`<div class="fpr-step ${st}">
      <img src=${fprIcon(it.icon)} alt="" loading="lazy" />
      <div style="flex:1;min-width:0;">
        <div class="fpr-st">${st === 'past' ? '✓ ' : st === 'now' ? html`<span style="color:#ffd100;">Now: </span>` : ''}Craft <span class="fpr-item" style="color:#1eff00;cursor:pointer;" onClick=${() => window.open(fprItemUrl(s.item), '_blank', 'noopener')} data-wowhead=${`item=${s.item}&domain=forever`}>${s.name}</span> ×${s.crafts}</div>
        <div class="fpr-range">skill ${s.from} → ${s.to} · ${src}${knownSet.has(s.name) || knownSet.has(String(s.spell)) ? html` · <b style="color:#5fd16a;">Known</b>` : ''}</div>
        ${st !== 'past' && html`<div class="fpr-mats">${(s.total.length ? s.total : s.mats).map(m => matChip(m))}</div>`}
      </div>
    </div>`;
  });
  const curBracket = (p.gather || []).find(g => rank >= g.from && rank < g.to) || (p.gather || []).find(g => g.from > rank);
  const gather = (p.gather || []).map((g, gi) => {
    // Brackets list every node so far; show what is NEW in this one.
    const prevN = new Set(gi ? p.gather[gi - 1].nodes.split(', ') : []);
    const fresh = g.nodes.split(', ').filter(n => !prevN.has(n));
    const st = rank >= g.to ? 'past' : g === curBracket ? 'now' : '';
    const zones = g.zones.filter(forSide).slice(0, st === 'now' ? 4 : 2);
    return html`<div class="fpr-step ${st}">
      <img src=${fskIcon(p.name)} alt="" loading="lazy" />
      <div style="flex:1;min-width:0;">
        <div class="fpr-st">${st === 'now' ? html`<span style="color:#ffd100;">Now: </span>` : st === 'past' ? '✓ ' : ''}${gi ? html`New: ${fresh.join(', ')} <span style="color:var(--wow-muted);font-size:11px;">+ everything earlier</span>` : g.nodes}</div>
        <div class="fpr-range">skill ${g.from} → ${g.to}</div>
        ${st !== 'past' && zones.map(z => html`<div class="fpr-li"><span class="who">${z.name}</span><span class="where">${z.level ? `lvl ${z.level}+ · ` : ''}${z.count ? `${z.count} nodes` : ''}${st === 'now' && z.spots.length ? ` · best spots ${z.spots.slice(0, 3).map(sp => `${sp.x}, ${sp.y}`).join(' / ')}` : ''}</span></div>`)}
      </div>
    </div>`;
  });
  const nextCap = R.next ? FSK_RANKS.find(x => x.title === R.next)?.cap : null;
  const trainers = p.trainers.filter(forSide).filter(t => !nextCap || t.upTo >= nextCap).sort((a, b) => a.upTo - b.upTo);
  const needNow = cur ? (cur.total.length ? cur.total : cur.mats) : [];
  const shopping = needNow.map(m => {
    const it = item(m.id), srcs = D.sources[m.id], inter = p.intermediates.find(x => x.item === m.id);
    const vend = (srcs?.vendors || []).filter(forSide).slice(0, 2);
    const how = inter ? `Craft it: ${inter.mats.map(x => `${x.n}× ${item(x.id).name}`).join(' + ')}` : vend.length ? `Vendor: ${vend.map(v => `${v.name} (${v.zone} ${v.x}, ${v.y})`).join(' · ')}` : /B/.test(srcs?.type || '') ? 'Drops from mobs / Auction House' : 'Gather or Auction House';
    return html`<div class="fpr-li"><img src=${fprIcon(it.icon)} alt="" style="width:22px;height:22px;border-radius:3px;align-self:center;" /><div style="flex:1;"><div class="who">${it.name} ×${m.n}${canSeeBags ? html` <span class="fpr-have" style="color:${(haveMap[m.id] || 0) >= m.n ? '#5fd16a' : '#ffd100'};">(have ${haveMap[m.id] || 0})</span>` : ''}</div><div class="where">${how}</div></div></div>`;
  });
  const title = (FSK_RANKS.find(x => x.cap >= max) || {}).title || '';
  const pct = max ? Math.min(100, rank / max * 100) : 0;
  return html`<div class="wow-layout"><div class="col-main">
    <div style="text-align:left;"><button class="fpr-back" onClick=${onBack}>← Skills</button></div>
    <div class="fpr-hero">
      <img src=${fskIcon(p.name)} alt="" />
      <div style="flex:1;min-width:0;">
        <div class="fpr-h1">${p.name}</div>
        <div class="fpr-sub">${title} · <span style="color:${classColor(c.class)};">${c.name}</span>, level ${lvl}${p.gathering ? ' · gathering' : ''}</div>
        <div class="fsk-bar"><div class="fsk-fill ${rank >= max && R.next ? 'cap' : ''}" style="width:${pct}%"></div><div class="fsk-num">${rank} / ${max}</div></div>
        <div class="fpr-ranks">${ranks}</div>
      </div>
    </div>
    <div class="fpr-cols">
      <div>
        <div class="fsk-sec">${steps.length ? 'Leveling route' : p.gather ? 'Where to gather' : 'Leveling'}</div>
        ${steps.length ? route : p.gather ? gather
          : p.name === 'Skinning' ? html`<div class="fpr-step now"><img src=${fskIcon('Skinning')} alt="" /><div><div class="fpr-st">At skill ${rank} you can skin beasts up to level <b style="color:#ffd100;">${fprSkinLevel(rank)}</b>.</div><div class="fpr-range">Skin everything you kill at or below that level; each skin is a chance at a point. Skill ${rank + 25} lets you skin level ${fprSkinLevel(rank + 25)}.</div></div></div>`
          : html`<div class="empty">No route data for ${p.name} yet.</div>`}
      </div>
      <div>
        ${shopping.length > 0 && html`<div class="fsk-sec">Shopping list for this step</div><div>${shopping}</div>`}
        <div class="fsk-sec">${R.next ? `Trainers for ${R.next}` : 'Trainers'}</div>
        ${trainers.length ? trainers.slice(0, 8).map(t => html`<div class="fpr-li"><div style="flex:1;"><div class="who">${t.name}</div><div class="where">${t.zone} ${t.x}, ${t.y}</div></div><span class="fpr-range">teaches to ${t.upTo}</span></div>`)
          : html`<div class="empty">No trainer data.</div>`}
      </div>
    </div>
  </div></div>`;
}

// Forever skills whose cap is 5 x character level (weapon skills, Defense,
// Lockpicking, Comprehension). They rise with use and the cap grows on level
// up, so reaching the cap never means "visit a trainer".
const WOW_LEVEL_SCALED_SKILLS = new Set([633, 3012]); // Lockpicking, Comprehension
function wowLevelScaled(k, level) {
  if (WOW_LEVEL_SCALED_SKILLS.has(k.skillID)) return true;
  return !!level && k.max === level * 5 && k.max < 300;
}

// Class-specific Forever skills get a short explainer under the bars, only
// when the character has the line. Tier thresholds are community data.
const WOW_CLASS_SKILL_INFO = {
  Comprehension: { tiers: [1, 15, 50, 175], text: 'Mage only. Comprehend Scroll deciphers scrolls that mobs drop (weapon imbues, familiars, spells). Skill rises with each decipher, capped at 5 x level. Study (Light Feather) has a 1 hour cooldown.' },
  Lockpicking: { text: 'Rogue only. Rises by picking locks and lockboxes, capped at 5 x level. Higher rank opens higher-level boxes and doors.' },
  Poisons: { text: 'Rogue only. Trained like a profession: learn poison recipes from the trainer and craft them from vendor reagents.' },
};
function wowClassSkillCards(c) {
  const hits = (c.skills || []).filter(k => WOW_CLASS_SKILL_INFO[k.name]);
  if (!hits.length) return '';
  return hits.map(k => {
    const info = WOW_CLASS_SKILL_INFO[k.name];
    const next = info.tiers?.find(t => t > (k.rank || 0));
    return html`
      <div style="margin-top:10px;padding:8px 10px;border:1px solid var(--wow-border);border-radius:6px;font-size:11px;color:var(--wow-muted);">
        <div style="color:var(--wow-gold);font-family:var(--wow-mono);font-size:10px;letter-spacing:1px;text-transform:uppercase;margin-bottom:4px;">${k.name}</div>
        ${info.text}
        ${info.tiers ? html`<div style="margin-top:4px;">${next ? `Next scroll tier at ${next} (${next - (k.rank || 0)} to go, community data).` : 'All known scroll tiers unlocked.'}</div>` : ''}
      </div>`;
  });
}

function WowProfessions({ characters, activeChar, charCacheRef, dataTick, addon }) {
  const [expandedProf, setExpandedProf] = useState(null); // profession name string
  const [profRecipeSearch, setProfRecipeSearch] = useState('');
  const [recipeDetails, setRecipeDetails] = useState({}); // recipeID -> {iconUrl, productQuality, reagents}
  const [expandedRecipe, setExpandedRecipe] = useState(null); // recipeID or null

  // Fetches icon/reagents/quality for whichever profession is expanded, from
  // the shared wow_recipe_details/wow_recipe_icons cache (see server.js) -
  // not scoped to the search filter, since search is a client-side filter
  // over the same known-recipe set and re-fetching per keystroke would be
  // wasteful. Reads charCacheRef directly rather than the `c`/`bnet` derived
  // below because those come after this component's one early return
  // (no active character), and hooks can't sit after a conditional return.
  useEffect(() => {
    if (!expandedProf) return;
    const ch = characters[activeChar];
    if (!ch) return;
    const cacheKey = `${ch.region}-${ch.realm}-${ch.name}`;
    const bnetProfs = charCacheRef.current[cacheKey]?._bnet?.professions;
    const allProfs = [...(bnetProfs?.primaries || []), ...(bnetProfs?.secondaries || [])];
    const profData = allProfs.find(p => p.profession?.name === expandedProf);
    const ids = (profData?.tiers || []).flatMap(t => (t.known_recipes || []).map(r => r.id))
      .filter(id => Number.isInteger(id) && !(id in recipeDetails));
    if (!ids.length) return;
    req('/api/wow/recipes/details', { method: 'POST', body: JSON.stringify({ recipeIds: ids }) })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data?.recipes) setRecipeDetails(prev => ({ ...prev, ...data.recipes }));
      })
      .catch(() => {});
  }, [expandedProf, activeChar]);

  const character = characters[activeChar];
  if (!character) return null;

  const cacheKey = `${character.region}-${character.realm}-${character.name}`;
  const c = charCacheRef.current[cacheKey] || {};
  const bnet = c._bnet || {};

  const addonChar = (addon?.characters || [])
    .find(ac => `${ac.name}-${ac.realm}`.toLowerCase() === `${character.name}-${character.realm}`.toLowerCase())
    || null;
  // Knowledge points and spec-tab state live only in the addon feed
  // (Blizzard's public Profile API has no Knowledge/spec-tree field at
  // all), keyed by the real per-tier skillLine id, not the parent
  // profession id bnet.professions uses.
  const addonProfSpecs = addonChar?.professionSpecs || [];

  const renderProfessions = () => {
    if (bnet && bnet.professions) {
      const primaries = bnet.professions.primaries || [];
      const secondaries = bnet.professions.secondaries || [];
      const allProfs = [...primaries, ...secondaries];

      if (allProfs.length > 0) {
        const iconMap = {
          'Mining': '⛏️', 'Blacksmithing': '⚒️', 'Herbalism': '🌿', 'Alchemy': '🧪',
          'Skinning': '🔪', 'Leatherworking': '🧵', 'Tailoring': '🪡', 'Engineering': '⚙️',
          'Enchanting': '✨', 'Jewelcrafting': '💎', 'Inscription': '📜', 'Cooking': '🍲',
          'Fishing': '🎣', 'Archaeology': '🏺'
        };

        const expandedProfData = expandedProf ? allProfs.find(p => p.profession?.name === expandedProf) : null;
        const filteredRecipes = (() => {
          if (!expandedProfData) return [];
          const q = profRecipeSearch.trim().toLowerCase();
          return (expandedProfData.tiers || []).map(t => ({
            tierName: t.tier?.name || '',
            recipes: (t.known_recipes || []).filter(r => !q || r.name.toLowerCase().includes(q))
          })).filter(t => t.recipes.length > 0);
        })();
        const totalKnown = expandedProfData ? (expandedProfData.tiers || []).reduce((n, t) => n + (t.known_recipes?.length || 0), 0) : 0;
        const expandedProfClean = expandedProf ? expandedProf.replace(/^(Khaz Algar |Dragon Isles |Shadowlands |Kul Tiran |Zandalari )/i, '') : '';
        const expandedSpecs = expandedProf ? addonProfSpecs.filter(s => s.name && s.name.includes(expandedProfClean)) : [];

        return html`
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(min(100%, 160px), 1fr));gap:10px;">
            ${allProfs.map(p => {
              const profName = p.profession?.name || 'Unknown';
              let tier = p.tiers?.[0] || {};
              p.tiers?.forEach(t => { if ((t.skill_points||0) > (tier.skill_points||0)) tier = t; });

              const skill = tier.skill_points || 0;
              const maxSkill = tier.max_skill_points || 100;
              const profPct = maxSkill > 0 ? Math.min(100, Math.round((skill/maxSkill)*100)) : 0;
              const recipeCount = (p.tiers || []).reduce((n, t) => n + (t.known_recipes?.length || 0), 0);
              const isExpanded = expandedProf === profName;

              let icon = '🛠️';
              for (let key in iconMap) if (profName.includes(key)) icon = iconMap[key];
              const cleanName = profName.replace(/^(Khaz Algar |Dragon Isles |Shadowlands |Kul Tiran |Zandalari )/i, '');

              // addonProfSpecs entries are named per-tier ("Midnight Mining",
              // "Khaz Algar Mining"...), not the base profession name bnet
              // uses - match on substring, then sum unspent Knowledge across
              // every tier this profession has, since a player can carry
              // unspent points in more than one tier's tree at once (e.g.
              // fully spent this tier, 7 sitting idle in the previous one).
              const specEntries = addonProfSpecs.filter(s => s.name && s.name.includes(cleanName));
              const knowledgeUnspent = specEntries.reduce((n, s) => n + (s.knowledgeAvailable || 0), 0);

              return html`
                <div style="background:var(--wow-surface2);border:1px solid ${isExpanded ? 'var(--wow-gold)' : 'var(--wow-border)'};border-radius:4px;padding:10px;cursor:${recipeCount > 0 ? 'pointer' : 'default'};"
                     onClick=${() => recipeCount > 0 && (isExpanded ? setExpandedProf(null) : (setExpandedProf(profName), setProfRecipeSearch('')))}>
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                    <div style="width:24px;height:24px;background:var(--wow-bg);border:1px solid var(--wow-border2);border-radius:3px;display:flex;align-items:center;justify-content:center;font-size:14px;">${icon}</div>
                    <div style="font-family:var(--wow-display);font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;" title="${profName}">${cleanName}</div>
                    ${knowledgeUnspent > 0 ? html`<span title="${knowledgeUnspent} unspent Knowledge point${knowledgeUnspent===1?'':'s'}" style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-bg);background:var(--wow-gold);border-radius:3px;padding:1px 5px;font-weight:700;">📖 ${knowledgeUnspent}</span>` : ''}
                    ${recipeCount > 0 ? html`<span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${recipeCount}</span>` : ''}
                  </div>
                  <div style="display:flex;align-items:center;justify-content:space-between;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);margin-bottom:4px;">
                    <span>Skill</span><span style="color:${profPct===100?'var(--wow-green)':'var(--wow-gold)'};">${skill} / ${maxSkill}</span>
                  </div>
                  <div style="height:6px;background:var(--wow-bg);border-radius:3px;overflow:hidden;"><div style="height:100%;background:${profPct===100?'var(--wow-green)':'var(--wow-gold)'};width:${profPct}%;"></div></div>
                </div>`;
            })}
          </div>
          ${expandedProfData ? html`
            <div style="margin-top:12px;background:var(--wow-surface2);border:1px solid var(--wow-gold);border-radius:4px;padding:12px;">
              ${expandedSpecs.length > 0 && html`
                <div style="margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--wow-border2);">
                  ${expandedSpecs.map(s => html`
                    <div style="margin-bottom:8px;">
                      <div style="display:flex;align-items:center;justify-content:space-between;font-family:var(--wow-mono);font-size:11px;margin-bottom:4px;">
                        <span style="color:var(--wow-text);">${s.name}</span>
                        <span style="color:${s.knowledgeAvailable > 0 ? 'var(--wow-gold)' : 'var(--wow-muted)'};">📖 ${s.knowledgeAvailable || 0} unspent</span>
                      </div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        ${(s.tabs || []).map(t => {
                          // ProfessionsSpecTabState: 0 Locked, 1 Unlocked, 2 Unlockable
                          const label = t.state === 1 ? 'Unlocked' : t.state === 2 ? 'Unlockable' : 'Locked';
                          const color = t.state === 1 ? 'var(--wow-green)' : t.state === 2 ? 'var(--wow-gold)' : 'var(--wow-muted)';
                          return html`<span style="font-family:var(--wow-mono);font-size:10px;color:${color};border:1px solid ${color};border-radius:3px;padding:2px 6px;" title="${label}">${t.name || ('Tab ' + t.tabTreeID)}</span>`;
                        })}
                      </div>
                    </div>`)}
                </div>`}
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap;">
                <div style="font-family:var(--wow-display);font-size:13px;font-weight:600;flex:1;min-width:120px;">${expandedProf} <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);font-weight:400;">${totalKnown} recipes</span></div>
                <input
                  type="text"
                  placeholder="Search recipes..."
                  value=${profRecipeSearch}
                  onInput=${e => setProfRecipeSearch(e.target.value)}
                  onClick=${e => e.stopPropagation()}
                  style="background:var(--wow-bg);border:1px solid var(--wow-border2);border-radius:3px;padding:4px 8px;font-size:11px;color:var(--wow-text);flex:1;max-width:160px;min-width:80px;font-family:var(--wow-mono);"
                />
                <button onClick=${e => { e.stopPropagation(); setExpandedProf(null); }} style="background:none;border:none;color:var(--wow-muted);cursor:pointer;font-size:14px;padding:0 4px;">✕</button>
              </div>
              ${filteredRecipes.length === 0
                ? html`<div style="font-size:12px;color:var(--wow-muted);font-family:var(--wow-mono);">No recipes match.</div>`
                : filteredRecipes.map(({ tierName, recipes }) => html`
                  <div style="margin-bottom:10px;">
                    <div style="font-size:10px;color:var(--wow-muted);letter-spacing:1px;font-family:var(--wow-mono);margin-bottom:6px;text-transform:uppercase;">${tierName}</div>
                    <div style="display:flex;flex-direction:column;gap:4px;">
                      ${recipes.map(r => {
                        const det = recipeDetails[r.id];
                        const isRecipeExpanded = expandedRecipe === r.id;
                        const reagents = det?.reagents || [];
                        // Owned count comes from the addon's own bag+bank scan
                        // (addonChar.bags/bank), not bnet - materials aren't
                        // gear, there's no Web API for "what's in my bags".
                        const ownedById = new Map();
                        for (const it of [...(addonChar?.bags || []), ...(addonChar?.bank || [])]) {
                          if (it?.id != null) ownedById.set(it.id, (ownedById.get(it.id) || 0) + (it.count || 0));
                        }
                        return html`
                        <div style="background:var(--wow-bg);border:1px solid var(--wow-border2);border-radius:3px;">
                          <div style="display:flex;align-items:center;gap:6px;padding:4px 6px;cursor:${reagents.length ? 'pointer' : 'default'};"
                               onClick=${e => { e.stopPropagation(); if (reagents.length) setExpandedRecipe(isRecipeExpanded ? null : r.id); }}>
                            ${det?.iconUrl
                              ? html`<img src=${det.iconUrl} style="width:18px;height:18px;border-radius:2px;border:1px solid var(--wow-border2);flex-shrink:0;" />`
                              : html`<div style="width:18px;height:18px;border-radius:2px;border:1px solid var(--wow-border2);flex-shrink:0;"></div>`}
                            ${det?.outputItemID
                              ? html`<a href="https://www.wowhead.com/item=${det.outputItemID}" target="_blank" rel="noopener" class="recipe-link"
                                       style="font-size:11px;font-family:var(--wow-mono);color:var(--wow-text);text-decoration:none;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"
                                       onMouseover=${e => e.target.style.color='var(--wow-gold)'}
                                       onMouseout=${e => e.target.style.color='var(--wow-text)'}
                                       onClick=${e => e.stopPropagation()}>
                                      ${r.name}
                                    </a>`
                              : html`<span class="recipe-link" style="font-size:11px;font-family:var(--wow-mono);color:var(--wow-text);flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${r.name}</span>`}
                            ${det?.productQuality != null && html`<span title="Recipe-reported crafting quality" style="font-size:9px;font-family:var(--wow-mono);color:var(--wow-gold);border:1px solid var(--wow-gold);border-radius:2px;padding:0 3px;flex-shrink:0;">Q${det.productQuality}</span>`}
                            ${reagents.length > 0 && html`<span style="font-size:10px;color:var(--wow-muted);">${isRecipeExpanded ? '▲' : '▼'}</span>`}
                          </div>
                          ${isRecipeExpanded && reagents.length > 0 && html`
                            <div style="padding:6px 8px 8px 8px;border-top:1px solid var(--wow-border2);display:flex;flex-direction:column;gap:4px;">
                              ${reagents.map(rg => {
                                // A slot can offer several interchangeable item
                                // choices (e.g. quality tiers of the same
                                // material) - any one satisfying the quantity
                                // is enough, so show whichever choice the
                                // player is best-stocked on, defaulting to the
                                // first (Blizzard's own default pick) if none
                                // are owned at all.
                                const choices = rg.choices || [];
                                let best = choices[0];
                                let bestOwned = best ? (ownedById.get(best.itemID) || 0) : 0;
                                for (const ch of choices) {
                                  const o = ownedById.get(ch.itemID) || 0;
                                  if (o > bestOwned) { best = ch; bestOwned = o; }
                                }
                                if (!best) return '';
                                const have = bestOwned >= rg.quantity;
                                const altCount = choices.length - 1;
                                // unitPrice is raw copper (Blizzard convention, same /10000
                                // as the token price chip) and null for non-commodity
                                // reagents (soulbound/unique materials are never AH-tradeable).
                                // history is 30 days of daily min prices, oldest first - a
                                // 7-day-ago comparison is a light-touch "trending up/down"
                                // signal, not a real chart.
                                const priceGold = best.unitPrice != null ? Math.floor(best.unitPrice / 10000) : null;
                                const hist = best.history || [];
                                const weekAgo = hist.length >= 8 ? hist[hist.length - 8] : hist[0];
                                const trend = (priceGold != null && weekAgo && best.unitPrice !== weekAgo.minPrice)
                                  ? (best.unitPrice > weekAgo.minPrice ? 'up' : 'down') : null;
                                return html`
                                  <div style="display:flex;align-items:center;gap:6px;font-family:var(--wow-mono);font-size:11px;">
                                    ${best.iconUrl
                                      ? html`<img src=${best.iconUrl} style="width:16px;height:16px;border-radius:2px;border:1px solid var(--wow-border2);flex-shrink:0;" />`
                                      : html`<div style="width:16px;height:16px;border-radius:2px;border:1px solid var(--wow-border2);flex-shrink:0;"></div>`}
                                    <a href="https://www.wowhead.com/item=${best.itemID}" target="_blank" rel="noopener" class="recipe-link"
                                       style="color:${have ? 'var(--wow-text)' : 'var(--wow-muted)'};text-decoration:none;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"
                                       onClick=${e => e.stopPropagation()}>${best.name || ('Item #' + best.itemID)}</a>
                                    ${priceGold != null && html`
                                      <span title="Lowest current AH price${trend ? (trend === 'up' ? ' — up from a week ago' : ' — down from a week ago') : ''}"
                                            style="font-size:9px;color:var(--wow-gold);flex-shrink:0;white-space:nowrap;">
                                        ${goldStr(priceGold)} g${trend === 'up' ? html`<span style="color:var(--wow-red);"> ▲</span>` : trend === 'down' ? html`<span style="color:var(--wow-green);"> ▼</span>` : ''}
                                      </span>`}
                                    ${altCount > 0 && html`<span title="${altCount} other quality tier${altCount === 1 ? '' : 's'} also accepted" style="font-size:9px;color:var(--wow-muted);flex-shrink:0;">+${altCount}</span>`}
                                    <span style="color:${have ? 'var(--wow-green)' : 'var(--wow-red)'};font-weight:600;flex-shrink:0;">${bestOwned} / ${rg.quantity}</span>
                                  </div>`;
                              })}
                            </div>`}
                        </div>`;
                      })}
                    </div>
                  </div>`)}
            </div>
          ` : ''}`;
      }
      return html`<div class="empty" style="padding:10px;">No professions learned.</div>`;
    }
    return html`<div class="empty" style="padding:16px;">Profession data unavailable.</div>`;
  };

  return html`
    <${WowCharIdent} character=${character} />
    <div class="layout-full">
      <div class="wow-card">
        <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Professions</div></div>
        <div class="card-body">${renderProfessions()}</div>
      </div>
    </div>
  `;
}

// Renders a 30-day min-price history as a plain inline SVG polyline - no
// charting library is loaded anywhere in this codebase (static/wow.js has
// no build step and is served raw), and 30 points is a trivial polyline per
// the AH tab plan doc. history is oldest-first, one row per UTC day,
// min_price in copper.
function WowAHSparkline({ history }) {
  if (!history || history.length < 2) return html`<div style="color:var(--wow-muted);font-size:11px;">Not enough history yet.</div>`;
  const W = 280, H = 60, PAD = 4;
  const prices = history.map(h => h.minPrice);
  const min = Math.min(...prices), max = Math.max(...prices);
  const span = max - min || 1;
  const points = history.map((h, i) => {
    const x = PAD + (i / (history.length - 1)) * (W - PAD * 2);
    const y = PAD + (1 - (h.minPrice - min) / span) * (H - PAD * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const last = prices[prices.length - 1], first = prices[0];
  const lineColor = last > first ? 'var(--wow-red)' : last < first ? 'var(--wow-green)' : 'var(--wow-gold)';
  return html`
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:${H}px;display:block;">
      <polyline points="${points}" fill="none" stroke="${lineColor}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
    </svg>
    <div style="display:flex;justify-content:space-between;font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);margin-top:2px;">
      <span>${history[0].date}</span>
      <span>${goldStr(Math.floor(min / 10000))}g – ${goldStr(Math.floor(max / 10000))}g</span>
      <span>${history[history.length - 1].date}</span>
    </div>`;
}

// Auction House tab: search any commodity by name, see its full 30-day
// history. Deliberately NOT a client-side filter over a pre-fetched list
// (wow_commodity_names is ~10,123 rows once warm - shipping that whole
// index to the browser up front was the plan doc's original idea, dropped
// once search/item's id-range paging turned out not to help here either;
// a small SQL LIKE query per keystroke is far cheaper). Debounced since
// this hits the server per query, unlike every other search box in this
// file (all client-side filters over already-loaded data).
function WowAH({ tokenPrice, tokenTrend }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(null); // itemId or null
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [movers, setMovers] = useState(null); // null = not loaded yet
  const [crafts, setCrafts] = useState(null);
  // Browse mode (2026-09-11) - a folder-tree style alternative to name
  // search, matching the real in-game AH's category sidebar. Separate mode
  // rather than merged into search since browsing has its own navigation
  // stack (category -> subcategory -> item list -> item detail) that
  // doesn't map onto a single query string.
  const [mode, setMode] = useState('browse'); // 'search' | 'browse' - browse is the default landing view (2026-09-11 explicit ask)
  const [categories, setCategories] = useState(null); // null = not loaded yet
  const [browseCategory, setBrowseCategory] = useState(null); // {category, subcategory|null} or null
  const [browseItems, setBrowseItems] = useState(null);
  const [browseOffset, setBrowseOffset] = useState(0);
  const [browseTotal, setBrowseTotal] = useState(0);
  const [browseLoading, setBrowseLoading] = useState(false);
  // Slot filter within a gear material subcategory (2026-09-11) - e.g.
  // Armor > Cloth > Head. null when browsing a commodity category (no
  // slot concept) or before a slot is picked. browseSlots is the chip list
  // for the CURRENT category/subcategory (independent of which slot, if
  // any, is selected - see the server-side comment on why).
  const [browseSlot, setBrowseSlot] = useState(null);
  const [browseSlots, setBrowseSlots] = useState(null);
  // Sort STACK (2026-09-11: "can't sort Cloth Chest by price up or down",
  // then required_level/quality/base ilvl, then realm, then "stack the
  // order... persistent filtering, so when you apply the new sort it
  // doesn't change the order EXCEPT for those [ties]"). An array of
  // /api/wow/ah/browse `sort` keys, primary first - each column click
  // APPENDS a new key (or toggles that key's direction in place if it's
  // already in the stack, confirmed as the wanted behavior over "move
  // clicked column to front") rather than replacing the whole sort, so
  // clicking Price after Realm gives "grouped by realm, price breaks ties
  // within each realm" instead of discarding the realm grouping. Serialized
  // to the API as a comma-joined string (server.js splits on comma).
  const [browseSort, setBrowseSort] = useState(['name']);
  // Recently viewed - deliberately component state, not localStorage: this
  // is a lightweight "don't lose your place" convenience for the current
  // session, not something that needs to survive a reload or sync across
  // devices (nothing else in this file uses localStorage for feature data,
  // only auth tokens - see authPair()).
  const [recentlyViewed, setRecentlyViewed] = useState([]); // [{itemId, name, iconUrl, unitPrice}]
  const debounceRef = useRef(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = query.trim();
    if (q.length < 2) { setResults([]); setSearching(false); return; }
    setSearching(true);
    debounceRef.current = setTimeout(() => {
      req(`/api/wow/ah/search?q=${encodeURIComponent(q)}`)
        .then(r => r.ok ? r.json() : { results: [] })
        .then(data => setResults(data.results || []))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [query]);

  // Landing content - fetched once on mount, not gated behind a search.
  // Both endpoints already apply WOW_JUNK_PRICE_CEILING server-side (see
  // server.js) to exclude troll-priced listings (confirmed live 2026-09-11:
  // players list items near the game's actual price cap to hide them from
  // AH browse, which without this filter turned a classic Thorium Shield
  // Spike into an apparent 50,000g item and inflated "profit" numbers into
  // the millions).
  useEffect(() => {
    req('/api/wow/ah/movers').then(r => r.ok ? r.json() : null).then(d => setMovers(d?.movers || [])).catch(() => setMovers([]));
    req('/api/wow/ah/crafts').then(r => r.ok ? r.json() : null).then(d => setCrafts(d?.crafts || [])).catch(() => setCrafts([]));
  }, []);

  // Category list fetched once when Browse mode is first active - now the
  // default landing view (2026-09-11), so this effectively fires on mount
  // for most sessions rather than only after switching tabs, which is the
  // whole point of making Browse the default.
  useEffect(() => {
    if (mode === 'browse' && categories === null) {
      req('/api/wow/ah/categories').then(r => r.ok ? r.json() : null).then(d => setCategories(d?.categories || [])).catch(() => setCategories([]));
    }
  }, [mode]);

  // slot: pass explicitly (including null to clear) rather than reading
  // browseSlot from closure - switching category/subcategory should always
  // reset the slot filter (a "Head" filter picked under Cloth doesn't carry
  // over to Plate), only re-selecting within the SAME subcategory keeps it.
  // sort: unlike slot, deliberately NOT reset on a category/subcategory
  // switch (defaults to the current browseSort via closure when omitted) -
  // a player who picked "sort by price" almost certainly wants that to
  // stick while browsing around, the opposite of slot's reasoning. `sort`
  // is a sort-key ARRAY (the stack) when passed, matching browseSort's own
  // shape.
  const openCategory = (category, subcategory, offset, slot, sort) => {
    const effectiveSort = sort !== undefined ? sort : browseSort;
    setBrowseCategory({ category, subcategory: subcategory || null });
    setBrowseOffset(offset || 0);
    setBrowseSlot(slot || null);
    setBrowseSort(effectiveSort);
    setBrowseLoading(true);
    setBrowseItems(null);
    const params = new URLSearchParams({ category, offset: String(offset || 0), sort: effectiveSort.join(',') });
    if (subcategory) params.set('subcategory', subcategory);
    if (slot) params.set('slot', slot);
    req(`/api/wow/ah/browse?${params}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { setBrowseItems(d?.items || []); setBrowseTotal(d?.total || 0); setBrowseSlots(d?.slots || null); })
      .catch(() => { setBrowseItems([]); setBrowseTotal(0); setBrowseSlots(null); })
      .finally(() => setBrowseLoading(false));
  };

  const openItem = (itemId, hint) => {
    setSelected(itemId);
    setDetail(null);
    setDetailLoading(true);
    req(`/api/wow/ah/item/${itemId}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        setDetail(data);
        if (data) {
          setRecentlyViewed(prev => [
            { itemId, name: data.name || hint?.name, iconUrl: data.iconUrl || hint?.iconUrl, unitPrice: data.unitPrice },
            ...prev.filter(r => r.itemId !== itemId),
          ].slice(0, 8));
        }
      })
      .catch(() => setDetail(null))
      .finally(() => setDetailLoading(false));
  };

  // Same 7-day trend convention as the reagent prices / WoW Token chip
  // elsewhere in this file - not a real chart signal, just a light-touch cue.
  const trendFor = (unitPrice, history) => {
    if (unitPrice == null || !history?.length) return null;
    const hist = history;
    const weekAgo = hist.length >= 8 ? hist[hist.length - 8] : hist[0];
    if (!weekAgo || unitPrice === weekAgo.minPrice) return null;
    return unitPrice > weekAgo.minPrice ? 'up' : 'down';
  };

  const showLanding = mode === 'search' && selected == null && query.trim().length < 2;
  const itemRow = (r, onClick) => {
    const priceGold = r.unitPrice != null ? Math.floor(r.unitPrice / 10000) : null;
    // Quality-colored name + a "Rl 45" chip, matching in-game AH rows -
    // gear-only (requiredLevel/quality are undefined for a commodity row,
    // see /api/wow/ah/browse's comment on why that's undefined not null).
    const nameColor = r.quality ? (WOW_QUALITY_COLOR[r.quality] || 'var(--wow-text)') : 'var(--wow-text)';
    return html`
      <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;cursor:pointer;"
           onClick=${onClick}>
        ${r.iconUrl
          ? html`<img src=${r.iconUrl} style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;" />`
          : html`<div style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;"></div>`}
        <span style="flex:1;font-family:var(--wow-mono);font-size:12px;color:${nameColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${r.name || ('Item #' + r.itemId)}</span>
        ${r.requiredLevel != null ? html`<span style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);border:1px solid var(--wow-border2);border-radius:3px;padding:1px 4px;flex-shrink:0;">Rl ${r.requiredLevel}</span>` : ''}
        <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-gold);flex-shrink:0;">${priceGold != null ? goldStr(priceGold) + ' g' : '—'}</span>
      </div>`;
  };

  return html`
    <div class="layout-full">
      <div class="wow-card">
        <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Auction House</div></div>
        <div class="card-body">
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
            <div style="display:flex;gap:4px;background:var(--wow-bg);border:1px solid var(--wow-border2);border-radius:4px;padding:2px;">
              <div style="padding:5px 12px;border-radius:3px;cursor:pointer;font-family:var(--wow-mono);font-size:11px;text-transform:uppercase;letter-spacing:0.5px;${mode === 'search' ? 'background:var(--wow-surface2);color:var(--wow-text);' : 'color:var(--wow-muted);'}"
                   onClick=${() => setMode('search')}>Search</div>
              <div style="padding:5px 12px;border-radius:3px;cursor:pointer;font-family:var(--wow-mono);font-size:11px;text-transform:uppercase;letter-spacing:0.5px;${mode === 'browse' ? 'background:var(--wow-surface2);color:var(--wow-text);' : 'color:var(--wow-muted);'}"
                   onClick=${() => { setMode('browse'); setSelected(null); }}>Browse</div>
            </div>
            ${mode === 'search' ? html`<input type="text" placeholder="Search any item..." class="admin-input" style="flex:1;max-width:400px;"
                   value=${query} onInput=${e => { setQuery(e.target.value); setSelected(null); }} />` : ''}
            <div class="wow-token-chip" style="margin-left:auto;" title="WoW Token — current buy price on the US region auction house.">
              <img src="${ASSETS}/wow-token.svg" class="wow-token-icon" alt="" onerror=${e => { e.target.style.display = 'none'; }} />
              <span class="wow-token-label">token</span>
              <span class="wow-token-price">${tokenPrice}${tokenTrend === 'up' ? html`<span style="color:var(--wow-red);"> ▲</span>` : tokenTrend === 'down' ? html`<span style="color:var(--wow-green);"> ▼</span>` : ''}</span>
            </div>
          </div>

          ${showLanding ? html`
            ${recentlyViewed.length > 0 ? html`
              <div style="margin-bottom:14px;">
                <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);margin-bottom:6px;">RECENTLY VIEWED</div>
                <div style="display:flex;flex-direction:column;gap:4px;">
                  ${recentlyViewed.map(r => itemRow(r, () => openItem(r.itemId, r)))}
                </div>
              </div>` : ''}

            <div style="margin-bottom:14px;">
              <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);margin-bottom:6px;">BIGGEST MOVERS</div>
              ${movers === null ? html`<div style="color:var(--wow-muted);font-size:12px;">Loading...</div>` : ''}
              ${movers && movers.length === 0 ? html`<div class="empty" style="padding:10px;">Still building price history — check back in a few days.</div>` : ''}
              <div style="display:flex;flex-direction:column;gap:4px;">
                ${(movers || []).map(m => {
                  const priceGold = m.currentPrice != null ? Math.floor(m.currentPrice / 10000) : null;
                  const pct = Math.round(m.pctChange * 100);
                  const up = m.pctChange > 0;
                  return html`
                    <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;cursor:pointer;"
                         onClick=${() => openItem(m.itemId, m)}>
                      ${m.iconUrl
                        ? html`<img src=${m.iconUrl} style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;" />`
                        : html`<div style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;"></div>`}
                      <span style="flex:1;font-family:var(--wow-mono);font-size:12px;color:var(--wow-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${m.name || ('Item #' + m.itemId)}</span>
                      <span style="font-family:var(--wow-mono);font-size:11px;color:${up ? 'var(--wow-red)' : 'var(--wow-green)'};flex-shrink:0;">${up ? '▲' : '▼'} ${Math.abs(pct)}%</span>
                      <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-gold);flex-shrink:0;width:60px;text-align:right;">${priceGold != null ? goldStr(priceGold) + ' g' : '—'}</span>
                    </div>`;
                })}
              </div>
            </div>

            <div>
              <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);margin-bottom:6px;" title="Crafted item's AH price minus reagent costs, cheapest quality tier per slot. Only shown for recipes this server has captured details for via the addon. Gear crafts show the realm the price came from, since gear prices aren't region-wide like commodities.">CRAFTING PROFIT</div>
              ${crafts === null ? html`<div style="color:var(--wow-muted);font-size:12px;">Loading...</div>` : ''}
              ${crafts && crafts.length === 0 ? html`<div class="empty" style="padding:10px;">No craftable-item price data yet.</div>` : ''}
              <div style="display:flex;flex-direction:column;gap:4px;">
                ${(crafts || []).slice(0, 10).map(c => {
                  const profitGold = Math.floor(c.profit / 10000);
                  const profitable = c.profit > 0;
                  return html`
                    <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;cursor:pointer;"
                         onClick=${() => openItem(c.outputItemId, { name: c.outputName, iconUrl: c.iconUrl })}>
                      ${c.iconUrl
                        ? html`<img src=${c.iconUrl} style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;" />`
                        : html`<div style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;"></div>`}
                      <span style="flex:1;font-family:var(--wow-mono);font-size:12px;color:var(--wow-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${c.outputName || ('Item #' + c.outputItemId)}</span>
                      ${c.kind === 'gear'
                        ? html`<span style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);border:1px solid var(--wow-border2);border-radius:3px;padding:1px 4px;flex-shrink:0;text-transform:capitalize;" title="Gear prices are per-realm, not region-wide — this is the cheapest price found across this project's tracked realms.">${c.realmSlug ? c.realmSlug.replace(/-/g, ' ') : 'gear'}</span>`
                        : ''}
                      <span style="font-family:var(--wow-mono);font-size:11px;color:${profitable ? 'var(--wow-green)' : 'var(--wow-red)'};flex-shrink:0;">${profitable ? '+' : ''}${goldStr(profitGold)} g</span>
                    </div>`;
                })}
              </div>
            </div>
          ` : ''}

          ${mode === 'search' && selected == null && query.trim().length >= 2 ? html`
            ${searching ? html`<div style="color:var(--wow-muted);font-size:12px;">Searching...</div>` : ''}
            ${!searching && results.length === 0 ? html`<div class="empty" style="padding:10px;">No commodities matched.</div>` : ''}
            <div style="display:flex;flex-direction:column;gap:4px;">
              ${results.map(r => itemRow(r, () => openItem(r.itemId, r)))}
            </div>
          ` : ''}

          ${mode === 'browse' && selected == null ? html`
            ${browseCategory == null ? html`
              ${categories === null ? html`<div style="color:var(--wow-muted);font-size:12px;">Loading categories...</div>` : ''}
              ${categories && categories.length === 0 ? html`<div class="empty" style="padding:10px;">Category data still building — check back in a day.</div>` : ''}
              ${categories && categories.length > 0 ? html`
                <div style="font-size:11px;color:var(--wow-muted);margin-bottom:8px;font-style:italic;">Armor/Weapon prices are the cheapest listing found across this project's 4 tracked realms, not one region-wide price like other categories — and since two listings of "the same" item can be genuinely different (sockets, item level, etc. baked into each listing), a price shown here isn't guaranteed to be for an identical item.</div>
              ` : ''}
              <div style="display:flex;flex-direction:column;gap:10px;">
                ${(categories || []).map(c => html`
                  <div>
                    <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;cursor:pointer;font-family:var(--wow-display);font-weight:600;"
                         onClick=${() => openCategory(c.category)}>
                      ${WOW_AH_CATEGORY_ICON[c.category]
                        ? html`<img src=${WOW_AH_CATEGORY_ICON[c.category]} style="width:20px;height:20px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;" />`
                        : html`<div style="width:20px;height:20px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;"></div>`}
                      <span style="flex:1;">${c.category}</span>
                      <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">${c.count}</span>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;padding-left:8px;">
                      ${c.subcategories.map(s => html`
                        <div style="padding:3px 8px;background:var(--wow-bg);border:1px solid var(--wow-border2);border-radius:3px;cursor:pointer;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);"
                             onClick=${() => openCategory(c.category, s.subcategory)}>${s.subcategory} <span style="opacity:0.6;">${s.count}</span></div>
                      `)}
                    </div>
                  </div>
                `)}
              </div>
            ` : html`
              <div style="cursor:pointer;color:var(--wow-muted);font-family:var(--wow-mono);font-size:11px;margin-bottom:10px;" onClick=${() => { setBrowseCategory(null); setBrowseItems(null); setBrowseSlot(null); setBrowseSlots(null); }}>← all categories</div>
              <div style="display:flex;align-items:center;gap:6px;font-family:var(--wow-display);font-weight:600;margin-bottom:8px;">
                ${WOW_AH_CATEGORY_ICON[browseCategory.category] ? html`<img src=${WOW_AH_CATEGORY_ICON[browseCategory.category]} style="width:18px;height:18px;border-radius:3px;border:1px solid var(--wow-border2);" />` : ''}
                <span>${browseCategory.category}${browseCategory.subcategory ? ' / ' + browseCategory.subcategory : ''}${browseSlot ? ' / ' + browseSlot : ''}</span>
              </div>
              ${browseSlots && browseSlots.length > 0 ? html`
                <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px;">
                  <div style="padding:3px 8px;border:1px solid ${!browseSlot ? 'var(--wow-gold)' : 'var(--wow-border2)'};border-radius:3px;cursor:pointer;font-family:var(--wow-mono);font-size:10px;background:${!browseSlot ? 'var(--wow-surface2)' : 'var(--wow-bg)'};color:${!browseSlot ? 'var(--wow-text)' : 'var(--wow-muted)'};"
                       onClick=${() => openCategory(browseCategory.category, browseCategory.subcategory, 0, null)}>All slots</div>
                  ${browseSlots.map(s => html`
                    <div style="padding:3px 8px;border:1px solid ${browseSlot === s.slot ? 'var(--wow-gold)' : 'var(--wow-border2)'};border-radius:3px;cursor:pointer;font-family:var(--wow-mono);font-size:10px;background:${browseSlot === s.slot ? 'var(--wow-surface2)' : 'var(--wow-bg)'};color:${browseSlot === s.slot ? 'var(--wow-text)' : 'var(--wow-muted)'};"
                         onClick=${() => openCategory(browseCategory.category, browseCategory.subcategory, 0, s.slot)}>${s.slot} <span style="opacity:0.6;">${s.count}</span></div>
                  `)}
                </div>
              ` : ''}
              ${browseLoading ? html`<div style="color:var(--wow-muted);font-size:12px;">Loading...</div>` : ''}
              ${!browseLoading && browseItems && browseItems.length === 0 ? html`<div class="empty" style="padding:10px;">No items found.</div>` : ''}
              ${!browseLoading && browseItems && browseItems.length > 0 ? (() => {
                // Real column-table with click-to-sort headers, matching
                // in-game AH's table UI (2026-09-11 explicit ask: "columns
                // shouldn't bleed their placement... easier to have the sort
                // toggle by pushing each column header like wow does") -
                // Browse-only, search/recently-viewed keep the simpler
                // itemRow card style since they don't support sorting.
                const isGear = browseSlots !== null;
                // Clicking a header APPENDS that column to the sort stack
                // (2026-09-11: "stack the order... persistent filtering, so
                // when you apply the new sort it doesn't change the order
                // EXCEPT for those [ties]") - the existing stack order is
                // preserved, only the clicked column's position/direction
                // changes. Clicking a column already in the stack toggles
                // its direction IN PLACE (confirmed wanted over "move to
                // front"); clicking a new column adds it to the END (lowest
                // priority, breaks ties within everything already active) -
                // matches how most real spreadsheet/table multi-sort UIs
                // work. A column not currently in the stack starts ascending
                // (name/quality ascending = A-Z/worst-first, price/level/
                // ilvl/realm ascending = cheapest/lowest-first/first
                // realm-by-id - matches in-game AH's first-click
                // convention).
                //
                // widthStyle lets the Name column share the exact same
                // `flex:1;min-width:0` box-sizing as its data row (a plain
                // fixed width there mismatched the data span's flex-based
                // width, shifting every column after it left of where the
                // data actually sits - confirmed live via a real screenshot
                // showing headers bunched left of their columns).
                const baseKey = (k) => k.replace(/-desc$/, '');
                const sortHeader = (label, key, widthStyle, align) => {
                  const idx = browseSort.findIndex(k => baseKey(k) === key);
                  const active = idx !== -1;
                  const isDesc = active && browseSort[idx] === key + '-desc';
                  const nextStack = active
                    ? browseSort.map((k, i) => i === idx ? (isDesc ? key : key + '-desc') : k)
                    : [...browseSort, key];
                  // Priority number shown when 2+ columns are stacked, so
                  // it's clear which one is being used as a tiebreaker for
                  // which - a single active sort shows no number (matches
                  // the simpler single-sort look from before stacking existed).
                  const priorityLabel = active && browseSort.length > 1 ? html`<sup style="font-size:8px;">${idx + 1}</sup>` : '';
                  return html`
                    <div style="${widthStyle};text-align:${align || 'left'};cursor:pointer;user-select:none;color:${active ? 'var(--wow-text)' : 'var(--wow-muted)'};"
                         onClick=${() => openCategory(browseCategory.category, browseCategory.subcategory, 0, browseSlot, nextStack)}
                         title="Click to add this column to the sort order (or flip its direction if it's already active). ${browseSort.length > 1 ? 'Clear sort to start over.' : ''}">
                      ${label}${priorityLabel}${active ? (isDesc ? ' ▼' : ' ▲') : ''}
                    </div>`;
                };
                return html`
                  <div style="display:flex;align-items:center;gap:8px;padding:4px 8px;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);border-bottom:1px solid var(--wow-border2);margin-bottom:2px;">
                    <div style="width:24px;flex-shrink:0;"></div>
                    ${sortHeader('Name', 'name', 'flex:1;min-width:0', 'left')}
                    ${isGear ? sortHeader('Rl', 'level', 'width:50px;flex-shrink:0', 'right') : ''}
                    ${isGear ? sortHeader('Ilvl', 'ilvl', 'width:50px;flex-shrink:0', 'right') : ''}
                    ${isGear ? sortHeader('Quality', 'quality', 'width:70px;flex-shrink:0', 'right') : ''}
                    ${isGear ? sortHeader('Realm', 'realm', 'width:100px;flex-shrink:0', 'right') : ''}
                    ${sortHeader('Price', 'price', 'width:90px;flex-shrink:0', 'right')}
                    ${browseSort.length > 1 ? html`<div style="width:20px;flex-shrink:0;text-align:right;cursor:pointer;color:var(--wow-muted);" title="Clear sort" onClick=${() => openCategory(browseCategory.category, browseCategory.subcategory, 0, browseSlot, ['name'])}>✕</div>` : ''}
                  </div>
                  <div style="display:flex;flex-direction:column;gap:2px;">
                    ${browseItems.map(r => {
                      const priceGold = r.unitPrice != null ? Math.floor(r.unitPrice / 10000) : null;
                      const nameColor = r.quality ? (WOW_QUALITY_COLOR[r.quality] || 'var(--wow-text)') : 'var(--wow-text)';
                      return html`
                        <div style="display:flex;align-items:center;gap:8px;padding:4px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;cursor:pointer;"
                             onClick=${() => openItem(r.itemId, r)}>
                          ${r.iconUrl
                            ? html`<img src=${r.iconUrl} style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;" />`
                            : html`<div style="width:24px;height:24px;border-radius:3px;border:1px solid var(--wow-border2);flex-shrink:0;"></div>`}
                          <span style="flex:1;min-width:0;font-family:var(--wow-mono);font-size:12px;color:${nameColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${r.name || ('Item #' + r.itemId)}</span>
                          ${isGear ? html`<span style="width:50px;flex-shrink:0;text-align:right;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">${r.requiredLevel ?? '—'}</span>` : ''}
                          ${isGear ? html`<span style="width:50px;flex-shrink:0;text-align:right;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);" title="Base item level - not the exact level of any specific listing, see item detail.">${r.baseItemLevel ?? '—'}</span>` : ''}
                          ${isGear ? html`<span style="width:70px;flex-shrink:0;text-align:right;font-family:var(--wow-mono);font-size:10px;color:${nameColor};text-transform:capitalize;">${r.quality ? r.quality.toLowerCase() : '—'}</span>` : ''}
                          ${isGear ? html`<span style="width:100px;flex-shrink:0;text-align:right;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);text-transform:capitalize;">${r.realmSlug ? r.realmSlug.replace(/-/g, ' ') : '—'}</span>` : ''}
                          <span style="width:90px;flex-shrink:0;text-align:right;font-family:var(--wow-mono);font-size:11px;color:var(--wow-gold);">${priceGold != null ? goldStr(priceGold) + ' g' : '—'}</span>
                          ${browseSort.length > 1 ? html`<div style="width:20px;flex-shrink:0;"></div>` : ''}
                        </div>`;
                    })}
                  </div>`;
              })() : ''}
              ${browseTotal > 50 ? html`
                <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">
                  <span onClick=${() => browseOffset > 0 && openCategory(browseCategory.category, browseCategory.subcategory, Math.max(0, browseOffset - 50), browseSlot)}
                        style="cursor:${browseOffset > 0 ? 'pointer' : 'default'};opacity:${browseOffset > 0 ? 1 : 0.4};">← prev</span>
                  <span>${browseOffset + 1}-${Math.min(browseOffset + 50, browseTotal)} of ${browseTotal}</span>
                  <span onClick=${() => browseOffset + 50 < browseTotal && openCategory(browseCategory.category, browseCategory.subcategory, browseOffset + 50, browseSlot)}
                        style="cursor:${browseOffset + 50 < browseTotal ? 'pointer' : 'default'};opacity:${browseOffset + 50 < browseTotal ? 1 : 0.4};">next →</span>
                </div>
              ` : ''}
            `}
          ` : ''}

          ${selected != null ? html`
            <div style="cursor:pointer;color:var(--wow-muted);font-family:var(--wow-mono);font-size:11px;margin-bottom:10px;" onClick=${() => setSelected(null)}>← ${mode === 'browse' ? 'back to browse' : (query.trim().length >= 2 ? 'back to search' : 'back')}</div>
            ${detailLoading ? html`<div style="color:var(--wow-muted);font-size:12px;">Loading...</div>` : ''}
            ${!detailLoading && !detail ? html`<div class="empty" style="padding:10px;">Item not found.</div>` : ''}
            ${!detailLoading && detail ? (() => {
              const isGear = detail.kind === 'gear';
              const priceGold = detail.unitPrice != null ? Math.floor(detail.unitPrice / 10000) : null;
              const trend = trendFor(detail.unitPrice, detail.history);
              return html`
                <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
                  ${detail.iconUrl
                    ? html`<img src=${detail.iconUrl} style="width:40px;height:40px;border-radius:4px;border:1px solid var(--wow-border2);" />`
                    : html`<div style="width:40px;height:40px;border-radius:4px;border:1px solid var(--wow-border2);"></div>`}
                  <div style="flex:1;">
                    <a href="https://www.wowhead.com/item=${detail.itemId}" target="_blank" rel="noopener" class="recipe-link"
                       style="font-family:var(--wow-display);font-size:15px;color:${isGear && detail.quality ? (WOW_QUALITY_COLOR[detail.quality] || 'var(--wow-text)') : 'var(--wow-text)'};text-decoration:none;">${detail.name || ('Item #' + detail.itemId)}</a>
                    ${isGear ? html`<div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">
                      ${detail.category}${detail.subcategory ? ' · ' + detail.subcategory : ''}
                      ${detail.requiredLevel != null ? ' · Requires level ' + detail.requiredLevel : ''}
                      ${detail.baseItemLevel != null ? html` · <span title="This item's base item level before any specific listing's sockets/upgrades - a listing below could be higher or lower, since that's exactly the per-listing variation this page can't resolve (see the note above the variant list).">Base ilvl ${detail.baseItemLevel}</span>` : ''}
                    </div>` : ''}
                  </div>
                  <div style="text-align:right;">
                    <div style="font-family:var(--wow-mono);font-size:16px;color:var(--wow-gold);">
                      ${priceGold != null ? goldStr(priceGold) + ' g' : '—'}${!isGear && trend === 'up' ? html`<span style="color:var(--wow-red);"> ▲</span>` : !isGear && trend === 'down' ? html`<span style="color:var(--wow-green);"> ▼</span>` : ''}
                    </div>
                    ${isGear
                      ? html`<div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">cheapest of ${detail.variantCount} variant${detail.variantCount === 1 ? '' : 's'}</div>`
                      : (detail.quantity != null ? html`<div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${detail.quantity.toLocaleString()} available</div>` : '')}
                  </div>
                </div>
                ${isGear ? html`
                  <div style="font-size:11px;color:var(--wow-muted);margin-bottom:10px;font-style:italic;">Gear isn't fungible like a commodity — two listings of this item can be genuinely different (sockets, item level, etc.), so each row below is a distinct real price, not one blended number. Variant labels are opaque (no reliable way to show a real item level) — see Wowhead's own listing for that.</div>
                  <div style="display:flex;flex-direction:column;gap:4px;margin-bottom:12px;">
                    ${detail.variants.map(v => {
                      const vGold = Math.floor(v.unitPrice / 10000);
                      return html`
                        <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;">
                          <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-text);width:70px;flex-shrink:0;">${v.label}</span>
                          <span style="flex:1;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);text-transform:capitalize;">${v.realmSlug ? v.realmSlug.replace(/-/g, ' ') : '—'}</span>
                          <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${v.quantity.toLocaleString()} avail.</span>
                          <span style="font-family:var(--wow-mono);font-size:12px;color:var(--wow-gold);width:80px;text-align:right;">${goldStr(vGold)} g</span>
                        </div>`;
                    })}
                    ${detail.variantCount > detail.variants.length ? html`<div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);padding:4px 8px;">+ ${detail.variantCount - detail.variants.length} more variant${detail.variantCount - detail.variants.length === 1 ? '' : 's'} not shown</div>` : ''}
                  </div>
                ` : ''}
                ${detail.advice ? (() => {
                  const p = detail.advice.percentile;
                  // Buying advice: percentile of the current price within
                  // the stored range for this item (0% = cheapest seen,
                  // 100% = priciest seen) - see server.js for why percentile
                  // was picked over a plain average, and why it's withheld
                  // (advice is null, this block never renders) until
                  // WOW_AH_ADVICE_MIN_DAYS days of real history exist. Never
                  // populated for gear (server.js) - a percentile needs one
                  // stable price series, not meaningful across variants.
                  const good = p <= 33, bad = p >= 67;
                  const label = good ? 'Good time to buy' : bad ? 'Poor time to buy' : 'Average price';
                  const color = good ? 'var(--wow-green)' : bad ? 'var(--wow-red)' : 'var(--wow-gold)';
                  return html`
                    <div style="display:flex;align-items:center;gap:8px;background:var(--wow-surface2);border:1px solid ${color};border-radius:4px;padding:8px 10px;margin-bottom:12px;">
                      <span style="font-family:var(--wow-display);font-weight:600;color:${color};flex:1;">${label}</span>
                      <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);" title="Current price's position within the ${detail.advice.daysOfHistory}-day range on file (${goldStr(Math.floor(detail.advice.lowPrice/10000))}g – ${goldStr(Math.floor(detail.advice.highPrice/10000))}g)">${p}th percentile · ${detail.advice.daysOfHistory}d history</span>
                    </div>`;
                })() : ''}
                <div style="background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;padding:10px;">
                  <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);margin-bottom:6px;">30-DAY PRICE HISTORY${isGear ? ' (CHEAPEST VARIANT ONLY)' : ''}</div>
                  ${isGear && detail.history.length === 0
                    ? html`<div style="color:var(--wow-muted);font-size:11px;">No history yet — this is a newly-tracked item, check back after a few days.</div>`
                    : html`<${WowAHSparkline} history=${detail.history} />`}
                </div>`;
            })() : ''}
          ` : ''}
        </div>
      </div>
    </div>
  `;
}

function WowWorld({ characters, activeChar, charCacheRef, bnetTokenRef, collectionsRef, decorCatalogRef, petCatalogRef, mountSpellIdsRef, dataTick, addon }) {
  const [colView, setColView] = useState(null); // 'mounts' | 'pets' | null
  const [colSearch, setColSearch] = useState('');
  const [colCompareIdx, setColCompareIdx] = useState(-1);
  const [loadingCol, setLoadingCol] = useState(false);
  const [colError, setColError] = useState(false);
  const [decorFilter, setDecorFilter] = useState('all'); // category name or 'all'
  const [decorSearch, setDecorSearch] = useState('');
  const [decorShowMissing, setDecorShowMissing] = useState(false);
  const [, forceDecorTick] = useState(0); // re-render once the lazy catalogue fetch below lands
  const [, forcePetTick] = useState(0); // re-render once the lazy pet catalogue fetch lands
  const [, forceMountTick] = useState(0); // re-render once the lazy mount spell-id fetch lands

  const character = characters[activeChar];
  if (!character) return null;

  const cacheKey = `${character.region}-${character.realm}-${character.name}`;
  const c = charCacheRef.current[cacheKey] || {};
  const bnet = c._bnet || {};

  // The addon roster is keyed "Name-Realm" and is the only source for an owned
  // house (no Web API exposes one), so pair it with the Blizzard cache here.
  const addonChar = (addon?.characters || [])
    .find(ac => `${ac.name}-${ac.realm}`.toLowerCase() === `${character.name}-${character.realm}`.toLowerCase())
    || null;
  const addonHousing = addonChar?.housing || null;

  const isForeverChar = character?.flavor === 'forever';
  const lvl = bnet?.profile?.level || c.level || addonChar?.level || (isForeverChar ? 1 : 90);
  const maxLvl = isForeverChar ? 60 : 90;
  const isMax = lvl >= maxLvl;
  const pct = isMax ? 100 : Math.round((lvl / maxLvl) * 100);

  const openCollection = async (type) => {
    setColView(type);
    setColSearch('');
    setColCompareIdx(-1);

    // Pet npc-id catalogue, fetched once and shared across the whole WoW
    // tab (mirrors decorCatalogRef) - only pets need this, mounts have no
    // equivalent server-side fix (see the wow_mount_spell_ids comment).
    if (type === 'pets' && petCatalogRef && petCatalogRef.current === null) {
      petCatalogRef.current = 'loading';
      req('/api/wow/pet/catalog')
        .then(res => res.ok ? res.json() : null)
        .then(d => {
          const map = new Map();
          for (const row of (d?.pets || [])) map.set(row.id, row);
          petCatalogRef.current = map;
          forcePetTick(t => t + 1);
        })
        .catch(() => { petCatalogRef.current = new Map(); forcePetTick(t => t + 1); });
    }

    // Whatever mount spellIDs someone's addon has already captured -
    // account-agnostic, shared across the tab. No bulk source exists for
    // this (see wow_mount_spell_ids), so it is only ever partial coverage,
    // same nature as housing/decor before enough people have synced.
    if (type === 'mounts' && mountSpellIdsRef && mountSpellIdsRef.current === null) {
      mountSpellIdsRef.current = 'loading';
      req('/api/wow/mount/spell-ids')
        .then(res => res.ok ? res.json() : null)
        .then(d => {
          const map = new Map();
          for (const row of (d?.mounts || [])) map.set(row.mountId, row.spellId);
          mountSpellIdsRef.current = map;
          forceMountTick(t => t + 1);
        })
        .catch(() => { mountSpellIdsRef.current = new Map(); forceMountTick(t => t + 1); });
    }

    if (!collectionsRef.current[type]) {
      setLoadingCol(true);
      setColError(false);
      try {
        const singularType = type === 'mounts' ? 'mount' : 'pet';
        const url = `https://${character.region || 'us'}.api.blizzard.com/data/wow/${singularType}/index?namespace=static-${character.region || 'us'}&locale=en_US`;
        const res = await fetch(url, { headers: { 'Authorization': `Bearer ${bnetTokenRef.current}` } });
        if (res.ok) {
          const data = await res.json();
          collectionsRef.current[type] = data[type] || data[type + 's'] || [];
        } else {
          setColError(true);
        }
      } catch (e) {
        setColError(true);
      } finally {
        setLoadingCol(false);
      }
    }
  };

  const renderCollectionsView = () => {
    if (loadingCol) return html`
      <div class="layout-full" style="display:flex;align-items:center;justify-content:center;height:300px;flex-direction:column;gap:14px;">
        <div class="skel" style="width:40px;height:40px;border-radius:50%;"></div>
        <div style="font-family:var(--wow-mono);font-size:12px;color:var(--wow-muted);letter-spacing:2px;">LOADING COLLECTIONS...</div>
      </div>
    `;

    if (colError) return html`
      <div class="layout-full">
        <div class="empty" style="margin-top:100px;">Failed to load collection data.</div>
        <div style="text-align:center;"><button class="btn btn-ghost" onClick=${() => setColView(null)}>← Back to World</button></div>
      </div>
    `;

    const masterList = collectionsRef.current[colView] || [];
    const charA = character;
    const charB = colCompareIdx >= 0 ? characters[colCompareIdx] : null;

    const getOwnedSet = (ch) => {
      const set = new Set();
      const cbKey = ch ? `${ch.region}-${ch.realm}-${ch.name}` : null;
      const cbnet = cbKey ? charCacheRef.current[cbKey]?._bnet : null;
      if (!cbnet || !cbnet[colView]) return set;
      const arr = cbnet[colView][colView] || [];
      arr.forEach(item => {
        const id = colView === 'mounts' ? item.mount?.id : item.species?.id;
        if (id) set.add(id);
      });
      return set;
    };

    const ownedA = getOwnedSet(charA);
    const ownedB = getOwnedSet(charB);

    let countA = 0, countB = 0, countBoth = 0;
    const gridItems = [];

    masterList.forEach(item => {
      const hasA = ownedA.has(item.id);
      const hasB = charB ? ownedB.has(item.id) : false;
      
      if (hasA) countA++;
      if (hasB) countB++;
      if (hasA && hasB) countBoth++;

      if (colSearch && !item.name.toLowerCase().includes(colSearch)) return;

      let boxStyle = 'background:var(--wow-surface2);border:1px solid var(--wow-border);';
      let textStyle = 'color:var(--wow-text);';
      let badgeHtml = '';

      if (charB) {
        if (hasA && hasB) {
          boxStyle = 'background:var(--wow-surface2);border:1px solid rgba(0,200,255,0.4);';
          badgeHtml = html`<div style="font-family:var(--wow-mono);font-size:9px;background:rgba(0,200,255,0.1);color:var(--wow-accent);padding:2px 6px;border-radius:3px;">Both Have</div>`;
        } else if (hasA) {
          boxStyle = 'background:var(--wow-surface2);border:1px solid rgba(34,197,94,0.4);';
          badgeHtml = html`<div style="font-family:var(--wow-mono);font-size:9px;background:rgba(34,197,94,0.1);color:var(--wow-green);padding:2px 6px;border-radius:3px;">${charA.display_name}</div>`;
        } else if (hasB) {
          boxStyle = 'background:var(--wow-surface2);border:1px solid rgba(240,180,41,0.5);';
          badgeHtml = html`<div style="font-family:var(--wow-mono);font-size:9px;background:rgba(240,180,41,0.1);color:var(--wow-gold);padding:2px 6px;border-radius:3px;">${charB.display_name}</div>`;
        } else {
          boxStyle = 'background:var(--wow-bg);border:1px solid var(--wow-border);opacity:0.4;filter:grayscale(1);';
          textStyle = 'color:var(--wow-muted);';
        }
      } else {
        if (hasA) {
          boxStyle = 'background:var(--wow-surface2);border:1px solid rgba(34,197,94,0.3);';
          badgeHtml = html`<div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-green);">✓ Owned</div>`;
        } else {
          boxStyle = 'background:var(--wow-bg);border:1px solid var(--wow-border);opacity:0.4;filter:grayscale(1);';
          textStyle = 'color:var(--wow-muted);';
          badgeHtml = html`<div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);">Missing</div>`;
        }
      }

      // item.id here is Blizzard's Game Data id (mount.id / pet species.id),
      // NOT the id Wowhead's own pages use - confirmed live 2026-09-10 that
      // linking with it directly 404s. Resolve the real Wowhead id from the
      // matching catalogue/lookup; render plain (unlinked) text rather than
      // a link that is guaranteed to 404 when no mapping is available yet -
      // mounts in particular are only ever as complete as what someone's
      // addon has actually captured (no bulk source exists for them at all).
      let whHref = null, whType = null, whId = null;
      if (colView === 'mounts') {
        const spellId = mountSpellIdsRef?.current instanceof Map ? mountSpellIdsRef.current.get(item.id) : null;
        if (spellId) { whType = 'spell'; whId = spellId; whHref = `https://www.wowhead.com/spell=${spellId}`; }
      } else {
        const petRow = petCatalogRef?.current instanceof Map ? petCatalogRef.current.get(item.id) : null;
        if (petRow?.npcId) { whType = 'npc'; whId = petRow.npcId; whHref = `https://www.wowhead.com/npc=${petRow.npcId}`; }
      }

      gridItems.push(html`
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-radius:4px;transition:all 0.15s;${boxStyle}">
          <div style="font-family:var(--wow-display);font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:70%;">
            ${whHref
              ? html`<a href="${whHref}" target="_blank" style="${textStyle}text-decoration:none;" data-wowhead="${whType}=${whId}">${item.name}</a>`
              : html`<span style="${textStyle}">${item.name}</span>`}
          </div>
          <div style="flex-shrink:0;">${badgeHtml}</div>
        </div>
      `);
    });

    return html`
      <div class="layout-full">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
          <div style="display:flex;align-items:center;gap:16px;">
            <button class="btn btn-ghost" onClick=${() => setColView(null)}>← Back</button>
            <div style="font-family:var(--wow-display);font-size:24px;font-weight:700;color:var(--wow-text);letter-spacing:1px;">
              ${colView === 'mounts' ? '🐎 Mounts' : '🐈 Pets'} Database
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:12px;">
            <input type="text" placeholder="Search..." class="admin-input" style="width:200px;" value=${colSearch} onInput=${e => setColSearch(e.target.value.toLowerCase())} />
            <select class="admin-input" style="width:220px;cursor:pointer;" value=${colCompareIdx} onChange=${e => setColCompareIdx(parseInt(e.target.value, 10))}>
              <option value="-1">-- Compare With Roster --</option>
              ${characters.map((ch, i) => i !== activeChar && charCacheRef.current[`${ch.region}-${ch.realm}-${ch.name}`]?._bnet ? html`<option value=${i}>${ch.display_name} (${ch.realm})</option>` : null)}
            </select>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:16px;font-family:var(--wow-mono);font-size:12px;color:var(--wow-muted);margin-bottom:16px;padding-bottom:10px;border-bottom:1px solid var(--wow-border);">
          ${charB ? html`
            <div style="color:var(--wow-text);">Total in Game: <span style="color:var(--wow-text);font-weight:700;">${masterList.length.toLocaleString()}</span></div>
            <div>|</div>
            <div style="color:var(--wow-green);">${charA.display_name}: <span style="font-weight:700;">${countA.toLocaleString()}</span></div>
            <div>|</div>
            <div style="color:var(--wow-gold);">${charB.display_name}: <span style="font-weight:700;">${countB.toLocaleString()}</span></div>
            <div>|</div>
            <div style="color:var(--wow-accent);">Shared: <span style="font-weight:700;">${countBoth.toLocaleString()}</span></div>
            <div style="margin-left:auto;">Hover names for 3D models & info</div>
          ` : html`
            <div style="color:var(--wow-text);">Total in Game: <span style="color:var(--wow-text);font-weight:700;">${masterList.length.toLocaleString()}</span></div>
            <div>|</div>
            <div style="color:var(--wow-green);">Owned: <span style="font-weight:700;">${countA.toLocaleString()}</span> (${masterList.length ? Math.round((countA / masterList.length) * 100) : 0}%)</div>
            <div style="margin-left:auto;">Hover names for 3D models & info</div>
          `}
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(min(100%, 280px), 1fr));gap:8px;max-height:calc(100vh - 240px);overflow-y:auto;padding-right:10px;">
          ${gridItems.length > 0 ? gridItems : html`<div class="empty" style="grid-column: 1 / -1;margin-top:40px;">No results match your search.</div>`}
        </div>
      </div>
    `;
  };

  if (colView) return renderCollectionsView();

  // Forever: Blizzard's API lists no pets, so pets come from the addon (1.8.8+):
  // companions plus the hunter's active and stabled pets. 2026-11-30.
  const fPets = activeChar?.flavor === 'forever'
    ? (addon?.characters || []).find(a => (a.flavor || 'retail') === 'forever' && (a.name || '').toLowerCase() === (activeChar.display_name || activeChar.name || '').toLowerCase())?.pets || null
    : null;
  const renderHunterPets = () => {
    const list = [...(fPets?.active ? [{ ...fPets.active, slot: 'out' }] : []), ...(fPets?.stable || [])];
    if (!list.length) return null;
    return html`<div style="margin-top:10px;">
      <div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);letter-spacing:2px;margin-bottom:4px;">HUNTER PETS</div>
      ${list.map(p => html`<div style="display:flex;gap:8px;align-items:center;padding:4px 0;border-top:1px solid var(--wow-border);font-size:12px;">
        <span style="flex:1;color:var(--wow-text);">${p.name}</span>
        <span style="color:var(--wow-muted);">${[p.family, p.level ? `lvl ${p.level}` : null].filter(Boolean).join(' · ')}</span>
        <span style="font-family:var(--wow-mono);font-size:10px;color:${p.slot === 'out' ? 'var(--wow-green)' : 'var(--wow-muted)'};">${p.slot === 'out' ? 'OUT' : 'STABLE'}</span>
      </div>`)}
    </div>`;
  };
  const renderCollections = () => {
    if (bnet && (bnet.mounts || bnet.pets || fPets)) {
      const mounts = bnet.mounts?.mounts?.length || 0;
      const pets = fPets ? (fPets.companions || []).length : bnet.pets?.pets?.length || 0;
      return html`
        <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(min(100%, 120px), 1fr));gap:10px;">
          <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:12px;text-align:center;position:relative;">
            <button class="btn btn-ghost" style="position:absolute;top:6px;right:6px;font-size:9px;padding:3px 6px;" onClick=${() => openCollection('mounts')}>Browse</button>
            <div style="font-size:24px;margin-bottom:4px;">🐎</div>
            <div style="font-family:var(--wow-mono);font-size:24px;font-weight:700;color:var(--wow-text);line-height:1;">${mounts.toLocaleString()}</div>
            <div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);letter-spacing:2px;margin-top:4px;">MOUNTS</div>
          </div>
          <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:12px;text-align:center;position:relative;">
            <button class="btn btn-ghost" style="position:absolute;top:6px;right:6px;font-size:9px;padding:3px 6px;" onClick=${() => openCollection('pets')}>Browse</button>
            <div style="font-size:24px;margin-bottom:4px;">🐈</div>
            <div style="font-family:var(--wow-mono);font-size:24px;font-weight:700;color:var(--wow-text);line-height:1;">${pets.toLocaleString()}</div>
            <div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);letter-spacing:2px;margin-top:4px;">PETS</div>
          </div>
        </div>${renderHunterPets()}`;
    }
    return html`<div class="empty" style="padding:16px;">Collections data not available.</div>`;
  };

  const renderAchv = () => {
    const achvPoints = bnet?.profile?.achievement_points || c.achievement_points || 0;
    let recentAchvHtml = '';

    if (bnet && bnet.achievements?.recent_events?.length > 0) {
      const charAchvs = bnet.achievements.recent_events.slice(0, 3);
      recentAchvHtml = html`<div style="display:flex;flex-direction:column;gap:6px;margin-top:10px;">
        ${charAchvs.map(e => {
          const diffMs = Date.now() - e.timestamp;
          const diffDays = Math.floor(diffMs / 86400000);
          const timeStr = diffDays > 0 ? `${diffDays}d ago` : 'Today';
          return html`
            <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;">
              <div style="font-size:14px;flex-shrink:0;">🏅</div>
              <div style="flex:1;min-width:0;">
                <div style="font-family:var(--wow-display);font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  <a href="https://www.wowhead.com/achievement=${e.achievement.id}" target="_blank" style="color:var(--wow-gold);text-decoration:none;" data-wowhead="achievement=${e.achievement.id}">${e.achievement.name}</a>
                </div>
              </div>
              <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${timeStr}</div>
            </div>`;
        })}
      </div>`;
    } else {
      // Nothing completed yet (common on a fresh Forever character): show the
      // in-progress ones with how many of their steps are done.
      const prog = (bnet?.achievements?.achievements || []).filter(a => !a.completed_timestamp && a.criteria)
        .map(a => {
          const kids = a.criteria.child_criteria || [];
          const done = kids.filter(k => k.is_completed).length;
          return { name: a.achievement?.name, done, total: kids.length };
        })
        .filter(a => a.name && a.total > 0)
        .sort((a, b) => b.done / b.total - a.done / a.total)
        .slice(0, 5);
      recentAchvHtml = prog.length ? html`<div style="margin-top:10px;">
          <div style="font-family:var(--wow-mono);font-size:10px;letter-spacing:1px;color:var(--wow-muted);margin-bottom:4px;">IN PROGRESS</div>
          ${prog.map(a => html`<div style="display:flex;align-items:center;gap:8px;padding:3px 0;font-size:12px;">
            <span style="flex:1;">${a.name}</span>
            <div style="width:80px;height:5px;background:var(--wow-border);border-radius:3px;overflow:hidden;"><div style="width:${Math.round(a.done / a.total * 100)}%;height:100%;background:var(--wow-gold);"></div></div>
            <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);width:34px;text-align:right;">${a.done}/${a.total}</span></div>`)}
        </div>`
        : html`<div class="empty" style="margin-top:10px;">No achievements yet.</div>`;
    }

    return html`
      <div style="display:flex;align-items:center;gap:14px;">
        <div style="width:48px;height:48px;background:var(--wow-surface2);border:1px solid var(--wow-gold);border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:20px;box-shadow:0 0 10px rgba(240,180,41,0.2);">🏆</div>
        <div>
          <div style="font-family:var(--wow-mono);font-size:24px;font-weight:700;color:var(--wow-gold);line-height:1;">${achvPoints.toLocaleString()}</div>
          <div style="font-size:10px;color:var(--wow-muted);letter-spacing:2px;margin-top:2px;">ACHIEVEMENT POINTS</div>
        </div>
      </div>
      ${recentAchvHtml}`;
  };

  // Player Estate. Two independent sources, either of which can be absent:
  //   - bnet.decor  : /collections/decor, the character's collected decor.
  //   - addonHousing: C_Housing capture (owned houses, neighborhood, favor).
  // The house record itself has no Web API - /profile/.../house/{id} exists
  // but was withdrawn by Blizzard after privacy concerns (still 404s as of
  // 2026-09, confirmed live against several id's) - so an owned house only
  // ever appears once the addon has run.
  //
  // decorCatalogRef holds the ~2,138-row static reference catalogue
  // (id/name/icon/category), shared across every character via the ref
  // threaded down from WowTab. Fetched once, lazily, the first time this
  // card actually renders - not on every WoW-tab open - since most sessions
  // never look at housing.
  if (decorCatalogRef && decorCatalogRef.current === null) {
    decorCatalogRef.current = 'loading';
    req('/api/wow/decor/catalog')
      .then(res => res.ok ? res.json() : null)
      .then(d => {
        const map = new Map();
        for (const row of (d?.decor || [])) map.set(row.id, row);
        decorCatalogRef.current = map;
        forceDecorTick(t => t + 1);
      })
      .catch(() => { decorCatalogRef.current = new Map(); forceDecorTick(t => t + 1); });
  }

  const renderHousing = () => {
    const collected = bnet?.decor?.decor_collected || [];
    // An older client may still send houses as a Lua map ({}), not an array.
    const rawHouses = addonHousing?.houses;
    const houses = (Array.isArray(rawHouses) ? rawHouses
      : rawHouses && typeof rawHouses === 'object' ? Object.values(rawHouses)
      : []).filter(Boolean);
    const hasAnything = collected.length > 0 || houses.length > 0;

    if (!hasAnything) {
      const noAccess = addonHousing && addonHousing.hasAccess === false;
      return html`
        <div class="empty" style="padding:16px;gap:8px;">
          <div style="font-size:28px;">🏕️</div>
          <div style="font-size:13px;color:var(--wow-muted);text-align:center;line-height:1.5;">
            ${noAccess
              ? html`This account does not have housing access yet.`
              : html`No estate data yet.<br/><span style="font-size:11px;">Collect decor or claim a plot, then log out to sync.</span>`}
          </div>
        </div>`;
    }

    const totalDecor = collected.reduce((n, d) => n + (d.quantity || 1), 0);

    // Catalogue may still be loading (string 'loading') or unavailable
    // (empty Map on fetch failure) - the card degrades to the name-only list
    // rather than blocking on it, same principle as the rest of the tab.
    const catalog = decorCatalogRef?.current instanceof Map ? decorCatalogRef.current : null;
    const catalogReady = catalog != null && catalog.size > 0;

    // Join each collected decor row against the catalogue for icon/category.
    // decor.id -> catalogue key, verified 100% join rate live (2026-09-09)
    // against three real collections (341, 184, 53 unique items).
    const joined = collected.map(d => {
      const meta = catalog?.get(d.decor?.id);
      return {
        id: d.decor?.id,
        name: meta?.name || d.decor?.name || 'Unknown',
        quantity: d.quantity || 1,
        iconUrl: meta?.iconUrl || null,
        category: meta?.category || 'Other',
        itemId: meta?.itemId || null,
      };
    });

    const categories = catalogReady
      ? [...new Set(joined.map(j => j.category))].sort()
      : [];

    const q = decorSearch.trim().toLowerCase();
    const ownedIds = new Set(joined.map(j => j.id));
    const missing = catalogReady && decorShowMissing
      ? [...catalog.values()].filter(c => !ownedIds.has(c.id))
      : [];

    const visibleOwned = joined
      .filter(j => decorFilter === 'all' || j.category === decorFilter)
      .filter(j => !q || j.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
    const visibleMissing = missing
      .filter(c => decorFilter === 'all' || c.category === decorFilter)
      .filter(c => !q || c.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Clicking a tile opens the decor's Wowhead item page in a new tab,
    // where Wowhead's own "View in 3D" button already exists and works
    // (confirmed live 2026-09-10 on a real decor item) - GamezNET renders
    // nothing 3D itself, just links to where it already works.
    //
    // This is deliberately NOT a real <a href="wowhead.com/..."> - two
    // earlier attempts at that both broke the icon grid on the desktop host
    // in production (2026-09-10, both reported by Nate with screenshots),
    // and tracing power.js's actual source (a public gist of an older
    // version - no official docs cover this) explains why the SECOND fix
    // (data-wowhead removed, still a real href) didn't help either: power.js
    // does not gate on the data-wowhead attribute at all. It iterates
    // document.links (every <a>/<area> with an href, full stop) and
    // regex-matches the HREF itself against wowhead.com/item=<id> etc. -
    // any link whose href matches gets iconizeLinks/renameLinks treatment
    // whether or not data-wowhead is present. DollSlot's link survives this
    // because it wraps real name TEXT that power.js's injected
    // padding-left+background-image icon and text-replacement land on
    // harmlessly; this tile has no text node, only a full-size <img>, so the
    // same injection visually collided both times. Fix: use a <div> with a
    // click handler that opens the URL via window.open() instead of a real
    // href - power.js's document.links scan never sees it, because a div
    // with onClick is not in that collection at all. Costs nothing: the
    // goal was always the click-through, not a native middle-click/open-in-
    // new-tab context menu on the tile itself.
    const tile = (name, iconUrl, quantity, owned, itemId) => html`
      <div title=${name + (quantity > 1 ? ` ×${quantity}` : '')}
           onClick=${itemId ? () => window.open(`https://www.wowhead.com/item=${itemId}`, '_blank', 'noopener') : null}
           style="position:relative;width:40px;height:40px;border-radius:4px;flex-shrink:0;
                  background:var(--wow-bg);border:1px solid ${owned ? 'var(--wow-border)' : 'var(--wow-border2)'};
                  opacity:${owned ? 1 : 0.35};overflow:hidden;${itemId ? 'cursor:pointer;' : ''}">
        ${iconUrl ? html`<img src=${iconUrl} alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;"
             onError=${e => { e.target.style.display = 'none'; }} />`
          : html`<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:16px;">🪑</div>`}
        ${quantity > 1 && html`
          <span style="position:absolute;bottom:0;right:0;font-family:var(--wow-mono);font-size:9px;color:#fff;
                        background:rgba(0,0,0,0.75);padding:0 3px;border-radius:2px 0 0 0;line-height:1.4;">×${quantity}</span>`}
      </div>`;

    // Access flags is a bitfield (Enum.HouseSettingFlags). Bit meanings below
    // are taken from the wiki's flag list, unverified against a live account
    // with non-default settings - and a "5 audiences x house-or-plot" bitfield
    // reads as multi-select (e.g. Guild AND Friends both allowed at once),
    // not a single narrowest-wins choice, so every set bit is shown rather
    // than picking one. House and plot access share the same five audiences,
    // just at different bit offsets - one table drives both halves.
    const ACCESS_AUDIENCES = [
      ['Anyone', 0x1, 0x20], ['Neighbors', 0x2, 0x40],
      ['Guild', 0x4, 0x80], ['Friends', 0x8, 0x100], ['Party', 0x10, 0x200],
    ];
    const describeAccess = (flags, plotBit) => {
      if (flags == null) return null;
      const hits = ACCESS_AUDIENCES.filter(([, houseBit, pBit]) => (flags & (plotBit ? pBit : houseBit)) !== 0);
      return hits.length ? hits.map(h => h[0]).join('+') : 'Private';
    };

    return html`
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${houses.map(h => html`
          <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:8px 10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <span style="font-family:var(--wow-display);font-size:13px;font-weight:600;">
                ${h.houseName || 'Unnamed House'}
              </span>
              ${h.plotID != null && html`<span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">Plot ${h.plotID}</span>`}
            </div>
            ${h.neighborhoodName && html`
              <div style="font-size:11px;color:var(--wow-muted);margin-top:2px;">${h.neighborhoodName}</div>`}
            ${(addonHousing?.exteriorTypeName || addonHousing?.accessFlags != null || addonHousing?.refundAmount != null) && html`
              <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">
                ${addonHousing.exteriorTypeName && html`<span>🏠 ${addonHousing.exteriorTypeName}</span>`}
                ${addonHousing.accessFlags != null && html`<span>🚪 ${describeAccess(addonHousing.accessFlags, false)} · 🪧 ${describeAccess(addonHousing.accessFlags, true)}</span>`}
                ${/* Currency unit (copper vs. a plain gold-style integer) is
                     unconfirmed for this API - Blizzard's own docs don't say,
                     and it's not worth guessing wrong on a money figure. Shown
                     unlabeled rather than mislabeled; fix once verified in-game. */''}
                ${addonHousing.refundAmount != null && addonHousing.refundAmount > 0 && html`<span>↩ ${addonHousing.refundAmount.toLocaleString()} refund</span>`}
              </div>`}
          </div>`)}

        ${addonHousing?.favor != null && addonHousing?.favorMax > 0 && html`
          <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:8px 10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span style="font-family:var(--wow-display);font-size:13px;font-weight:600;">House Favor</span>
              <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-gold);">
                ${addonHousing.favor.toLocaleString()} / ${addonHousing.favorMax.toLocaleString()}
              </span>
            </div>
            <div style="height:4px;background:var(--wow-bg);border-radius:2px;overflow:hidden;">
              <div style="height:100%;background:var(--wow-gold);width:${Math.min(100, Math.round((addonHousing.favor / addonHousing.favorMax) * 100))}%"></div>
            </div>
          </div>`}

        ${addonHousing?.decorStoredTotal != null && addonHousing?.decorStorageMax > 0 && html`
          <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:8px 10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span style="font-family:var(--wow-display);font-size:13px;font-weight:600;">Decor Storage</span>
              <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-gold);">
                ${addonHousing.decorStoredTotal.toLocaleString()} / ${addonHousing.decorStorageMax.toLocaleString()}
                ${addonHousing.decorStoredExempt > 0 ? html` <span style="color:var(--wow-muted);">(${addonHousing.decorStoredExempt} exempt)</span>` : ''}
              </span>
            </div>
            <div style="height:4px;background:var(--wow-bg);border-radius:2px;overflow:hidden;">
              <div style="height:100%;background:var(--wow-gold);width:${Math.min(100, Math.round((addonHousing.decorStoredTotal / addonHousing.decorStorageMax) * 100))}%"></div>
            </div>
          </div>`}

        ${collected.length > 0 && html`
          <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:8px 10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px;">
              <span style="font-family:var(--wow-display);font-size:13px;font-weight:600;">Decor Collected</span>
              <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-gold);">
                ${collected.length.toLocaleString()} unique${totalDecor !== collected.length ? ` · ${totalDecor.toLocaleString()} total` : ''}
                ${catalogReady ? html` · ${Math.round(100 * collected.length / catalog.size)}% of ${catalog.size.toLocaleString()}` : ''}
              </span>
            </div>

            ${catalogReady && html`
              <div style="height:4px;background:var(--wow-bg);border-radius:2px;overflow:hidden;margin-top:6px;">
                <div style="height:100%;background:var(--wow-gold);width:${Math.min(100, Math.round(100 * collected.length / catalog.size))}%"></div>
              </div>`}

            ${!catalogReady && decorCatalogRef?.current === 'loading' && html`
              <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);margin-top:6px;">Loading decor catalogue…</div>`}

            ${catalogReady && html`
              <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;">
                ${['all', ...categories].map(cat => html`
                  <div onClick=${() => setDecorFilter(cat)}
                       style="font-family:var(--wow-mono);font-size:10px;padding:3px 8px;border-radius:3px;cursor:pointer;text-transform:capitalize;
                              background:${decorFilter === cat ? 'var(--wow-gold-dim)' : 'var(--wow-surface2)'};
                              color:${decorFilter === cat ? 'var(--wow-gold)' : 'var(--wow-muted)'};">
                    ${cat === 'all' ? 'All' : cat}
                  </div>`)}
                <div onClick=${() => setDecorShowMissing(!decorShowMissing)}
                     style="font-family:var(--wow-mono);font-size:10px;padding:3px 8px;border-radius:3px;cursor:pointer;margin-left:auto;
                            background:${decorShowMissing ? 'var(--wow-gold-dim)' : 'var(--wow-surface2)'};
                            color:${decorShowMissing ? 'var(--wow-gold)' : 'var(--wow-muted)'};">
                  ${decorShowMissing ? '✓ showing missing' : 'show missing'}
                </div>
              </div>
              <input type="text" value=${decorSearch} placeholder="Filter decor…"
                     onInput=${e => setDecorSearch(e.target.value)}
                     style="width:100%;box-sizing:border-box;background:var(--wow-bg);border:1px solid var(--wow-border2);
                            color:var(--wow-text);font-family:var(--wow-mono);font-size:11px;padding:5px 7px;border-radius:3px;margin-top:6px;" />`}

            <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:8px;max-height:260px;overflow-y:auto;">
              ${catalogReady
                ? [
                    ...visibleOwned.map(j => tile(j.name, j.iconUrl, j.quantity, true, j.itemId)),
                    ...visibleMissing.map(c => tile(c.name, c.iconUrl, 1, false, c.itemId)),
                  ]
                : collected.slice(0, 12).map(d => html`
                    <span style="font-size:11px;color:var(--wow-muted);background:var(--wow-bg);border:1px solid var(--wow-border);border-radius:3px;padding:2px 6px;"
                          title="${d.decor?.name || ''}${(d.quantity || 1) > 1 ? ` ×${d.quantity}` : ''}">
                      ${d.decor?.name || 'Unknown'}${(d.quantity || 1) > 1 ? html` ×${d.quantity}` : ''}
                    </span>`)}
              ${!catalogReady && decorCatalogRef?.current !== 'loading' && collected.length > 12 && html`
                <span style="font-size:11px;color:var(--wow-muted);padding:2px 6px;">+${collected.length - 12} more</span>`}
            </div>
            ${catalogReady && (visibleOwned.length + visibleMissing.length) === 0 && html`
              <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);padding:8px 0 0;">Nothing matches that filter.</div>`}
          </div>`}
      </div>`;
  };

  const renderRenown = () => {
    if (bnet && bnet.reputations) {
      const reps = bnet.reputations.reputations || [];
      const twwNames = ['Council of Dornogal', 'The Assembly of the Deeps', 'Hallowfall Arathi', 'The Severed Threads'];
      const twwReps = reps.filter(r => twwNames.includes(r.faction?.name));
      
      if (twwReps.length > 0) {
        return html`
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${twwReps.map(r => {
              const name = r.faction.name;
              const standingName = r.standing?.name || '';
              const match = standingName.match(/Renown (\d+)/i);
              const renownLevel = match ? match[1] : (r.standing?.tier || 0);
              const val = r.standing?.value || 0;
              const max = r.standing?.max || 2500;
              const repPct = max > 0 ? Math.min(100, Math.round((val / max) * 100)) : 100;
              
              return html`
              <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:8px 10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                  <span style="font-family:var(--wow-display);font-size:13px;font-weight:600;" title="${standingName}">${name}</span>
                  <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-gold);">Renown ${renownLevel}</span>
                </div>
                <div style="height:4px;background:var(--wow-bg);border-radius:2px;overflow:hidden;">
                  <div style="height:100%;background:var(--wow-gold);width:${repPct}%"></div>
                </div>
              </div>`;
            })}
          </div>`;
      }
      return html`<div class="empty">No Khaz Algar renown data found yet.</div>`;
    }
    return html`<div class="empty">Reputation data unavailable.</div>`;
  };

  const renderReputations = () => {
    if (!(bnet && bnet.reputations)) return html`<div class="empty">Reputation data unavailable.</div>`;
    const reps = bnet.reputations.reputations || [];
    const twwNames = ['Council of Dornogal', 'The Assembly of the Deeps', 'Hallowfall Arathi', 'The Severed Threads'];
    // Renown factions have their own card above (tiered standing, no plain
    // "Friendly/Honored/.../Exalted" bar) - everything else lands here.
    const plain = reps
      .filter(r => r.faction?.name && !twwNames.includes(r.faction.name) && r.standing?.max)
      .sort((a, b) => (b.standing?.value || 0) / (b.standing?.max || 1) - (a.standing?.value || 0) / (a.standing?.max || 1));
    if (plain.length === 0) return html`<div class="empty">No reputation data found yet.</div>`;
    return html`
      <div style="display:flex;flex-direction:column;gap:6px;max-height:260px;overflow-y:auto;">
        ${plain.map(r => {
          const name = r.faction.name;
          const standingName = r.standing?.name || '';
          const val = r.standing?.value || 0;
          const max = r.standing?.max || 1;
          const repPct = Math.min(100, Math.round((val / max) * 100));
          return html`
          <div style="background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;padding:6px 10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span style="font-family:var(--wow-display);font-size:12px;font-weight:600;">${name}</span>
              <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${standingName}</span>
            </div>
            <div style="height:4px;background:var(--wow-bg);border-radius:2px;overflow:hidden;">
              <div style="height:100%;background:var(--wow-accent);width:${repPct}%"></div>
            </div>
          </div>`;
        })}
      </div>`;
  };

  const renderSpec = () => {
    const specData = bnet.specializations;
    const activeSpecName = specData?.active_specialization?.name;
    const heroTalent = specData?.active_hero_talent?.hero_talent_tree?.name;
    if (!activeSpecName) return html`<div class="empty">Specialization data unavailable.</div>`;
    const specSpecs = specData.specializations || [];
    const activeSpecObj = specSpecs.find(s => s.specialization?.id === specData.active_specialization?.id) || specSpecs[0];
    const glyphs = activeSpecObj?.glyphs?.map(g => g.glyph?.name).filter(Boolean) || [];
    const specColorMap = { 'Blood':'var(--wow-red)','Frost':'var(--wow-frost)','Unholy':'var(--wow-green)','Havoc':'var(--wow-danger)','Vengeance':'#a335ee','Balance':'var(--wow-gold)','Feral':'var(--wow-warn)','Guardian':'var(--wow-warn)','Restoration':'var(--wow-green)','Beast Mastery':'var(--wow-warn)','Marksmanship':'var(--wow-frost)','Survival':'var(--wow-green)','Arcane':'var(--wow-frost)','Fire':'var(--wow-danger)','Brewmaster':'var(--wow-warn)','Mistweaver':'var(--wow-green)','Windwalker':'var(--wow-red)','Retribution':'var(--wow-gold)','Shadow':'#a335ee','Assassination':'var(--wow-danger)','Outlaw':'var(--wow-warn)','Subtlety':'#a335ee','Elemental':'var(--wow-frost)','Enhancement':'var(--wow-warn)','Affliction':'#a335ee','Demonology':'var(--wow-danger)','Destruction':'var(--wow-danger)','Arms':'var(--wow-danger)','Fury':'var(--wow-danger)','Devastation':'var(--wow-danger)','Preservation':'var(--wow-green)','Augmentation':'var(--wow-warn)' };
    const specColor = specColorMap[activeSpecName] || 'var(--wow-accent)';
    return html`
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
        <div style="width:42px;height:42px;background:var(--wow-surface2);border:2px solid ${specColor};border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:20px;box-shadow:0 0 10px ${specColor}40;flex-shrink:0;">⚔</div>
        <div>
          <div style="font-family:var(--wow-display);font-size:16px;font-weight:700;color:${specColor};">${activeSpecName}</div>
          <div style="font-size:10px;color:var(--wow-muted);letter-spacing:1px;text-transform:uppercase;">${character.class || ''}</div>
        </div>
      </div>
      ${heroTalent ? html`
        <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:linear-gradient(135deg,rgba(163,82,238,0.1),rgba(0,200,255,0.05));border:1px solid rgba(163,82,238,0.3);border-radius:4px;margin-bottom:8px;">
          <span style="font-size:14px;">✨</span>
          <div>
            <div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;text-transform:uppercase;">Hero Talent</div>
            <div style="font-family:var(--wow-display);font-size:13px;font-weight:600;color:#a335ee;">${heroTalent}</div>
          </div>
        </div>
      ` : ''}
      ${glyphs.length ? html`
        <div style="margin-top:6px;">
          <div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;text-transform:uppercase;margin-bottom:4px;">Glyphs</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">
            ${glyphs.map(g => html`<span style="font-size:10px;padding:2px 6px;background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:3px;color:var(--wow-muted);">${g}</span>`)}
          </div>
        </div>
      ` : ''}
    `;
  };

  const zones = isForeverChar ? getForeverZoneProgress(lvl) : getZoneProgress(lvl);
  const dungeons = isForeverChar ? getForeverDungeonUnlocks(lvl) : getDungeonUnlocks(lvl);

  return html`
    <div class="wow-layout">
      <div class="col-main">
        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Character Level</div></div>
          <div class="card-body">
            <div class="level-hero">
              <div class="level-big">${lvl}</div>
              <div class="level-info">
                <div class="level-label">Character Level</div>
                <div class="level-bar-wrap"><div class="level-bar-fill" style="width:${pct}%"></div></div>
                <div class="level-xp">${isMax ? 'MAX LEVEL — Ready for endgame' : `${lvl} / ${maxLvl}`}</div>
                ${isMax ? html`<div class="level-max-note" style="margin-top:8px;color:var(--wow-green);">✓ All content unlocked</div>` : ''}
              </div>
            </div>
          </div>
        </div>

        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Collections</div></div>
          <div class="card-body">${renderCollections()}</div>
        </div>

        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Character Achievements</div></div>
          <div class="card-body">${renderAchv()}</div>
        </div>

        ${!isForeverChar && html`<div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Player Estate</div></div>
          <div class="card-body">${renderHousing()}</div>
        </div>`}
      </div>
      
      <div class="col-side">
        ${isForeverChar ? html`<div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Talents</div></div>
          <div class="card-body">${(() => {
            // Forever has no retail specs; its talent build comes from the addon.
            const t = addonChar?.talents;
            if (!t) return html`<div class="empty">No talent data yet. It arrives with the next addon sync.</div>`;
            if (t.source === 'tabs') return html`${t.tabs.map(tb => html`<div style="font-size:12px;padding:2px 0;">${tb.name}: <b>${tb.spent}</b></div>`)}`;
            const nodes = (t.nodes || []).filter(n => n.name);
            return html`
              ${nodes.length ? nodes.map(n => html`<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;border-bottom:1px solid var(--wow-border);"><span>${n.name}</span><span style="font-family:var(--wow-mono);color:var(--wow-gold);">${n.rank}/${n.maxRank}</span></div>`) : html`<div class="empty">No talent points spent yet.</div>`}
              ${t.loadout ? html`<div style="margin-top:8px;font-size:10px;color:var(--wow-muted);">Loadout string (import in game):</div>
                <input readonly value=${t.loadout} onFocus=${e => e.target.select()} style="width:100%;box-sizing:border-box;font-family:var(--wow-mono);font-size:10px;padding:4px;background:var(--wow-surface2);color:var(--wow-text);border:1px solid var(--wow-border2);border-radius:3px;" />` : ''}`;
          })()}</div>
        </div>` : html`<div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Specialization</div></div>
          <div class="card-body">${renderSpec()}</div>
        </div>

        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Khaz Algar Renown</div></div>
          <div class="card-body">${renderRenown()}</div>
        </div>`}

        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Reputations</div></div>
          <div class="card-body">${renderReputations()}</div>
        </div>

        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> ${isForeverChar ? 'Zones by Level' : 'Campaign Progress'}</div></div>
          <div class="card-body">
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${zones.map(z => html`
                <div style="display:flex;align-items:center;gap:10px;padding:7px 10px;background:var(--wow-surface2);border:1px solid ${z.done?'rgba(34,197,94,0.3)':'var(--wow-border)'};border-radius:4px;">
                  <div style="width:8px;height:8px;border-radius:50%;background:${z.done?'var(--wow-green)':'var(--wow-border2)'};flex-shrink:0;${z.done?'box-shadow:0 0 4px var(--wow-green)':''}"></div>
                  <div style="flex:1;font-family:var(--wow-display);font-size:13px;font-weight:600;color:${z.done?'var(--wow-text)':'var(--wow-muted)'};">${z.name}</div>
                  <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">Lvl ${z.min}${z.max?'–'+z.max:'+'}  </div>
                </div>
              `)}
            </div>
          </div>
        </div>

        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> ${isForeverChar ? 'Dungeons by Level' : 'Dungeon Unlock Status'}</div></div>
          <div class="card-body">
            <div class="dungeon-list">
              ${dungeons.map(d => html`
                <div class="dungeon-row">
                  <div class="dungeon-icon">${d.tile ? html`<img src=${d.tile} alt="" loading="lazy" style="width:44px;height:26px;object-fit:cover;border-radius:3px;display:block;" onError=${e => { e.target.replaceWith(document.createTextNode(d.icon)); }} />` : d.icon}</div>
                  <div class="dungeon-name">${d.name}</div>
                  <div class="dungeon-status ${d.status}">${d.label}</div>
                </div>
              `)}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

// Forever has no Mythic+, keystones or Great Vault, and Blizzard's encounter API
// returns nothing for it. The PVE view is a "prep before you go" list instead:
// each dungeon that fits the character's level with its entrance, bosses and
// quests (done / in your log / where to pick it up). Dungeon data:
// static/forever-dungeons.json (tools/forever-dungeons/build.js); done = Blizzard's
// completed-quests list (/api/wow/forever/quests-done); in log = addon questLog.
const FOREVER_MAPS = { 1411: 'Durotar', 1412: 'Mulgore', 1413: 'The Barrens', 1416: 'Alterac Mountains', 1417: 'Arathi Highlands', 1418: 'Badlands', 1419: 'Blasted Lands', 1420: 'Tirisfal Glades', 1421: 'Silverpine Forest', 1422: 'Western Plaguelands', 1423: 'Eastern Plaguelands', 1424: 'Hillsbrad Foothills', 1425: 'The Hinterlands', 1426: 'Dun Morogh', 1427: 'Searing Gorge', 1428: 'Burning Steppes', 1429: 'Elwynn Forest', 1430: 'Deadwind Pass', 1431: 'Duskwood', 1432: 'Loch Modan', 1433: 'Redridge Mountains', 1434: 'Stranglethorn Vale', 1435: 'Swamp of Sorrows', 1436: 'Westfall', 1437: 'Wetlands', 1438: 'Teldrassil', 1439: 'Darkshore', 1440: 'Ashenvale', 1441: 'Thousand Needles', 1442: 'Stonetalon Mountains', 1443: 'Desolace', 1444: 'Feralas', 1445: 'Dustwallow Marsh', 1446: 'Tanaris', 1447: 'Azshara', 1448: 'Felwood', 1449: "Un'Goro Crater", 1450: 'Moonglade', 1451: 'Silithus', 1452: 'Winterspring', 1453: 'Stormwind City', 1454: 'Orgrimmar', 1455: 'Ironforge', 1456: 'Thunder Bluff', 1457: 'Darnassus', 1458: 'Undercity' };
let foreverDungeonData = null, foreverDungeonLoad = null;
function loadForeverDungeons() {
  if (foreverDungeonData) return Promise.resolve(foreverDungeonData);
  return foreverDungeonLoad ||= fetch(`${ASSETS}/forever-dungeons.json`).then(r => r.json()).then(j => (foreverDungeonData = j.dungeons || [])).catch(() => { foreverDungeonLoad = null; return []; });
}
const foreverTile = name => { const k = String(name).toLowerCase().replace(/^the /, '').split(/ [-:(]/)[0]; return FOREVER_DUNGEONS.find(d => d.name.toLowerCase().replace(/^the /, '').split(/ [-:(]/)[0] === k)?.tile || null; };
const foreverWhere = (map, x, y) => map ? `${FOREVER_MAPS[map] || 'map ' + map}${x != null ? ` ${x}, ${y}` : ''}` : '';

function WowForeverPVE({ character, addon }) {
  const ac = (addon?.characters || []).find(a => (a.name || '').toLowerCase() === (character.display_name || character.name || '').toLowerCase()
    && (a.flavor || 'retail') === 'forever');
  const lvl = ac?.level || 1;
  const side = /^h/i.test(ac?.faction || '') ? 'H' : /^a/i.test(ac?.faction || '') ? 'A' : null;
  const [dungeons, setDungeons] = useState(foreverDungeonData);
  const [done, setDone] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(null);
  const [openDone, setOpenDone] = useState(null);
  useEffect(() => { if (!dungeons) loadForeverDungeons().then(setDungeons); }, []);
  useEffect(() => {
    let off = false;
    req(`/api/wow/forever/quests-done?region=${character.region || 'us'}&realm=${encodeURIComponent(character.realm)}&name=${encodeURIComponent(character.name)}`)
      .then(r => r.ok ? r.json() : null).then(j => { if (!off && j) setDone(new Set(j.ids)); }).catch(() => {});
    return () => { off = true; };
  }, [character.realm, character.name]);
  const inLog = new Set((ac?.questLog?.quests || []).map(q => q.id));
  const lock = ac?.lockouts || [];
  const deaths = ac?.deaths || [];
  const forSide = x => !(side && x.faction && x.faction !== side);
  const list = (dungeons || []).filter(d => !d.raid && forSide(d));
  const now = list.filter(d => lvl >= d.min - 1 && lvl <= d.max);
  const next = list.filter(d => d.min - 1 > lvl).slice(0, 2);
  const shown = showAll ? list : [...now, ...next];
  const chip = (t, col) => html`<span style="font-family:var(--wow-mono);font-size:10px;padding:1px 6px;border:1px solid ${col};color:${col};border-radius:3px;white-space:nowrap;">${t}</span>`;
  const questRow = q => {
    const st = done?.has(q.id) ? 'done' : inLog.has(q.id) ? 'log' : q.req > lvl ? 'later' : 'get';
    const col = st === 'done' ? 'var(--wow-green)' : st === 'log' ? 'var(--wow-gold)' : st === 'later' ? 'var(--wow-muted)' : 'var(--wow-blue, #4aa3ff)';
    const label = st === 'done' ? 'Done' : st === 'log' ? 'In log' : st === 'later' ? `Lvl ${q.req}` : 'Pick up';
    const from = q.startsFrom ? `Starts from ${q.startsFrom.item}${q.startsFrom.dropBy ? ` (drops from ${q.startsFrom.dropBy})` : ''}`
      : q.inside ? `${q.giver || '?'}, inside the dungeon` : `${q.giver || '?'}${q.map ? ` · ${foreverWhere(q.map, q.x, q.y)}` : ''}`;
    return html`<div style="display:flex;gap:8px;align-items:baseline;padding:4px 0;border-top:1px solid var(--wow-border);opacity:${st === 'done' ? 0.55 : 1};">
      ${chip(label, col)}
      <div style="flex:1;min-width:0;">
        <div style="font-size:12px;color:var(--wow-text);">${q.name}${q.chain ? html` <span style="color:var(--wow-muted);font-size:10px;">part ${q.chain.part} of ${q.chain.of}</span>` : ''}</div>
        ${st !== 'done' && html`<div style="font-size:11px;color:var(--wow-muted);">${from}</div>`}
      </div>
    </div>`;
  };
  const card = d => {
    const qs = d.quests.filter(forSide).sort((a, b) => a.req - b.req);
    const todo = qs.filter(q => !done?.has(q.id) && !inLog.has(q.id) && q.req <= lvl).length;
    const nz = z => String(z || '').toLowerCase().replace(/^the /, '').split(/ [-:(]/)[0];
    const dd = deaths.filter(x => x.zone && nz(x.zone) === nz(d.name)).length;
    const isOpen = open === d.name || (open == null && now[0]?.name === d.name);
    const tile = foreverTile(d.name);
    const good = lvl >= d.min - 1 && lvl <= d.max;
    return html`<div class="wow-card" style="margin-bottom:10px;">
      <div class="card-header" style="cursor:pointer;gap:10px;" onClick=${() => setOpen(isOpen ? '' : d.name)}>
        ${tile ? html`<img src=${tile} alt="" loading="lazy" style="width:56px;height:32px;object-fit:cover;border-radius:3px;" />`
          : html`<div style="width:56px;height:32px;border-radius:3px;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#2a2014,#0d0b08);border:1px solid rgba(255,209,0,.25);"><img src="https://render.worldofwarcraft.com/us/icons/56/achievement_dungeon_classicdungeonmaster.jpg" alt="" style="width:24px;height:24px;border-radius:3px;" /></div>`}
        <div style="flex:1;min-width:0;">
          <div class="card-title" style="gap:6px;">${d.name}</div>
          <div style="font-size:11px;color:var(--wow-muted);">${d.zone || ''}${d.entrance ? ` · entrance ${foreverWhere(d.entrance.map, d.entrance.x, d.entrance.y)}` : ''}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
          ${chip(`${d.min}–${d.max}`, good ? 'var(--wow-green)' : 'var(--wow-muted)')}
          ${todo > 0 && chip(`${todo} to pick up`, 'var(--wow-blue, #4aa3ff)')}
          ${dd > 0 && chip(`${dd} death${dd > 1 ? 's' : ''}`, 'var(--wow-red)')}
        </div>
      </div>
      ${isOpen && html`<div class="card-body">
        ${d.bosses.length > 0 && html`<div style="font-size:11px;color:var(--wow-muted);margin-bottom:8px;"><b style="color:var(--wow-text);">Bosses:</b> ${d.bosses.join(' · ')}</div>`}
        ${qs.length ? (() => {
          const isDone = q => done?.has(q.id);
          const rank = q => inLog.has(q.id) ? 0 : q.req <= lvl ? 1 : 2;
          const todo = qs.filter(q => !isDone(q)).sort((a, b) => rank(a) - rank(b) || a.req - b.req), fin = qs.filter(isDone);
          const showDone = openDone === d.name;
          return html`<div style="font-size:11px;color:var(--wow-muted);margin-bottom:2px;">Quests (${qs.length})${done ? '' : ' · loading which are done…'}</div>
            ${todo.map(questRow)}
            ${fin.length > 0 && html`<div style="padding:6px 0;border-top:1px solid var(--wow-border);font-size:11px;color:var(--wow-green);cursor:pointer;" onClick=${() => setOpenDone(showDone ? null : d.name)}>✓ ${fin.length} done ${showDone ? '▴' : '▾'}</div>`}
            ${showDone && fin.map(questRow)}`;
        })()
          : html`<div class="empty">No quests for this dungeon.</div>`}
      </div>`}
    </div>`;
  };
  return html`
    <div class="wow-layout"><div class="col-main">
      <div class="wow-card">
        <div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Dungeons for level ${lvl}${side ? ` · ${side === 'H' ? 'Horde' : 'Alliance'}` : ''}</div>
          <button class="btn btn-ghost" style="margin-left:auto;font-size:10px;padding:4px 10px;" onClick=${() => setShowAll(!showAll)}>${showAll ? 'Just my level' : 'All dungeons'}</button></div>
        <div class="card-body" style="font-size:11px;color:var(--wow-muted);">
          ${!dungeons ? 'Loading dungeons…' : !now.length ? (lvl >= 60 ? 'Level 60: raids are open.' : `Nothing at level ${lvl} yet. The first dungeons open around level 13.`) : 'Pick up the blue quests before you go: they are worth a lot of XP inside.'}
        </div>
      </div>
      ${shown.map(card)}
      <div class="wow-card">
        <div class="card-header"><div class="card-title"><div class="dot"></div> Raid Lockouts</div></div>
        <div class="card-body">
          ${lock.length ? lock.map(l => html`<div class="dungeon-row"><div class="dungeon-icon">🏰</div><div class="dungeon-name">${l.name}${l.difficultyName ? ` (${l.difficultyName})` : ''}</div><div class="dungeon-status ds-unlocked">${l.defeated != null ? `${l.defeated}/${l.bosses ?? '?'}` : 'locked'}</div></div>`)
            : html`<div class="empty">No raid lockouts.</div>`}
        </div>
      </div>
    </div></div>`;
}

function WowPVE({ character, charCacheRef, dataTick, addon }) {
  if (!character) return null;
  const cacheKey = `${character.region}-${character.realm}-${character.name}`;
  const c = charCacheRef.current[cacheKey] || {};
  const bnet = c._bnet || {};
  // Forever has no PvP/PvE gear split (vanilla rules), so its PVE view gets the same
  // character + gear frame as the other tabs (2026-11-30).
  if (character.flavor === 'forever') return html`<${WowGearFrame} character=${character} bnet=${bnet}><${WowForeverPVE} character=${character} addon=${addon} /></${WowGearFrame}>`;

  const pad = n => String(n).padStart(2,'0');
  const fmtTime = ms => { const t = Math.floor(ms/1000); return `${Math.floor(t/60)}:${pad(t%60)}`; };
  const keyClass = lvl => lvl >= 15 ? 'high' : lvl >= 10 ? 'mid' : 'low';
  
  const renderScore = () => {
    const season = c.mythic_plus_scores_by_season?.[0];
    const scores = season?.scores ?? {};
    const prevScores = c.previous_mythic_plus_scores;
    const prev = prevScores?.[0];
    const prevAll = prev?.scores?.all ? Math.round(prev.scores.all) : null;
    const prevLabel = prev?.season ? prev.season.replace(/^season-/, '').replace(/-/g,' ').toUpperCase() : '';
    return html`
      <div class="score-display">
        <div class="score-big">${scores.all ? Math.round(scores.all).toLocaleString() : '—'}</div>
        <div class="score-lbl">MYTHIC+ SCORE</div>
        <div class="score-season">${season?.season?.replace('season-','Season ') ?? ''}</div>
      </div>
      <div class="score-roles">
        <div class="role-box"><div class="role-val" style="color:var(--wow-red)">${scores.dps ? Math.round(scores.dps) : '—'}</div><div class="role-lbl">DPS</div></div>
        <div class="role-box"><div class="role-val" style="color:var(--wow-accent)">${scores.tank ? Math.round(scores.tank) : '—'}</div><div class="role-lbl">TANK</div></div>
        <div class="role-box"><div class="role-val" style="color:var(--wow-green)">${scores.healer ? Math.round(scores.healer) : '—'}</div><div class="role-lbl">HEALER</div></div>
      </div>
      ${prevAll ? html`<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--wow-border);text-align:center;"><div style="font-family:var(--wow-mono);font-size:13px;color:var(--wow-muted);">${prevAll}</div><div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;margin-top:2px;">PREV: ${prevLabel}</div></div>` : ''}
    `;
  };

  const renderEquipment = () => {
    const ilvl = bnet.profile?.equipped_item_level || c.gear?.item_level_equipped || 0;
    if (!bnet.equipment?.equipped_items?.length) {
      return html`
        <div class="empty">Gear data not available.</div>
      `;
    }

    const slotOrder = ['HEAD','NECK','SHOULDER','BACK','CHEST','WRIST','HANDS','WAIST','LEGS','FEET','FINGER_1','FINGER_2','TRINKET_1','TRINKET_2','MAIN_HAND','OFF_HAND'];
    const slotIcons = { HEAD:'🪖', NECK:'📿', SHOULDER:'🛡️', BACK:'🧣', CHEST:'👕', WRIST:'⌚', HANDS:'🧤', WAIST:'🪢', LEGS:'👖', FEET:'👢', FINGER_1:'💍', FINGER_2:'💍', TRINKET_1:'🔮', TRINKET_2:'🔮', MAIN_HAND:'⚔️', OFF_HAND:'🗡️' };
    const slotNames = { HEAD:'Head', NECK:'Neck', SHOULDER:'Shoulders', BACK:'Cloak', CHEST:'Chest', WRIST:'Bracers', HANDS:'Gloves', WAIST:'Belt', LEGS:'Legs', FEET:'Boots', FINGER_1:'Ring 1', FINGER_2:'Ring 2', TRINKET_1:'Trinket 1', TRINKET_2:'Trinket 2', MAIN_HAND:'Weapon', OFF_HAND:'Off Hand' };
    const qualityColor = WOW_QUALITY_COLOR;
    const slotMap = {};
    bnet.equipment.equipped_items.forEach(item => { if (item.slot?.type) slotMap[item.slot.type] = item; });

    return html`
      <div style="text-align:center;padding:0 0 14px;">
        <div style="font-family:var(--wow-mono);font-size:42px;font-weight:700;color:var(--wow-gold);line-height:1;">${ilvl || '—'}</div>
        <div style="font-size:10px;color:var(--wow-muted);letter-spacing:3px;margin-top:4px;">EQUIPPED ILVL</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%, 160px),1fr));gap:6px;">
        ${slotOrder.map(slot => {
          const item = slotMap[slot];
          const i_ilvl = item?.level?.value;
          const qColor = qualityColor[item?.quality?.type ?? 'COMMON'] ?? '#ffffff';
          return html`
            <div style="background:var(--wow-surface2);border:1px solid ${item?'rgba(163,82,238,0.2)':'var(--wow-border)'};border-radius:4px;padding:7px 10px;display:flex;align-items:center;gap:8px;transition:border-color 0.15s;" onMouseOver=${e=>e.currentTarget.style.borderColor=qColor} onMouseOut=${e=>e.currentTarget.style.borderColor=item?'rgba(163,82,238,0.2)':'var(--wow-border)'}>
              <div style="font-size:16px;flex-shrink:0;">${slotIcons[slot]}</div>
              <div style="flex:1;min-width:0;">
                <div style="font-size:9px;color:var(--wow-muted);letter-spacing:1px;">${slotNames[slot]?.toUpperCase()}</div>
                <div style="font-family:var(--wow-display);font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  <a href=${item ? `https://www.wowhead.com/item=${item.item.id}` : null} data-wowhead=${item ? wowItemAttr(item, i_ilvl) : null} target="_blank" style="color:${item ? qColor : 'var(--wow-border2)'};text-decoration:none;">${item?.name ?? 'Empty'}</a>
                </div>
              </div>
              <div style="font-family:var(--wow-mono);font-size:13px;font-weight:700;color:${i_ilvl ? 'var(--wow-gold)' : 'var(--wow-border2)'};flex-shrink:0;">${i_ilvl ?? '—'}</div>
            </div>
          `;
        })}
      </div>
    `;
  };

  const renderStats = () => {
    if (!bnet.statistics) return html`<div class="empty">Combat stats unavailable.</div>`;
    const s = bnet.statistics;
    const primary = Math.max(s.strength?.effective||0, s.agility?.effective||0, s.intellect?.effective||0);
    const primaryLabel = (s.strength?.effective||0) === primary ? 'Strength' : ((s.agility?.effective||0) === primary ? 'Agility' : 'Intellect');
    
    return html`
      <div style="display:flex;justify-content:space-between;margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--wow-border);">
        <div>
          <div style="font-family:var(--wow-mono);font-size:20px;font-weight:700;color:var(--wow-green);">${s.health ? s.health.toLocaleString() : '—'}</div>
          <div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;text-transform:uppercase;">HEALTH</div>
        </div>
        <div style="text-align:right;">
          <div style="font-family:var(--wow-mono);font-size:20px;font-weight:700;color:var(--wow-accent);">${s.power || '—'}</div>
          <div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;text-transform:uppercase;">${s.power_type?.name?.toUpperCase() || 'POWER'}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(min(100%, 120px), 1fr));gap:12px;">
        <div style="background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;padding:8px 10px;">
          <div style="font-size:9px;color:var(--wow-muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:2px;">${primaryLabel}</div>
          <div style="font-family:var(--wow-mono);font-size:14px;font-weight:700;">${primary.toLocaleString()}</div>
        </div>
        <div style="background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;padding:8px 10px;">
          <div style="font-size:9px;color:var(--wow-muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:2px;">Mastery</div>
          <div style="font-family:var(--wow-mono);font-size:14px;font-weight:700;color:var(--wow-gold);">${s.mastery?.value ? s.mastery.value.toFixed(1)+'%' : '—'}</div>
        </div>
        <div style="background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;padding:8px 10px;">
          <div style="font-size:9px;color:var(--wow-muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:2px;">Haste</div>
          <div style="font-family:var(--wow-mono);font-size:14px;font-weight:700;color:var(--wow-gold);">${s.melee_haste?.value ? s.melee_haste.value.toFixed(1)+'%' : '—'}</div>
        </div>
        <div style="background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;padding:8px 10px;">
          <div style="font-size:9px;color:var(--wow-muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:2px;">Critical Strike</div>
          <div style="font-family:var(--wow-mono);font-size:14px;font-weight:700;color:var(--wow-gold);">${s.melee_crit?.value ? s.melee_crit.value.toFixed(1)+'%' : '—'}</div>
        </div>
        <div style="background:var(--wow-surface2);border:1px solid var(--wow-border2);border-radius:4px;padding:8px 10px;grid-column:1/-1;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:9px;color:var(--wow-muted);letter-spacing:1px;text-transform:uppercase;">Versatility</span>
            <span style="font-family:var(--wow-mono);font-size:14px;font-weight:700;color:var(--wow-gold);">${s.versatility_damage_done_bonus ? s.versatility_damage_done_bonus.toFixed(1)+'%' : '—'}</span>
          </div>
        </div>
      </div>
    `;
  };

  const renderRaid = () => {
    const prog = c.raid_progression ?? {};
    const achieveMeta = c.raid_achievement_meta || {};
    const raids = Object.entries(prog).slice(-2).reverse();
    if (!raids.length) return html`<div class="empty">No raid data</div>`;
    return raids.map(([key, data]) => {
      const name = key.replace(/-/g,' ').replace(/\b\w/g, l => l.toUpperCase());
      const total = data.total_bosses;
      let diff = 'n', killed = data.normal_bosses_killed, label = `${killed}/${total} Normal`, cls = 'diff-n';
      if (data.mythic_bosses_killed > 0) { diff = 'm'; killed = data.mythic_bosses_killed; label = `${killed}/${total} Mythic`; cls = 'diff-m'; }
      else if (data.heroic_bosses_killed > 0) { diff = 'h'; killed = data.heroic_bosses_killed; label = `${killed}/${total} Heroic`; cls = 'diff-h'; }
      const meta = achieveMeta[key] || {};

      return html`
        <div style="margin-bottom:14px;">
          <div class="raid-header">
            <div class="raid-name">${name}</div>
            <span class="diff-pill ${cls}">${label}</span>
            ${meta.has_aotc ? html`<span title="Ahead of the Curve" style="font-size:10px;padding:1px 5px;border-radius:3px;background:rgba(0,200,255,0.2);border:1px solid var(--wow-accent);color:var(--wow-accent);font-weight:700;margin-left:4px;">AotC</span>` : ''}
            ${meta.has_ce ? html`<span title="Cutting Edge" style="font-size:10px;padding:1px 5px;border-radius:3px;background:linear-gradient(135deg,#a335ee,#ff8000);color:#fff;font-weight:700;margin-left:4px;">CE</span>` : ''}
          </div>
          <div class="boss-grid">
            ${Array.from({length:total}).map((_,i) => html`
              <div class="boss-pip ${i < killed ? 'killed-'+diff : ''}">
                <div class="boss-dot ${i < killed ? diff : 'x'}"></div>
                <div class="boss-name">Boss ${i+1}</div>
              </div>
            `)}
          </div>
        </div>
      `;
    });
  };

  const renderRuns = (runs) => {
    if (!runs?.length) return html`<div class="empty">No runs found</div>`;
    return html`<div class="run-list">
      ${runs.map(r => {
        const timed = r.num_keystone_upgrades > 0;
        return html`
          <div class="run-row">
            <div class="run-key ${keyClass(r.mythic_level)}">+${r.mythic_level}</div>
            <div class="run-dungeon"><div class="run-dname">${r.dungeon}</div>${r.par_time_ms && html`<div class="run-dshort">par ${fmtTime(r.par_time_ms)}</div>`}</div>
            <div class="run-time ${timed?'timed':'depleted'}">${fmtTime(r.clear_time_ms)} ${timed?'✓':'✗'}</div>
            <div class="run-score">${r.score ? (r.par_time_ms?'+':'') + Math.round(r.score) : ''}</div>
          </div>
        `;
      })}
    </div>`;
  };

  const renderKeystone = () => {
    const kpData = bnet.keystoneProfile;
    const allRuns = kpData?.seasons?.[0]?.best_runs || kpData?.current_period?.best_runs || [];
    if (!allRuns.length) return html`<div class="empty">No keystone data available.</div>`;
    const dungeonBest = {};
    allRuns.forEach(r => {
      const dName = r.dungeon?.name || r.dungeon;
      if (!dungeonBest[dName] || r.keystone_level > dungeonBest[dName].keystone_level) dungeonBest[dName] = r;
    });
    return html`
      <div style="display:flex;flex-direction:column;gap:5px;">
        ${Object.values(dungeonBest).sort((a,b)=>b.keystone_level-a.keystone_level).map(r => {
          const dName = r.dungeon?.name || r.dungeon || 'Unknown';
          const lvl = r.keystone_level;
          const timed = r.is_completed_within_time;
          return html`
            <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:4px;">
              <div class="run-key ${keyClass(lvl)}" style="flex-shrink:0;min-width:34px;text-align:center;">+${lvl}</div>
              <div style="flex:1;font-family:var(--wow-display);font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${dName}</div>
              <div style="font-size:13px;color:${timed?'var(--wow-green)':'var(--wow-muted)'};">${timed?'✓':'✗'}</div>
            </div>
          `;
        })}
      </div>
    `;
  };

  const renderWeekly = () => {
    const runs = c.mythic_plus_weekly_highest_level_runs ?? [];
    return html`
      <div style="margin-bottom:12px;">
        <div style="font-family:var(--wow-mono);font-size:9px;letter-spacing:2px;color:var(--wow-muted);margin-bottom:8px;text-transform:uppercase;">Great Vault Slots</div>
        ${[1,4,10].map((n,i) => {
          const done = runs.length >= n;
          const best = runs[n-1];
          return html`
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
              <div style="width:22px;height:22px;border-radius:3px;border:1px solid ${done?'rgba(34,197,94,0.5)':'var(--wow-border2)'};background:${done?'rgba(34,197,94,0.15)':'var(--wow-bg)'};display:flex;align-items:center;justify-content:center;font-size:12px;">
                ${done?'✓':'·'}
              </div>
              <div style="flex:1;font-family:var(--wow-display);font-size:12px;font-weight:600;color:${done?'var(--wow-text)':'var(--wow-muted)'};">Slot ${i+1} — ${n} key${n>1?'s':''} needed</div>
              <div style="font-family:var(--wow-mono);font-size:11px;color:${done?'var(--wow-gold)':'var(--wow-muted)'};">${done?(best?'+'+best.mythic_level:'✓'):`${runs.length}/${n}`}</div>
            </div>
          `;
        })}
      </div>
      <div style="font-family:var(--wow-mono);font-size:9px;letter-spacing:2px;color:var(--wow-muted);margin-bottom:8px;text-transform:uppercase;">Runs This Week (${runs.length})</div>
      ${runs.length ? runs.map(r => html`
        <div class="weekly-run">
          <div class="wk-key">+${r.mythic_level}</div>
          <div class="wk-name">${r.dungeon}</div>
          <div class="wk-time">${fmtTime(r.clear_time_ms)}</div>
        </div>
      `) : html`<div class="empty">No keys run this week yet</div>`}
    `;
  };

  return html`
    <${WowCharIdent} character=${character} />
    <${WowGearFrame} character=${character} bnet=${bnet}>
    <div class="wow-layout">
      <div class="col-main">
        <div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot"></div> Raid Progress</div></div><div class="card-body">${renderRaid()}</div></div>
        <div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot"></div> Recent M+ Runs</div></div><div class="card-body" style="padding:10px;">${renderRuns(c.mythic_plus_recent_runs)}</div></div>
        <div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot"></div> Season Best Runs</div></div><div class="card-body" style="padding:10px;">${renderRuns(c.mythic_plus_best_runs)}</div></div>
        <div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-accent"></div> Best Key Per Dungeon</div></div><div class="card-body" style="padding:10px;">${renderKeystone()}</div></div>
      </div>
      <div class="col-side">
        <div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot"></div> Mythic+ Score</div></div><div class="card-body">${renderScore()}</div></div>
        <div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-accent"></div> Combat Statistics</div></div><div class="card-body">${renderStats()}</div></div>
        <div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-gold"></div> Great Vault Tracker</div></div><div class="card-body">${renderWeekly()}</div></div>
      </div>
    </div>
    </${WowGearFrame}>
  `;
}

function WowPVP({ character, charCacheRef, dataTick }) {
  if (!character) return null;
  const cacheKey = `${character.region}-${character.realm}-${character.name}`;
  const c = charCacheRef.current[cacheKey] || {};
  const bnet = c._bnet || {};
  
  const { pvpSum, b2v2, b3v3, bRbg, equipment } = bnet;
  
  const cObj = pvpSum?.conquest ?? pvpSum?.honor_reward_status?.conquest ?? null;
  const conquest = cObj?.value ?? cObj?.earned ?? 0;
  const conquestCap = cObj?.cap ?? cObj?.cap_per_week ?? 1650;
  const pct = conquestCap > 0 ? Math.min(100, Math.round((conquest / conquestCap) * 100)) : 0;
  
  const stats = pvpSum?.pvp_map_statistics ?? [];
  let won = 0, lost = 0, total = 0, winPct = 0;
  if (stats.length) {
    won = stats.reduce((a,s)=>a+(s.match_statistics?.won??0), 0);
    lost = stats.reduce((a,s)=>a+(s.match_statistics?.lost??0), 0);
    total = stats.reduce((a,s)=>a+(s.match_statistics?.played??0), 0);
    winPct = total > 0 ? Math.round((won/total)*100) : 0;
  }
  
  const renderPvpGear = () => {
    if (!equipment?.equipped_items?.length) return html`<div class="pvp-note">PVP gear data not available.</div>`;
    
    const pvpSlots = ['HEAD','SHOULDER','CHEST','HANDS','LEGS','FEET','WAIST','WRIST','BACK','NECK','FINGER_1','FINGER_2','TRINKET_1','TRINKET_2','MAIN_HAND','OFF_HAND'];
    const slotNames = { HEAD:'Head',SHOULDER:'Shoulders',CHEST:'Chest',HANDS:'Gloves',LEGS:'Legs',FEET:'Boots',WAIST:'Belt',WRIST:'Bracers',BACK:'Cloak',NECK:'Neck',FINGER_1:'Ring 1',FINGER_2:'Ring 2',TRINKET_1:'Trinket 1',TRINKET_2:'Trinket 2',MAIN_HAND:'Weapon',OFF_HAND:'Off-Hand' };
    const slotMap = {};
    equipment.equipped_items.forEach(item => { if (item.slot?.type) slotMap[item.slot.type] = item; });
    
    const activeSlots = pvpSlots.filter(s=>slotMap[s]);
    const avgIlvl = (equipment.character?.equipped_item_level ?? Math.round(activeSlots.reduce((a,s)=>a+(slotMap[s]?.level?.value??0),0) / activeSlots.length)) || '—';
    const qColors = {POOR:'#9d9d9d',COMMON:'#fff',UNCOMMON:'#1eff00',RARE:'#0070dd',EPIC:'#a335ee',LEGENDARY:'#ff8000'};
    
    return html`
      <div style="text-align:center;padding:8px 0 14px;">
        <div style="font-family:var(--wow-mono);font-size:36px;font-weight:700;color:var(--wow-purple);line-height:1;">${avgIlvl}</div>
        <div style="font-size:9px;color:var(--wow-muted);letter-spacing:3px;margin-top:4px;">AVG EQUIPPED ILVL</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;">
        ${activeSlots.map(s => {
          const item = slotMap[s];
          const ilvl = item?.level?.value ?? '—';
          const q    = item?.quality?.type ?? 'COMMON';
          return html`
            <div style="display:flex;align-items:center;gap:8px;padding:5px 8px;background:var(--wow-surface2);border:1px solid var(--wow-border);border-radius:3px;">
              <div style="font-size:9px;color:var(--wow-muted);letter-spacing:1px;width:72px;flex-shrink:0;">${slotNames[s]?.toUpperCase()}</div>
              <div style="flex:1;font-family:var(--wow-display);font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                <a href="https://www.wowhead.com/item=${item.item.id}" data-wowhead="${wowItemAttr(item, ilvl)}" target="_blank" style="color:${qColors[q]||'#fff'};text-decoration:none;">${item.name}</a>
              </div>
              <div style="font-family:var(--wow-mono);font-size:12px;font-weight:700;color:var(--wow-purple);flex-shrink:0;">${ilvl}</div>
            </div>
          `;
        })}
      </div>
    `;
  };

  return html`
    <${WowCharIdent} character=${character} />
    <${WowGearFrame} character=${character} bnet=${bnet}>
    <div class="wow-layout">
      <div class="col-main">
        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-purple"></div> PVP Rating</div></div>
          <div class="card-body">
            <div class="pvp-stat-grid">
              <div class="pvp-stat-box"><div class="pvp-stat-val" style=${!b2v2?'font-size:14px;color:var(--wow-muted)':''}>${b2v2?.rating ?? 'Unranked'}</div><div class="pvp-stat-lbl">2v2 Rating</div></div>
              <div class="pvp-stat-box"><div class="pvp-stat-val" style=${!b3v3?'font-size:14px;color:var(--wow-muted)':''}>${b3v3?.rating ?? 'Unranked'}</div><div class="pvp-stat-lbl">3v3 Rating</div></div>
              <div class="pvp-stat-box"><div class="pvp-stat-val" style=${!bRbg?'font-size:14px;color:var(--wow-muted)':''}>${bRbg?.rating ?? 'Unranked'}</div><div class="pvp-stat-lbl">RBG Rating</div></div>
              <div class="pvp-stat-box"><div class="pvp-stat-val">${pvpSum?.honor_level ?? '—'}</div><div class="pvp-stat-lbl">Honor Level</div></div>
            </div>
          </div>
        </div>
        
        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-purple"></div> Conquest Progress</div></div>
          <div class="card-body">
            ${!pvpSum ? html`<div class="empty">Conquest data not available.</div>` : html`
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(min(100%, 80px), 1fr));gap:8px;margin-bottom:8px;">
                <div style="background:var(--wow-bg);border:1px solid rgba(34,197,94,0.2);border-radius:4px;padding:10px;text-align:center;">
                  <div style="font-family:var(--wow-mono);font-size:22px;font-weight:700;color:var(--wow-green);">${won}</div><div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;margin-top:2px;">WINS</div>
                </div>
                <div style="background:var(--wow-bg);border:1px solid rgba(239,68,68,0.2);border-radius:4px;padding:10px;text-align:center;">
                  <div style="font-family:var(--wow-mono);font-size:22px;font-weight:700;color:var(--wow-red);">${lost}</div><div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;margin-top:2px;">LOSSES</div>
                </div>
                <div style="background:var(--wow-bg);border:1px solid var(--wow-border2);border-radius:4px;padding:10px;text-align:center;">
                  <div style="font-family:var(--wow-mono);font-size:22px;font-weight:700;color:var(--wow-dim);">${total}</div><div style="font-size:9px;color:var(--wow-muted);letter-spacing:2px;margin-top:2px;">PLAYED</div>
                </div>
              </div>
              <div style="background:var(--wow-bg);border:1px solid var(--wow-border2);border-radius:4px;padding:8px 12px;display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
                <span style="font-family:var(--wow-display);font-size:12px;font-weight:600;color:var(--wow-muted);">Win Rate</span>
                <span style="font-family:var(--wow-mono);font-size:14px;color:${winPct>=50?'var(--wow-green)':'var(--wow-red)'};">${winPct}%</span>
              </div>
            `}
            <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
              <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">Weekly Conquest</span>
              <span style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-purple);">${conquest > 0 ? `${conquest.toLocaleString()} / ${conquestCap.toLocaleString()}` : `0 / ${conquestCap.toLocaleString()}`}</span>
            </div>
            <div class="conquest-bar-wrap"><div class="conquest-bar-fill" style="width:${pct}%"></div></div>
          </div>
        </div>
      </div>
      <div class="col-side">
        <div class="wow-card">
          <div class="card-header"><div class="card-title"><div class="dot dot-purple"></div> PVP Gear ilvl</div></div>
          <div class="card-body">${renderPvpGear()}</div>
        </div>
      </div>
    </div>
    </${WowGearFrame}>
  `;
}

function WowAccount({ me, characters, onRefresh, privacy, onPrivacyChange, game = 'retail' }) {
  const [busy, setBusy] = useState(null);
  const [bnetStatus, setBnetStatus] = useState(null);
  const [bnetChars, setBnetChars] = useState([]);
  const [bnetLoading, setBnetLoading] = useState(false);
  const [pickerSelections, setPickerSelections] = useState(new Set());
  const [pickerMain, setPickerMain] = useState('');
  const [pickerFilter, setPickerFilter] = useState('active');
  const [pickerSaving, setPickerSaving] = useState(false);

  const loadBnetStatus = useCallback(async () => {
    try {
      const res = await req('/api/wow/account/status');
      if (res.ok) {
        const data = await res.json();
        setBnetStatus(data);
        if (data.linked) {
          setBnetLoading(true);
          setBnetChars([]);
          const charsRes = await req(`/api/wow/bnet/characters?flavor=${game}`);
          if (charsRes.ok) {
            const charsData = await charsRes.json();
            setBnetChars(Array.isArray(charsData) ? charsData : []);
          } else if (charsRes.status === 401) {
            // The server already tried to refresh silently, so a 401 here means
            // the link really is dead. Say so instead of rendering an empty
            // character list with no explanation.
            setBnetChars([]);
            setBnetStatus(st => ({ ...(st || {}), linked: false, needsReauth: true }));
          }
          setBnetLoading(false);
        }
      }
    } catch(e) { setBnetLoading(false); }
  }, [game]);

  useEffect(() => {
    loadBnetStatus();
  }, [loadBnetStatus]);

  useEffect(() => {
    const mine = characters.filter(c => c.player_name === me.name);
    const sel = new Set(mine.map(c => `${c.name.toLowerCase()}-${(c.realm?.slug || c.realm).toLowerCase()}`));
    setPickerSelections(sel);
    const main = mine.find(c => c.is_main);
    if (main) setPickerMain(`${main.name.toLowerCase()}-${(main.realm?.slug || main.realm).toLowerCase()}`);
  }, [characters, me.name]);

  const myChars = characters.filter(c => c.player_name === me.name);

  const doSetMain = async (id) => {
    setBusy(id + '-main');
    try {
      await req('/api/wow/characters/main', { method: 'POST', body: JSON.stringify({ id }) });
      if (onRefresh) onRefresh();
    } catch(e) {}
    setBusy(null);
  };

  const doRemoveChar = async (id) => {
    if (!confirm('Remove this character from your roster?')) return;
    const mine = characters.filter(c => c.player_name === me.name && c.id !== id);
    const selectedChars = mine.map(c => ({ name: c.display_name || c.name, realm: c.realm, class: c.class, isMain: c.is_main }));
    if (selectedChars.length > 0 && !selectedChars.some(c => c.isMain)) selectedChars[0].isMain = true;
    setBusy(id + '-remove');
    try {
      await req('/api/wow/characters/sync', { method: 'POST', body: JSON.stringify({ characters: selectedChars, flavor: game }) });
      if (onRefresh) onRefresh();
    } catch(e) {}
    setBusy(null);
  };

  const doLinkBnet = () => {
    req('/api/heartbeat', {
      method: 'POST',
      body: JSON.stringify({ name: me.name, vpn_ip: '0.0.0.0', version: '1.0.0' })
    }).catch(()=>{});

    // /auth/battlenet resolves identity from a real player token server-side
    // (never from a client-supplied name, by design - see its own comment in
    // server.js), so this must send `token`, not `name`. Sending `name` here
    // was a straight parameter mismatch: the server's `if (!authToken)` guard
    // rejects the request outright, which is what an outside-the-house tester
    // saw as being dumped back on the plain gameznet.looknet.ca homepage
    // instead of ever reaching Blizzard's login page.
    const { token } = authPair();
    const popupUrl = `${PUBLIC_ORIGIN}/auth/battlenet?token=${encodeURIComponent(token || '')}`;
    const popup = window.open(popupUrl, 'bnetauth', 'width=600,height=700');
    const handler = (e) => {
      // Only the Battle.net callback page on our own backend may close the popup.
      if (e.origin !== new URL(PUBLIC_ORIGIN).origin) return;
      if (e.data === 'bnet_auth_success') {
        window.removeEventListener('message', handler);
        if (popup) popup.close();
        loadBnetStatus();
        onRefresh && onRefresh();
      }
    };
    window.addEventListener('message', handler);
  };

  const doUnlinkBnet = async () => {
    if (!confirm('Unlink your Battle.net account? Your characters will be removed from the family roster.')) return;
    setBnetStatus(null);
    setBnetChars([]);
    await req('/api/wow/account/unlink', { method: 'POST' });
    if (onRefresh) onRefresh();
    loadBnetStatus();
  };

  const togglePickerChar = (id, checked) => {
    setPickerSelections(prev => {
      const next = new Set(prev);
      if (checked) {
        if (next.size < 5) next.add(id);
      } else {
        next.delete(id);
        if (pickerMain === id) setPickerMain([...next][0] || '');
      }
      if (checked && next.size === 1) setPickerMain(id);
      return next;
    });
  };

  const savePicker = async () => {
    setPickerSaving(true);
    const selectedChars = bnetChars
      .filter(c => pickerSelections.has(`${c.name.toLowerCase()}-${c.realm.slug}`))
      .map(c => {
         const idKey = `${c.name.toLowerCase()}-${c.realm.slug}`;
         return {
           name: c.name,
           realm: c.realm.slug,
           class: c.playable_class.name,
           isMain: idKey === pickerMain
         };
      });
      
    if (selectedChars.length > 0 && !selectedChars.some(c => c.isMain)) {
      selectedChars[0].isMain = true;
    }

    try {
      await req('/api/wow/characters/sync', { method: 'POST', body: JSON.stringify({ characters: selectedChars, flavor: game }) });
      if (onRefresh) onRefresh();
    } catch(e) {}
    setPickerSaving(false);
  };

  return html`
    <div class="layout-full">
      <div class="wow-card" style="max-width: 700px; margin: 0 auto 16px;">
        <div class="card-header">
          <div class="card-title"><div class="dot dot-gold"></div>Battle.net Account</div>
          ${bnetStatus?.linked
            ? html`<span class="wow-badge badge-free">LINKED</span>`
            : bnetStatus?.needsReauth
              ? html`<span class="wow-badge badge-dim" style="border-color:var(--wow-red);color:var(--wow-red);">RECONNECT</span>`
              : html`<span class="wow-badge badge-dim">NOT LINKED</span>`}
        </div>
        <div class="card-body">
          ${bnetStatus?.linked ? html`
            <div style="display:flex;align-items:center;gap:14px;padding:4px 0;">
              <div style="font-size:28px;">🔒</div>
              <div>
                <div style="font-family:var(--wow-display);font-size:16px;font-weight:700;color:var(--wow-green);">${bnetStatus.battletag}</div>
                <div style="font-size:11px;color:var(--wow-muted);margin-top:2px;">Battle.net account linked</div>
              </div>
              <div style="margin-left:auto;">
                <button class="wow-btn btn-ghost" style="border-color:var(--wow-red);color:var(--wow-red);font-size:11px;" onClick=${doUnlinkBnet}>Unlink Account</button>
              </div>
            </div>
          ` : html`
            <div style="text-align:center;padding:20px 0;">
              <div style="font-size:36px;margin-bottom:12px;">🔗</div>
              <div style="font-family:var(--wow-display);font-size:15px;font-weight:600;color:var(--wow-muted);margin-bottom:16px;">Link your Battle.net account to auto-discover your characters</div>
              <button class="wow-btn btn-accent" onClick=${doLinkBnet} style="margin-bottom:12px;">⚔️ Link Battle.net Account</button>
              <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">
                Linking the wrong account? <a href="https://account.battle.net/login/logout" target="_blank" style="color:var(--wow-gold);text-decoration:none;">Log out of Battle.net</a> first.
              </div>
            </div>
          `}
        </div>
      </div>

      <div class="wow-card" style="max-width: 700px; margin: 0 auto;">
        <div class="card-header">
          <div class="card-title"><div class="dot"></div>My Characters</div>
        </div>
        <div class="card-body" style="padding:0 14px;">
          ${myChars.length > 0 ? html`
            <div class="char-list">
              ${myChars.map(c => {
                return html`
                  <div class="char-list-row" key=${c.id}>
                    <img class="char-list-avatar" src=${c.thumbnail || 'https://render.worldofwarcraft.com/us/icons/56/inv_misc_questionmark.jpg'} onError=${e => e.target.style.opacity='0.3'} />
                    <div style="flex:1;min-width:0;">
                      <div class="char-list-name">${c.display_name}</div>
                      <div class="char-list-realm">${[c.spec, c.class].filter(Boolean).join(' ')} · ${c.realm}</div>
                    </div>
                    <button
                      class="wow-btn btn-ghost"
                      title=${c.is_main ? 'Your main' : 'Make this your main'}
                      disabled=${!!c.is_main || busy === c.id + '-main'}
                      onClick=${() => doSetMain(c.id)}
                      style="font-family:var(--wow-mono);font-size:10px;padding:3px 8px;flex-shrink:0;cursor:${c.is_main ? 'default' : 'pointer'};background:${c.is_main ? 'var(--wow-gold-dim)' : 'transparent'};border-color:${c.is_main ? 'rgba(240,180,41,0.4)' : 'var(--wow-border2)'};color:${c.is_main ? 'var(--wow-gold)' : 'var(--wow-muted)'};opacity:1;">
                      ★ ${c.is_main ? 'Main' : busy === c.id + '-main' ? '...' : 'Set Main'}
                    </button>
                    <button class="wow-btn btn-ghost" style="font-size:10px;padding:3px 8px;border-color:var(--wow-red);color:var(--wow-red);flex-shrink:0;" disabled=${busy === c.id + '-remove'} onClick=${() => doRemoveChar(c.id)}>Remove</button>
                  </div>`;
              })}
            </div>
          ` : html`
            <div class="empty" style="padding:16px 0;">No characters in your roster.</div>
          `}
        </div>
      </div>

      ${bnetStatus?.linked ? html`
        <div class="wow-card" style="max-width: 700px; margin: 0 auto;">
          <div class="card-header">
            <div class="card-title"><div class="dot"></div>Battle.net Characters</div>
            <div style="display:flex;align-items:center;gap:10px;">
              <div class="picker-filter ${pickerFilter === 'active' ? 'active' : ''}" onClick=${() => setPickerFilter('active')} style="font-family:var(--wow-mono);font-size:10px;padding:4px 10px;border-radius:3px;border:1px solid ${pickerFilter === 'active' ? 'rgba(0,200,255,0.4)' : 'var(--wow-border2)'};color:${pickerFilter === 'active' ? 'var(--wow-accent)' : 'var(--wow-muted)'};cursor:pointer;letter-spacing:1px;background:${pickerFilter === 'active' ? 'var(--wow-accent-dim)' : 'transparent'};">Max Level</div>
              <div class="picker-filter ${pickerFilter === 'all' ? 'active' : ''}" onClick=${() => setPickerFilter('all')} style="font-family:var(--wow-mono);font-size:10px;padding:4px 10px;border-radius:3px;border:1px solid ${pickerFilter === 'all' ? 'rgba(0,200,255,0.4)' : 'var(--wow-border2)'};color:${pickerFilter === 'all' ? 'var(--wow-accent)' : 'var(--wow-muted)'};cursor:pointer;letter-spacing:1px;background:${pickerFilter === 'all' ? 'var(--wow-accent-dim)' : 'transparent'};">All</div>
            </div>
          </div>
          <div class="card-body" style="max-height:400px;overflow-y:auto;padding:0 14px;">
            ${bnetLoading ? html`<div class="empty">Loading characters from Battle.net...</div>` : html`
              ${bnetChars.length === 0 ? html`<div class="empty">No characters found on this account.</div>` : html`
                ${bnetChars.filter(c => pickerFilter === 'all' || c.level >= 90).map(c => {
                  const idKey = `${c.name.toLowerCase()}-${c.realm.slug}`;
                  const selected = pickerSelections.has(idKey);
                  const isMain = idKey === pickerMain;
                  const disabled = !selected && pickerSelections.size >= 5;
                  return html`
                    <div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--wow-border);opacity:${disabled ? '0.4' : '1'};">
                      <input type="checkbox" checked=${selected} disabled=${disabled && !selected} onChange=${e => togglePickerChar(idKey, e.target.checked)} style="width:16px;height:16px;accent-color:var(--wow-accent);flex-shrink:0;cursor:pointer;" />
                      <div style="flex:1;">
                        <div style="font-family:var(--wow-display);font-size:14px;font-weight:700;color:${selected ? 'var(--wow-text)' : 'var(--wow-muted)'}">${c.name}</div>
                        <div style="font-size:10px;color:var(--wow-muted);">${c.playable_class.name} · ${c.realm.name} · Lvl ${c.level}</div>
                      </div>
                      ${selected ? html`
                        <button onClick=${() => setPickerMain(idKey)} style="font-family:var(--wow-mono);font-size:10px;padding:3px 8px;border-radius:3px;cursor:pointer;background:${isMain ? 'var(--wow-gold-dim)' : 'transparent'};border:1px solid ${isMain ? 'rgba(240,180,41,0.4)' : 'var(--wow-border2)'};color:${isMain ? 'var(--wow-gold)' : 'var(--wow-muted)'};">
                          ★ ${isMain ? 'Main' : 'Set Main'}
                        </button>
                      ` : ''}
                    </div>
                  `;
                })}
                ${pickerFilter === 'active' && bnetChars.filter(c => c.level < 90).length > 0 ? html`
                  <div style="text-align:center;padding:12px;font-size:11px;color:var(--wow-muted);font-family:var(--wow-mono);">
                    ${bnetChars.filter(c => c.level < 90).length} character(s) hidden (below level 90)
                    <span onClick=${() => setPickerFilter('all')} style="color:var(--wow-accent);cursor:pointer;margin-left:6px;">Show all</span>
                  </div>
                ` : ''}
              `}
            `}
          </div>
          <div class="card-body" style="border-top:1px solid var(--wow-border);background:var(--wow-surface2);display:flex;align-items:center;justify-content:space-between;">
            <div style="font-size:11px;color:var(--wow-muted);">
              <span style="font-family:var(--wow-mono);color:var(--wow-text);font-weight:700;margin-right:8px;">${pickerSelections.size} / 5 selected</span>
              (1 Main, up to 4 Alts)
            </div>
            <button class="wow-btn btn-accent" disabled=${pickerSaving || bnetLoading} onClick=${savePicker}>${pickerSaving ? 'Saving...' : 'Save to Roster'}</button>
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

// Wowhead's default entry for an item is its BASE version. Upgradeable gear
// shares one item ID across upgrade tiers and armor types, so without context
// the tooltip shows a different ilvl, quality and sometimes a different item
// name than the one equipped. bonus_list pins it to the player's variant.
function wowItemAttr(item, ilvl) {
  if (!item?.item?.id) return null;
  const parts = [`item=${item.item.id}`];
  if (ilvl) parts.push(`ilvl=${ilvl}`);
  const bonus = item.bonus_list;
  if (Array.isArray(bonus) && bonus.length) parts.push(`bonus=${bonus.join(':')}`);
  return parts.join('&');
}

// ── Addon data (gold, bags, keystones, lockouts, vault) ──────────────────────

function goldStr(g) {
  if (g == null) return '—';
  if (g >= 1000000) return (g / 1000000).toFixed(2) + 'M';
  if (g >= 1000) return (g / 1000).toFixed(1) + 'k';
  return String(g);
}

// Per-item bank/bag value display wants gold/silver/copper precision (many
// stacks are worth well under 1g), unlike goldStr's k/M rounding which is
// built for AH listing-price contexts. marketPrice/copper is per unit; the
// caller multiplies by count for a stack total before formatting. Returns
// markup (gold/silver/copper each colored like Blizzard's own tooltip coin
// display).
const WOW_COIN_COLOR = { g: 'var(--wow-gold)', s: '#c8c8d0', c: '#c87e4e' };
function copperHtml(copper) {
  if (copper == null) return '';
  const g = Math.floor(copper / 10000);
  const s = Math.floor((copper % 10000) / 100);
  const c = copper % 100;
  const parts = [];
  if (g > 0) parts.push(html`<span style="color:${WOW_COIN_COLOR.g};">${g}g</span>`);
  if (g > 0 || s > 0) parts.push(html`<span style="color:${WOW_COIN_COLOR.s};">${s}s</span>`);
  parts.push(html`<span style="color:${WOW_COIN_COLOR.c};">${c}c</span>`);
  return parts;
}

function playedStr(sec) {
  if (!sec) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  return d > 0 ? `${d}d ${h}h` : `${h}h`;
}

function resetInStr(epoch) {
  if (!epoch) return '';
  const left = epoch * 1000 - Date.now();
  if (left <= 0) return 'expired';
  // Round up: a lockout with 4h59m left is "5h", not "4h" - truncating reads as
  // an hour more slack than the player actually has.
  const totalH = Math.ceil(left / 3600000);
  const d = Math.floor(totalH / 24);
  const h = totalH % 24;
  return d > 0 ? `${d}d ${h}h` : `${h}h`;
}

function agoStr(epoch) {
  if (!epoch) return '—';
  const ago = Date.now() - epoch * 1000;
  if (ago < 60000) return 'just now';
  const mins = Math.floor(ago / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

// Vault slot types, per C_WeeklyRewards. 1 = raid, 3 = M+, 6 = world/delves.
const VAULT_TYPE = { 1: 'Raid', 3: 'Mythic+', 5: 'PvP', 6: 'World' };

// Blizzard's DifficultyID enum - confirmed live 2026-09-11 against
// warcraft.wiki.gg (current as of Patch 12.0.1), not the docs-thin WoW API
// itself. Only the ids this addon's combat log capture can realistically
// report (dungeons, raids, delves, follower content) - unmapped ids fall
// back to the bare number rather than guessing at a label.
const WOW_DIFFICULTY = {
  1:  { name: 'Normal',    color: 'var(--wow-muted)', icon: '⚔️' },
  2:  { name: 'Heroic',    color: 'var(--wow-accent)', icon: '⚔️' },
  8:  { name: 'Mythic Keystone', color: 'var(--wow-gold)', icon: '🗝️' },
  23: { name: 'Mythic',    color: 'var(--wow-red)', icon: '⚔️' },
  24: { name: 'Timewalking', color: 'var(--wow-accent)', icon: '⚔️' },
  205: { name: 'Follower Dungeon', color: 'var(--wow-muted)', icon: '⚔️' },
  14: { name: 'Normal Raid',  color: 'var(--wow-muted)', icon: '🏰' },
  15: { name: 'Heroic Raid',  color: 'var(--wow-accent)', icon: '🏰' },
  16: { name: 'Mythic Raid',  color: 'var(--wow-red)', icon: '🏰' },
  17: { name: 'Looking For Raid', color: 'var(--wow-muted)', icon: '🏰' },
  33: { name: 'Timewalking Raid', color: 'var(--wow-accent)', icon: '🏰' },
  220: { name: 'Story Raid',  color: 'var(--wow-muted)', icon: '🏰' },
  38: { name: 'Normal Delve', color: 'var(--wow-green)', icon: '🕳️' },
  39: { name: 'Heroic Delve', color: 'var(--wow-accent)', icon: '🕳️' },
  40: { name: 'Mythic Delve', color: 'var(--wow-red)', icon: '🕳️' },
  208: { name: 'Delve',    color: 'var(--wow-green)', icon: '🕳️' },
  172: { name: 'World Boss', color: 'var(--wow-gold)', icon: '👑' },
};

// ── Hub: your own characters at a glance (second-screen view) ────────────────

function durColor(pct) {
  if (pct == null) return 'var(--wow-muted)';
  if (pct <= 20) return 'var(--wow-red)';
  if (pct <= 50) return 'var(--wow-gold)';
  return 'var(--wow-green)';
}

function cdStr(sec) {
  if (!sec) return '';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  if (d > 0) return `${d}d ${h}h`;
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// Quality colours match WoW's item tiers so the grid reads at a glance.
// Container icons, from WoW's own art rather than emoji.
const WOW_BAG_ICON = {
  bags: 'inv_misc_bag_08',
  bank: 'achievement_guildperk_bountifulbags',
  reagentBank: 'inv_enchant_dustarcane',
  accountBank: 'inv_misc_bag_10_blue',
};

const Q_COLOR = ['#9d9d9d', '#ffffff', '#1eff00', '#0070dd', '#a335ee', '#ff8000', '#e6cc80', '#00ccff'];

const Q_NAME_INDEX = {
  POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4,
  LEGENDARY: 5, ARTIFACT: 6, HEIRLOOM: 7,
};

function qColor(q) {
  if (q == null) return 'var(--wow-text)';
  const i = typeof q === 'string' ? Q_NAME_INDEX[q.toUpperCase()] : q;
  return (i != null && Q_COLOR[i]) ? Q_COLOR[i] : 'var(--wow-text)';
}

// Inventory browser for one character. Owner-only by construction: the backend
// returns bags/bank/reagentBank/accountBank only when `mine` (or the bags tier
// is public), so there is nothing to hide here.
// category is Blizzard's real item classification (classID/subclassID via
// Capture.lua's ItemCategoryInfo, schema 14+) - "Mining"/"Herbalism"/
// "Elemental"/"Skinning" for node/mob-farmed raw materials with no
// standalone crafting profession of their own (Farming's remaining scope
// after Cooking and Cloth were split into their own tabs - Cooking has a
// full profession UI of its own and Cloth drops heavily off humanoid trash
// independent of any gathering loop, both common enough to want a direct
// tab rather than being buried inside a broader Farming bucket), "Cloth"
// and "Cooking" as their own top-level tabs, "Trade" for other Tradeskill-
// class items (Enchanting/Jewelcrafting/Inscription/Reagents - one step
// into a crafting pipeline, not raw world drops), "Quest"/"Food"/"Reagent"
// for classID 12/0(sub5)/15, "Junk" for Misc/subclass 0 - a lot of
// current-expansion mob-farming drops (pelts, fluids, "particle" items -
// confirmed live 2026-09-13) carry no Tradeskill classID at all, so this
// is a real Blizzard-side category, not a catch-all; explicitly NOT folded
// into Farming since Blizzard itself makes no "farmed junk" vs "any other
// junk" distinction. Grouped into named buckets here rather than shown as
// Blizzard's raw category list since that's the split the player actually
// wants to browse by; anything with no category, or a category not listed
// below, falls into Inventory.
const WOW_FARMING_CATEGORIES = ['Mining', 'Herbalism', 'Elemental', 'Skinning'];
const WOW_NAMED_CATEGORIES = [...WOW_FARMING_CATEGORIES, 'Cloth', 'Cooking', 'Trade', 'Quest', 'Food', 'Reagent', 'Junk'];
const WOW_ITEM_GROUPS = [
  { id: 'all',        label: 'All',         match: () => true },
  { id: 'farming',    label: 'Farming',     match: it => WOW_FARMING_CATEGORIES.includes(it.category) },
  { id: 'cloth',      label: 'Cloth',       match: it => it.category === 'Cloth' },
  { id: 'cooking',    label: 'Cooking',     match: it => it.category === 'Cooking' },
  { id: 'trade',      label: 'Trade',       match: it => it.category === 'Trade' },
  { id: 'quest',      label: 'Quest',       match: it => it.category === 'Quest' },
  { id: 'consumable', label: 'Consumables', match: it => it.category === 'Food' },
  { id: 'reagent',    label: 'Reagent',     match: it => it.category === 'Reagent' },
  { id: 'junk',       label: 'Junk',        match: it => it.category === 'Junk' },
  { id: 'inventory',  label: 'Inventory',   match: it => !WOW_NAMED_CATEGORIES.includes(it.category) },
];
// Sub-filters, keyed by parent WOW_ITEM_GROUPS id - shown as a second chip
// row only while that parent group is selected. Each sub-filter narrows
// within the parent's own match, so counts stay consistent with the parent
// tab's total (an "All" sub-filter with count === the parent's own count).
const WOW_SUBGROUPS = {
  farming: [
    { id: 'all',       label: 'All',       match: () => true },
    { id: 'mining',    label: 'Mining',    match: it => it.category === 'Mining' },
    { id: 'herbalism', label: 'Herbalism', match: it => it.category === 'Herbalism' },
    { id: 'elemental', label: 'Elemental', match: it => it.category === 'Elemental' },
    { id: 'skinning',  label: 'Skinning',  match: it => it.category === 'Skinning' },
  ],
};

function WowInventory({ character, onClose, initialSrc = 'bags', initialSearch = '' }) {
  const [src, setSrc] = useState(initialSrc);
  const [group, setGroup] = useState('all');
  const [subgroup, setSubgroup] = useState('all');
  const [search, setSearch] = useState(initialSearch);

  const c = character;
  const SOURCES = [
    { id: 'bags',        label: 'Bags',    icon: WOW_BAG_ICON.bags,        items: c.bags || [] },
    { id: 'bank',        label: 'Bank',    icon: WOW_BAG_ICON.bank,        items: c.bank || [] },
    { id: 'reagentBank', label: 'Reagent', icon: WOW_BAG_ICON.reagentBank, items: c.reagentBank || [] },
    { id: 'accountBank', label: 'Warband', icon: WOW_BAG_ICON.accountBank, items: c.accountBank || [] },
  ];

  const active = SOURCES.find(s => s.id === src) || SOURCES[0];
  const activeGroup = WOW_ITEM_GROUPS.find(g => g.id === group) || WOW_ITEM_GROUPS[0];
  const subgroups = WOW_SUBGROUPS[group] || null;
  const activeSubgroup = subgroups ? (subgroups.find(sg => sg.id === subgroup) || subgroups[0]) : null;
  const q = search.trim().toLowerCase();
  const items = (active.items || [])
    .filter(activeGroup.match)
    .filter(it => !activeSubgroup || activeSubgroup.match(it))
    .filter(it => !q || (it.name || '').toLowerCase().includes(q))
    .sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0) || (a.name || '').localeCompare(b.name || ''));

  return html`
    <div class="wow-card" style="margin:12px;">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
        <div style="font-family:var(--wow-display);font-size:13px;color:var(--wow-gold);">${c.name}</div>
        <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${c.realm}</div>
        <div style="margin-left:auto;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);cursor:pointer;padding:4px 8px;"
             onClick=${onClose}>✕ close</div>
      </div>

      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px;">
        ${SOURCES.map(s => html`
          <div onClick=${() => { setSrc(s.id); setGroup('all'); setSubgroup('all'); }}
               style="font-family:var(--wow-mono);font-size:10px;padding:4px 9px;border-radius:3px;cursor:pointer;
                      background:${src === s.id ? 'var(--wow-gold-dim)' : 'var(--wow-surface2)'};
                      color:${src === s.id ? 'var(--wow-gold)' : 'var(--wow-muted)'};">
            <img src=${blizzIcon(s.icon, 'small')}
                 onError=${e => { e.target.style.display = 'none'; }}
                 style="width:14px;height:14px;border-radius:2px;vertical-align:-2px;margin-right:4px;" />${s.label} <span style="opacity:0.6;">${(s.items || []).length}</span>
          </div>
        `)}
      </div>

      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px;">
        ${WOW_ITEM_GROUPS.map(g => {
          const count = (active.items || []).filter(g.match).length;
          return html`
            <div onClick=${() => { setGroup(g.id); setSubgroup('all'); }}
                 style="font-family:var(--wow-mono);font-size:10px;padding:3px 8px;border-radius:3px;cursor:pointer;
                        border:1px solid ${group === g.id ? 'var(--wow-gold)' : 'var(--wow-border2)'};
                        color:${group === g.id ? 'var(--wow-gold)' : 'var(--wow-muted)'};">
              ${g.label} <span style="opacity:0.6;">${count}</span>
            </div>
          `;
        })}
      </div>

      ${subgroups && html`
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px;padding-left:10px;">
          ${subgroups.map(sg => {
            const count = (active.items || []).filter(activeGroup.match).filter(sg.match).length;
            return html`
              <div onClick=${() => setSubgroup(sg.id)}
                   style="font-family:var(--wow-mono);font-size:9px;padding:2px 7px;border-radius:3px;cursor:pointer;
                          border:1px solid ${subgroup === sg.id ? 'var(--wow-accent)' : 'var(--wow-border2)'};
                          color:${subgroup === sg.id ? 'var(--wow-accent)' : 'var(--wow-muted)'};">
                ${sg.label} <span style="opacity:0.6;">${count}</span>
              </div>
            `;
          })}
        </div>
      `}

      <input type="text" value=${search} placeholder="Filter items…"
             onInput=${e => setSearch(e.target.value)}
             style="width:100%;box-sizing:border-box;background:var(--wow-bg);border:1px solid var(--wow-border2);
                    color:var(--wow-text);font-family:var(--wow-mono);font-size:11px;padding:6px 8px;border-radius:3px;margin-bottom:8px;" />

      ${items.length === 0
        ? html`<div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);padding:8px 0;">
            ${q ? 'Nothing matches that filter.'
              : (activeSubgroup && activeSubgroup.id !== 'all') ? `No ${activeSubgroup.label.toLowerCase()} items here.`
              : group !== 'all' ? `No ${activeGroup.label.toLowerCase()} items here.`
              : `${active.label} is empty.`}
          </div>`
        : html`<div style="max-height:340px;overflow-y:auto;">
            ${items.map(it => {
              const stackValue = it.marketPrice != null ? it.marketPrice * (it.count || 1) : null;
              return html`
              <div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--wow-border2);">
                ${it.icon ? html`<img src=${blizzIcon(it.icon, 'small')}
                     onError=${e => { e.target.style.visibility = 'hidden'; }}
                     style="width:18px;height:18px;border-radius:2px;flex-shrink:0;" />`
                  : html`<div style="width:18px;height:18px;flex-shrink:0;"></div>`}
                <a href="https://www.wowhead.com/item=${it.id}" target="_blank" rel="noopener"
                   data-wowhead="item=${it.id}"
                   style="flex:1;min-width:0;font-family:var(--wow-mono);font-size:11px;text-decoration:none;
                          color:${qColor(it.quality)};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  ${it.name || ('item ' + it.id)}
                </a>
                <span title=${stackValue != null ? (it.priceSource === 'ah' ? 'Auction House price' : 'Vendor sell price') : ''}
                     style="flex-shrink:0;width:110px;text-align:right;font-family:var(--wow-mono);font-size:10px;white-space:nowrap;">
                  ${stackValue != null
                    ? html`${copperHtml(stackValue)}${it.priceSource === 'vendor' ? html` <span style="color:var(--wow-muted);">(vendor)</span>` : ''}`
                    : html`<span style="color:var(--wow-muted);">—</span>`}
                </span>
                <span style="flex-shrink:0;width:36px;text-align:right;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">
                  ×${it.count || 1}
                </span>
              </div>
            `;})}
          </div>`}

      <div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);margin-top:8px;">
        ${items.length} of ${(active.items || []).length} stack${(active.items || []).length === 1 ? '' : 's'}
        ${active.id === 'bags' && c.bagFree != null ? ` · ${c.bagFree} free slot${c.bagFree === 1 ? '' : 's'}` : ''}
        ${(() => {
          const total = items.reduce((sum, it) => sum + (it.marketPrice != null ? it.marketPrice * (it.count || 1) : 0), 0);
          return total > 0 ? html` · ${copperHtml(total)} total` : '';
        })()}
      </div>
    </div>
  `;
}

// Full character detail: addon-sourced data merged with the Blizzard/RIO cache
// the WoW tab already loads. Reached by clicking a card in the Hub.
function WowCharDetail({ character, rio, onBack, onOpen, initialPane = 'overview', initialSrc, initialSearch }) {
  const [pane, setPane] = useState(initialPane);
  const c = character;
  const bnet = rio?._bnet || {};
  const equipped = bnet.equipment?.equipped_items || [];

  const d = c.durability;
  const bagPct = (c.bagFree != null && c.bagSlots) ? Math.round((1 - c.bagFree / c.bagSlots) * 100) : null;
  const vaultReady = (c.vault || []).filter(v => v.progress >= v.threshold).length;
  const score = rio?.mythic_plus_scores_by_season?.[0]?.scores?.all;

  const PANES = [
    { id: 'overview',  label: 'Overview' },
    { id: 'gear',      label: 'Equipment' },
    { id: 'inventory', label: 'Inventory' },
  ];

  const stat = (label, value, color) => html`
    <div>
      <div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);">${label}</div>
      <div style="font-family:var(--wow-display);font-size:15px;color:${color || 'var(--wow-text)'};">${value}</div>
    </div>`;

  // Identity and collections come from the Blizzard payload already fetched for
  // the gear frame, so none of this costs an extra request.
  const bp = bnet.profile || {};
  const mountCount = (bnet.mounts?.mounts || []).length;
  const petCount = (bnet.pets?.pets || []).length;
  const achPoints = bp.achievement_points;
  const avgIlvl = bp.average_item_level;
  const eqIlvl = bp.equipped_item_level || (c.ilvl ? Math.round(c.ilvl) : null);
  // A gap between average and equipped means an upgrade is sitting in the bags.
  const bagUpgrade = (avgIlvl && eqIlvl && avgIlvl > eqIlvl) ? avgIlvl - eqIlvl : 0;
  const lastLogin = bp.last_login_timestamp
    ? agoStr(Math.floor(bp.last_login_timestamp / 1000)) : null;
  // Only what the character actually holds, most first: the full currency list
  // is long and mostly zeroes.
  const currencies = (c.currencies || [])
    .filter(x => (x.quantity || 0) > 0)
    .sort((a, b) => (b.quantity || 0) - (a.quantity || 0))
    .slice(0, 6);

  const renderOverview = () => html`
    <div class="ov-ident" style="--cc:${classColor(c.class)};">
      ${classIcon(c.class) ? html`<img class="ov-ident-icon" src=${classIcon(c.class)} alt=""
           onError=${e => { e.target.style.visibility = 'hidden'; }} />` : ''}
      <div class="ov-ident-body">
        <div class="ov-ident-name" style="color:${classColor(c.class)};">${c.name}</div>
        <div class="ov-ident-meta">
          ${[bp.race?.name, bp.faction?.name, c.spec, c.class].filter(Boolean).join(' · ')}
        </div>
      </div>
      ${c.guild ? html`<div class="ov-guild">${'<' + c.guild + '>'}</div>` : ''}
      ${lastLogin ? html`<div class="ov-login">seen ${lastLogin}</div>` : ''}
    </div>

    <div class="wow-card" style="margin:12px;">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:10px;">
        ${stat('GOLD', goldStr(c.gold), 'var(--wow-gold)')}
        ${stat('ILVL', eqIlvl ?? '—', ilvlColor(eqIlvl))}
        ${score ? stat('M+ SCORE', Math.round(score), 'var(--wow-accent)') : ''}
        ${d?.worstPct != null ? stat('DURABILITY', d.worstPct + '%', durColor(d.worstPct)) : ''}
        ${bagPct != null ? stat('BAGS', bagPct + '%', c.bagFree <= 4 ? 'var(--wow-red)' : null) : ''}
        ${stat('PLAYED', playedStr(c.played), 'var(--wow-dim)')}
        ${vaultReady > 0 ? stat('VAULT', vaultReady + ' ready', 'var(--wow-gold)') : ''}
        ${c.keystone?.level ? stat('KEYSTONE', '+' + c.keystone.level, 'var(--wow-accent)') : ''}
      </div>
      ${bagUpgrade ? html`
        <div class="ov-hint">Average item level is ${avgIlvl} — an upgrade worth
          <b>+${bagUpgrade}</b> is sitting in your bags.</div>` : ''}
      ${c.keystone?.name ? html`
        <div class="ov-hint">Holding: ${c.keystone.name}</div>` : ''}
    </div>

    ${(achPoints || mountCount || petCount) ? html`
      <div class="wow-card" style="margin:12px;">
        <div class="ov-title">Collections</div>
        <div class="ov-coll">
          ${achPoints ? html`<div class="ov-coll-item ach"><b>${achPoints.toLocaleString()}</b><i>achievement points</i></div>` : ''}
          ${mountCount ? html`<div class="ov-coll-item mounts link" onClick=${() => onOpen && onOpen('world', 'mounts')}>
            <b>${mountCount}</b><i>mounts →</i></div>` : ''}
          ${petCount ? html`<div class="ov-coll-item pets link" onClick=${() => onOpen && onOpen('world', 'pets')}>
            <b>${petCount}</b><i>pets →</i></div>` : ''}
          ${c.housing?.hasAccess ? html`<div class="ov-coll-item house"><b>${c.housing.maxLevel ?? '—'}</b><i>house level</i></div>` : ''}
        </div>
      </div>` : ''}

    ${currencies.length > 0 && html`
      <div class="wow-card" style="margin:12px;">
        <div class="ov-title">Currencies</div>
        <div class="ov-curr">
          ${currencies.map(x => html`
            <div class="ov-curr-item" title=${x.max ? `${x.quantity} of ${x.max}` : String(x.quantity)}>
              ${x.icon ? html`<img src=${`https://render.worldofwarcraft.com/us/icons/56/${x.icon}.jpg`} alt=""
                   onError=${e => { e.target.style.display = 'none'; }} />` : ''}
              <span class="ov-curr-amt">${(x.quantity || 0).toLocaleString()}</span>
              <span class="ov-curr-name">${x.name}</span>
            </div>`)}
        </div>
      </div>
    `}

    ${onOpen ? html`
      <div class="ov-links">
        <div class="ov-link pve" onClick=${() => onOpen('pve')}><b>⚔</b> PVE<i>gear, raids, M+</i></div>
        <div class="ov-link pvp" onClick=${() => onOpen('pvp')}><b>🏆</b> PVP<i>rating, conquest</i></div>
        <div class="ov-link world" onClick=${() => onOpen('world')}><b>🌍</b> Collections<i>mounts, pets, decor</i></div>
        <div class="ov-link professions" onClick=${() => onOpen('professions')}><b>🛠</b> Professions<i>recipes, materials</i></div>
        <div class="ov-link keys" onClick=${() => onOpen('keys')}><b>🗝</b> Progress<i>vault, keystones, lockouts</i></div>
      </div>` : ''}

    ${(c.professions || []).length > 0 && html`
      <div class="wow-card" style="margin:12px;">
        <div class="ov-title">Professions</div>
        ${(c.professions || []).map(p => {
          const pct = (p.rank != null && p.maxRank) ? Math.round(p.rank / p.maxRank * 100) : 0;
          return html`
            <div class="ov-prof">
              <span class="ov-prof-name">${p.name}</span>
              <span class="ov-prof-bar"><span class="ov-prof-fill" style="width:${pct}%;"></span></span>
              <span class="ov-prof-rank">${p.rank ?? '?'}${p.maxRank ? ' / ' + p.maxRank : ''}</span>
            </div>`;
        })}
      </div>
    `}

    ${(c.cooldowns || []).length > 0 && html`
      <div class="wow-card" style="margin:12px;">
        <div class="ov-title">Cooldowns</div>
        ${(c.cooldowns || []).map(cd => html`
          <div style="display:flex;align-items:center;gap:10px;padding:3px 0;">
            <span style="flex:1;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${cd.name || ('spell ' + cd.id)}</span>
            <span style="font-family:var(--wow-mono);font-size:10px;color:${cd.remaining > 0 ? 'var(--wow-muted)' : 'var(--wow-green)'};">${cd.remaining > 0 ? cdStr(cd.remaining) : 'ready'}</span>
          </div>
        `)}
      </div>
    `}

    ${(c.vault || []).length > 0 && html`
      <div class="wow-card" style="margin:12px;">
        <div class="ov-title">Great Vault</div>
        ${Object.entries((c.vault || []).reduce((acc, v) => { (acc[v.type] = acc[v.type] || []).push(v); return acc; }, {})).map(([type, slots]) => html`
          <div style="display:flex;align-items:center;gap:6px;padding:3px 0;">
            <span style="width:64px;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${VAULT_TYPE[type] || 'Other'}</span>
            ${[...slots].sort((a, b) => a.index - b.index).map(sl => html`
              <span class="k-pip ${sl.progress >= sl.threshold ? 'done' : sl.progress ? 'part' : ''}">
                ${sl.progress >= sl.threshold ? (sl.level || '✓') : `${sl.progress}/${sl.threshold}`}</span>
            `)}
          </div>
        `)}
      </div>
    `}

    ${(c.lockouts || []).length > 0 && html`
      <div class="wow-card" style="margin:12px;">
        <div class="ov-title">Raid Lockouts</div>
        ${(c.lockouts || []).map(lo => html`
          <div style="display:flex;align-items:center;gap:10px;padding:3px 0;">
            <span style="flex:1;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${lo.name}${lo.difficultyName ? ` (${lo.difficultyName})` : ''}</span>
            <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-accent);">${lo.defeated ?? 0}/${lo.bosses ?? '?'}</span>
            <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${resetInStr(lo.resetsAt)}</span>
          </div>
        `)}
      </div>
    `}
  `;

  // Equipment comes from the Blizzard API; durability per slot comes from the
  // addon. Neither source has both, so they are matched on slot index.
  const durBySlot = {};
  for (const e of (c.equipped || [])) {
    if (e.slot != null) durBySlot[e.slot] = e;
  }

  // Same paper doll the PVE/PVP tabs use, so equipment reads identically
  // wherever you look at it. The ternary chain that used to translate quality
  // strings here is gone - qColor handles both forms now.
  const renderGear = () => html`<${WowGearFrame} character=${character} bnet=${bnet} />`;

  return html`
    <div class="chardetail">
      <div style="display:flex;align-items:center;gap:10px;padding:10px 12px 0;">
        <div onClick=${onBack}
             style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-accent);cursor:pointer;padding:4px 8px;
                    background:var(--wow-surface2);border-radius:3px;">‹ back</div>
        <div style="font-family:var(--wow-display);font-size:15px;color:var(--wow-gold);">${wowFullName(c)}</div>
        <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">
          ${[wowRealmLabel(c), wowClassLine(c), `level ${c.level || '?'}`].filter(Boolean).join(' · ')}
        </div>
      </div>

      <div style="display:flex;gap:6px;padding:10px 12px 0;">
        ${PANES.map(p => html`
          <div onClick=${() => setPane(p.id)}
               style="font-family:var(--wow-display);font-size:11px;letter-spacing:1px;padding:5px 12px;border-radius:4px;cursor:pointer;
                      background:${pane === p.id ? 'var(--wow-gold-dim)' : 'var(--wow-surface2)'};
                      color:${pane === p.id ? 'var(--wow-gold)' : 'var(--wow-muted)'};">${p.label}</div>
        `)}
      </div>

      ${pane === 'overview'  && renderOverview()}
      ${pane === 'gear'      && renderGear()}
      ${pane === 'inventory' && html`<${WowInventory} character=${c} initialSrc=${initialSrc} initialSearch=${initialSearch} onClose=${() => setPane('overview')} />`}
    </div>
  `;
}

// Family leveling race + Forever extras (addon schema 15, Extras.lua):
// level/XP/rested, Hardcore/Self-Found badges, zone, timed buffs, talents,
// skills and the death log. Every character in the feed, not just mine.
// Forever Leveling Guide integration (2026-12-01). The desktop app reads the guide's
// SavedVariables and sends c.guide = { legs: [{zone, from, to}], spec, recipes }.
// Zones are classic area ids; trainer spells come from static/forever-training.json
// (tools/forever-training/build.js, from the guide's trainer cost table).
const FOREVER_AREAS = { 1: 'Dun Morogh', 3: 'Badlands', 4: 'Blasted Lands', 8: 'Swamp of Sorrows', 10: 'Duskwood', 11: 'Wetlands', 12: 'Elwynn Forest', 14: 'Durotar', 15: 'Dustwallow Marsh', 16: 'Azshara', 17: 'The Barrens', 28: 'Western Plaguelands', 33: 'Stranglethorn Vale', 36: 'Alterac Mountains', 38: 'Loch Modan', 40: 'Westfall', 41: 'Deadwind Pass', 44: 'Redridge Mountains', 45: 'Arathi Highlands', 46: 'Burning Steppes', 47: 'The Hinterlands', 51: 'Searing Gorge', 85: 'Tirisfal Glades', 130: 'Silverpine Forest', 139: 'Eastern Plaguelands', 141: 'Teldrassil', 148: 'Darkshore', 215: 'Mulgore', 267: 'Hillsbrad Foothills', 331: 'Ashenvale', 357: 'Feralas', 361: 'Felwood', 400: 'Thousand Needles', 405: 'Desolace', 406: 'Stonetalon Mountains', 440: 'Tanaris', 490: "Un'Goro Crater", 493: 'Moonglade', 618: 'Winterspring', 1377: 'Silithus' };
const guideZone = id => FOREVER_AREAS[id] || `Zone ${id}`;
function guideLeg(c, level) {
  const legs = c?.guide?.legs || [];
  const i = legs.findIndex(l => level >= l.from && level < l.to);
  const idx = i >= 0 ? i : legs.findIndex(l => l.from > level);
  return { legs, idx, cur: legs[idx] || null, next: legs[idx + 1] || null };
}
let foreverTrainData = null, foreverTrainLoad = null;
function loadForeverTraining() {
  if (foreverTrainData) return Promise.resolve(foreverTrainData);
  return foreverTrainLoad ||= fetch(`${ASSETS}/forever-training.json`).then(r => r.json()).then(j => (foreverTrainData = j.classes || {})).catch(() => { foreverTrainLoad = null; return {}; });
}
// Race bits from the guide's table: 1 Human, 2 Orc, 4 Dwarf, 8 Night Elf, 16 Undead,
// 32 Tauren, 64 Gnome, 128 Troll, 2^32 High Order Skyborne, 2^33 Windshaper Skyborne.
const RACE_BITS = { human: 1, orc: 2, dwarf: 4, nightelf: 8, undead: 16, scourge: 16, tauren: 32, gnome: 64, troll: 128, highorderskyborne: 2 ** 32, windshaperskyborne: 2 ** 33 };
// Next trainer visit: the batch at the next even level (classic trainers add ranks
// every 2 levels), plus anything at the current level. Known spells are not tracked,
// so this is "what becomes available", not "what you are missing".
function trainingAt(cls, level, race) {
  const list = foreverTrainData?.[String(cls || '').toUpperCase().replace(/\s/g, '')] || [];
  const bit = RACE_BITS[String(race || '').toLowerCase().replace(/[^a-z]/g, '')];
  const ok = s => !s.races || (bit && Math.floor(s.races / bit) % 2 === 1);
  const nextLvl = list.map(s => s.level).filter(l => l > level).sort((a, b) => a - b)[0];
  const now = list.filter(s => s.level === level && ok(s));
  const soon = nextLvl ? list.filter(s => s.level === nextLvl && ok(s)) : [];
  const cost = l => l.reduce((a, s) => a + (s.cost || 0), 0);
  return { now, nowCost: cost(now), nextLvl, soon, soonCost: cost(soon) };
}
// Route timeline for one character's guide plan.
function ForeverGuideRoute({ c, level }) {
  const g = guideLeg(c, level);
  if (!g.legs.length) return null;
  const lo = g.legs[0].from, hi = g.legs[g.legs.length - 1].to, span = Math.max(1, hi - lo);
  const pos = Math.max(0, Math.min(100, (level - lo) / span * 100));
  return html`<div class="fg-route">
    <div class="fg-head">Guide route${c.guide.spec ? html` · <b>${c.guide.spec} ${String(c.class || '').toLowerCase().replace(/^\w/, x => x.toUpperCase())}</b>` : ''}${g.cur ? html` · now <b>${guideZone(g.cur.zone)}</b>${g.next ? ` · ${g.cur.to - level} level${g.cur.to - level === 1 ? '' : 's'} to ${guideZone(g.next.zone)}` : ''}` : ''}</div>
    <div class="fg-bar">${g.legs.map((l, i) => html`<div class="fg-leg ${i < g.idx ? 'done' : i === g.idx ? 'now' : ''}" style=${`flex:${Math.max(1, l.to - l.from)};`} title=${`${guideZone(l.zone)} ${l.from}-${l.to}`}><span>${guideZone(l.zone)}</span><small>${l.from}–${l.to}</small></div>`)}
      <i class="fg-pin" style=${`left:${pos}%;`} title=${`Level ${level}`}></i></div>
  </div>`;
}

// Hub "Next up" for a Forever character: the dungeon to run now (with how many of
// its quests to grab first), professions ready to train, unspent talent points,
// and where to level. Each line links to the tab that has the detail. 2026-11-30.
function ForeverNextUp({ c, p, onOpen }) {
  const lvl = p.level || c.level || 1;
  const side = /^h/i.test(c.faction || '') ? 'H' : /^a/i.test(c.faction || '') ? 'A' : null;
  const [dungeons, setDungeons] = useState(foreverDungeonData);
  const [done, setDone] = useState(null);
  useEffect(() => { if (!dungeons) loadForeverDungeons().then(setDungeons); }, []);
  useEffect(() => {
    let off = false;
    req(`/api/wow/forever/quests-done?region=${String(c.region || 'us').toLowerCase()}&realm=${encodeURIComponent(c.realm)}&name=${encodeURIComponent(c.name)}`)
      .then(r => r.ok ? r.json() : null).then(j => { if (!off && j) setDone(new Set(j.ids)); }).catch(() => {});
    return () => { off = true; };
  }, [c.char_key]);
  const forSide = x => !(side && x.faction && x.faction !== side);
  const inLog = new Set((c.questLog?.quests || []).map(q => q.id));
  const fits = (dungeons || []).filter(d => !d.raid && forSide(d) && lvl >= d.min - 1 && lvl <= d.max);
  // Best dungeon: the one with the most quests still to pick up, then the highest.
  const scored = fits.map(d => ({ d, todo: d.quests.filter(q => forSide(q) && q.req <= lvl && !done?.has(q.id) && !inLog.has(q.id)).length }));
  scored.sort((a, b) => b.todo - a.todo || b.d.min - a.d.min);
  const best = scored[0];
  const trades = (c.skills || []).filter(k => k.group === 'Professions' || k.group === 'Secondary Skills');
  const train = trades.map(k => {
    const r = FSK_RANKS.find(x => x.cap >= (k.max || 0)) || FSK_RANKS[3];
    if (!r.next) return null;
    if ((k.rank || 0) >= (k.max || 0)) return { k, msg: `capped at ${k.rank}: train ${r.next}`, hot: true };
    if ((k.rank || 0) >= r.skill && lvl >= r.lvl) return { k, msg: `can train ${r.next}` };
    return null;
  }).filter(Boolean);
  const tp = c.progress?.talentPoints;
  const sg = foreverSuggestions(lvl, c.faction || p.faction);
  const [, setTrainLoaded] = useState(!!foreverTrainData);
  useEffect(() => { if (!foreverTrainData) loadForeverTraining().then(() => setTrainLoaded(true)); }, []);
  const gl = guideLeg(c, lvl);
  const tr = trainingAt(c.class, lvl, c.race);
  const money = Number.isFinite(c.money) ? c.money : null;
  const trainRow = (list, cost, atLvl) => list.length ? row(list[0].icon || 'inv_misc_book_09', html`${atLvl === lvl ? 'Train now' : `Train at ${atLvl}`}: ${list.slice(0, 3).map(x => `${x.name}${x.rank ? ` r${x.rank}` : ''}`).join(', ')}${list.length > 3 ? ` +${list.length - 3}` : ''} · <b style="color:${money != null && money < cost ? 'var(--wow-red)' : '#ffd100'};">${gpMoneyFull(cost)}</b>${money != null ? html` <span style="color:var(--wow-muted);">(you have ${gpMoneyFull(money)}${money < cost ? ', short' : ''})</span>` : ''}`, null) : null;
  const row = (icon, body, tab) => html`<div style="display:flex;gap:8px;align-items:center;padding:5px 0;border-top:1px solid var(--wow-border);${tab ? 'cursor:pointer;' : ''}" onClick=${tab && onOpen ? () => onOpen(tab) : null}>
    <img src=${`https://render.worldofwarcraft.com/us/icons/56/${icon}.jpg`} alt="" style="width:24px;height:24px;border-radius:3px;border:1px solid #000;box-shadow:0 0 0 1px rgba(255,209,0,.3);" />
    <div style="flex:1;min-width:0;font-size:12px;color:var(--wow-text);">${body}</div>${tab ? html`<span style="color:var(--wow-muted);">›</span>` : ''}</div>`;
  return html`<div style="margin-top:8px;">
    <div style="font-family:var(--wow-display);font-size:12px;font-weight:700;color:#ffd100;margin-bottom:2px;">Next up</div>
    ${tp > 0 && row('ability_marksmanship', html`<b style="color:#ffd100;">${tp} talent point${tp > 1 ? 's' : ''}</b> to spend`, null)}
    ${best && row('achievement_dungeon_classicdungeonmaster', html`Run <b>${best.d.name}</b> <span style="color:var(--wow-muted);">(${best.d.min}–${best.d.max}, ${best.d.zone || ''})</span>${best.todo ? html` · <span style="color:#4aa3ff;">${best.todo} quest${best.todo > 1 ? 's' : ''} to pick up first</span>` : done ? ' · quests done' : ''}`, 'pve')}
    ${train.map(t => row(FSK_ICON[t.k.name] || 'inv_misc_questionmark', html`<b>${t.k.name}</b> <span style="color:${t.hot ? '#ff6b4a' : '#ffd100'};">${t.msg}</span>`, 'professions'))}
    ${trainRow(tr.now, tr.nowCost, lvl)}
    ${trainRow(tr.soon, tr.soonCost, tr.nextLvl)}
    ${gl.cur ? row('inv_misc_map_01', html`Guide: <b>${guideZone(gl.cur.zone)}</b> (${gl.cur.from}–${gl.cur.to})${gl.next ? html` <span style="color:var(--wow-muted);">▸ next ${guideZone(gl.next.zone)} at ${gl.next.from}</span>` : ''}`, null)
      : row('inv_misc_map_01', html`Level in ${sg.zones.map(z => z.isNew ? `${z.name} (new)` : z.name).join(' / ') || '?'}`, null)}
  </div>`;
}

// Roster views (no character picked) for Collections, PVE and PVP: the same
// compact strip -> expanded (hover on PC, tap on touch) -> detail (click "Open")
// pattern as the Forever professions roster. Built from the Blizzard profiles
// already preloaded into charCacheRef plus the addon data. 2026-11-30.
const PVP_RANKS = {
  A: ['', 'Private', 'Corporal', 'Sergeant', 'Master Sergeant', 'Sergeant Major', 'Knight', 'Knight-Lieutenant', 'Knight-Captain', 'Knight-Champion', 'Lieutenant Commander', 'Commander', 'Marshal', 'Field Marshal', 'Grand Marshal'],
  H: ['', 'Scout', 'Grunt', 'Sergeant', 'Senior Sergeant', 'First Sergeant', 'Stone Guard', 'Blood Guard', 'Legionnaire', 'Centurion', 'Champion', 'Lieutenant General', 'General', 'Warlord', 'High Warlord'],
};
const rosterIcon = n => `https://render.worldofwarcraft.com/us/icons/56/${n}.jpg`;
function WowRosterView({ kind, characters, charCacheRef, addon, onPick }) {
  const [open, setOpen] = useState(null);
  if (!characters.length) return html`<div class="empty" style="padding:20px;">No characters yet.</div>`;
  const addonOf = ch => (addon?.characters || []).find(a => (a.flavor || 'retail') === (ch.flavor || 'retail') && (a.name || '').toLowerCase() === (ch.display_name || ch.name || '').toLowerCase());
  const stat = (icon, value, label, cls = '') => html`<div class="fsk-chip ${cls}" style="width:auto;min-width:44px;" title=${label}>
    <img src=${rosterIcon(icon)} alt="" loading="lazy" /><span>${value}</span></div>`;
  const list = (items, empty) => items.length ? html`<div style="display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--wow-text);">${items.slice(0, 60).map(n => html`<span>${n}</span>`)}${items.length > 60 ? html`<span style="color:var(--wow-muted);">and ${items.length - 60} more</span>` : ''}</div>` : html`<div class="empty">${empty}</div>`;
  const rows = characters.map((ch, idx) => {
    const cc = charCacheRef.current[`${ch.region}-${ch.realm}-${ch.name}`] || {};
    const bnet = cc._bnet || {};
    const ac = addonOf(ch);
    const forever = ch.flavor === 'forever';
    const lvl = bnet.profile?.level || ac?.level || '?';
    const faction = bnet.profile?.faction?.type || ac?.faction || '';
    const side = /^h/i.test(faction) ? 'H' : /^a/i.test(faction) ? 'A' : null;
    let chips = [], body = null;
    if (kind === 'world') {
      const mounts = (bnet.mounts?.mounts || []).map(m => m.mount?.name).filter(Boolean).sort();
      const pets = forever ? (ac?.pets?.companions || []).map(p => p.name) : (bnet.pets?.pets || []).map(p => p.species?.name).filter(Boolean).sort();
      const hunter = forever ? [...(ac?.pets?.active ? [ac.pets.active] : []), ...(ac?.pets?.stable || [])] : [];
      chips = [stat('ability_mount_ridinghorse', mounts.length, 'Mounts'), stat('inv_box_petcarrier_01', pets.length, 'Pets'),
        ...(hunter.length ? [stat('ability_hunter_beastcall', hunter.length, 'Hunter pets')] : []),
        stat('achievement_level_10', (bnet.achievements?.total_points || 0).toLocaleString(), 'Achievement points')];
      body = html`<div class="fsk-sec">Mounts</div>${list(mounts, 'No mounts yet.')}
        <div class="fsk-sec">Pets</div>${list(pets, forever ? 'No pet data yet (needs addon 1.8.8+).' : 'No pets yet.')}
        ${hunter.length > 0 && html`<div class="fsk-sec">Hunter pets</div>${list(hunter.map(p => `${p.name}${p.family ? ` (${p.family}${p.level ? `, ${p.level}` : ''})` : ''}`), '')}`}`;
    } else if (kind === 'pve') {
      if (forever) {
        const lock = ac?.lockouts || [];
        chips = [stat('achievement_dungeon_classicdungeonmaster', lvl, 'Level'), stat('inv_misc_key_03', lock.length, 'Raid lockouts')];
        body = ac ? html`<${ForeverNextUp} c=${ac} p=${ac.progress || { level: ac.level }} onOpen=${() => onPick(idx)} />` : html`<div class="empty">No addon data for this character yet.</div>`;
      } else {
        const score = Math.round(cc.mythic_plus_scores_by_season?.[0]?.scores?.all || 0);
        const ilvl = bnet.profile?.equipped_item_level || cc.gear?.item_level_equipped || 0;
        const prog = Object.entries(cc.raid_progression || {});
        const last = prog.length ? prog[prog.length - 1] : null;
        const raid = last ? (last[1].mythic_bosses_killed ? `${last[1].mythic_bosses_killed}/${last[1].total_bosses}M` : last[1].heroic_bosses_killed ? `${last[1].heroic_bosses_killed}/${last[1].total_bosses}H` : `${last[1].normal_bosses_killed || 0}/${last[1].total_bosses}N`) : '—';
        chips = [stat('inv_chest_chain_15', ilvl || '—', 'Item level'), stat('achievement_challengemode_gold', score || '—', 'Mythic+ score'), stat('achievement_boss_ragnaros', raid, 'Current raid')];
        const best = (cc.mythic_plus_best_runs || []).slice().sort((a, b) => b.mythic_level - a.mythic_level).slice(0, 8);
        body = html`<div class="fsk-sec">Best keys this season</div>${best.length ? best.map(r => html`<div class="fpr-li"><span class="who" style="flex:1;">${r.dungeon}</span><span class="where">+${r.mythic_level}${r.num_keystone_upgrades ? ' ' + '★'.repeat(r.num_keystone_upgrades) : ''}</span></div>`) : html`<div class="empty">No Mythic+ runs this season.</div>`}`;
      }
    } else {
      const ps = bnet.pvpSum || {};
      if (forever) {
        const rk = ps.pvp_rank || 0, hk = ps.honorable_kills || 0;
        chips = [stat('inv_bannerpvp_01', rk ? `R${rk}` : '—', 'Honor rank'), stat('ability_dualwield', hk.toLocaleString(), 'Honorable kills')];
        body = html`<div style="font-size:12px;color:var(--wow-text);padding:6px 0;">${rk ? html`Rank ${rk}: <b style="color:#ffd100;">${(PVP_RANKS[side || 'A'] || [])[rk] || ''}</b>` : 'No honor rank yet.'} · ${hk.toLocaleString()} honorable kills</div>`;
      } else {
        const r = b => b?.rating ?? '—';
        chips = [stat('achievement_arena_2v2_7', r(bnet.b2v2), '2v2 rating'), stat('achievement_arena_3v3_7', r(bnet.b3v3), '3v3 rating'), stat('achievement_bg_killxenemies_generalsroom', r(bnet.bRbg), 'Rated BG'), stat('ability_pvp_gladiatormedallion', ps.honor_level ?? '—', 'Honor level')];
        const brs = [['2v2', bnet.b2v2], ['3v3', bnet.b3v3], ['Rated BG', bnet.bRbg]].filter(([, b]) => b);
        body = brs.length ? brs.map(([n, b]) => html`<div class="fpr-li"><span class="who" style="flex:1;">${n}</span><span class="where">${b.rating ?? 0} rating · ${b.season_match_statistics?.won ?? 0}-${b.season_match_statistics?.lost ?? 0} this season</span></div>`) : html`<div class="empty">No rated PvP this season.</div>`;
      }
    }
    const key = `${ch.region}-${ch.realm}-${ch.name}`;
    return html`<div class="wow-card fsk-char ${open === key ? 'open' : ''}" key=${key}>
      <div class="fsk-strip" onClick=${() => setOpen(open === key ? null : key)}>
        <img src=${charAvatar(ch, charCacheRef)} alt="" style="width:36px;height:36px;border-radius:50%;border:1px solid #000;box-shadow:0 0 0 1px rgba(255,209,0,.35);" />
        <div class="nm" style="color:${classColor(ch.class || bnet.profile?.character_class?.name)};">${ch.display_name || ch.name}<small>level ${lvl} ${ch.class || ''}${forever ? ' · Forever' : ''}</small></div>
        <div class="fsk-chips">${chips}</div>
        <button class="btn btn-ghost" style="font-size:10px;padding:4px 10px;" onClick=${e => { e.stopPropagation(); onPick(idx); }}>Open</button>
        <div class="fsk-more">⌄</div>
      </div>
      <div class="fsk-exp"><div class="card-body" style="padding-top:0;">${body}</div></div>
    </div>`;
  });
  return html`<div class="wow-layout"><div class="col-main">${rows}</div></div>`;
}

function WowLeveling({ chars, roster = [], onOpen }) {
  // Portraits: the roster rows carry the Blizzard render avatar (Forever has
  // its own on render.worldofwarcraft.com/forever-us).
  const avatarOf = c => (roster.find(r => (r.display_name || r.name || '').toLowerCase() === (c.name || '').toLowerCase()) || {}).thumbnail || null;
  const [open, setOpen] = useState(null);
  const rows = chars.filter(c => c.progress && c.progress.level != null)
    .sort((a, b) => (b.progress.level + (b.progress.xpMax ? b.progress.xp / b.progress.xpMax : 0))
                  - (a.progress.level + (a.progress.xpMax ? a.progress.xp / a.progress.xpMax : 0)));
  if (!rows.length) return null;
  const deaths = chars.flatMap(c => (c.deaths || []).map(d => ({ ...d, who: c })))
    .sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 8);
  const ago = t => { const m = Math.floor((Date.now() / 1000 - t) / 60); return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`; };
  const mins = sec => sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.floor(sec % 3600 / 60)}m` : `${Math.floor(sec / 60)}m`;
  const badge = (txt, col) => html`<span style="font-family:var(--wow-mono);font-size:9px;letter-spacing:1px;padding:1px 5px;border:1px solid ${col};color:${col};border-radius:3px;margin-left:6px;">${txt}</span>`;
  return html`
    <div class="wow-card" style="margin:0 0 12px;">
      <div class="card-header"><div class="card-title"><div class="dot dot-gold"></div>Leveling</div></div>
      <div class="card-body" style="padding:6px 14px;">
        ${rows.map(c => {
          const p = c.progress, r = c.ruleset || {};
          const atCap = p.maxLevel && p.level >= p.maxLevel;
          const pct = !atCap && p.xpMax ? Math.min(100, Math.round(p.xp / p.xpMax * 100)) : 100;
          const restPct = !atCap && p.xpMax && p.rested ? Math.min(100 - pct, Math.round(p.rested / p.xpMax * 100)) : 0;
          const isOpen = open === c.char_key;
          return html`
            <div key=${c.char_key} style="padding:7px 0;border-bottom:1px solid var(--wow-border);cursor:pointer;" onClick=${() => setOpen(isOpen ? null : c.char_key)}>
              <div style="display:flex;align-items:center;gap:8px;">
                ${avatarOf(c) ? html`<img src=${avatarOf(c)} alt="" loading="lazy" style="width:28px;height:28px;border-radius:50%;border:1px solid ${classColor(c.class)};object-fit:cover;" />`
                  : classIcon(c.class) ? html`<img src=${classIcon(c.class)} alt="" style="width:28px;height:28px;border-radius:50%;" />` : ''}
                <b style="width:28px;font-family:var(--wow-display);color:var(--wow-gold);">${p.level}</b>
                <span style="color:${classColor(c.class)};font-weight:600;">${c.name}</span>
                ${r.hardcore && badge('HARDCORE', 'var(--wow-red)')}
                ${r.selfFound && badge('SELF-FOUND', 'var(--wow-accent)')}
                <span style="margin-left:auto;font-size:11px;color:var(--wow-muted);">${c.player_name}${c.zone?.zone ? ` · ${c.zone.zone}` : ''}</span>
              </div>
              <div style="height:6px;background:var(--wow-border);border-radius:3px;margin:5px 0 0 72px;overflow:hidden;display:flex;">
                <div style="width:${pct}%;background:var(--wow-gold);"></div>
                <div style="width:${restPct}%;background:var(--wow-accent);opacity:.55;" title="Rested XP"></div>
              </div>
              ${isOpen && html`
                <div style="margin:8px 0 2px 72px;font-size:11px;color:var(--wow-muted);line-height:1.6;" onClick=${e => e.stopPropagation()}>
                  ${!atCap && p.xpMax ? html`<div>XP ${p.xp.toLocaleString()} / ${p.xpMax.toLocaleString()} (${pct}%)${p.rested ? ` · rested ${p.rested.toLocaleString()}` : ''}</div>` : html`<div>Max level</div>`}
                  ${c.flavor === 'forever' && c.guide?.legs?.length > 0 && html`<${ForeverGuideRoute} c=${c} level=${p.level || c.level} />`}
                  ${(() => {
                    const lv = (c.levels || []).filter(l => l.t).slice(-6);
                    if (lv.length < 2) return '';
                    const steps = lv.slice(1).map((l, i) => {
                      const prev = lv[i];
                      const dt = (l.played && prev.played) ? l.played - prev.played : l.t - prev.t;
                      return `${l.level}: ${mins(dt)}`;
                    });
                    return html`<div>Time per level (played): ${steps.join(' · ')}</div>`;
                  })()}
                  ${c.flavor === 'forever' && !atCap && html`<${ForeverNextUp} c=${c} p=${p} onOpen=${onOpen} />`}
                  ${c.zone?.questsCompleted != null && html`<div>Quests completed: ${c.zone.questsCompleted.toLocaleString()}</div>`}
                  ${(c.buffs || []).length > 0 && html`<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">Buffs:
                    ${c.buffs.map(b => html`<span title=${b.name} style="display:inline-flex;align-items:center;gap:3px;">
                      ${blizzIcon(b.icon) ? html`<img src=${blizzIcon(b.icon)} alt="" style="width:16px;height:16px;border-radius:2px;" />` : ''}${b.name} (${mins(b.remaining)})</span>`)}</div>`}
                  ${c.talents?.source === 'traits' && c.talents.nodes?.length > 0 && html`<div>Talents${c.talents.configName ? ` (${c.talents.configName})` : ''}: ${c.talents.nodes.filter(n => n.name).map(n => n.maxRank > 1 ? `${n.name} ${n.rank}/${n.maxRank}` : n.name).join(', ')}</div>`}
                  ${c.talents?.source === 'tabs' && html`<div>Talents: ${c.talents.tabs.map(t => `${t.name} ${t.spent}`).join(' / ')}</div>`}
                  ${(c.skills || []).length > 0 && html`<div>Skills: ${c.skills.filter(k => k.max > 1 && k.group !== 'Languages' && !/^Language:/.test(k.name || '')).map(k => `${k.name} ${k.rank}/${k.max}`).join(', ')}</div>`}
                </div>`}
            </div>`;
        })}
        ${deaths.length > 0 && html`
          <div style="margin-top:10px;font-family:var(--wow-mono);font-size:10px;letter-spacing:1px;color:var(--wow-red);">RECENT DEATHS</div>
          ${deaths.map(d => html`
            <div style="font-size:11px;padding:3px 0;color:var(--wow-muted);">
              💀 <span style="color:${classColor(d.who.class)};">${d.who.name}</span> (${d.level})
              ${d.killer ? html` to <b style="color:var(--wow-text,inherit);">${d.killer}</b>${d.ability && d.ability !== 'Melee' ? ` (${d.ability})` : ''}` : ''}
              ${d.zone ? ` in ${d.subzone ? d.subzone + ', ' : ''}${d.zone}` : ''}${d.hardcore ? ' · HARDCORE' : ''}
              <span style="float:right;">${ago(d.t)}</span>
            </div>`)}
        `}
      </div>
    </div>`;
}

// ─── Gear upgrade hints (Forever) ───────────────────────────────────────────
// Slot names/numbers as the addon reports them (GetInventoryItemLink slots).
const GEAR_SLOTS = { 1: 'Head', 2: 'Neck', 3: 'Shoulder', 5: 'Chest', 6: 'Waist', 7: 'Legs', 8: 'Feet', 9: 'Wrist',
  10: 'Hands', 11: 'Ring 1', 12: 'Ring 2', 13: 'Trinket 1', 14: 'Trinket 2', 15: 'Back', 16: 'Main Hand', 17: 'Off Hand', 18: 'Ranged' };
// Blizzard inventory_type (API) and INVTYPE_* (addon) to the slots they fit.
const INV_SLOTS = {
  HEAD: [1], NECK: [2], SHOULDER: [3], CHEST: [5], ROBE: [5], WAIST: [6], LEGS: [7], FEET: [8], WRIST: [9],
  HAND: [10], HANDS: [10], FINGER: [11, 12], TRINKET: [13, 14], CLOAK: [15], BACK: [15],
  WEAPON: [16, 17], TWOHWEAPON: [16], '2HWEAPON': [16], WEAPONMAINHAND: [16], WEAPONOFFHAND: [17],
  SHIELD: [17], HOLDABLE: [17], RANGED: [18], RANGEDRIGHT: [18], THROWN: [18], RELIC: [18],
};
const invSlots = t => INV_SLOTS[String(t || '').replace(/^INVTYPE_/, '')] || [];
// Item subclass to the skill line that allows it (skills come from the addon).
const SUBCLASS_SKILL = {
  Cloth: 'Cloth', Leather: 'Leather', Mail: 'Mail', Plate: 'Plate Mail', Shields: 'Shield', Shield: 'Shield',
  Staff: 'Staves', Dagger: 'Daggers', Wand: 'Wands', Bow: 'Bows', Gun: 'Guns', Crossbow: 'Crossbows',
  Polearm: 'Polearms', 'Fist Weapon': 'Fist Weapons', Thrown: 'Thrown',
};
function canUseItem(it, skills, twoHand) {
  if (!skills || !skills.length) return true;
  const have = new Set(skills.map(k => k.name));
  const sc = it.subclass || '';
  if (it.slot === 'CLOAK' || it.slot === 'BACK') return true;
  if (['Miscellaneous', 'Junk'].includes(sc)) return true;
  let need = SUBCLASS_SKILL[sc];
  if (!need && /Sword|Mace|Axe/.test(sc)) {
    const base = sc.includes('Sword') ? 'Swords' : sc.includes('Mace') ? 'Maces' : 'Axes';
    need = `${twoHand ? 'Two' : 'One'}-Handed ${base}`;
  }
  return need ? have.has(need) : true;
}
const dungeonKey = n => String(n || '').toLowerCase().replace(/^the /, '').split(' - ')[0].replace(/[^a-z]/g, '');

function WowGearHints({ chars }) {
  const pool = chars.filter(c => (c.equipped || []).length);
  const [who, setWho] = useState(null);
  const [slotSel, setSlotSel] = useState('auto');
  const [loot, setLoot] = useState(null);
  const [other, setOther] = useState(null);
  useEffect(() => {
    req('/api/wow/forever/loot').then(r => r.ok ? r.json() : null).then(d => setLoot(d)).catch(() => setLoot(null));
  }, []);
  // Hooks must run on every render, so the character/slot are worked out
  // before the early return and guarded for an empty pool.
  const c = pool.find(x => x.char_key === who) || pool.find(x => x.mine) || pool[0] || {};
  const lvl = c.level || c.progress?.level || 1;
  const eq = Object.fromEntries((c.equipped || []).map(e => [e.slot, e]));
  const slots = Object.keys(GEAR_SLOTS).map(Number);
  const filledEarly = slots.filter(sl => eq[sl] && !isHeirloom(eq[sl]));
  const weakestEarly = (filledEarly.length ? filledEarly : slots).reduce((best, sl) =>
    best == null || (eq[sl]?.ilvl ?? 0) < (eq[best]?.ilvl ?? 0) ? sl : best, null);
  const slotEarly = slotSel === 'auto' ? weakestEarly : Number(slotSel);
  useEffect(() => {
    if (!pool.length || !slotEarly) return;
    setOther(null);
    req(`/api/wow/forever/items?slot=${slotEarly}&level=${lvl}`).then(r => r.ok ? r.json() : null)
      .then(d => setOther(d)).catch(() => setOther({ items: [] }));
  }, [slotEarly, lvl, pool.length]);
  if (!pool.length) return null;
  // Default: the equipped piece with the lowest item level (shirt/tabard are
  // not in GEAR_SLOTS). Empty slots are reachable through the slot picker.
  const filled = slots.filter(sl => eq[sl] && !isHeirloom(eq[sl]));
  const weakest = (filled.length ? filled : slots).reduce((best, sl) =>
    best == null || (eq[sl]?.ilvl ?? 0) < (eq[best]?.ilvl ?? 0) ? sl : best, null);
  const slot = slotSel === 'auto' ? weakest : Number(slotSel);
  const cur = eq[slot];
  const curIlvl = cur?.ilvl ?? 0;
  const reachable = new Set(FOREVER_DUNGEONS.filter(d => d.min <= lvl + 5).map(d => dungeonKey(d.name)));
  const drops = (loot?.items || []).filter(it => invSlots(it.slot).includes(slot)
      && (it.req_level ?? 0) <= lvl + 3 && (it.ilvl ?? 0) > curIlvl
      && reachable.has(dungeonKey(it.instance)) && canUseItem(it, c.skills, it.slot === 'TWOHWEAPON'))
    .sort((a, b) => Math.abs((a.req_level ?? 0) - lvl) - Math.abs((b.req_level ?? 0) - lvl) || (b.ilvl - a.ilvl))
    .slice(0, 6);
  const bag = (c.bagGear || []).filter(it => !isHeirloom(it) && invSlots(it.gear.equipLoc).includes(slot)
    && (it.gear.ilvl ?? 0) > curIlvl && (it.gear.reqLevel ?? 0) <= lvl);
  const qColor = q => ({ POOR: '#9d9d9d', COMMON: '#ffffff', UNCOMMON: '#1eff00', RARE: '#0070dd', EPIC: '#a335ee' }[q] || 'inherit');
  const sel = 'background:var(--wow-surface2);color:var(--wow-text);border:1px solid var(--wow-border2);border-radius:3px;font-size:11px;padding:2px 4px;';
  return html`
    <div class="wow-card" style="margin:0 0 12px;">
      <div class="card-header" style="gap:8px;flex-wrap:wrap;">
        <div class="card-title"><div class="dot dot-gold"></div>Gear Upgrades</div>
        <div style="margin-left:auto;display:flex;gap:6px;">
          ${pool.length > 1 && html`<select style=${sel} value=${c.char_key} onChange=${e => setWho(e.target.value)}>${pool.map(x => html`<option value=${x.char_key}>${x.name}</option>`)}</select>`}
          <select style=${sel} value=${slotSel} onChange=${e => setSlotSel(e.target.value)}>
            <option value="auto">Weakest slot (${GEAR_SLOTS[weakest]})</option>
            ${slots.map(sl => html`<option value=${sl}>${GEAR_SLOTS[sl]}${eq[sl] ? ` (ilvl ${eq[sl].ilvl ?? '?'})` : ' (empty)'}</option>`)}
          </select>
        </div>
      </div>
      <div class="card-body" style="padding:8px 14px;font-size:12px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
          ${cur?.icon ? html`<img src=${blizzIcon(cur.icon)} alt="" style="width:28px;height:28px;border-radius:3px;" />` : html`<div style="width:28px;height:28px;border:1px dashed var(--wow-border2);border-radius:3px;"></div>`}
          <div><b>${GEAR_SLOTS[slot]}</b>: ${cur ? html`${cur.name || 'item ' + cur.id} <span style="color:var(--wow-muted);">ilvl ${curIlvl}</span>` : html`<span style="color:var(--wow-red);">empty</span>`}</div>
        </div>
        ${bag.length > 0 && html`<div style="color:var(--wow-green);margin-bottom:6px;">In your bags: ${bag.map(b => `${b.name} (ilvl ${b.gear.ilvl})`).join(', ')}</div>`}
        ${!loot ? html`<div class="empty">Loading dungeon loot…</div>`
          : loot.building ? html`<div class="empty">Building the dungeon loot table from Blizzard's journal. Check back in a few minutes.</div>`
          : drops.length === 0 ? html`<div class="empty">No dungeon upgrades for this slot within reach of level ${lvl}.</div>`
          : drops.map(it => html`
            <div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--wow-border);">
              ${it.icon_url ? html`<img src=${it.icon_url} alt="" style="width:22px;height:22px;border-radius:2px;" />` : ''}
              <a href=${`https://www.wowhead.com/classic/item=${it.item_id}`} target="_blank" rel="noopener" style="color:${qColor(it.quality)};text-decoration:none;flex:1;">${it.name}</a>
              <span style="color:var(--wow-muted);font-size:11px;">${it.instance}${it.boss ? ` · ${it.boss}` : ''}</span>
              <span style="font-family:var(--wow-mono);font-size:11px;width:110px;text-align:right;">ilvl ${it.ilvl} · req ${it.req_level}</span>
            </div>`)}
        <div style="font-family:var(--wow-mono);font-size:10px;letter-spacing:1px;color:var(--wow-muted);margin:10px 0 4px;text-transform:uppercase;">Other Forever items for this slot (quests, world drops, crafted)</div>
        ${(() => {
          if (!other) return html`<div class="empty">Searching Forever's items…</div>`;
          const list = (other.items || []).filter(it => (it.ilvl ?? 0) > curIlvl && (it.req ?? 0) <= lvl + 2
            && canUseItem(it, c.skills, it.slot === 'TWOHWEAPON')).slice(0, 8);
          if (!list.length) return html`<div class="empty">Nothing better for this slot around level ${lvl}.</div>`;
          return list.map(it => html`
            <div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--wow-border);">
              ${it.icon_url ? html`<img src=${it.icon_url} alt="" style="width:22px;height:22px;border-radius:2px;" />` : ''}
              <a href=${`https://www.wowhead.com/classic/item=${it.id}`} target="_blank" rel="noopener" style="color:${qColor(it.quality)};text-decoration:none;flex:1;">${it.name}</a>
              <span style="color:var(--wow-muted);font-size:11px;">${it.subclass || ''}</span>
              <span style="font-family:var(--wow-mono);font-size:11px;width:110px;text-align:right;">ilvl ${it.ilvl} · req ${it.req}</span>
            </div>`);
        })()}
        <div style="margin-top:6px;font-size:10px;color:var(--wow-muted);">Dungeon drops: vanilla loot tables (AtlasLoot data, Blizzard item stats). Forever may have changed some drops. Other items: Forever's own item data, no drop source.</div>
      </div>
    </div>`;
}

// ─── Quest log ──────────────────────────────────────────────────────────────
// Difficulty colors follow the game: red 5+ levels above you, orange 3-4,
// yellow within 2, green down to greenRange below, grey past that (little XP).
// Highest quest level that is grey (trivial) at a player level. Forever has
// no GetQuestGreenRange, so this is the vanilla rule: nothing grey to 5,
// then level - 5 - floor(level/10) to 39, level - 1 - floor(level/5) to 59.
function questGreyAt(lvl, green) {
  if (green) return lvl - green - 1;
  if (lvl <= 5) return 0;
  if (lvl <= 39) return lvl - 5 - Math.floor(lvl / 10);
  if (lvl <= 59) return lvl - 1 - Math.floor(lvl / 5);
  return lvl - 9;
}
function questColor(qLvl, lvl, green) {
  const q = qLvl || lvl, d = q - lvl;
  if (d >= 5) return '#ff2020';
  if (d >= 3) return '#ff8040';
  if (d >= -2) return '#ffff00';
  if (q > questGreyAt(lvl, green)) return '#40c040';
  return '#808080';
}
function WowQuestLog({ chars }) {
  const pool = chars.filter(c => c.questLog?.quests?.length);
  const [who, setWho] = useState(null);
  const [open, setOpen] = useState(null);
  if (!pool.length) return null;
  const c = pool.find(x => x.char_key === who) || pool.find(x => x.mine) || pool[0];
  const ql = c.questLog, lvl = ql.level || c.level || 1, green = ql.greenRange || null;
  const quests = ql.quests;
  const ready = quests.filter(q => q.complete);
  const greyNow = questGreyAt(lvl, green), greyNext = questGreyAt(lvl + 1, green);
  const grey = quests.filter(q => (q.level || lvl) <= greyNow);
  // Not grey yet, but will be once the character dings.
  const greySoon = quests.filter(q => !q.complete && (q.level || lvl) > greyNow && (q.level || lvl) <= greyNext);
  const totalXp = quests.reduce((n, q) => n + (q.xp || 0), 0);
  const zones = {};
  for (const q of quests) (zones[q.zone || 'Other'] ||= []).push(q);
  const chip = (t, col) => html`<span style="font-family:var(--wow-mono);font-size:10px;padding:2px 6px;border:1px solid ${col};color:${col};border-radius:3px;">${t}</span>`;
  return html`
    <div class="wow-card" style="margin:12px 0;">
      <div class="card-header" style="gap:8px;flex-wrap:wrap;">
        <div class="card-title"><div class="dot dot-gold"></div>Quest Log · ${c.name} (${quests.length})</div>
        ${pool.length > 1 && html`<select style="margin-left:auto;background:var(--wow-surface2);color:var(--wow-text);border:1px solid var(--wow-border2);border-radius:3px;font-size:11px;" value=${c.char_key} onChange=${e => setWho(e.target.value)}>${pool.map(x => html`<option value=${x.char_key}>${x.name}</option>`)}</select>`}
      </div>
      <div class="card-body" style="padding:8px 14px;font-size:12px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          ${ready.length > 0 && chip(`${ready.length} ready to turn in`, 'var(--wow-green)')}
          ${greySoon.length > 0 && chip(`${greySoon.length} turn grey next level`, '#ff8040')}
          ${grey.length > 0 && chip(`${grey.length} grey`, '#808080')}
          ${totalXp > 0 && chip(`${totalXp.toLocaleString()} XP in log`, 'var(--wow-gold)')}
        </div>
        ${Object.entries(zones).map(([zone, qs]) => html`
          <div style="font-family:var(--wow-mono);font-size:10px;letter-spacing:1px;color:var(--wow-muted);margin:8px 0 2px;text-transform:uppercase;">${zone}</div>
          ${qs.sort((a, b) => (a.level || 0) - (b.level || 0)).map(q => {
            const isOpen = open === q.id;
            const col = questColor(q.level, lvl, green);
            return html`
              <div style="padding:3px 0;cursor:pointer;" onClick=${() => setOpen(isOpen ? null : q.id)}>
                <span style="font-family:var(--wow-mono);color:${col};">[${q.level || '?'}${q.group ? '+' : ''}]</span>
                <span style="color:${col};"> ${q.title}</span>
                ${q.complete ? html` <span style="color:var(--wow-green);font-size:10px;">COMPLETE</span>` : ''}
                ${q.failed ? html` <span style="color:var(--wow-red);font-size:10px;">FAILED</span>` : ''}
                ${q.group ? html` <span style="color:var(--wow-muted);font-size:10px;">group ${q.group}</span>` : ''}
                ${q.xp ? html` <span style="color:var(--wow-muted);font-size:10px;float:right;">${q.xp.toLocaleString()} XP</span>` : ''}
                ${isOpen && (q.objectives || []).map(o => html`<div style="margin-left:34px;font-size:11px;color:${o.done ? 'var(--wow-green)' : 'var(--wow-muted)'};">${o.done ? '✓' : '•'} ${o.text}</div>`)}
              </div>`;
          })}
        `)}
      </div>
    </div>`;
}

// Hub order (2026-11-28, Nate): character rows first, then Gear Upgrades
// beside Leveling (two columns on wide screens), Quest Log full width last.
// Hub helpers (2026-12-03). Durability per slot from the addon's equipped list
// (Forever also sends c.durability.worstPct; retail only has per-item dur).
const HUB_SLOT = { 1: 'Head', 2: 'Neck', 3: 'Shoulder', 4: 'Shirt', 5: 'Chest', 6: 'Waist', 7: 'Legs', 8: 'Feet', 9: 'Wrist', 10: 'Hands', 11: 'Ring 1', 12: 'Ring 2', 13: 'Trinket 1', 14: 'Trinket 2', 15: 'Back', 16: 'Main Hand', 17: 'Off Hand', 18: 'Ranged' };
function hubDurability(c) {
  const items = (c.equipped || []).filter(e => e.durMax > 0).map(e => ({ slot: HUB_SLOT[e.slot] || `Slot ${e.slot}`, pct: Math.round(e.dur / e.durMax * 100) })).sort((a, b) => a.pct - b.pct);
  const worstPct = c.durability?.worstPct ?? (items.length ? items[0].pct : null);
  return { worstPct, low: items.filter(x => x.pct <= 50) };
}
// Bag items with a higher item level than what is in the slot they go to. Armor
// must be a type the class can wear at its level (vanilla rules on Forever: mail
// and plate open at 40), and a weapon is only compared with one of its own type.
const HUB_EQUIP = { INVTYPE_HEAD: [1], INVTYPE_NECK: [2], INVTYPE_SHOULDER: [3], INVTYPE_CHEST: [5], INVTYPE_ROBE: [5], INVTYPE_WAIST: [6], INVTYPE_LEGS: [7], INVTYPE_FEET: [8], INVTYPE_WRIST: [9], INVTYPE_HAND: [10], INVTYPE_FINGER: [11, 12], INVTYPE_TRINKET: [13, 14], INVTYPE_CLOAK: [15],
  INVTYPE_WEAPON: [16, 17], INVTYPE_2HWEAPON: [16], INVTYPE_WEAPONMAINHAND: [16], INVTYPE_WEAPONOFFHAND: [17], INVTYPE_SHIELD: [17], INVTYPE_HOLDABLE: [17], INVTYPE_RANGED: [18], INVTYPE_RANGEDRIGHT: [18], INVTYPE_THROWN: [18] };
// Heirlooms scale with level, so their recorded item level (often 1) says nothing.
const isHeirloom = it => it && (it.quality === 7 || it.quality === 'HEIRLOOM' || /heirloom/i.test(it.name || '') || (it.ilvl ?? it.gear?.ilvl) === 1 && !(it.reqLevel ?? it.gear?.reqLevel));
const HUB_ARMOR = { Cloth: 1, Leather: 2, Mail: 3, Plate: 4 };
const HUB_WEAPON_LOCS = new Set(['INVTYPE_WEAPON', 'INVTYPE_2HWEAPON', 'INVTYPE_WEAPONMAINHAND', 'INVTYPE_WEAPONOFFHAND', 'INVTYPE_RANGED', 'INVTYPE_RANGEDRIGHT', 'INVTYPE_THROWN']);
function hubArmorMax(c) {
  const k = String(c.class || '').toUpperCase().replace(/\s/g, ''), lvl = c.level || 0, vanilla = c.flavor === 'forever';
  if (['MAGE', 'PRIEST', 'WARLOCK'].includes(k)) return 1;
  if (['ROGUE', 'DRUID', 'MONK', 'DEMONHUNTER'].includes(k)) return 2;
  if (['HUNTER', 'SHAMAN', 'EVOKER'].includes(k)) return vanilla && lvl < 40 ? 2 : 3;
  if (['WARRIOR', 'PALADIN', 'DEATHKNIGHT'].includes(k)) return vanilla && lvl < 40 ? 3 : 4;
  return 4;
}
function hubBagUpgrades(c) {
  const eq = {}; for (const e of (c.equipped || [])) if (e.slot != null) eq[e.slot] = e;
  const out = [];
  for (const it of (c.bagGear || [])) {
    const g = it.gear || {}, slots = HUB_EQUIP[g.equipLoc];
    if (!slots || !g.ilvl || (g.reqLevel || 0) > (c.level || 0) || isHeirloom(it)) continue;
    if (HUB_ARMOR[g.subType] && g.equipLoc !== 'INVTYPE_CLOAK' && HUB_ARMOR[g.subType] > hubArmorMax(c)) continue;
    const weapon = HUB_WEAPON_LOCS.has(g.equipLoc);
    let best = null;
    for (const s of slots) {
      const cur = eq[s];
      if (isHeirloom(cur)) continue;
      if (weapon && cur && cur.subType !== g.subType) continue;
      if (weapon && !cur) continue;
      const v = cur?.ilvl || 0;
      if (!best || v < best.cur) best = { slot: s, cur: v };
    }
    if (best && g.ilvl > best.cur) out.push({ item: it, ilvl: g.ilvl, slot: HUB_SLOT[best.slot], cur: best.cur });
  }
  return out.sort((a, b) => (b.ilvl - b.cur) - (a.ilvl - a.cur));
}
// Professions ready for the next rank (same rule as Group's coverage table).
function hubTrainable(c) {
  if (c.flavor !== 'forever') return [];
  return (c.skills || []).filter(k => k.group === 'Professions' || k.group === 'Secondary Skills').map(k => {
    const r = FSK_RANKS.find(y => y.cap >= (k.max || 0)) || FSK_RANKS[3];
    return r.next && ((k.rank || 0) >= (k.max || 0) || ((k.rank || 0) >= r.skill && (c.level || 0) >= r.lvl)) ? { name: k.name, next: r.next } : null;
  }).filter(Boolean);
}

function WowHub({ addon, addonErr, onReload, charCacheRef, onOpen, roster = [] }) {
  // { key, pane, src, q }: which character detail is open, and on what.
  const [detail, setDetail] = useState(null);
  const [frames, setFrames] = useState({});
  const [findQ, setFindQ] = useState('');
  if (addonErr) {
    return html`<div class="wow-card" style="margin:12px;">
      <div style="font-family:var(--wow-display);font-size:13px;color:var(--wow-red);margin-bottom:6px;">Addon data unavailable</div>
      <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">${addonErr}</div>
    </div>`;
  }
  if (!addon) {
    return html`<div style="padding:20px;color:var(--wow-muted);font-family:var(--wow-mono);font-size:12px;">Loading…</div>`;
  }

  const mine = (addon.characters || []).filter(c => c.mine);
  if (mine.length === 0) {
    return html`<div class="wow-card" style="margin:12px;">
      <div style="font-family:var(--wow-display);font-size:13px;color:var(--wow-gold);margin-bottom:8px;">Nothing synced yet</div>
      <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);line-height:1.7;">
        Install the GamezNET addon from the desktop app, then log into WoW and type
        <span style="color:var(--wow-accent);">/reload</span>.
      </div>
    </div>`;
  }

  const open = (c, pane = 'overview', src, q) => setDetail({ key: c.char_key, pane, src, q });
  const selected = detail ? mine.find(c => c.char_key === detail.key) : null;
  if (selected) {
    // The API cache is keyed region-realm-name with a url-encoded lowercase name.
    const ck = `${selected.region || 'us'}-${selected.realm}-${encodeURIComponent((selected.name || '').toLowerCase())}`.toLowerCase();
    const cache = charCacheRef?.current || {};
    const rio = cache[ck] || Object.values(cache).find(v =>
      (v?._bnet?.profile?.name || '').toLowerCase() === (selected.name || '').toLowerCase());
    return html`<${WowCharDetail} character=${selected} rio=${rio} onBack=${() => setDetail(null)} onOpen=${onOpen}
      initialPane=${detail.pane} initialSrc=${detail.src} initialSearch=${detail.q} />`;
  }

  const totalGold = mine.reduce((n, c) => n + (c.gold || 0), 0);
  const totalPlayed = mine.reduce((n, c) => n + (c.played || 0), 0);
  const keys = mine.filter(c => c.keystone?.level);
  const lockouts = mine.filter(c => (c.lockouts || []).length);

  // Things that want attention: low durability, near-full bags, ready vault slots.
  const alerts = [];
  for (const c of mine) {
    const d = hubDurability(c);
    if (d.worstPct != null && d.worstPct <= 25) {
      const low = d.low.slice(0, 3).map(x => `${x.slot} ${x.pct}%`).join(', ');
      alerts.push({ kind: 'dur', char: c, pane: 'gear', text: `${c.name} needs a repair${low ? `: ${low}` : ` (${d.worstPct}%)`}` });
    }
    if (c.bagFree != null && c.bagSlots && c.bagFree <= 4) {
      alerts.push({ kind: 'bag', char: c, pane: 'inventory', src: 'bags', text: `${c.name} bags nearly full (${c.bagFree} free)` });
    }
    for (const u of hubBagUpgrades(c)) {
      alerts.push({ kind: 'up', char: c, pane: 'inventory', src: 'bags', q: u.item.name, text: `${c.name}: ${u.item.name} (ilvl ${u.ilvl}) beats ${u.slot}${u.cur ? ` (ilvl ${u.cur})` : ' (empty)'}` });
    }
    for (const t of hubTrainable(c)) {
      alerts.push({ kind: 'train', char: c, pane: 'overview', text: `${c.name} can train ${t.next} ${t.name}` });
    }
    const ready = (c.vault || []).filter(v => v.progress >= v.threshold).length;
    if (ready > 0) {
      alerts.push({ kind: 'vault', char: c, text: `${c.name} has ${ready} vault reward${ready > 1 ? 's' : ''} ready` });
    }
    for (const cd of (c.cooldowns || [])) {
      if (cd.remaining != null && cd.remaining <= 0) {
        alerts.push({ kind: 'cd', char: c, text: `${c.name}: ${cd.name || 'cooldown'} ready` });
      }
    }
  }

  // Restyled after the Group page (2026-12-03): character cards with the
  // Blizzard render behind them, then two columns of cards.
  const flavorOf = c => c.flavor || 'retail';
  const forever = mine.some(c => flavorOf(c) === 'forever');
  // Forever money is often under 1 gold, so it shows g/s/c from copper.
  const moneyOf = c => forever && c.money != null ? gpMoney(c.money) : goldStr(c.gold);
  const totalCopper = mine.reduce((n, c) => n + (c.money || 0), 0);
  const cards = mine.map(c => {
    const col = classColor(c.class);
    const d = hubDurability(c);
    const ups = hubBagUpgrades(c);
    const train = hubTrainable(c);
    const rate = gpXpRate(c);
    const freePct = (c.bagFree != null && c.bagSlots) ? Math.round(c.bagFree / c.bagSlots * 100) : null;
    const vaultReady = (c.vault || []).filter(v => v.progress >= v.threshold).length;
    const locked = (c.lockouts || []).length;
    const rc = roster.find(x => (x.flavor || 'retail') === flavorOf(c) && (x.display_name || x.name || '').toLowerCase() === (c.name || '').toLowerCase());
    const icon = classIcon(c.class);
    const pic = rc?.thumbnail || icon;
    const body = rc?.thumbnail && /-avatar\.jpg$/.test(rc.thumbnail) ? rc.thumbnail.replace(/-avatar\.jpg$/, '-main-raw.png') : null;
    if (body && !(body in frames)) gpFrame(body).then(f => setFrames(m => ({ ...m, [body]: f })));
    const fr = body ? frames[body] : null;
    const p = c.progress || {};
    const atCap = !p.xpMax || (p.maxLevel && p.level >= p.maxLevel);
    const pct = atCap ? 0 : Math.min(100, p.xp / p.xpMax * 100);
    const rest = atCap || !p.rested ? pct : Math.min(100, (p.xp + p.rested) / p.xpMax * 100);
    const eta = rate && !atCap ? (p.xpMax - p.xp) / rate * 60 : null;
    const where = [c.zone?.zone, rate ? `${Math.round(rate).toLocaleString()} XP/h` : null, eta ? `level in ${eta < 60 ? `${Math.round(eta)}m` : `${(eta / 60).toFixed(1)}h`}` : null].filter(Boolean).join(' · ');
    const go = (e, pane, src) => { e.stopPropagation(); open(c, pane, src); };
    return html`<div class="gp-pc hub-pc" style=${`--cc:${col};`} role="button" tabindex="0" title=${`Open ${c.name}`}
        onClick=${() => open(c)} onKeyDown=${e => { if (e.key === 'Enter' && e.target === e.currentTarget) open(c); }}>
      ${fr && html`<div class="gp-art" aria-hidden="true" style=${`--body:url('${body}');background-size:${fr.size}px auto;background-position:right ${fr.right}px top ${fr.top}px;`}></div>`}
      <div class="gp-av" style="border-color:${col};box-shadow:0 0 10px ${col}66;">
        ${pic ? html`<img src=${pic} alt="" onError=${e => { if (icon && e.target.src !== icon) e.target.src = icon; else e.target.style.visibility = 'hidden'; }} />` : ''}
        <b class="hub-lv">${c.level || '?'}</b>
      </div>
      <div class="hub-pc-main">
        <div class="gp-who" style="color:${col};">${wowFullName(c)}
          ${c.keystone?.level ? html`<span class="hub-tag key" title=${c.keystone.name || ''}>🗝 +${c.keystone.level}</span>` : ''}
          ${vaultReady ? html`<span class="hub-tag vault" title="Vault rewards ready">🎁 ${vaultReady}</span>` : ''}
          ${locked ? html`<span class="hub-tag lock" title="Lockouts">🔒 ${locked}</span>` : ''}
          ${ups.length ? html`<span class="hub-tag up" title=${ups.map(u => `${u.item.name} beats ${u.slot}`).join('\n')}>⬆ ${ups.length}</span>` : ''}
          ${train.length ? html`<span class="hub-tag train" title=${train.map(t => `Train ${t.next} ${t.name}`).join('\n')}>📘 ${train.length}</span>` : ''}
        </div>
        <div class="gp-meta">${wowClassLine(c)}${wowRealmLabel(c) ? ` · ${wowRealmLabel(c)}` : ''} · ${playedStr(c.played)} played</div>
        ${where && html`<div class="gp-meta hub-where">${where}</div>`}
        <div class="hub-pc-stats">
          <span class="hub-stat"><i>ilvl</i><b style="color:${ilvlColor(c.ilvl)};">${c.ilvl ? Math.round(c.ilvl) : '—'}</b></span>
          ${(c.money != null || c.gold != null) && html`<span class="hub-stat"><i>gold</i><b class="gold">${moneyOf(c)}</b></span>`}
          ${d.worstPct != null ? html`<span class="hub-stat" title=${d.low.length ? `Needs repair: ${d.low.map(x => `${x.slot} ${x.pct}%`).join(', ')}` : `Worst item at ${d.worstPct}%`}><i>dur</i><b style="color:${durColor(d.worstPct)};">${d.worstPct}%</b></span>` : ''}
          ${freePct != null ? html`<span class="hub-stat"><i>bags</i><b style="color:${bagColor(freePct)};">${c.bagFree} free</b></span>` : ''}
        </div>
        <div class="hub-go">
          <button type="button" onClick=${e => go(e, 'gear')}>Gear</button>
          <button type="button" onClick=${e => go(e, 'inventory', 'bags')}>Bags</button>
          <button type="button" onClick=${e => go(e, 'inventory', 'bank')}>Bank</button>
        </div>
        ${!atCap && html`<div class="hub-xp" title=${`${Math.round(pct)}% to level ${(c.level || 0) + 1}${p.rested ? `, ${p.rested.toLocaleString()} rested` : ''}`}><i class="rest" style="width:${rest}%"></i><i style="width:${pct}%"></i></div>`}
      </div>
    </div>`;
  });

  const summary = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-gold"></div> Your characters</div>
      <span class="group-reload" style="margin-left:auto;cursor:pointer;" onClick=${onReload} title="Reload addon data">⟳</span></div>
    <div class="card-body">
      <div class="gp-big">${forever && totalCopper ? gpMoneyFull(totalCopper) : goldStr(totalGold)}</div>
      <div class="gp-sub" style="margin:6px 0 8px;">Gold across ${mine.length} character${mine.length > 1 ? 's' : ''} synced.</div>
      <div class="gp-kv"><span>Time played</span><span>${playedStr(totalPlayed)}</span></div>
      <div class="gp-kv"><span>Keystones held</span><span>${keys.length}</span></div>
      <div class="gp-kv"><span>Characters with lockouts</span><span>${lockouts.length}</span></div>
    </div></div>`;

  const attention = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot" style=${alerts.length ? 'background:var(--wow-red);' : ''}></div> Needs attention</div>
      ${alerts.length > 0 ? html`<span class="hub-pill warn">${alerts.length}</span>` : html`<span class="hub-pill ok">all clear</span>`}</div>
    <div class="card-body">${alerts.length ? alerts.map(a => html`
      <div class="hub-alert" style="--cc:${classColor(a.char.class)};" role="button" tabindex="0" onClick=${() => open(a.char, a.pane, a.src, a.q)} onKeyDown=${e => { if (e.key === 'Enter') open(a.char, a.pane, a.src, a.q); }}>
        <span class="hub-alert-icon">${{ dur: '🔧', bag: '🎒', vault: '🎁', up: '⬆️', train: '📘' }[a.kind] || '⏳'}</span>
        <span class="hub-alert-text">${a.text}</span><span class="hub-chev">›</span>
      </div>`) : html`<div class="empty">Gear, bags${forever ? '' : ', vaults'} and cooldowns all look fine.</div>`}</div></div>`;

  const SRC = { bags: 'bags', bank: 'bank', reagentBank: 'reagent bank', accountBank: 'warband bank' };
  const fq = findQ.trim().toLowerCase();
  const found = {};
  if (fq.length >= 2) {
    const warbandFrom = mine.filter(c => (c.accountBank || []).length).sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0))[0];
    for (const c of mine) for (const src of Object.keys(SRC)) for (const it of (src === 'accountBank' && c !== warbandFrom ? [] : (c[src] || []))) {
      if (!(it.name || '').toLowerCase().includes(fq)) continue;
      const e = found[it.id] ||= { it, total: 0, at: [] };
      e.total += it.count || 1;
      const prev = e.at.find(a => a.c === c && a.src === src);
      if (prev) prev.n += it.count || 1; else e.at.push({ c, src, n: it.count || 1 });
    }
  }
  const foundList = Object.values(found).sort((a, b) => b.total - a.total).slice(0, 15);
  const finder = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Find item</div><span class="gp-sub">bags and banks of your characters</span></div>
    <div class="card-body">
      <input class="gp-search" type="search" placeholder="Search your bags and banks…" value=${findQ} onInput=${e => setFindQ(e.target.value)} aria-label="Find an item" />
      ${fq.length >= 2 && (foundList.length ? foundList.map(f => html`<div class="gp-ri">
        ${f.it.icon ? html`<img src=${blizzIcon(f.it.icon, 'small')} alt="" class="gp-ico lg" onError=${e => { e.target.style.visibility = 'hidden'; }} />` : html`<span class="gp-ico lg gp-ico-ph"></span>`}
        <div style="flex:1;min-width:0;">
          <div style="color:${qColor(f.it.quality)};" data-wowhead=${`item=${f.it.id}${forever ? '&domain=forever' : ''}`}>${f.it.name || `Item ${f.it.id}`}</div>
          <div class="gp-hold">${f.at.map((a, i) => html`${i ? ' · ' : ''}<span class="gp-link" role="link" tabindex="0" style="color:${classColor(a.c.class)};"
            onClick=${() => open(a.c, 'inventory', a.src, f.it.name)} onKeyDown=${e => { if (e.key === 'Enter') open(a.c, 'inventory', a.src, f.it.name); }}>${a.src === 'accountBank' ? 'Warband bank' : a.c.name}</span>${a.src === 'accountBank' ? '' : ` ${SRC[a.src]}`} ×${a.n}`)}</div>
        </div>
        <div class="gp-q">${f.total.toLocaleString()}</div>
      </div>`) : html`<div class="empty">None of your characters has anything matching "${findQ.trim()}".</div>`)}
    </div></div>`;
  const leveling = html`<${WowLeveling} chars=${mine} roster=${roster} onOpen=${onOpen} />`;
  // Retail at max level has no leveling or quest log: keep the two cards side by side.
  if (!forever && !mine.some(c => c.progress?.level != null || c.questLog?.quests?.length)) {
    return html`<div class="gp hub">
      <div class="gp-presence">${cards}</div>
      <div class="gp-cols hub-even">${summary}${attention}${finder}</div>
    </div>`;
  }
  return html`
    <div class="gp hub">
      <div class="gp-presence">${cards}</div>
      <div class="gp-cols">
        <div class="gp-stack">
          ${forever ? html`<${WowGearHints} chars=${mine.filter(c => flavorOf(c) === 'forever')} />` : leveling}
          <${WowQuestLog} chars=${mine} />
        </div>
        <div class="gp-stack">${finder}${summary}${attention}${forever && leveling}</div>
      </div>
    </div>
  `;
}

// Shared "no addon data" / error states for the Group/Keys/Pulls tabs. Pulls
// comes from the live combat log tail rather than addon SavedVariables, so it
// renders its own independent empty state instead of reusing this one.
function wowAddonEmptyState(addon, addonErr) {
  if (addonErr) {
    return html`<div class="wow-card" style="margin:12px;">
      <div style="font-family:var(--wow-display);font-size:13px;color:var(--wow-red);margin-bottom:6px;">Addon data unavailable</div>
      <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">${addonErr}</div>
    </div>`;
  }
  if (!addon) {
    return html`<div style="padding:20px;color:var(--wow-muted);font-family:var(--wow-mono);font-size:12px;">Loading addon data…</div>`;
  }
  if ((addon.characters || []).length === 0) {
    return html`<div class="wow-card" style="margin:12px;">
      <div style="font-family:var(--wow-display);font-size:13px;color:var(--wow-gold);margin-bottom:8px;">No addon data yet</div>
      <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);line-height:1.7;">
        Install the GamezNET addon from the desktop app, then log into WoW and type <span style="color:var(--wow-accent);">/reload</span>.<br/>
        WoW only writes addon data on logout or reload, so nothing appears until then.
      </div>
    </div>`;
  }
  return null;
}

// Group page (2026-12-01): what the addon knows about the whole group. Top: who's
// on (GamezNET presence + last addon sync + zone). Left: things to do together
// (party finder and leveling race in Forever, profession coverage, "who has it?"
// search that opens on the most valuable holdings). Right: the group's ledger
// (gold, deaths, most held items, housing on retail, addon sync health).
const GP_CLASS = { WARRIOR: '#C69B6D', PALADIN: '#F48CBA', HUNTER: '#AAD372', ROGUE: '#FFF468', PRIEST: '#FFFFFF', SHAMAN: '#0070DD', MAGE: '#3FC7EB', WARLOCK: '#8788EE', DRUID: '#FF7C0A', DEATHKNIGHT: '#C41E3A', MONK: '#00FF98', DEMONHUNTER: '#A330C9', EVOKER: '#33937F' };
const gpColor = c => GP_CLASS[String(c?.class || '').toUpperCase().replace(/\s/g, '')] || classColor(c?.class) || 'var(--wow-text)';
const gpAgo = t => { if (!t) return 'never'; const m = Math.round((Date.now() / 1000 - t) / 60); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const gpSide = c => /^h/i.test(c?.faction || '') ? 'H' : /^a/i.test(c?.faction || '') ? 'A' : null;
// Copper -> "12g 34s" / "45s 6c" / "7c" (item values are often under 1 gold in Forever).
const gpMoney = c => { c = Math.round(c || 0); const g = Math.floor(c / 10000), sv = Math.floor(c / 100) % 100, cp = c % 100; return g ? `${g.toLocaleString()}g${sv ? ` ${sv}s` : ''}` : sv ? `${sv}s${cp ? ` ${cp}c` : ''}` : `${cp}c`; };
// Always g/s/c, e.g. "2g 47s 13c" (gpMoney drops copper once there is gold).
const gpMoneyFull = c => { c = Math.round(c || 0); const g = Math.floor(c / 10000), sv = Math.floor(c / 100) % 100, cp = c % 100; return [g ? `${g.toLocaleString()}g` : '', (g || sv) ? `${sv}s` : '', `${cp}c`].filter(Boolean).join(' '); };
const gpQuality = ['#9d9d9d', '#ffffff', '#1eff00', '#0070dd', '#a335ee', '#ff8000', '#e6cc80', '#00ccff'];
// XP/hour from the addon's xpLog (same rules as the Hub: gaps over 20 min are time offline).
function gpXpRate(c) {
  const log = (c.xpLog || []).filter(x => x && x.t);
  let gained = 0, secs = 0;
  const cutoff = (log.length ? log[log.length - 1].t : 0) - 3 * 3600;
  for (let i = 1; i < log.length; i++) {
    const a = log[i - 1], b = log[i];
    if (b.t < cutoff) continue;
    const dt = b.t - a.t; if (dt <= 0 || dt > 1200) continue;
    const dx = b.level === a.level ? b.xp - a.xp : b.level === a.level + 1 ? (a.xpMax - a.xp) + b.xp : 0;
    if (dx > 0) { gained += dx; secs += dt; }
  }
  return gained > 0 && secs >= 300 ? gained / secs * 3600 : null;
}

// Frame a Blizzard character render (transparent 1600x1200, feet on a fixed
// ground line) on its shoulders: read the alpha channel at 1/8 size, take the body's
// centre and torso width from the middle rows, find the shoulder line (first row
// that is still torso-wide, walking up from the chest to the neck, so ears, horns,
// hats and held weapons above the neck don't count), then scale so every torso has the
// same width and the shoulders land at the same height. Renders allow CORS.
// Cached per URL (memory + localStorage). 2026-12-01.
const gpFrameCache = new Map();
const GP_CARD = { shoulderY: 50, torso: 58, fromRight: 58 };
function gpFrame(url) {
  if (gpFrameCache.has(url)) return gpFrameCache.get(url);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('gp-frame:' + url) || 'null'); } catch {}
  if (saved) { const p = Promise.resolve(saved); gpFrameCache.set(url, p); return p; }
  const p = new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const W = 200, H = 150, cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, W, H);
        const a = g.getImageData(0, 0, W, H).data, on = (x, y) => a[(y * W + x) * 4 + 3] > 40;
        let top = -1, bot = -1;
        for (let y = 0; y < H && top < 0; y++) for (let x = 0; x < W; x++) if (on(x, y)) { top = y; break; }
        for (let y = H - 1; y >= 0 && bot < 0; y--) for (let x = 0; x < W; x++) if (on(x, y)) { bot = y; break; }
        if (top < 0 || bot - top < 10) return resolve(null);
        const hgt = bot - top;
        const xs = [];
        for (let y = top + Math.round(hgt * .35); y <= top + Math.round(hgt * .6); y++) for (let x = 0; x < W; x++) if (on(x, y)) xs.push(x);
        xs.sort((p, q) => p - q);
        const cx = xs.length ? xs[xs.length >> 1] : W / 2;
        const run = y => { if (!on(Math.round(cx), y)) return 0; let l = Math.round(cx), r = l; while (l > 0 && on(l - 1, y)) l--; while (r < W - 1 && on(r + 1, y)) r++; return Math.min(r - l + 1, hgt * .5); };
        const torsoRows = []; for (let y = top + Math.round(hgt * .3); y <= top + Math.round(hgt * .45); y++) torsoRows.push(run(y));
        torsoRows.sort((p, q) => p - q);
        const torso = torsoRows[torsoRows.length >> 1] || hgt * .2;
        // Walk up from the chest while the silhouette stays torso-wide; the row where
        // it narrows is the neck, so wide ears/hair/horns above it never count.
        let sh = top + Math.round(hgt * .35);
        while (sh > top && run(sh - 1) >= torso * .7) sh--;
        const k = GP_CARD.torso / torso;   // css px per sample px
        const f = { size: Math.round(W * k), top: Math.round(GP_CARD.shoulderY - sh * k), right: Math.round(cx * k + GP_CARD.fromRight - W * k) };
        try { localStorage.setItem('gp-frame:' + url, JSON.stringify(f)); } catch {}
        resolve(f);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
  gpFrameCache.set(url, p);
  return p;
}

function WowGroup({ addon, addonErr, onReload, game = 'retail', roster = [], charCacheRef, onOpenChar }) {
  // Character names open that character under Characters (2026-12-01).
  const nameLink = (c, label) => html`<span class="gp-link" role="link" tabindex="0" title=${`Open ${c.name}`} onClick=${() => onOpenChar && onOpenChar(c)} onKeyDown=${e => { if (e.key === 'Enter') onOpenChar && onOpenChar(c); }}>${label ?? c.name}</span>`;
  const empty = wowAddonEmptyState(addon, addonErr);
  const [online, setOnline] = useState([]);
  const [done, setDone] = useState({});
  const [dungeons, setDungeons] = useState(foreverDungeonData);
  const [q, setQ] = useState('');
  const [frames, setFrames] = useState({});
  const forever = game === 'forever';
  const chars = addon?.characters || [];
  useEffect(() => {
    let off = false;
    const load = () => req('/api/online').then(r => r.ok ? r.json() : []).then(j => { if (!off) setOnline(Array.isArray(j) ? j : []); }).catch(() => {});
    load(); const iv = setInterval(load, 30000);
    return () => { off = true; clearInterval(iv); };
  }, []);
  useEffect(() => {
    if (!forever) return;
    if (!dungeons) loadForeverDungeons().then(setDungeons);
    let off = false;
    for (const c of chars.filter(x => !x.neverSynced)) {
      req(`/api/wow/forever/quests-done?region=${String(c.region || 'us').toLowerCase()}&realm=${encodeURIComponent(c.realm)}&name=${encodeURIComponent(c.name)}`)
        .then(r => r.ok ? r.json() : null).then(j => { if (!off && j) setDone(d => ({ ...d, [c.char_key]: new Set(j.ids) })); }).catch(() => {});
    }
    return () => { off = true; };
  }, [forever, chars.map(c => c.char_key).join(',')]);
  if (empty) return empty;
  const agg = addon.aggregate || {};
  const synced = chars.filter(c => !c.neverSynced);
  const gameRe = forever ? /forever/i : /warcraft(?!.*forever)/i;
  const playing = new Set(online.filter(p => p.game && gameRe.test(p.game)).map(p => p.name));
  const players = [...new Set(chars.map(c => c.player_name))];

  // ── Who's on ──
  // Presence is per player, not per character: mark only that player's most recently
  // captured character as playing (the addon saves on logout/reload). 2026-12-01.
  const lastChar = {};
  for (const c of synced) if (!lastChar[c.player_name] || (c.captured_at || 0) > (lastChar[c.player_name].captured_at || 0)) lastChar[c.player_name] = c;
  const isLive = c => playing.has(c.player_name) && lastChar[c.player_name] === c;
  const presence = synced.slice().sort((a, b) => (isLive(b) - isLive(a)) || (b.updated_at || 0) - (a.updated_at || 0)).map(c => {
    const live = isLive(c);
    const z = c.zone?.zone ? `${c.zone.zone}${c.zone.subzone && c.zone.subzone !== c.zone.zone ? ` · ${c.zone.subzone}` : ''}` : null;
    // Circle = the player's GamezNET (Steam) avatar in a class-colour ring (the
    // character portrait when they have none, class icon as the last resort).
    // Card background = the character's own Blizzard render (main-raw, transparent
    // full body), cropped to head and shoulders over a class-colour glow. 2026-12-01.
    const rc = roster.find(x => (x.flavor || 'retail') === game && (x.display_name || x.name || '').toLowerCase() === (c.name || '').toLowerCase());
    const pl = online.find(x => x.name === c.player_name);
    const cls = String(c.class || '').toLowerCase().replace(/\s/g, '');
    const classIcon = `https://render.worldofwarcraft.com/us/icons/56/classicon_${cls || 'warrior'}.jpg`;
    const pic = pl?.steam_avatar || rc?.thumbnail || classIcon;
    const body = rc?.thumbnail && /-avatar\.jpg$/.test(rc.thumbnail) ? rc.thumbnail.replace(/-avatar\.jpg$/, '-main-raw.png') : null;
    if (body && !(body in frames)) gpFrame(body).then(f => setFrames(m => ({ ...m, [body]: f })));
    const fr = body ? frames[body] : null;
    return html`<div class="gp-pc" style=${`--cc:${gpColor(c)};${body ? `--body:url('${body}');` : ''}`}>
      ${fr && html`<div class="gp-art" aria-hidden="true" style=${`background-size:${fr.size}px auto;background-position:right ${fr.right}px top ${fr.top}px;`}></div>`}
      <div class="gp-av" style="border-color:${gpColor(c)};box-shadow:0 0 10px ${gpColor(c)}66;">
        <img src=${pic} alt="" title=${c.player_name} onError=${e => { if (e.target.src !== classIcon) e.target.src = rc?.thumbnail && e.target.src !== rc.thumbnail ? rc.thumbnail : classIcon; }} />
        <i class=${live ? 'live' : ''}></i>
      </div>
      <div style="min-width:0;">
        <div class="gp-who" style="color:${gpColor(c)};">${nameLink(c)}${gpSide(c) && html`<span class="gp-fac ${gpSide(c)}">${gpSide(c) === 'H' ? 'Horde' : 'Alliance'}</span>`}</div>
        <div class="gp-meta">${c.player_name} · lvl ${c.level ?? '?'} ${c.class || ''} · ${live ? html`<b style="color:var(--wow-green);">playing now</b>` : `synced ${gpAgo(c.updated_at)}`}${z ? ` · ${z}` : ''}</div>
      </div>
    </div>`;
  });

  // ── Party finder (Forever): dungeons fitting 2+ players on the same side ──
  let party = null;
  if (forever && dungeons) {
    const bySide = {};
    for (const c of synced) { const sd = gpSide(c); if (sd) (bySide[sd] ||= []).push(c); }
    const sides = Object.values(bySide).filter(l => new Set(l.map(c => c.player_name)).size >= 2);
    const matches = [];
    for (const list of sides) for (const d of dungeons.filter(d => !d.raid)) {
      const fit = list.filter(c => !(d.faction && d.faction !== gpSide(c)) && c.level >= d.min - 1 && c.level <= d.max);
      // One character per player: the one whose level fits best.
      const per = {}; for (const c of fit) if (!per[c.player_name] || c.level > per[c.player_name].level) per[c.player_name] = c;
      const team = Object.values(per);
      if (team.length < 2) continue;
      const needs = team.map(c => ({ c, q: d.quests.filter(x => !(x.faction && x.faction !== gpSide(c)) && x.req <= c.level && !done[c.char_key]?.has(x.id)) }));
      matches.push({ d, needs, score: needs.reduce((a, n) => a + n.q.length, 0) + team.length * 10 });
    }
    matches.sort((a, b) => b.score - a.score);
    const hordeP = new Set((bySide.H || []).map(c => c.player_name)), allyP = new Set((bySide.A || []).map(c => c.player_name));
    const split = !sides.length && hordeP.size && allyP.size;
    party = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-green"></div> Party finder</div><span class="gp-sub">dungeons that fit 2+ of you right now</span></div>
      <div class="card-body">
        ${split && html`<div class="gp-warn">${[...hordeP].join(', ')} ${hordeP.size > 1 ? 'are' : 'is'} <b>Horde</b> and ${[...allyP].join(', ')} ${allyP.size > 1 ? 'are' : 'is'} <b>Alliance</b>, so you can't group in Forever. A character on the other side would open this up.</div>`}
        ${matches.slice(0, 4).map(m => html`<div class="gp-pf">
          <div class="gp-pf-top"><b>${m.d.name}</b><span>levels ${m.d.min}–${m.d.max}${m.d.zone ? ` · ${m.d.zone}` : ''}</span></div>
          <div class="gp-chips">${m.needs.map(n => html`<span class="gp-chip"><span style="color:${gpColor(n.c)};">${nameLink(n.c, `${n.c.name} ${n.c.level}`)}</span> · ${n.q.length ? html`needs ${n.q.slice(0, 3).map((x, i) => html`${i ? ', ' : ''}<em>${x.name}</em>`)}${n.q.length > 3 ? ` +${n.q.length - 3}` : ''}` : 'quests done'}</span>`)}</div>
        </div>`)}
        ${!matches.length && !split && html`<div class="empty">No dungeon fits two players' levels on the same side right now.</div>`}
      </div></div>`;
  }

  // ── Leveling race (Forever) ──
  const race = forever ? html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-gold"></div> Leveling race</div><span class="gp-sub">purple = this level · blue = rested</span></div>
    <div class="card-body gp-race">${synced.slice().sort((a, b) => (b.level || 0) - (a.level || 0) || ((b.progress?.xp || 0) / (b.progress?.xpMax || 1)) - ((a.progress?.xp || 0) / (a.progress?.xpMax || 1))).map(c => {
      const p = c.progress || {}, pct = p.xpMax ? Math.min(100, p.xp / p.xpMax * 100) : 0, rest = p.xpMax && p.rested ? Math.min(100, (p.xp + p.rested) / p.xpMax * 100) : pct;
      const rate = gpXpRate(c), eta = rate && p.xpMax ? (p.xpMax - p.xp) / rate * 60 : null;
      const gz = guideLeg(c, c.level || 0);
      return html`<div class="gp-rr"><div class="gp-nm" style="color:${gpColor(c)};">${nameLink(c)}<small>${gz.cur ? `${guideZone(gz.cur.zone)}${gz.next ? ` · ${gz.cur.to - (c.level || 0)} to ${guideZone(gz.next.zone)}` : ''}` : `${c.player_name} · ${c.class || ''}`}</small></div>
        <div class="gp-bar"><i class="rest" style="width:${rest}%"></i><i style="width:${pct}%"></i><span>${c.level ?? '?'} · ${Math.round(pct)}%</span></div>
        <div class="gp-rate">${rate ? html`<b>${Math.round(rate).toLocaleString()}</b> XP/h · ding in ${eta < 60 ? `${Math.round(eta)}m` : `${(eta / 60).toFixed(1)}h`}` : p.rested && rest >= 99 ? 'fully rested' : `synced ${gpAgo(c.updated_at)}`}</div></div>`;
    })}</div></div>` : null;

  // ── Profession coverage ──
  const MAIN = ['Alchemy', 'Blacksmithing', 'Enchanting', 'Engineering', 'Herbalism', 'Inscription', 'Jewelcrafting', 'Leatherworking', 'Mining', 'Skinning', 'Tailoring'];
  const SEC = ['Cooking', 'First Aid', 'Fishing'];
  const profOf = c => { const m = {}; for (const k of (c.skills || [])) if (k.group === 'Professions' || k.group === 'Secondary Skills') m[k.name] = k; for (const k of (c.professions || [])) if (!m[k.name]) m[k.name] = { name: k.name, rank: k.rank ?? k.skillLevel, max: k.maxRank ?? k.maxSkillLevel }; return m; };
  const pm = synced.map(c => ({ c, m: profOf(c) }));
  const rowsP = [...MAIN, ...SEC].filter(n => forever ? n !== 'Inscription' && n !== 'Jewelcrafting' : true).filter(n => pm.some(x => x.m[n]) || SEC.includes(n));
  const nobody = MAIN.filter(n => forever ? n !== 'Inscription' && n !== 'Jewelcrafting' : true).filter(n => !pm.some(x => x.m[n]));
  const coverage = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-gold"></div> Profession coverage</div><span class="gp-sub">who can make or gather what</span></div>
    <div class="card-body" style="overflow-x:auto;"><table class="gp-mx"><thead><tr><th>Profession</th>${pm.map(x => html`<th style="color:${gpColor(x.c)};">${nameLink(x.c)}</th>`)}</tr></thead>
      <tbody>${rowsP.filter(n => pm.some(x => x.m[n])).map(n => html`<tr><td><img src=${fskIcon(n)} alt="" class="gp-ico" />${n}</td>${pm.map(x => {
        const k = x.m[n]; if (!k) return html`<td class="none">·</td>`;
        const r = FSK_RANKS.find(y => y.cap >= (k.max || 0)) || FSK_RANKS[3];
        const tr = forever && r.next && ((k.rank || 0) >= (k.max || 0) || ((k.rank || 0) >= r.skill && (x.c.level || 0) >= r.lvl));
        const best = Math.max(...pm.map(y => y.m[n]?.rank || 0)) === k.rank;
        return html`<td class="v ${tr ? 'train' : best ? 'hi' : ''}" title=${tr ? `Can train ${r.next}` : `${k.rank}/${k.max}`}>${k.rank ?? '?'}</td>`;
      })}</tr>`)}
      ${nobody.length > 0 && html`<tr class="gap"><td>Nobody has</td><td colspan=${pm.length}>${nobody.join(' · ')}</td></tr>`}</tbody></table>
      ${forever && html`<div class="gp-sub" style="margin:6px 0 0;">Gold-tinted = ready to train the next rank.</div>`}</div></div>`;

  // ── Who has it? (opens on the most valuable holdings) ──
  const items = agg.items || [];
  const term = q.trim().toLowerCase();
  const shown = term ? items.filter(it => (it.name || '').toLowerCase().includes(term)).slice(0, 25) : items.filter(it => it.value > 0).slice(0, 12);
  const iconOf = id => foreverProfData?.items?.[id]?.icon;
  const whoHas = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-gold"></div> Who has it?</div><span class="gp-sub">bags + banks · private bags show as "group member"</span></div>
    <div class="card-body">
      <input class="gp-search" type="search" placeholder="Search everyone's items…" value=${q} onInput=${e => setQ(e.target.value)} aria-label="Search items" />
      <div class="gp-sub" style="margin:8px 0 4px;">${term ? `${shown.length} match${shown.length === 1 ? '' : 'es'}` : 'Most valuable holdings'}</div>
      ${shown.map(it => html`<div class="gp-ri">
        ${it.icon || iconOf(it.id) ? html`<img src=${it.icon || `https://render.worldofwarcraft.com/us/icons/56/${iconOf(it.id)}.jpg`} alt="" class="gp-ico lg" />` : html`<span class="gp-ico lg gp-ico-ph"></span>`}
        <div style="flex:1;min-width:0;">
          <div style="color:${gpQuality[it.quality] || 'var(--wow-text)'};" data-wowhead=${`item=${it.id}${forever ? '&domain=forever' : ''}`}>${it.name || `Item ${it.id}`}</div>
          <div class="gp-hold">${[...(it.by || []).map(b => `${b.name} ${b.count}`), ...(it.hidden ? [`group member${it.holders - (it.by || []).length > 1 ? 's' : ''} ${it.hidden}`] : [])].join(' · ')}</div>
        </div>
        <div style="text-align:right;"><div class="gp-q">${it.total.toLocaleString()}</div>${it.value > 0 && html`<div class="gp-val" title=${it.priceSource === 'ah' ? 'auction price' : 'vendor price'}>${gpMoney(it.value)}</div>`}</div>
      </div>`)}
      ${!shown.length && html`<div class="empty">${term ? `Nobody has anything matching "${q}".` : 'No item values yet.'}</div>`}
    </div></div>`;

  // ── Right column ──
  const deaths = synced.flatMap(c => (c.deaths || []).map(d => ({ ...d, c }))).sort((a, b) => (b.t || 0) - (a.t || 0));
  const week = deaths.filter(d => d.t > Date.now() / 1000 - 7 * 86400).length;
  const deathCard = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot" style="background:var(--wow-red);"></div> Deaths</div><span class="gp-sub">last 7 days · ${week}</span></div>
    <div class="card-body">${deaths.length ? deaths.slice(0, 8).map(d => html`<div class="gp-fi"><time>${new Date(d.t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
      <div><b style="color:${gpColor(d.c)};">${nameLink(d.c)}</b> <span style="color:var(--wow-red);">✕</span> ${d.killer ? `${d.killer}${d.killerLevel ? ` (lvl ${d.killerLevel})` : ''}${d.attackers ? ` + ${d.attackers.split(', ').length - 1} more` : ''}` : 'unknown cause'}, ${d.zone || '?'}${d.level ? `, lvl ${d.level}` : ''}${d.hardcore ? html` <b style="color:var(--wow-red);">HARDCORE</b>` : ''}</div></div>`)
      : html`<div class="empty">No deaths recorded. Nice.</div>`}</div></div>`;
  const goldCard = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot dot-gold"></div> Group gold</div><span class="group-reload" style="margin-left:auto;cursor:pointer;" onClick=${onReload} title="Reload addon data">⟳</span></div>
    <div class="card-body"><div class="gp-big">${agg.gold?.copper != null ? gpMoneyFull(agg.gold.copper) : goldStr(agg.gold?.total)}</div>
      <div class="gp-sub" style="margin:6px 0 8px;">Combined across ${players.length} player${players.length === 1 ? '' : 's'}. Others' exact gold stays hidden; you only see your own rank.</div>
      ${agg.gold?.myRank && html`<div class="gp-kv"><span>Your ${agg.gold.myCopper != null ? gpMoneyFull(agg.gold.myCopper) : goldStr(agg.gold.myTotal)}</span><span>#${agg.gold.myRank} of ${agg.gold.players}</span></div>`}</div></div>`;
  const held = items.slice().sort((a, b) => b.total - a.total).slice(0, 8);
  const heldCard = held.length ? html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot"></div> Most held items</div></div>
    <div class="card-body">${held.map(it => html`<div class="gp-kv"><span style="color:${gpQuality[it.quality] || 'var(--wow-text)'};">${it.name || `Item ${it.id}`}</span><span>${it.total.toLocaleString()} · ${it.holders} holder${it.holders === 1 ? '' : 's'}</span></div>`)}</div></div>` : null;
  const houses = !forever ? players.map(pn => ({ pn, h: chars.filter(c => c.player_name === pn && c.housing).sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0))[0]?.housing?.houses?.[0] })).filter(x => x.h) : [];
  const houseCard = houses.length ? html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot"></div> Housing</div></div>
    <div class="card-body">${houses.map(x => html`<div class="gp-kv"><span>${x.pn} · ${x.h.houseName || 'Unnamed house'}</span><span>${x.h.neighborhoodName || ''}${x.h.plotID != null ? ` · plot ${x.h.plotID}` : ''}</span></div>`)}</div></div>` : null;
  const syncCard = html`<div class="wow-card"><div class="card-header"><div class="card-title"><div class="dot"></div> Addon sync</div><span class="gp-sub">is everyone reporting?</span></div>
    <div class="card-body">${chars.map(c => {
      const age = c.neverSynced ? Infinity : Date.now() / 1000 - (c.updated_at || 0);
      const col = c.neverSynced ? 'var(--wow-red)' : age < 6 * 3600 ? 'var(--wow-green)' : age < 3 * 86400 ? 'var(--wow-gold)' : 'var(--wow-red)';
      return html`<div class="gp-kv"><span style="color:${gpColor(c)};">${nameLink(c)} <small style="color:var(--wow-muted);">${c.player_name}</small></span><span style="color:${col};">${c.neverSynced ? 'never synced' : gpAgo(c.updated_at)}</span></div>`;
    })}</div></div>`;

  return html`<div class="gp">
    <div class="gp-presence">${presence}</div>
    <div class="gp-cols">
      <div class="gp-stack">${party}${race}${coverage}${whoHas}</div>
      <div class="gp-stack">${goldCard}${deathCard}${heldCard}${houseCard}${syncCard}</div>
    </div>
  </div>`;
}
function WowKeys({ addon, addonErr, onReload }) {
  const empty = wowAddonEmptyState(addon, addonErr);
  if (empty) return empty;

  const chars = addon.characters || [];
  const withKeys = [...chars.filter(c => (c.keystone || {}).level)]
                        .sort((a, b) => (b.keystone.level || 0) - (a.keystone.level || 0));
  const locked = chars.filter(c => (c.lockouts || []).length > 0);
  // Vault progress is what keys and lockouts feed into, so it belongs here.
  const vaults = chars
    .map(c => ({ c, slots: c.vault || [], ready: (c.vault || []).filter(v => v.progress >= v.threshold).length }))
    .filter(v => v.slots.length && v.slots.some(x => x.progress > 0))
    .sort((a, b) => b.ready - a.ready);
  const totalReady = vaults.reduce((n, v) => n + v.ready, 0);
  // Vault type 3 = Mythic+; each timed dungeon this week banks one vault
  // slot of progress, so the M+ activity's `progress` field IS the weekly
  // key count - no separate capture needed.
  const weeklyKeysFor = (c) => Math.max(0, ...(c.vault || []).filter(v => v.type === 3).map(v => v.progress || 0), 0);
  const totalWeeklyKeys = chars.reduce((n, c) => n + weeklyKeysFor(c), 0);

  const who = c => html`
    <span class="k-who">
      ${classIcon(c.class) ? html`<img class="k-icon" src=${classIcon(c.class)} alt=""
           onError=${e => { e.target.style.visibility = 'hidden'; }} />` : ''}
      <span class="k-name" style="color:${classColor(c.class)};">${c.name}</span>
      ${c.mine ? '' : html`<span class="k-owner">${c.player_name}</span>`}
    </span>`;

  return html`
    <div class="keys">
      <div class="keys-bar">
        <span class="keys-stat"><b>${withKeys.length}</b> key${withKeys.length === 1 ? '' : 's'}</span>
        <span class="keys-sep">·</span>
        <span class="keys-stat"><b>${totalWeeklyKeys}</b> key${totalWeeklyKeys === 1 ? '' : 's'} run this week</span>
        <span class="keys-sep">·</span>
        <span class="keys-stat"><b>${totalReady}</b> vault slot${totalReady === 1 ? '' : 's'} ready</span>
        <span class="keys-sep">·</span>
        <span class="keys-stat"><b>${locked.length}</b> locked</span>
        <span class="keys-reload" onClick=${onReload} title="Reload addon data">⟳</span>
      </div>

      <div class="keys-card">
        <div class="keys-title">Keystones</div>
        ${withKeys.length === 0
          ? html`<div class="keys-none">Nobody is holding a keystone.</div>`
          : html`<div class="keys-rows">
              ${withKeys.map(c => html`
                <div class="k-row" style="--cc:${classColor(c.class)};">
                  ${who(c)}
                  <span class="k-dungeon">${c.keystone.name || 'unknown dungeon'}</span>
                  <span class="k-level ${c.keystone.level >= 15 ? 'high' : c.keystone.level >= 10 ? 'mid' : ''}">+${c.keystone.level}</span>
                </div>`)}
            </div>`}
      </div>

      <div class="keys-card">
        <div class="keys-title">Great Vault</div>
        ${vaults.length === 0
          ? html`<div class="keys-none">No vault progress yet this week.</div>`
          : html`<div class="keys-rows">
              ${vaults.map(({ c, slots, ready }) => html`
                <div class="k-vault" style="--cc:${classColor(c.class)};">
                  <div class="k-vault-head">
                    ${who(c)}
                    ${weeklyKeysFor(c) > 0 ? html`<span class="k-weekly-keys">${weeklyKeysFor(c)} key${weeklyKeysFor(c) === 1 ? '' : 's'} this week</span>` : ''}
                    <span class="k-ready ${ready ? 'on' : ''}">${ready}/${slots.length}</span>
                  </div>
                  <div class="k-slots">
                    ${Object.entries(slots.reduce((a, v) => { (a[v.type] = a[v.type] || []).push(v); return a; }, {}))
                      .map(([type, group]) => html`
                        <div class="k-group">
                          <span class="k-group-lbl">${VAULT_TYPE[type] || 'Other'}</span>
                          ${[...group].sort((a, b) => a.index - b.index).map(v => html`
                            <span class="k-pip ${v.progress >= v.threshold ? 'done' : v.progress ? 'part' : ''}"
                                  title="${VAULT_TYPE[type] || 'Slot'} ${v.index}: ${v.progress}/${v.threshold}${v.level ? ` — item level ${v.level}` : ''}">
                              ${v.progress >= v.threshold ? (v.level || '✓') : `${v.progress}/${v.threshold}`}
                            </span>`)}
                        </div>`)}
                  </div>
                </div>`)}
            </div>`}
      </div>

      <div class="keys-card">
        <div class="keys-title">Raid Lockouts</div>
        ${locked.length === 0
          ? html`<div class="keys-none">No active lockouts.</div>`
          : html`<div class="keys-rows">
              ${locked.map(c => html`
                <div class="k-lock" style="--cc:${classColor(c.class)};">
                  <div class="k-vault-head">${who(c)}</div>
                  ${(c.lockouts || []).map(lo => {
                    const pct = lo.bosses ? Math.round((lo.defeated ?? 0) / lo.bosses * 100) : 0;
                    const done = lo.bosses && (lo.defeated ?? 0) >= lo.bosses;
                    return html`
                      <div class="k-lo ${done ? 'done' : ''}">
                        <span class="k-lo-name">${lo.name}${lo.difficultyName ? html` <i>${lo.difficultyName}</i>` : ''}</span>
                        <span class="k-lo-spacer"></span>
                        <span class="k-lo-bar"><span class="k-lo-fill" style="width:${pct}%;"></span></span>
                        <span class="k-lo-count">${lo.defeated ?? 0}/${lo.bosses ?? '?'}</span>
                        <span class="k-lo-reset">${resetInStr(lo.resetsAt)}</span>
                      </div>`;
                  })}
                </div>`)}
            </div>`}
      </div>
    </div>
  `;
}

// ── Pulls: per-pull DPS/HPS, deaths, and party loadout from the live combat
// log tail (independent of the addon's SavedVariables sync). ────────────────

function wowPullFmtNum(n) {
  if (n == null) return '—';
  if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(Math.round(n));
}

function wowPullFmtDuration(ms) {
  if (!ms) return '—';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// combatant is optional - non-player sources (totems, pets, boss adds hitting
// the raid) have no COMBATANT_INFO entry and no specId, so they fall back to
// the plain per-meter color (red/green/gold) the same as before this class-
// color pass. Name overlaid directly on the bar (WarcraftLogs-style) rather
// than in a separate fixed-width column, since a 90px name column either
// truncated real names or wasted space on short ones.
function WowPullMeterRow({ row, maxTotal, color, combatant }) {
  const pct = maxTotal > 0 ? Math.max(4, Math.round((row.total / maxTotal) * 100)) : 0;
  // row.class comes from the server joining the roster by name (works for
  // every registered character in every pull, captured or not); specId only
  // exists when COMBATANT_INFO fired for this specific pull, which combat
  // log capture only ever does for instanced content on the reporting
  // player's own client.
  const cls = row.class || (combatant ? SPEC_TO_CLASS[combatant.specId] : null);
  const barColor = cls ? classColor(cls) : color;
  return html`
    <div style="display:flex;align-items:center;gap:8px;padding:2px 0;">
      <div style="flex:1;position:relative;height:18px;background:var(--wow-surface2);border-radius:3px;overflow:hidden;">
        <div style="position:absolute;inset:0;width:${pct}%;background:${barColor};opacity:0.85;"></div>
        <div style="position:relative;height:100%;display:flex;align-items:center;padding:0 8px;font-family:var(--wow-display);font-size:11px;color:var(--wow-text);text-shadow:0 1px 2px rgba(0,0,0,0.6);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${row.name || row.guid}">${row.name || row.guid}</div>
      </div>
      <div style="width:60px;flex-shrink:0;text-align:right;font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);">${wowPullFmtNum(row.total)} <span style="opacity:0.7;">(${wowPullFmtNum(row.perSecond)}/s)</span></div>
    </div>`;
}

// Same enchantable-slot set as ENCHANTABLE_SLOTS (DollSlot, near the top of
// this file) but in wow_combatlog.py's own naming convention ("Finger1", no
// underscore - see _GEAR_SLOTS there), which is a different string format
// from the Blizzard Profile API's slot.type ("FINGER_1") this loadout has
// nothing to do with. Kept as a separate set rather than reusing
// ENCHANTABLE_SLOTS to avoid a silent mismatch if either format changes.
const PULL_ENCHANTABLE_SLOTS = new Set(['Head', 'Shoulder', 'Chest', 'Finger1', 'Finger2', 'Feet', 'MainHand', 'OffHand']);

function WowPullLoadout({ combatant }) {
  if (!combatant) return html`<div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">No loadout captured for this player.</div>`;
  return html`
    <div style="display:flex;flex-direction:column;gap:2px;">
      <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);margin-bottom:4px;">
        Spec ID ${combatant.specId ?? '—'} · ${(combatant.talents || []).length} talent(s) selected
      </div>
      ${(combatant.gear || []).map(g => html`
        <div style="display:flex;align-items:center;gap:8px;padding:3px 0;border-bottom:1px solid var(--wow-border2);">
          <div style="width:60px;flex-shrink:0;font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);text-transform:uppercase;">${g.slot}</div>
          <a href="https://www.wowhead.com/item=${g.itemId}" target="_blank" rel="noopener" data-wowhead="item=${g.itemId}${g.gems && g.gems.length ? '&gems=' + g.gems.join(':') : ''}${g.enchants && g.enchants.length ? '&ench=' + g.enchants[0] : ''}"
             style="flex:1;min-width:0;font-family:var(--wow-mono);font-size:10px;color:var(--wow-text);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">item ${g.itemId}</a>
          <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-accent);">${g.ilvl ?? '—'}</div>
          ${PULL_ENCHANTABLE_SLOTS.has(g.slot) && (!g.enchants || g.enchants.length === 0) && html`<span title="No enchant" style="color:var(--wow-red);font-size:11px;">⚠</span>`}
        </div>
      `)}
      ${(combatant.gear || []).length === 0 && html`<div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">No gear captured.</div>`}
    </div>`;
}

// A collapsible section header + body, used inside an already-expanded pull
// card. Big raid pulls can carry 30+ damage-taken rows (every add hitting
// the raid gets its own row) and a full loadout per raider - collapsing
// those by default is what keeps a "Crown of the Cosmos"-sized pull from
// turning into a scroll marathon the moment you open it.
function WowPullSection({ title, icon, color, count, defaultOpen, children }) {
  const [open, setOpen] = useState(defaultOpen);
  const c = color || 'var(--wow-muted)';
  return html`
    <div style="margin:14px 0 0;">
      <div style="display:flex;align-items:center;gap:6px;cursor:pointer;" onClick=${() => setOpen(!open)}>
        <span style="font-family:var(--wow-mono);font-size:9px;color:${c};">${open ? '▾' : '▸'}</span>
        ${icon ? html`<span style="font-size:11px;">${icon}</span>` : ''}
        <span style="font-family:var(--wow-mono);font-size:10px;color:${c};letter-spacing:1px;">${title}${count != null ? ` (${count})` : ''}</span>
      </div>
      ${open && html`<div style="margin-top:6px;">${children}</div>`}
    </div>`;
}

function WowPullCard({ pull, expanded, onToggle }) {
  // Open-world pulls have no encounter, so Kill/Wipe and Difficulty are
  // meaningless for them - show the damage done instead, which is the only
  // thing that actually distinguishes one from another in the list.
  const isWorld = !!pull.world;
  const totalDamage = (pull.damage || []).reduce((n, d) => n + (d.total || 0), 0);
  const statusColor = isWorld ? 'var(--wow-muted)'
    : pull.success === true ? 'var(--wow-green)' : pull.success === false ? 'var(--wow-red)' : 'var(--wow-muted)';
  const statusLabel = isWorld ? (totalDamage >= 1000 ? `${Math.round(totalDamage / 1000)}k dmg` : `${totalDamage} dmg`)
    : pull.success === true ? 'Kill' : pull.success === false ? 'Wipe' : '—';
  const difficultyInfo = pull.difficulty != null ? WOW_DIFFICULTY[pull.difficulty] : null;
  const subtitle = isWorld ? ''
    : pull.keystoneLevel ? `+${pull.keystoneLevel} Keystone`
    : difficultyInfo ? difficultyInfo.name
    : (pull.difficulty != null ? `Difficulty ${pull.difficulty}` : '');
  const subtitleColor = difficultyInfo?.color || 'var(--wow-muted)';
  const maxDamage = Math.max(1, ...pull.damage.map(d => d.total));
  const maxHealing = Math.max(1, ...pull.healing.map(d => d.total));
  const maxIncoming = Math.max(1, ...(pull.incoming || []).map(d => d.total));

  const combatantsByGuid = {};
  (pull.combatants || []).forEach(c => { combatantsByGuid[c.guid] = c; });
  const loadoutRows = pull.damage.concat(pull.healing.filter(h => !pull.damage.some(d => d.guid === h.guid)));

  return html`
    <div class="wow-card" style="margin:0 12px 10px;padding:0;overflow:hidden;">
      <div style="cursor:pointer;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;" onClick=${onToggle}>
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          ${!isWorld && html`
            ${pull.iconUrl
              ? html`<img src=${pull.iconUrl} alt="" style="width:32px;height:32px;border-radius:4px;object-fit:cover;flex-shrink:0;border:1px solid var(--wow-border2);"
                     onError=${e => { e.target.style.display = 'none'; }} />`
              : html`<div style="width:32px;height:32px;border-radius:4px;flex-shrink:0;border:1px solid var(--wow-border2);background:var(--wow-surface2);display:flex;align-items:center;justify-content:center;font-size:15px;" title="No portrait available yet for this content">${difficultyInfo?.icon || '⚔️'}</div>`}
          `}
          <div style="min-width:0;">
            <div style="font-family:var(--wow-display);font-size:13px;color:var(--wow-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${pull.name || 'Unknown Encounter'}</div>
            <div style="font-family:var(--wow-mono);font-size:10px;color:${subtitleColor};">${subtitle}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
          <span style="font-family:var(--wow-display);font-size:11px;color:${statusColor};">${statusLabel}</span>
          <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${wowPullFmtDuration(pull.durationMs)}</span>
          <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">${expanded ? '▾' : '▸'}</span>
        </div>
      </div>
      ${expanded && html`
        <div style="padding:0 12px 12px;border-top:1px solid var(--wow-border2);">
          <${WowPullSection} title="DAMAGE DONE" icon="⚔️" color="var(--wow-red)" count=${pull.damage.length} defaultOpen=${true}>
            ${pull.damage.length > 0
              ? pull.damage.map(r => html`<${WowPullMeterRow} row=${r} maxTotal=${maxDamage} color="var(--wow-red)" combatant=${combatantsByGuid[r.guid]} />`)
              : html`<div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">No data.</div>`}
          <//>

          <${WowPullSection} title="HEALING DONE" icon="✚" color="var(--wow-green)" count=${pull.healing.length} defaultOpen=${true}>
            ${pull.healing.length > 0
              ? pull.healing.map(r => html`<${WowPullMeterRow} row=${r} maxTotal=${maxHealing} color="var(--wow-green)" combatant=${combatantsByGuid[r.guid]} />`)
              : html`<div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">No data.</div>`}
          <//>

          ${(pull.incoming || []).length > 0 && html`
            <${WowPullSection} title="DAMAGE TAKEN — FROM ENEMIES" icon="🛡️" color="var(--wow-gold)" count=${pull.incoming.length} defaultOpen=${false}>
              ${pull.incoming.map(r => html`<${WowPullMeterRow} row=${r} maxTotal=${maxIncoming} color="var(--wow-gold)" combatant=${combatantsByGuid[r.guid]} />`)}
            <//>`}

          <${WowPullSection} title="DEATHS" icon="💀" color=${(pull.deaths || []).length > 0 ? 'var(--wow-red)' : 'var(--wow-muted)'} count=${(pull.deaths || []).length} defaultOpen=${false}>
            ${(pull.deaths || []).length === 0
              ? html`<div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">No deaths.</div>`
              : pull.deaths.map(d => html`
                <div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--wow-border2);">
                  <span style="font-family:var(--wow-display);font-size:12px;color:var(--wow-text);width:90px;flex-shrink:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${d.name}</span>
                  <span style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);">
                    ${d.killingBlow ? html`killed by <span style="color:var(--wow-red);">${d.killingBlow.spell}</span> (${d.killingBlow.source})` : 'cause unknown'}
                  </span>
                </div>
              `)}
          <//>

          <${WowPullSection} title="PARTY LOADOUT" icon="🎽" color="var(--wow-accent)" count=${loadoutRows.length} defaultOpen=${false}>
            ${loadoutRows.length > 0
              ? loadoutRows.map(row => html`
                <div style="margin-bottom:12px;">
                  <div style="font-family:var(--wow-display);font-size:12px;color:var(--wow-gold);margin-bottom:4px;">${row.name || row.guid}</div>
                  <${WowPullLoadout} combatant=${combatantsByGuid[row.guid]} />
                </div>
              `)
              : html`<div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">No loadout data captured for this pull.</div>`}
          <//>

          <div style="margin-top:10px;font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);">Reported by ${(pull.reportedBy || []).join(', ')}</div>
        </div>
      `}
    </div>`;
}

function WowPulls() {
  const [pullsData, setPullsData] = useState(null);
  const [pullsErr, setPullsErr] = useState(null);
  const [expandedPull, setExpandedPull] = useState(null);
  // Local client status: is tailing on, and is WoW actually writing right now.
  // Without this the empty state can only repeat setup instructions, even to a
  // player whose logging is working fine and simply has not pulled a boss.
  const [clStatus, setClStatus] = useState(null);

  const loadPulls = () => {
    req('/api/wow/combatlog/pulls?limit=30')
      .then(res => {
        if (!res.ok) throw new Error(res.status === 401 ? 'Not authorised' : `HTTP ${res.status}`);
        return res.json();
      })
      .then(d => { setPullsData(d); setPullsErr(null); })
      .catch(e => setPullsErr(e.message));
  };

  useEffect(() => {
    loadPulls();
    const loadStatus = () => {
      // Served by the local client (app.py), not the backend.
      fetch('/api/wow/combatlog/status')
        .then(r => r.ok ? r.json() : null)
        .then(setClStatus)
        .catch(() => setClStatus(null));
    };
    loadStatus();

    // This tab is meant to sit open on a second monitor while you play, so it
    // has to refresh itself - the tailer posts a pull up to POLL_INTERVAL (10s)
    // after a fight ends, and nobody is going to alt-tab and hit the reload
    // arrow between every pull. Skip the poll while the tab is hidden so a
    // backgrounded window is not fetching all day.
    // SSE gets a new pull on screen as soon as the backend ingests it, instead
    // of waiting out this component's own interval on top of the tailer's.
    // The poll below stays as the fallback: EventSource cannot send an auth
    // header, so this only connects where the session rides a cookie, and it
    // is one more thing that can silently drop.
    let es = null;
    try {
      const tok = authPair().token;
      es = tok ? new (window.SharedEventSource || EventSource)(`${PUBLIC_ORIGIN}/api/wow/combatlog/stream?token=${encodeURIComponent(tok)}`) : null;
      if (es) es.onmessage = (m) => {
        try { if (JSON.parse(m.data)?.type === 'pull') loadPulls(); } catch {}
      };
      if (es) es.onerror = () => { try { es.close(); } catch {} es = null; };
    } catch { es = null; }

    const iv = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadPulls();
      loadStatus();
    }, 10000);

    // Coming back to the window should show current data immediately rather
    // than up to 10s of staleness.
    const onVisible = () => { if (!document.hidden) { loadPulls(); loadStatus(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(iv); if (es) { try { es.close(); } catch {} } document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  if (pullsErr) {
    return html`<div class="wow-card" style="margin:12px;">
      <div style="font-family:var(--wow-display);font-size:13px;color:var(--wow-red);margin-bottom:6px;">Pull data unavailable</div>
      <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">${pullsErr}</div>
    </div>`;
  }
  if (!pullsData) {
    return html`<div style="padding:20px;color:var(--wow-muted);font-family:var(--wow-mono);font-size:12px;">Loading pulls…</div>`;
  }

  const pulls = pullsData.pulls || [];

  return html`
    <div>
      <div style="display:flex;padding:10px 12px 0;">
        <div style="margin-left:auto;font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);cursor:pointer;padding:5px;"
             onClick=${loadPulls}>⟳</div>
      </div>
      ${pulls.length === 0
        ? html`<div class="wow-card" style="margin:12px;">
            ${clStatus && clStatus.enabled && clStatus.live
              ? html`
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
                  <div class="dot dot-green"></div>
                  <span style="font-family:var(--wow-display);font-size:13px;font-weight:600;color:var(--wow-green);">Combat logging is live</span>
                </div>
                <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);line-height:1.7;">
                  WoW is writing${clStatus.size ? html` (${(clStatus.size / 1048576).toFixed(1)} MB` : ''}${clStatus.size ? html`, last write ${clStatus.ageSeconds}s ago)` : ''}
                  and GamezNET is tailing it.
                  <br/>
                  Boss encounters and Mythic+ runs are recorded by name; ordinary combat is grouped
                  into <span style="color:var(--wow-gold);">Open World</span> pulls that close after
                  5 seconds out of combat. Very short or trivial fights are skipped.
                  <br/>
                  Pulls appear within about 10 seconds of a fight ending.
                </div>`
              : clStatus && clStatus.enabled && clStatus.found
                ? html`
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
                    <div class="dot dot-gold"></div>
                    <span style="font-family:var(--wow-display);font-size:13px;font-weight:600;">Tailing, but WoW is not writing</span>
                  </div>
                  <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);line-height:1.7;">
                    A log file exists but has not been written to recently${clStatus.ageSeconds != null ? html` (${Math.round(clStatus.ageSeconds / 60)} min ago)` : ''}.
                    <span style="color:var(--wow-gold);">/combatlog</span> resets between sessions — re-run it in game.
                  </div>`
                : html`
                  <div style="font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);line-height:1.7;">
                    ${clStatus && !clStatus.enabled
                      ? html`Combat log tailing is <span style="color:var(--wow-gold);">off</span> in GamezNET — turn it on in the desktop app, then in game run
                          <span style="color:var(--wow-gold);">/gzn log on</span> so logging survives each session.`
                      : html`No pulls recorded yet. In the desktop app, enable combat log tailing; in game run
                          <span style="color:var(--wow-gold);">/gzn log on</span>
                          (and <span style="color:var(--wow-gold);">/console advancedCombatLogging 1</span> for full detail).
                          ${'' /* status is only readable from the desktop client, so on mobile this is all we can say */}
                          Both boss encounters and ordinary <span style="color:var(--wow-gold);">Open World</span> combat are recorded.`}
                  </div>`}
          </div>`
        : pulls.map(p => html`<${WowPullCard} pull=${p} expanded=${expandedPull === p.id} onToggle=${() => setExpandedPull(expandedPull === p.id ? null : p.id)} />`)}
    </div>
  `;
}

// Privacy controls. The backend is the enforcement point; this only edits the
// stored tier per field.
function WowPrivacy({ privacy, onChange }) {
  const [busy, setBusy] = useState(null);

  const FIELDS = [
    { id: 'gold',       label: 'Gold',            hint: 'aggregate = group total + your rank only' },
    { id: 'currencies', label: 'Currencies',      hint: 'valorstones, crests, flightstones' },
    { id: 'counts',     label: 'Bag/bank counts', hint: 'how full your bags are, not what is in them' },
    { id: 'bags',       label: 'Bag contents',    hint: 'the actual items in bags, bank and warband' },
    { id: 'played',     label: 'Played time',     hint: '/played per character · public by default' },
    { id: 'housing',    label: 'Player Estate',   hint: 'house name, plot and neighborhood · public by default, aggregate/private both hide it' },
  ];
  const TIERS = ['private', 'aggregate', 'public'];

  const set = async (field, tier) => {
    setBusy(field);
    try {
      const res = await req('/api/wow/addon/privacy', {
        method: 'POST',
        body: JSON.stringify({ field, tier })
      });
      if (res.ok) {
        const d = await res.json();
        onChange(d.privacy);
      }
    } catch (e) {}
    setBusy(null);
  };

  if (!privacy) return null;

  return html`
    <div class="wow-card" style="margin-bottom:12px;">
      <div style="font-family:var(--wow-display);font-size:12px;letter-spacing:1px;color:var(--wow-gold);margin-bottom:4px;">ADDON PRIVACY</div>
      <div style="font-family:var(--wow-mono);font-size:10px;color:var(--wow-muted);margin-bottom:10px;line-height:1.6;">
        Controls what other GamezNET players see. Enforced on the server — nobody, including the admin, sees more than this allows.
      </div>
      ${FIELDS.map(f => html`
        <div style="padding:7px 0;border-bottom:1px solid var(--wow-border2);">
          <div style="display:flex;align-items:center;gap:8px;">
            <div style="flex:1;min-width:0;">
              <div style="font-family:var(--wow-display);font-size:12px;color:var(--wow-text);">${f.label}</div>
              <div style="font-family:var(--wow-mono);font-size:9px;color:var(--wow-muted);">${f.hint}</div>
            </div>
            <div style="display:flex;gap:3px;opacity:${busy === f.id ? 0.4 : 1};">
              ${TIERS.map(t => html`
                <div onClick=${() => busy || set(f.id, t)}
                     style="font-family:var(--wow-mono);font-size:9px;padding:3px 7px;border-radius:3px;cursor:pointer;text-transform:uppercase;
                            background:${privacy[f.id] === t ? 'var(--wow-gold-dim)' : 'var(--wow-surface2)'};
                            color:${privacy[f.id] === t ? 'var(--wow-gold)' : 'var(--wow-muted)'};">
                  ${t === 'aggregate' ? 'agg' : t}
                </div>
              `)}
            </div>
          </div>
        </div>
      `)}
    </div>
  `;
}

function WowCharBar({ characters, activeChar, subTab, onSelect, charCacheRef, dataTick }) {
  if (!['world', 'professions', 'pve', 'pvp'].includes(subTab)) return null;

  const mains = characters.map((c, i) => ({ ...c, globalIdx: i })).filter(c => c.is_main);
  const alts = characters.map((c, i) => ({ ...c, globalIdx: i })).filter(c => !c.is_main);
  const altGroups = {};
  
  alts.forEach(c => {
    const p = c.player_name || c.display_name;
    if (!altGroups[p]) altGroups[p] = [];
    altGroups[p].push(c);
  });

  const renderChip = (c, isMain) => {
    const chipKey = `${c.region}-${c.realm}-${c.name}`;
    const chipLastSeen = lastSeenStr(charCacheRef.current[chipKey]);
    return html`
    <div class="char-chip ${c.globalIdx === activeChar ? 'active' : ''} ${isMain ? 'is-main' : 'is-alt'}"
         onClick=${() => onSelect(c.globalIdx)}
         title="${[wowFullName(c), wowClassLine(c), wowRealmLabel(c)].filter(Boolean).join(' · ')}${chipLastSeen ? ` · Last online ${chipLastSeen}` : ''}">
      <img class="chip-avatar" src=${charAvatar(c, charCacheRef)} onError=${e => e.target.style.display='none'} />
      <div class="chip-dot offline"></div>
      ${c.display_name}
      ${isMain ? html`<span style="font-size:9px;color:var(--wow-gold);margin-left:1px;">★</span>` : ''}
    </div>
  `;
  };

  return html`
    <div class="char-bar">
      <div class="char-bar-overview">
        <div class="overview-chip ${activeChar === -1 ? 'active' : ''}" onClick=${() => onSelect(-1)}>👥 Roster</div>
      </div>
      <div class="char-bar-scroll">
        ${mains.length > 0 && html`<div class="char-group"><div class="char-group-inner"><div class="char-group-label">Mains</div><div class="char-group-chips">${mains.map(c => renderChip(c, true))}</div></div></div>`}
        ${Object.entries(altGroups).map(([player, chars]) => html`
          <div class="char-group"><div class="char-group-inner"><div class="char-group-label">${player}</div><div class="char-group-chips">${chars.map(c => renderChip(c, false))}</div></div></div>
        `)}
      </div>
    </div>
  `;
}

// ── Root tab component ───────────────────────────────────────────────────────
// Which game the panel shows. Retail and WoW Forever keep separate rosters
// (see the flavor column in server.js); the choice is a per-viewer setting.
const WOW_GAME_KEY = 'gzn_wow_game';
function wowSavedGame() {
  try { return localStorage.getItem(WOW_GAME_KEY) === 'forever' ? 'forever' : 'retail'; } catch { return 'retail'; }
}

export function WowTab({ me }) {
  const [allCharacters, setCharacters] = useState([]);
  const [game, setGameState] = useState(wowSavedGame);
  const characters = useMemo(
    () => allCharacters.filter(c => (c.flavor || 'retail') === game),
    [allCharacters, game]);
  const isForever = game === 'forever';
  // loadAddon is called from timers/handlers that close over an old render;
  // the ref always holds the game currently on screen.
  const gameRef = useRef(game);
  gameRef.current = game;
  const [activeChar, setActiveChar] = useState(-1); // -1 = Overview/Roster
  const [subTab, setSubTab] = useState(
    (typeof window !== 'undefined' && window.GZN_WOW_ROUTE) || HOST.defaultTab || 'hub');
  // Last Characters sub-tab, so the Characters tab returns to it.
  const lastCharSubRef = useRef('overview');
  const [loading, setLoading] = useState(true);
  const [dataTick, setDataTick] = useState(0); // Forces re-render when background data loads
  const [resetStr, setResetStr] = useState('—');
  const [tokenPrice, setTokenPrice] = useState('Fetching...');
  const [tokenTrend, setTokenTrend] = useState(null); // 'up' | 'down' | null
  const [addon, setAddon] = useState(null);
  const [addonErr, setAddonErr] = useState(null);
  const [privacy, setPrivacy] = useState(null);
  const [pullY, setPullY] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const charCacheRef = useRef({});
  const affixCacheRef = useRef(null);
  const bnetTokenRef = useRef(null);
  const collectionsRef = useRef({});
  // Static decor reference catalogue (~2,138 rows: id/name/icon/category),
  // shared across every character - not per-character like collectionsRef.
  // Fetched once per WoW-tab session, not per character switch.
  const decorCatalogRef = useRef(null);
  // Static pet reference catalogue (~2,179 rows: species id/name/icon/
  // Wowhead npc id) - fixes the Browse view's broken pet links, which
  // otherwise link with Blizzard's species id (wrong id space for Wowhead,
  // confirmed live 2026-09-10). Same fetch-once-per-session pattern.
  const petCatalogRef = useRef(null);
  // Whatever mount id -> spell id mappings someone's addon has captured so
  // far - not a full catalogue (no bulk source exists for mounts at all),
  // just whatever /api/wow/mount/spell-ids currently has on file.
  const mountSpellIdsRef = useRef(null);
  const scrollRef = useRef(null);
  const ptrRef = useRef({ startY: 0, active: false, busy: false });
  const pullYRef = useRef(0);

  const PTR_THRESHOLD = 65;

  // Sticky header stack (topbar, reset banner, tab rows, character bar): each bar
  // sticks right under the bars above it at their measured heights. Fixed CSS
  // offsets drifted from the real heights (topbar 51px vs 48, nav 48 vs 40, the
  // sub-tab row reused the nav's offset), leaving bars stacked on each other or
  // gaps where content scrolled through. Media queries that unstick the topbar on
  // phones are respected: only bars that are sticky right now count.
  useLayoutEffect(() => {
    const wrap = scrollRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const stack = () => {
      let y = 0;
      for (const el of wrap.children) {
        if (getComputedStyle(el).position !== 'sticky') continue;
        const top = `${y}px`;
        if (el.style.top !== top) el.style.top = top;
        y += el.getBoundingClientRect().height;
      }
    };
    const ro = new ResizeObserver(stack);
    const watch = () => { ro.disconnect(); for (const el of wrap.children) ro.observe(el); stack(); };
    const mo = new MutationObserver(watch);
    mo.observe(wrap, { childList: true });
    watch();
    window.addEventListener('resize', stack);
    return () => { ro.disconnect(); mo.disconnect(); window.removeEventListener('resize', stack); };
  }, []);

  const loadAddon = (arg) => {
    // Called as an onReload handler too, where arg is an event, not a game.
    const g = typeof arg === 'string' ? arg : gameRef.current;
    req(`/api/wow/addon/data?flavor=${g}`)
      .then(res => {
        if (!res.ok) throw new Error(res.status === 401 ? 'Not authorised' : `HTTP ${res.status}`);
        return res.json();
      })
      .then(d => { setAddon(d); setPrivacy(d.privacy || null); setAddonErr(null); })
      .catch(e => setAddonErr(e.message));
  };

  const loadCharacters = () => {
    req('/api/wow/characters')
      .then(res => res.ok ? res.json() : [])
      .then(data => { setCharacters(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  const fullRefresh = () => {
    if (ptrRef.current.busy) return;
    ptrRef.current.busy = true;
    charCacheRef.current = {};
    affixCacheRef.current = null;
    bnetTokenRef.current = null;
    setRefreshing(true);
    loadCharacters();
    loadAddon();
    setTimeout(() => { ptrRef.current.busy = false; setRefreshing(false); }, 1200);
  };

  useEffect(() => {
    injectWowAssets();
    loadCharacters();
    loadAddon();
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onStart = (e) => {
      if (el.scrollTop === 0) { ptrRef.current.startY = e.touches[0].clientY; ptrRef.current.active = true; }
    };
    const onMove = (e) => {
      if (!ptrRef.current.active) return;
      if (el.scrollTop > 0) { ptrRef.current.active = false; pullYRef.current = 0; setPullY(0); return; }
      const dist = Math.max(0, Math.min(100, e.touches[0].clientY - ptrRef.current.startY));
      pullYRef.current = dist;
      setPullY(dist);
    };
    const onEnd = () => {
      if (ptrRef.current.active && pullYRef.current >= PTR_THRESHOLD) fullRefresh();
      ptrRef.current.active = false;
      pullYRef.current = 0;
      setPullY(0);
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: true });
    el.addEventListener('touchend', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
    };
  }, []);

  useEffect(() => {
    if (characters.length === 0) return;
    let mounted = true;
    const loadData = async () => {
      if (!affixCacheRef.current) {
        try {
          const res = await fetch(`${RIO}/mythic-plus/affixes?region=us&locale=en`);
          if (res.ok) affixCacheRef.current = await res.json();
        } catch(e) {}
      }
      
      let didUpdate = false;
      const fields = 'gear,guild,mythic_plus_scores_by_season:current,mythic_plus_recent_runs,mythic_plus_best_runs,mythic_plus_weekly_highest_level_runs,raid_progression';
      
      // Load Blizzard access token for background character data fetching
      let bnetToken = bnetTokenRef.current;
      if (!bnetToken) {
        try {
          const tokenRes = await req('/api/wow/bnet-token', { method: 'POST' });
          if (tokenRes.ok) {
            bnetToken = (await tokenRes.json()).access_token;
            bnetTokenRef.current = bnetToken;
            req(`/api/wow/token-price?access_token=${bnetToken}`).then(r => r.ok && r.json()).then(d => {
              if (d?.price) {
                setTokenPrice(`${Math.floor(d.price / 10000).toLocaleString()}g`);
                // history is 30 days of daily min prices, oldest first -
                // same light-touch "trending" signal as the reagent prices.
                const hist = d.history || [];
                const weekAgo = hist.length >= 8 ? hist[hist.length - 8] : hist[0];
                if (weekAgo && d.price !== weekAgo.price) setTokenTrend(d.price > weekAgo.price ? 'up' : 'down');
              }
            });
          }
        } catch(e) {}
      }

      // Re-fetch gate: always fetch a character with no usable cache yet, and
      // otherwise re-fetch once the cached copy is older than the backend's
      // own WOW_CACHE_TTL (5 min) - polling faster than that just re-reads the
      // same server-side cache, so this interval is picked to line up with it
      // rather than hammer the API for no fresher data. This is what makes
      // "Recent Activity" (mplus runs / achievements) show up without a full
      // page reload - previously this effect only ever ran once per
      // characters-list change, so a page left open never saw new activity.
      const REFRESH_MS = 120000;
      await Promise.all(characters.map(async (c) => {
        const cacheKey = `${c.region}-${c.realm}-${c.name}`;
        try {
          const have = charCacheRef.current[cacheKey]?._bnet;
          const usable = have && (have.equipment?.equipped_items?.length || have._noGear);
          const fresh = usable && (Date.now() - (charCacheRef.current[cacheKey]._fetchedAt || 0)) < REFRESH_MS;
          if (!fresh) {
            const res = await req(`/api/wow/profile?region=${c.region||'us'}&realm=${c.realm}&name=${c.name}&flavor=${c.flavor || 'retail'}`);
            if (res.ok) {
              const data = await res.json();
              // A character can genuinely have no equipment (fresh alt), so mark
              // that case rather than retrying it forever.
              if (!data.equipment?.equipped_items?.length && data.profile) data._noGear = true;
              charCacheRef.current[cacheKey] = data.raiderIo || {};
              charCacheRef.current[cacheKey]._bnet = data;
              charCacheRef.current[cacheKey]._fetchedAt = Date.now();

              if (data.media?.assets) {
                const avatar = data.media.assets.find(a => a.key === 'avatar');
                if (avatar?.value) c.thumbnail = avatar.value;
              } else if (data.raiderIo?.thumbnail_url) {
                c.thumbnail = data.raiderIo.thumbnail_url;
              }
              didUpdate = true;
            }
          }
        } catch(e) {}
      }));
      if (mounted && didUpdate) setDataTick(t => t + 1);
    };
    loadData();
    const iv = setInterval(loadData, 120000);
    return () => { mounted = false; clearInterval(iv); };
  }, [characters]);

  useEffect(() => {
    // Re-scan for wowhead tooltips after renders
    if (window.$WowheadPower) {
      setTimeout(() => window.$WowheadPower.refreshLinks(), 100);
    }
  });

  useEffect(() => {
    const getNextReset = () => {
      const now = new Date();
      let diff = (2 - now.getUTCDay() + 7) % 7;
      if (diff === 0 && now.getUTCHours() >= 15) diff = 7;
      const r = new Date(now); r.setUTCDate(now.getUTCDate() + diff); r.setUTCHours(15,0,0,0);
      return r;
    };
    const tick = () => {
      const tot = Math.floor((getNextReset() - Date.now())/1000);
      const pad = n => String(n).padStart(2,'0');
      setResetStr(`${pad(Math.floor(tot/86400))}d ${pad(Math.floor((tot%86400)/3600))}h ${pad(Math.floor((tot%3600)/60))}m ${pad(tot%60)}s`);
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, []);

  // `short` is a real fixed abbreviation for the mid-width tier, not a
  // CSS ellipsis truncation - equal-width flex-shrink + text-overflow:
  // ellipsis was tried first and landed every tab in an unreadable 3-letter
  // zone ("OVERVI...", "GRO...") at nearly every width in between the
  // full-label and icon-only breakpoints, confirmed live 2026-09-11 via
  // screenshot. A hand-picked short label reads correctly at every width
  // that tier applies to, instead of depending on where the ellipsis
  // happens to land.
  const setGame = (g) => {
    if (g === game) return;
    try { localStorage.setItem(WOW_GAME_KEY, g); } catch {}
    setActiveChar(-1);
    setAddon(null);
    gameRef.current = g;
    loadAddon(g);
    // Forever has no auction house in Blizzard's API yet (dynamic-forever is empty).
    if (g === 'forever' && (subTab === 'ah' || subTab === 'keys')) setSubTab('overview');
    setGameState(g);
  };

  const allTabs = [
    { id: 'hub',      icon: '🏠', label: 'Hub',            short: 'Hub' },
    { id: 'overview', icon: '🌐', label: 'Overview',       short: 'Overview' },
    { id: 'world',    icon: '🌍', label: 'Collections',    short: 'Collect.' },
    { id: 'professions', icon: '🛠️', label: 'Professions', short: 'Prof' },
    { id: 'ah',       icon: '📈', label: 'Auction House',  short: 'AH' },
    { id: 'pve',      icon: '⚔️', label: 'PVE',            short: 'PVE' },
    { id: 'pvp',      icon: '🏆', label: 'PVP',            short: 'PVP' },
    { id: 'group',    icon: '👥', label: 'Group',          short: 'Group' },
    { id: 'keys',     icon: '🗝️', label: 'Progress',       short: 'Prog.' },
    { id: 'pulls',    icon: '⚔️', label: 'Pulls',          short: 'Pulls' },
    { id: 'account',  icon: '👤', label: 'My Account',     short: 'Account' },
    // Tabs the host adds - desktop appends Addon here; mobile adds none.
    ...(HOST.extraTabs || []),
  ];
  // No AH data and no Mythic+/vault in Forever, so those tabs go.
  const tabs = isForever ? allTabs.filter(t => t.id !== 'ah' && t.id !== 'keys') : allTabs;
  // Two levels (2026-12-01): per-character views live under Characters with their
  // own sub-tab row and the character bar; everything else is top level. Sub-tab ids
  // are unchanged, so #wow/<id> links keep working.
  const CHAR_SUBS = ['overview', 'world', 'professions', 'pve', 'pvp', 'keys'];
  const inChars = CHAR_SUBS.includes(subTab);
  const subTabs = tabs.filter(t => CHAR_SUBS.includes(t.id));
  const topTabs = [
    ...tabs.filter(t => t.id === 'hub'),
    ...tabs.filter(t => t.id === 'group'),
    { id: '_chars', icon: '🧙', label: 'Characters', short: 'Chars' },
    ...tabs.filter(t => !CHAR_SUBS.includes(t.id) && t.id !== 'hub' && t.id !== 'group').map(t => t.id === 'addon' ? { ...t, label: 'Addons', short: 'Addons' } : t),
  ];

  // Host tabs render an empty slot; the host fills it. The slot's ref also
  // calls onHostTab on mount (page opened straight onto the tab, 2026-12-01).
  // This fires after the
  // slot is in the DOM and again on every tab change, so switching away and
  // back re-populates it.
  useEffect(() => {
    if (['overview', 'world', 'professions', 'pve', 'pvp', 'keys'].includes(subTab)) lastCharSubRef.current = subTab;
    if ((HOST.extraTabs || []).some(t => t.id === subTab) && HOST.onHostTab) HOST.onHostTab(subTab, game);
    // Report the sub-tab so the host can keep #wow/<sub> in the URL.
    if (typeof window !== 'undefined' && window.wowRouteSubTab) window.wowRouteSubTab(subTab);
  }, [subTab, game]);  // game too: the Addons host tab follows the Retail/Forever switch

  // Expose the component's refresh so host chrome (the desktop REFRESH button)
  // can drive the same path pull-to-refresh uses on mobile.
  useEffect(() => {
    if (typeof window !== 'undefined') window.wowFullRefresh = fullRefresh;
    if (typeof window !== 'undefined') window.wowShowSubTab = id => { if (tabs.some(t => t.id === id)) setSubTab(id); };   // a #wow/<sub> link opened while mounted
    return () => { if (typeof window !== 'undefined' && window.wowFullRefresh === fullRefresh) { delete window.wowFullRefresh; delete window.wowShowSubTab; } };
  });

  const ptrHeight = refreshing ? 44 : Math.min(44, pullY * 0.6);
  const ptrReady = pullY >= PTR_THRESHOLD;

  return html`
    <div class="wow-wrap scroll" ref=${scrollRef}>
      <div class="wow-ptr" style="height:${ptrHeight}px;opacity:${ptrHeight > 4 ? 1 : 0};">
        <div class="wow-ptr-icon ${refreshing ? 'spinning' : (ptrReady ? 'ready' : '')}"
             style="transform:rotate(${refreshing ? 'none' : `${Math.min(pullY * 2.5, 180)}deg`});">⟳</div>
      </div>
      <div class="wow-topbar">
        <div style="font-family:var(--wow-display);font-size:16px;font-weight:700;color:var(--wow-accent);letter-spacing:2px;">GamezNET <span style="color:var(--wow-border2)">/</span> <span style="color:var(--wow-gold);display:inline-flex;align-items:center;gap:6px;"><img src="${ASSETS}/WoW_icon.svg" style="height:16px;" alt="WoW"/></span></div>
        <div style="display:flex;align-items:center;gap:12px;font-family:var(--wow-mono);font-size:11px;color:var(--wow-muted);">
          <div class="wow-game-switch" role="group" aria-label="Game">
            <button class=${!isForever ? 'on' : ''} onClick=${() => setGame('retail')} title="World of Warcraft"><img src="${ASSETS}/wow-retail.png" alt="" />Retail</button>
            <button class=${isForever ? 'on' : ''} onClick=${() => setGame('forever')} title="World of Warcraft: Forever"><img src="${ASSETS}/wow-forever.png" alt="" />Forever</button>
          </div>
          <div class="wow-roster-count">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="6" cy="5.5" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/>
              <path d="M1.6 13.4c0-2.4 2-4 4.4-4s4.4 1.6 4.4 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
              <path d="M11.2 4.2a2.3 2.3 0 0 1 0 4.3M12.4 13.4c0-1.9-.7-3.1-1.9-3.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
            </svg>
            <span>${characters.length} character${characters.length === 1 ? '' : 's'}</span>
          </div>
          <div id="wow-host-controls"></div>
        </div>
      </div>
      <div class="reset-banner">
        <div class="reset-label">⟳ weekly reset</div>
        <div class="reset-time">${resetStr}</div>
        <div class="reset-divider">|</div>
        <div class="reset-label">tue 15:00 utc · na</div>
        ${!isForever && html`<div class="reset-divider">|</div>`}
        ${!isForever && html`<div class="wow-token-chip" title="WoW Token — current buy price on the US region auction house. ${tokenTrend ? (tokenTrend === 'up' ? 'Up' : 'Down') + ' from a week ago. ' : ''}Updates roughly every 20 minutes.">
          <img src="${ASSETS}/wow-token.svg" class="wow-token-icon" alt="" onerror=${e => { e.target.style.display = 'none'; }} />
          <span class="wow-token-label">token</span>
          <span class="wow-token-price">${tokenPrice}${tokenTrend === 'up' ? html`<span style="color:var(--wow-red);"> ▲</span>` : tokenTrend === 'down' ? html`<span style="color:var(--wow-green);"> ▼</span>` : ''}</span>
        </div>`}
      </div>
      <div class="wow-nav-tabs">
        ${topTabs.map(t => {
          const on = t.id === '_chars' ? inChars : subTab === t.id;
          return html`
          <div class="wow-nav-tab ${on ? `active tab-${t.id}` : ''}" title="${t.label}" onClick=${() => {
            if (t.id === '_chars') { const last = lastCharSubRef.current; setSubTab(subTabs.some(x => x.id === last) ? last : 'overview'); if ((subTabs.some(x => x.id === last) ? last : 'overview') === 'overview') setActiveChar(-1); }
            else setSubTab(t.id);
          }}>
            <span class="tab-icon">${t.icon}</span><span class="tab-label"> ${t.label}</span><span class="tab-label-short"> ${t.short || t.label}</span>
          </div>`;
        })}
      </div>
      ${inChars && html`<div class="wow-nav-tabs wow-sub-tabs">
        ${subTabs.map(t => html`
          <div class="wow-nav-tab ${subTab === t.id ? `active tab-${t.id}` : ''}" title="${t.label}" onClick=${() => {
            setSubTab(t.id);
            if (t.id === 'overview') setActiveChar(-1);
          }}>
            <span class="tab-icon">${t.icon}</span><span class="tab-label"> ${t.label}</span><span class="tab-label-short"> ${t.short || t.label}</span>
          </div>`)}
      </div>`}
      ${inChars && html`<${WowCharBar} characters=${characters} activeChar=${activeChar} subTab=${subTab} onSelect=${(idx) => { setActiveChar(idx); if (idx === -1) { if (!['world', 'pve', 'pvp', 'professions'].includes(subTab)) setSubTab('overview'); } else if (subTab === 'overview') setSubTab('world'); }} charCacheRef=${charCacheRef} dataTick=${dataTick} />`}
      ${loading ? html`<div style="padding: 20px; color: var(--wow-muted);">Loading roster...</div>` : html`
        ${subTab === 'hub'     && html`<${WowHub} addon=${addon} addonErr=${addonErr} onReload=${loadAddon} charCacheRef=${charCacheRef} onOpen=${(tab) => setSubTab(tab)} roster=${characters} charCacheRef=${charCacheRef} onOpenChar=${c => { const i = characters.findIndex(x => (x.flavor || 'retail') === (isForever ? 'forever' : 'retail') && (x.display_name || x.name || '').toLowerCase() === (c.name || '').toLowerCase()); if (i >= 0) { setActiveChar(i); setSubTab('world'); } }} />`}
        ${subTab === 'overview' && html`<${WowOverview} characters=${characters} charCacheRef=${charCacheRef} affixCacheRef=${affixCacheRef} onSelectChar=${setActiveChar} onSubTab=${setSubTab} dataTick=${dataTick} addon=${addon} isForever=${isForever} />`}
        ${subTab === 'world' && activeChar === -1 && html`<${WowRosterView} kind="world" characters=${characters} charCacheRef=${charCacheRef} addon=${addon} onPick=${setActiveChar} dataTick=${dataTick} />`}
        ${subTab === 'world' && activeChar !== -1 && html`<${WowWorld}    characters=${characters} activeChar=${activeChar} charCacheRef=${charCacheRef} bnetTokenRef=${bnetTokenRef} collectionsRef=${collectionsRef} decorCatalogRef=${decorCatalogRef} petCatalogRef=${petCatalogRef} mountSpellIdsRef=${mountSpellIdsRef} dataTick=${dataTick} addon=${addon} />`}
        ${subTab === 'professions' && (isForever
          ? html`<${WowForeverSkills} characters=${characters} activeChar=${activeChar} addon=${addon} />`
          : html`<${WowProfessions} characters=${characters} activeChar=${activeChar} charCacheRef=${charCacheRef} dataTick=${dataTick} addon=${addon} />`)}
        ${subTab === 'ah'          && html`<${WowAH} tokenPrice=${tokenPrice} tokenTrend=${tokenTrend} />`}
        ${subTab === 'pve' && activeChar === -1 && html`<${WowRosterView} kind="pve" characters=${characters} charCacheRef=${charCacheRef} addon=${addon} onPick=${setActiveChar} dataTick=${dataTick} />`}
        ${subTab === 'pvp' && activeChar === -1 && html`<${WowRosterView} kind="pvp" characters=${characters} charCacheRef=${charCacheRef} addon=${addon} onPick=${setActiveChar} dataTick=${dataTick} />`}
        ${subTab === 'pve' && activeChar !== -1 && html`<${WowPVE}      character=${characters[activeChar]} charCacheRef=${charCacheRef} dataTick=${dataTick} addon=${addon} />`}
        ${subTab === 'pvp' && activeChar !== -1 && html`<${WowPVP}      character=${characters[activeChar]} charCacheRef=${charCacheRef} dataTick=${dataTick} />`}
        ${subTab === 'group'   && html`<${WowGroup} addon=${addon} addonErr=${addonErr} onReload=${loadAddon} game=${isForever ? 'forever' : 'retail'} roster=${characters} charCacheRef=${charCacheRef} onOpenChar=${c => { const i = characters.findIndex(x => (x.flavor || 'retail') === (isForever ? 'forever' : 'retail') && (x.display_name || x.name || '').toLowerCase() === (c.name || '').toLowerCase()); if (i >= 0) { setActiveChar(i); setSubTab('world'); } }} />`}
        ${subTab === 'keys'    && html`<${WowKeys}  addon=${addon} addonErr=${addonErr} onReload=${loadAddon} />`}
        ${subTab === 'pulls'   && html`<${WowPulls} />`}
        ${subTab === 'account' && html`<${WowAccount} me=${me} characters=${characters} onRefresh=${loadCharacters} privacy=${privacy} onPrivacyChange=${setPrivacy} game=${game} />`}
        ${(HOST.extraTabs || []).some(t => t.id === subTab) && html`<div id="wow-host-panel" ref=${el => { if (el && HOST.onHostTab) HOST.onHostTab(subTab, game); }}></div>`}
      `}
    </div>
  `;
}