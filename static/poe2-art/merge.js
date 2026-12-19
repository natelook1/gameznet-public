// Several .build files (one per act, as guide sites offer them) into one that changes by level.
// Used by the add form in poe2.html; test/poe2-merge.test.js runs it in Node.
(function () {
  const MAX = 100, MAX_FILE = 512 * 1024, MAX_ZIP = 5 * 1024 * 1024, MAX_PARTS = 20;
  const int = v => v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null;

  // Same reading as interval() in poe2-builds.js: ends included, one number means "from there on".
  function interval(v) {
    const a = v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).map(int);
    if (!a.length || a.length > 2 || a.some(x => x === null || x < 0)) return [1, MAX];
    const lim = x => Math.max(1, Math.min(MAX, x)), from = lim(a[0]), to = a.length === 2 ? lim(a[1]) : MAX;
    return from <= to ? [from, to] : [to, from];
  }
  const clamp = (v, [a, b]) => { const [f, t] = interval(v), x = Math.max(a, f), y = Math.min(b, t); return x <= y ? [x, y] : null; };

  // The level a file starts at, from its name; null when the name doesn't say.
  // Acts 1-4: the level of the act's first areas (static/poe2-route.json). Acts 5 and 6 have none there: spread up to 65.
  const ACT = { 1: 1, 2: 15, 3: 30, 4: 42, 5: 52, 6: 58 }, ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
  function guessLevel(name) {
    const s = String(name || '').replace(/_/g, ' ');
    let m = /\b(?:levels?|lvls?|lv)\W{0,2}(\d{1,3})(?!\d)/i.exec(s);
    if (!m && !/\bacts?\b/i.test(s)) { m = /(?<![\d.])(\d{1,3})\s*[-–]\s*(\d{1,3})(?![\d.])/.exec(s); if (m && !(+m[1] < +m[2] && +m[2] <= MAX)) m = null; }
    if (m && +m[1] <= MAX) return Math.max(1, +m[1]);
    m = /\bacts?\s*(?:([1-6])(?!\d)|(vi|iv|v|i{1,3})\b)/i.exec(s);
    if (m) return ACT[m[1] || ROMAN[m[2].toLowerCase()]];
    if (/\b(?:maps?|mapping|end\s?game)\b/i.test(s)) return 65;
    if (/\b(?:campaign|levell?ing)\b/i.test(s)) return 1;
    return null;
  }
  // What is left of a name without its stage: "🔰Act 2-3 - SHRED Druid" -> "SHRED Druid".
  const plainName = n => String(n || '').replace(/\b(?:acts?\s*(?:[1-6](?:\s*[-–&]\s*[1-6])?|(?:vi|iv|v|i{1,3})\b)|(?:levels?|lvls?|lv)\W{0,2}\d{1,3}(?:\s*[-–]\s*\d{1,3})?\+?|early maps?|maps?|mapping|end\s?game)/i, ' ')
    .replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '').trim();

  // ─── Zip: only what a guide download needs (stored or deflated, no password) ───
  async function inflate(bytes, limit, kind = 'deflate-raw') {
    const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(kind)).getReader(), out = [];
    for (let n = 0; ;) {
      const { done, value } = await rd.read();
      if (done) return new Uint8Array(await new Blob(out).arrayBuffer());
      if ((n += value.length) > limit) { rd.cancel().catch(() => {}); throw new Error('too big (512 KB at most)'); }
      out.push(value);
    }
  }
  async function unzip(buf) {
    const d = new DataView(buf), all = new Uint8Array(buf), bad = () => new Error('That zip can\'t be read');
    let e = buf.byteLength - 22;
    while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw bad();
    const files = [], skipped = [];
    let p = d.getUint32(e + 16, true);
    try {
      for (let i = d.getUint16(e + 10, true); i > 0; i--) {
        if (d.getUint32(p, true) !== 0x02014b50) throw bad();
        const flags = d.getUint16(p + 8, true), method = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), at = d.getUint32(p + 42, true);
        const nameLen = d.getUint16(p + 28, true), name = new TextDecoder().decode(all.subarray(p + 46, p + 46 + nameLen)).split(/[\\/]/).pop();
        const path = new TextDecoder().decode(all.subarray(p + 46, p + 46 + nameLen));
        p += 46 + nameLen + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
        if (!/\.(build|json)$/i.test(name) || /^\._/.test(name) || /^__MACOSX\//.test(path)) continue;
        if (files.length >= MAX_PARTS) throw new Error(`Too many files in that zip (${MAX_PARTS} at most)`);
        const start = at + 30 + d.getUint16(at + 26, true) + d.getUint16(at + 28, true), data = all.subarray(start, start + size);
        try {
          if (flags & 1) throw new Error('password protected');
          if (method !== 0 && method !== 8) throw new Error('packed in a way this page can\'t read');
          if (method === 0 && size > MAX_FILE) throw new Error('too big (512 KB at most)');
          files.push({ name, text: new TextDecoder().decode(method ? await inflate(data, MAX_FILE) : data) });
        } catch (x) { skipped.push(`${name}: ${/too big|password|packed/.test(x.message) ? x.message : 'damaged'}`); }
      }
    } catch (x) { throw x instanceof RangeError ? bad() : x; }
    return { files, skipped };
  }

  // Chosen files -> { parts, skipped, text }. `text` is a lone file as it is (it may also be a PoB code).
  async function read(list) {
    const files = [], skipped = []; let zipName = null;
    for (const f of list) {
      if (/\.zip$/i.test(f.name)) {
        if (f.size > MAX_ZIP) throw new Error('That zip is too big (5 MB at most)');
        const z = await unzip(await f.arrayBuffer());
        files.push(...z.files); skipped.push(...z.skipped); zipName ||= f.name.replace(/\.zip$/i, '');
      } else {
        if (f.size > MAX_FILE) throw new Error(`${f.name} is too big (512 KB at most)`);
        files.push({ name: f.name, text: await f.text() });
      }
    }
    if (!files.length) throw new Error(skipped.length ? skipped.join('. ') : 'No .build files in there');
    if (files.length === 1) return { parts: [], skipped, text: files[0].text };
    if (files.length > MAX_PARTS) throw new Error(`Too many files (${MAX_PARTS} at most)`);
    const parts = [];
    for (const f of files) {
      let b = null; try { b = JSON.parse(f.text.replace(/^\uFEFF/, '')); } catch {}
      if (!b || typeof b !== 'object' || typeof b.name !== 'string' || ![b.passives, b.skills, b.inventory_slots].some(Array.isArray)) { skipped.push(`${f.name}: not a .build file`); continue; }
      const file = f.name.replace(/\.(build|json|txt)$/i, '');
      parts.push({ name: file, build: b, text: f.text, from: guessLevel(file) ?? guessLevel(b.name) });
    }
    if (!parts.length) throw new Error('None of those are .build files');
    // Two files can't start at the same level: the second is left for the person to fill in.
    const seen = new Set();
    for (const p of parts) { if (seen.has(p.from)) p.from = null; else if (p.from !== null) seen.add(p.from); }
    parts.sort((a, b) => (a.from ?? MAX + 1) - (b.from ?? MAX + 1));
    return { parts, skipped, name: plainName(zipName) || plainName(parts[0].build.name) };
  }

  // [from, to] of each part, in the order given; null where the level is missing.
  function ranges(parts) {
    const starts = parts.map(p => p.from).filter(x => x !== null).sort((a, b) => a - b);
    return parts.map(p => p.from === null ? null : [p.from, (starts.find(s => s > p.from) ?? MAX + 1) - 1]);
  }

  // One build: each file counts for its own levels only. What stays the same from one file to the next is one entry.
  function join(parts, name) {
    if (parts.some(p => !Number.isInteger(p.from) || p.from < 1 || p.from > MAX)) throw new Error('Give every file the level it starts at (1 to 100)');
    if (new Set(parts.map(p => p.from)).size < parts.length) throw new Error('Two files start at the same level');
    parts = [...parts].sort((a, b) => a.from - b.from);
    if (parts[0].from !== 1) throw new Error('One of the files has to start at level 1');
    const base = p => String(p.build.ascendancy || '').replace(/\d.*$/, '');
    const classes = [...new Set(parts.map(base).filter(Boolean))];
    if (classes.length > 1) throw new Error(`These files are for different classes (${classes.join(', ')})`);
    const R = ranges(parts);
    const bare = o => { const { level_interval, support_skills, ...rest } = o; return JSON.stringify([rest, (support_skills || []).map(s => { const { level_interval: _, ...r } = s; return r; })]); };
    const list = key => {
      const out = [], last = new Map();   // last: entries that run to the end of the file before
      parts.forEach((p, i) => {
        const r = R[i], open = new Map();
        for (const x of p.build[key] || []) {
          const src = typeof x === 'string' ? { id: x } : x;
          if (!src || typeof src !== 'object') throw new Error(`${p.name}: not a valid .build file`);
          const iv = clamp(src.level_interval, r); if (!iv) continue;
          const o = { ...src, level_interval: iv };
          if (Array.isArray(src.support_skills)) o.support_skills = src.support_skills.map(s => { const q = typeof s === 'string' ? { id: s } : s, v = clamp(q?.level_interval, iv); return v && { ...q, level_interval: v }; }).filter(Boolean);
          const k = bare(o), prev = (last.get(k) || []).find(e => !e.used && iv[0] === r[0] && (o.support_skills || []).every((s, j) => s.level_interval[0] === r[0] && e.o.support_skills[j].level_interval[1] === r[0] - 1));
          let e;
          if (prev) { prev.used = true; e = { o: prev.o }; e.o.level_interval[1] = iv[1]; (o.support_skills || []).forEach((s, j) => { e.o.support_skills[j].level_interval[1] = s.level_interval[1]; }); }
          else { e = { o }; out.push(o); }
          if (iv[1] === r[1]) open.set(k, [...(open.get(k) || []), e]);
        }
        last.clear(); for (const [k, v] of open) last.set(k, v);
      });
      for (const o of out) for (const s of o.support_skills || []) if (s.level_interval[0] === o.level_interval[0] && s.level_interval[1] === o.level_interval[1]) delete s.level_interval;
      return out;
    };
    const first = k => parts.find(p => p.build[k])?.build[k];
    const b = { ...parts[0].build, name: String(name || plainName(parts[0].build.name) || parts[0].build.name).slice(0, 80) };
    for (const k of ['author', 'link']) if (first(k)) b[k] = first(k);
    const asc = parts.map(p => p.build.ascendancy).filter(Boolean).pop(); if (asc) b.ascendancy = asc;   // early files may only know the class
    for (const k of ['passives', 'skills', 'inventory_slots']) b[k] = list(k);
    const text = JSON.stringify(b);
    if (new Blob([text]).size > MAX_FILE) throw new Error('Together these files are too big (512 KB at most)');
    return text;
  }

  // The base class a .build file or a Path of Building code is for; null when it doesn't say (or is a link).
  async function classOf(text) {
    const s = String(text || '').replace(/^\uFEFF/, '').trim();
    try {
      if (s[0] === '{') return String(JSON.parse(s).ascendancy || '').replace(/\d.*$/, '') || null;
      if (!/^[\w+/=\s-]{20,}$/.test(s)) return null;
      const bin = atob(s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
      const xml = new TextDecoder().decode(await inflate(Uint8Array.from(bin, c => c.charCodeAt(0)), 8 * 1024 * 1024, 'deflate'));
      return /<Build\b[^>]*\bclassName="([^"]+)"/.exec(xml)?.[1] || null;
    } catch { return null; }
  }

  const api = { read, join, ranges, guessLevel, plainName, classOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.GznMerge = api;
})();
