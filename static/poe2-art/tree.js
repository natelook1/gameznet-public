// PoE2 passive tree for poe2.html: preview, full view and planner. Plain canvas,
// no framework. tree.json is GGG's own tree export made smaller (see
// tools/build_poe2_names.js); the icon sheet comes from the same export through
// jsDelivr, and without it the tree still draws as coloured dots.
// Game data and art (c) Grinding Gear Games.
window.GznTree = (() => {
  const C = { line: '#3a3f49', dim: '#59606d', on: '#d8b15e', add: '#63d08a', drop: '#e0655b', ws1: '#7fd0c8', ws2: '#c58af0', path: '#8fc2ff', find: '#ff8fd0' };
  const R = { '': 26, a: 24, n: 40, k: 56, j: 38, s: 30, c: 60 };   // node radius by kind, in tree units
  const KIND = { n: 'Notable', k: 'Keystone', j: 'Jewel socket', a: 'Attribute, your choice' };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let T = null, sheet = null, loading = null;
  const redraws = new Set();   // open views to draw again once the icons are in

  function load() {
    return loading ||= (async () => {
      const r = await fetch('poe2-art/tree.json');
      if (!r.ok) throw new Error('tree ' + r.status);
      const t = await r.json();
      // Each ascendancy sits outside the tree in the export; the game shows it in the middle.
      const box = {};
      for (const n of t.nodes) if (n[7]) {
        const b = box[n[7]] ||= [1e9, 1e9, -1e9, -1e9];
        b[0] = Math.min(b[0], n[4]); b[1] = Math.min(b[1], n[5]); b[2] = Math.max(b[2], n[4]); b[3] = Math.max(b[3], n[5]);
      }
      for (const k in box) box[k] = [(box[k][0] + box[k][2]) / 2, (box[k][1] + box[k][3]) / 2];
      const N = t.nodes.map(([id, hash, name, kind, x, y, icon, asc, stats, keys, locks]) => ({ id, hash, name, kind, x: x - (box[asc]?.[0] || 0), y: y - (box[asc]?.[1] || 0), icon, asc, stats, keys: keys || [], locks: locks || [] }));
      const adj = N.map(() => []);
      const E = t.edges.map(([a, b, cx, cy]) => {
        adj[a].push(b); adj[b].push(a);
        const e = { a, b, asc: N[a].asc };
        if (cx !== undefined) {
          const o = box[e.asc] || [0, 0], x = cx - o[0], y = cy - o[1];
          const s = Math.atan2(N[a].y - y, N[a].x - x), d = Math.atan2(N[b].y - y, N[b].x - x) - s;
          e.arc = [x, y, Math.hypot(N[a].x - x, N[a].y - y), s, s + Math.atan2(Math.sin(d), Math.cos(d))];   // the short way round
        }
        return e;
      });
      const ascStart = {}; N.forEach((n, i) => { if (n.kind === 's') ascStart[n.asc] = i; });
      T = { ...t, N, E, adj, ascStart, at: new Map(N.map((n, i) => [n.id, i])) };
      const img = new Image(); img.referrerPolicy = 'no-referrer';
      img.onload = () => { sheet = img; redraws.forEach(f => f()); };
      img.src = t.sheet;
      return T;
    })().catch(e => { loading = null; throw e; });
  }

  // What a class sees on a node (a few near the start differ per class).
  const look = (i, cls) => { const o = T.over[cls]?.[i]; return o ? { name: o[0], icon: o[1], stats: o[2] } : T.N[i]; };
  const indexOf = id => T.at.get(id) ?? T.alias[id]?.[0];
  const ascOf = (asc, ids) => T.asc[asc] ? asc : (ids || []).map(id => T.N[indexOf(id)]?.asc).find(Boolean) || null;
  function resolve(ids) {
    const on = new Set(), missing = [], option = new Map();
    for (const id of ids || []) {
      const i = indexOf(id);
      if (i === undefined) missing.push(id);
      else { on.add(i); if (!T.at.has(id)) option.set(i, T.alias[id]); }
    }
    return { on, missing, option };
  }
  // Some nodes only open up once others are taken (Oracle's hidden paths).
  const unlocked = (i, on) => T.N[i].locks.every(k => on.has(k));
  // Oracle's Entwined Realities: small nodes and notables near a taken keystone need no path.
  const FREE = 'AscendancyDruid1Notable1';
  const free = (i, on) => on.has(T.at.get(FREE)) && T.N[i].kind !== 'k' && T.N[i].keys.some(k => on.has(k));
  const isMain = i => !T.N[i].asc && T.N[i].kind !== 'c';
  const big = i => 'nkj'.includes(T.N[i].kind || '-');
  const startsOf = (cls, asc) => [T.starts[cls], T.ascStart[asc]].filter(i => i !== undefined);
  // Shortest way from the set `from` to the first node `goal` accepts, through nodes `via` accepts.
  function path(from, goal, via) {
    const prev = new Map(), q = []; let h = 0;
    for (const i of from) { prev.set(i, -1); q.push(i); }
    while (h < q.length) {
      const i = q[h++];
      if (prev.get(i) !== -1 && goal(i)) { const p = []; for (let x = i; prev.get(x) !== -1; x = prev.get(x)) p.push(x); return p.reverse(); }
      for (const j of T.adj[i]) if (!prev.has(j) && !'cs'.includes(T.N[j].kind || '-') && via(j)) { prev.set(j, i); q.push(j); }
    }
    return null;
  }
  // A workable order for the nodes in `after` that aren't in `before`: the nearest notable, keystone or
  // jewel socket first, each with the points on the way. The files hold no order, so this is ours.
  function order(before, after, cls) {
    const a = new Set([...after].filter(isMain)), have = [...before].filter(i => a.has(i)), todo = new Set([...a].filter(i => !before.has(i)));
    const steps = [], alone = [], roots = new Set([T.starts[cls], ...have].filter(i => i !== undefined));
    while (todo.size) {
      let p = path(roots, big, j => todo.has(j)) || path(roots, () => true, j => todo.has(j));
      if (!p) { const f = [...todo].filter(j => free(j, after)); if (f.length) p = [f.find(big) ?? f[0]]; }
      if (!p) {
        // A gap: on this patch's tree the build doesn't join up. Add the fewest nodes that close it.
        const g = path(roots, j => todo.has(j), j => isMain(j) && unlocked(j, after));
        if (!g) { steps.push({ nodes: [...todo], goal: null, loose: true }); break; }
        // A single notable or socket far from everything isn't walked to: gear can grant it.
        const end = g.pop(); if (g.length > 2 && 'nj'.includes(T.N[end].kind || '-') && !T.adj[end].some(i => after.has(i))) { alone.push(end); todo.delete(end); continue; }
        steps.push({ nodes: g, goal: null, bridge: true }); g.forEach(i => roots.add(i)); continue;
      }
      const end = p[p.length - 1], last = steps[steps.length - 1];
      if (!big(end) && last && last.goal === null && !last.bridge) last.nodes.push(...p); else steps.push({ nodes: p, goal: big(end) ? end : null });
      for (const i of p) { todo.delete(i); roots.add(i); }
    }
    if (alone.length) steps.push({ nodes: alone, goal: null, alone: true });
    let n = 0; for (const s of steps) { if (s.alone) continue; s.from = n + 1; n += s.nodes.length; s.to = n; }
    return steps;
  }

  // ─── HTML pieces ───────────────────────────────────────────────────────────
  function sprite(i, size, cls) {
    const f = T.icons[look(i, cls).icon]; if (!f) return '';
    const k = size / f[2];
    return `<i class="tsp" style="width:${size}px;height:${size}px;background:url('${esc(T.sheet)}') ${-f[0] * k}px ${-f[1] * k}px/${1176 * k}px auto"></i>`;
  }
  const nodeHtml = (i, cls, size = 20) => `<span class="tnd k${T.N[i].kind}" title="${esc(look(i, cls).stats.map(s => T.stats[s]).join('\n'))}">${sprite(i, size, cls)}${esc(look(i, cls).name)}</span>`;
  const orderHtml = (steps, cls) => `<ol class="tord">${steps.map(s => `<li><b>${s.alone ? '·' : s.from === s.to ? s.from : `${s.from}–${s.to}`}</b><span>${s.alone ? '<em>No path in the file; may come from gear, like an anointed amulet:</em> ' : s.loose ? 'Not joined to the rest: ' : s.bridge ? '<em>Missing from the file, needed to get on:</em> ' : ''}${s.goal !== null ? nodeHtml(s.goal, cls)
    : s.nodes.slice(0, s.alone ? 99 : 4).map(i => nodeHtml(i, cls)).join(' ') + (s.nodes.length > 4 && !s.alone ? ` and ${s.nodes.length - 4} more` : '')}</span></li>`).join('')}</ol>`;

  // ─── Drawing ───────────────────────────────────────────────────────────────
  // st: see state(); v: { x, y, k } = the tree point in the middle and pixels per unit.
  function draw(cv, st, v) {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight, g = cv.getContext('2d');
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0a0c10'; g.fillRect(0, 0, W, H);
    g.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * (W / 2 - v.x * v.k), dpr * (H / 2 - v.y * v.k));
    const hw = W / 2 / v.k + 400, hh = H / 2 / v.k + 400;
    const seen = n => (!n.asc || n.asc === st.asc) && Math.abs(n.x - v.x) < hw && Math.abs(n.y - v.y) < hh;
    if (st.asc) {
      const r = g.createRadialGradient(0, 0, 100, 0, 0, 1350); r.addColorStop(0, '#2a2231'); r.addColorStop(1, '#0a0c10');
      g.fillStyle = r; g.beginPath(); g.arc(0, 0, 1350, 0, 7); g.fill();
    }
    const lit = i => st.on.has(i) || st.start.has(i), gone = i => !!st.drop?.has(i), way = i => !!st.path?.has(i) || st.gap.has(i);
    // The colour of a lit line, or null for a plain one. Lit lines are drawn last, so they lie on top.
    const colour = ({ a, b }) => {
      if (lit(a) && lit(b)) {
        if (st.add?.has(a) || st.add?.has(b)) return C.add;
        const set = st.ws.get(a) || st.ws.get(b); return set ? C['ws' + set] : C.on;
      }
      if ((way(a) || way(b)) && (way(a) || lit(a)) && (way(b) || lit(b))) return C.path;
      if ((gone(a) || gone(b)) && (gone(a) || lit(a)) && (gone(b) || lit(b))) return C.drop;
      return null;
    };
    const by = new Map();
    for (const e of T.E) {
      if ((e.asc && e.asc !== st.asc) || (!seen(T.N[e.a]) && !seen(T.N[e.b]))) continue;
      const c = colour(e) || ''; if (!by.has(c)) by.set(c, []); by.get(c).push(e);
    }
    for (const [c, list] of [...by].sort((x, y) => (x[0] ? 1 : 0) - (y[0] ? 1 : 0))) {
      g.strokeStyle = c || C.line; g.lineWidth = c ? Math.max(14, 2 / v.k) : Math.max(6, 0.8 / v.k); g.beginPath();
      for (const { a, b, arc } of list) {
        if (arc) { g.moveTo(arc[0] + arc[2] * Math.cos(arc[3]), arc[1] + arc[2] * Math.sin(arc[3])); g.arc(arc[0], arc[1], arc[2], arc[3], arc[4], arc[4] < arc[3]); }
        else { g.moveTo(T.N[a].x, T.N[a].y); g.lineTo(T.N[b].x, T.N[b].y); }
      }
      g.stroke();
    }
    const far = v.k < 0.09;   // too small for icons: dots
    T.N.forEach((n, i) => {
      if (!seen(n)) return;
      const on = lit(i), found = !!st.find?.has(i), hot = on || found || gone(i) || way(i);
      const col = found ? C.find : on ? (st.add?.has(i) ? C.add : st.ws.has(i) ? C['ws' + st.ws.get(i)] : C.on) : way(i) ? C.path : gone(i) ? C.drop : C.dim;
      const r = R[n.kind] * (hot && far ? 1.5 : 1);
      g.beginPath(); g.arc(n.x, n.y, Math.max(r, (hot ? 2.2 : 0.8) / v.k), 0, 7);
      if (n.kind === 'c') { g.fillStyle = st.start.has(i) ? C.on : '#1c212a'; g.fill(); return; }
      const f = !far && sheet && T.icons[look(i, st.cls).icon];
      if (f) {
        g.fillStyle = '#12151b'; g.fill();
        g.save(); g.clip(); g.globalAlpha = hot ? 1 : 0.42; g.drawImage(sheet, f[0], f[1], f[2], f[3], n.x - r, n.y - r, 2 * r, 2 * r); g.restore();
        g.beginPath(); g.arc(n.x, n.y, r, 0, 7); g.lineWidth = hot ? 9 : 4; g.strokeStyle = col; g.stroke();
      } else { g.fillStyle = col; g.fill(); }
      if (i === st.hover) { g.beginPath(); g.arc(n.x, n.y, r + 12, 0, 7); g.lineWidth = 5; g.strokeStyle = '#fff'; g.stroke(); }
      const num = v.k > 0.16 && st.num?.get(i);
      if (num) {
        g.font = `bold ${Math.max(26, 11 / v.k)}px "Segoe UI", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.lineWidth = 9; g.strokeStyle = '#000'; g.strokeText(num, n.x + r * 0.75, n.y + r * 0.8); g.fillStyle = '#fff'; g.fillText(num, n.x + r * 0.75, n.y + r * 0.8);
      }
    });
  }
  function fit(cv, set, max = 0.42) {
    const p = [...set].map(i => T.N[i]); if (!p.length) return { x: 0, y: 0, k: 0.12 };
    const x = p.map(n => n.x), y = p.map(n => n.y), a = Math.min(...x), b = Math.max(...x), c = Math.min(...y), d = Math.max(...y);
    return { x: (a + b) / 2, y: (c + d) / 2, k: Math.min(max, (cv.clientWidth || 300) / (b - a + 400), (cv.clientHeight || 200) / (d - c + 400)) };
  }
  const shown = st => new Set([...st.on, ...(st.drop || []), ...st.start, ...st.gap]);
  // o: { cls, asc, ids, before, ws }. `before` (ids of the stage before) marks what is new and what goes.
  function state(o) {
    const cur = resolve(o.ids), asc = ascOf(o.asc, o.ids), prev = o.before ? resolve(o.before).on : null;
    const st = { on: cur.on, missing: cur.missing, option: cur.option, asc, cls: o.cls || T.asc[asc]?.cls, ws: new Map(), add: null, drop: null };
    for (const [id, set] of Object.entries(o.ws || {})) { const i = indexOf(id); if (cur.on.has(i)) st.ws.set(i, set); }
    st.start = new Set(startsOf(st.cls, asc));
    if (prev) { st.add = new Set([...st.on].filter(i => !prev.has(i))); st.drop = new Set([...prev].filter(i => !st.on.has(i))); }
    st.steps = order(prev || new Set(), st.on, st.cls);
    st.gap = new Set(st.steps.flatMap(s => s.bridge ? s.nodes : []));
    st.num = new Map(st.steps.flatMap(s => s.loose || s.alone ? [] : s.nodes.map((i, n) => [i, s.from + n])));
    return st;
  }
  // Small still picture of a build for a card.
  async function preview(cv, o) {
    try { await load(); } catch { cv.style.display = 'none'; return; }
    const st = { ...state(o), num: null };
    const paint = () => { if (!cv.isConnected) { redraws.delete(paint); return; } draw(cv, st, fit(cv, shown(st))); };
    // Drawn whenever it gets a size: a card on a hidden tab has none until the tab opens.
    const size = new ResizeObserver(() => { if (!cv.isConnected) size.disconnect(); else if (cv.clientWidth) paint(); });
    size.observe(cv); if (!sheet) redraws.add(paint);
  }

  // ─── Full view and planner ─────────────────────────────────────────────────
  // o: { title, cls, asc, stages: [{ from, to, ids, ws }], stage, onClose?,
  //      plan?: { raw (the parsed .build or null), name, saves: [[key, label]], save(key, build) } }
  async function open(o) {
    document.querySelector('.tov')?._close();
    const box = document.createElement('div'); box.className = 'tov'; box.tabIndex = -1;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Passive tree');
    box.innerHTML = `<div class="tbar"><b class="ttl"></b><span class="stg"></span><input class="tfind" type="search" placeholder="Find a node or stat" aria-label="Find a node or stat"><button data-z="1" aria-label="Zoom in">+</button><button data-z="-1" aria-label="Zoom out">−</button><button data-z="0">Fit</button><button data-x="1">Close</button></div>
      <div class="tmain"><div class="tcv"><canvas></canvas><div class="ttip"></div><div class="tmsg">Loading the tree…</div></div><aside class="tside"></aside></div>`;
    document.body.append(box); box.focus();
    const $ = s => box.querySelector(s), cv = $('canvas'), tip = $('.ttip'), flow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    let st = null, v = null, at = Math.max(0, Math.min(o.stage || 0, o.stages.length - 1)), frame = 0, hover = -1, plan = null, undo = [], err = '', busy = false, saved = true;
    const paint = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (st) draw(cv, { ...st, hover }, v); }); };
    const size = new ResizeObserver(paint); size.observe(cv);
    const key = e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      else if (plan && (e.ctrlKey || e.metaKey) && e.key === 'z' && e.target.tagName !== 'INPUT') { e.preventDefault(); goBack(); }
    };
    function close(force) {
      if (force !== true && !saved && !confirm('Close the planner? Your changes are not saved.')) return;
      redraws.delete(paint); size.disconnect(); document.removeEventListener('keydown', key, true);
      document.body.style.overflow = flow; box.remove(); o.onClose?.();
    }
    box._close = () => close(true);
    document.addEventListener('keydown', key, true);
    $('[data-x]').onclick = close;
    try { await load(); } catch { $('.tmsg').textContent = 'Couldn\'t load the passive tree. Close this and try again.'; return; }
    if (!box.isConnected) return;
    $('.tmsg').remove(); redraws.add(paint);

    const asc = ascOf(o.asc, o.stages.flatMap(s => s.ids)), cls = o.cls || T.asc[asc]?.cls, roots = startsOf(cls, asc);
    // `was` is what the file had, so untouched nodes can be written back exactly as they were.
    if (o.plan) plan = { name: o.plan.name, stages: o.stages.map(s => { const r = resolve(s.ids); return { from: s.from, to: s.to, ws: s.ws, on: r.on, was: new Set(r.on), missing: r.missing }; }) };
    const stages = () => plan ? plan.stages : o.stages;
    const idsOf = s => plan ? [...s.on].map(i => T.N[i].id) : s.ids;
    function refresh(refit) {
      const s = stages()[at], find = st?.find;
      st = state({ cls, asc, ids: idsOf(s), ws: s.ws, before: at > 0 ? idsOf(stages()[at - 1]) : null });
      st.find = find; if (plan) st.missing = s.missing;
      if (refit || !v) v = fit(cv, shown(st));
      side(); paint();
    }
    function side() {
      const main = [...st.on].filter(isMain), ws = main.filter(i => st.ws.has(i)).length, ap = [...st.on].filter(i => T.N[i].asc && T.N[i].kind !== 's');
      const drop = [...(st.drop || [])].filter(i => T.N[i].kind !== 's'), added = [...(st.add || [])].filter(i => T.N[i].kind !== 's').length, miss = st.missing.length;
      $('.ttl').textContent = (plan ? 'Planner: ' : '') + o.title;
      $('.stg').innerHTML = stages().length > 1 ? stages().map((s, i) => `<button data-st="${i}"${i === at ? ' class="on"' : ''}>${s.from}–${s.to}</button>`).join('') : '';
      const keys = [[C.on, 'taken'], ...(st.add ? [[C.add, 'new in this stage'], [C.drop, 'refund']] : []), ...(st.ws.size ? [[C.ws1, 'weapon set 1'], [C.ws2, 'weapon set 2']] : []), ...(st.gap.size ? [[C.path, 'missing from the file']] : [])];
      $('.tside').innerHTML = `<div class="sub"><b>${main.length}</b> passives${ws ? ` (${ws} on weapon set points)` : ''}, <b>${ap.length}</b> ascendancy${added ? `, <b style="color:${C.add}">${added} new</b>` : ''}${drop.length ? `, <b style="color:${C.drop}">${drop.length} refunded</b>` : ''}</div>
        <div class="tkey">${keys.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</div>
        ${miss ? `<div class="warn">${miss} node${miss === 1 ? '' : 's'} in this build ${miss === 1 ? 'is' : 'are'} not on the ${esc(T.version)} tree, so the file was made for an older patch.</div>` : ''}
        ${st.gap.size ? `<div class="warn">The path has a gap on this patch's tree: ${st.gap.size} extra node${st.gap.size === 1 ? '' : 's'} needed (blue).</div>` : ''}
        ${plan ? planHtml() : ''}
        ${ap.length ? `<h4>Ascendancy <span>the file doesn't say when to take these</span></h4><div class="tlist">${ap.map(i => nodeHtml(i, cls)).join('')}</div>` : ''}
        ${st.steps.length ? `<h4>Suggested order <span>by GamezNET, nearest notable first; not from the file</span></h4>${orderHtml(st.steps, cls)}` : ''}
        ${drop.length ? `<h4>Refund</h4><div class="tlist">${drop.map(i => nodeHtml(i, cls)).join('')}</div>` : ''}`;
    }
    const planHtml = () => `<div class="tplan"><div class="sub">Click a node to take it and the shortest way there. Click a taken one to drop it.${plan.stages.length > 1 ? ' Changes carry on into the later stages.' : ''} The planner doesn't limit your points.</div>
      <div class="act"><button data-p="undo"${undo.length ? '' : ' disabled'}>Undo</button><button data-p="clear"${st.on.size ? '' : ' disabled'}>Clear</button></div>
      <div class="act"><label>New stage from level <input type="number" min="2" max="100" class="tlv"></label><button data-p="split">Add stage</button></div>
      <label class="tnm">Name <input class="tname" maxlength="80" value="${esc(plan.name)}"></label>
      <div class="act">${o.plan.saves.map(([k, l]) => `<button data-save="${esc(k)}"${busy ? ' disabled' : ''}>${esc(l)}</button>`).join('')}</div>${err ? `<div class="err">${esc(err)}</div>` : ''}</div>`;

    function snap() {
      undo.push({ at, stages: plan.stages.map(s => ({ ...s, on: new Set(s.on), was: new Set(s.was) })) });
      if (undo.length > 60) undo.shift();
      saved = false; err = '';
    }
    function goBack() { const u = undo.pop(); if (!u) return; at = u.at; plan.stages = u.stages; refresh(); }
    // The main tree and the ascendancy are separate, so a way never crosses between them.
    const wayTo = i => { const on = plan.stages[at].on, own = x => T.N[x].asc === T.N[i].asc && unlocked(x, on); if (free(i, on)) return [i]; return path(new Set([...plan.stages[at].on, ...roots].filter(own)), x => x === i, own); };
    const reach = on => { const ok = new Set([...roots, ...[...on].filter(i => free(i, on))]), q = [...ok]; while (q.length) for (const j of T.adj[q.pop()]) if (on.has(j) && !ok.has(j)) { ok.add(j); q.push(j); } return ok; };
    function toggle(i) {
      const n = T.N[i]; if (n.kind === 'c' || n.kind === 's') return;
      if (plan.stages[at].on.has(i)) {
        snap();
        for (const s of plan.stages.slice(at)) {
          // Also drop what only hung on this node; nodes that were loose before stay.
          const was = reach(s.on); s.on.delete(i);
          const now = reach(s.on); for (const x of [...s.on]) if (was.has(x) && !now.has(x)) s.on.delete(x);
          if (n.asc && ![...s.on].some(x => T.N[x].asc && T.N[x].kind !== 's')) s.on.delete(T.ascStart[n.asc]);
        }
      } else {
        const p = wayTo(i); if (!p) { err = 'That node can\'t be reached from here.'; return side(); }
        snap();
        for (const s of plan.stages.slice(at)) { p.forEach(x => s.on.add(x)); if (n.asc) s.on.add(T.ascStart[n.asc]); }
      }
      refresh();
    }
    // Back to the .build format. Entries nobody touched stay exactly as they were in the file.
    function toBuild(name) {
      const raw = o.plan.raw ? JSON.parse(JSON.stringify(o.plan.raw)) : { ascendancy: asc }, old = raw.passives || [], idOf = e => typeof e === 'string' ? e : e.id;
      const touched = new Set(), first = new Map();
      for (const s of plan.stages) for (const i of new Set([...s.on, ...s.was])) if (s.on.has(i) !== s.was.has(i)) touched.add(i);
      for (const e of old) if (typeof e === 'object' && !first.has(e.id)) first.set(e.id, e);
      const out = old.filter(e => !touched.has(indexOf(idOf(e))));
      for (const i of touched) for (let a = 0; a < plan.stages.length; a++) {
        if (!plan.stages[a].on.has(i)) continue;
        let b = a; while (plan.stages[b + 1]?.on.has(i)) b++;
        const id = T.N[i].id, e = { ...first.get(id), id }, from = plan.stages[a].from, to = plan.stages[b].to;
        delete e.level_interval; if (from > 1 || to < 100) e.level_interval = [from, to];
        out.push(e); a = b;
      }
      return { ...raw, name, passives: out };
    }

    box.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || !st) return;
      const d = b.dataset;
      if (d.st) { at = Number(d.st); refresh(true); }
      if (d.z === '0') { v = fit(cv, shown(st)); paint(); } else if (d.z) { v.k = clampK(v.k * (d.z > 0 ? 1.4 : 1 / 1.4)); paint(); }
      if (d.p === 'undo') goBack();
      if (d.p === 'clear') { snap(); for (const s of plan.stages.slice(at)) s.on = new Set(); refresh(); }
      if (d.p === 'split') {
        const l = Math.trunc(Number($('.tlv').value)), i = plan.stages.findIndex(s => l > s.from && l <= s.to);
        if (i < 0) { err = 'Type a level from 2 to 100 where no stage starts yet.'; return side(); }
        snap(); const s = plan.stages[i];
        plan.stages.splice(i, 1, { ...s, to: l - 1 }, { ...s, from: l, on: new Set(s.on), was: new Set(s.was) }); at = i + 1; refresh();
      }
      if (d.save && !busy) {
        plan.name = $('.tname').value.trim();
        err = !plan.name ? 'Give the build a name.' : plan.stages.some(s => s.on.size) ? '' : 'Take at least one passive first.';
        if (err) return side();
        busy = true; side();
        try { await o.plan.save(d.save, toBuild(plan.name)); close(true); } catch (x) { busy = false; err = x.message; side(); }
      }
    });
    box.addEventListener('input', e => {
      if (e.target.classList.contains('tname')) { plan.name = e.target.value; saved = false; }
      if (!e.target.classList.contains('tfind') || !st) return;
      const q = e.target.value.trim().toLowerCase(), text = i => [look(i, cls).name, ...look(i, cls).stats.map(s => T.stats[s])].join('\n').toLowerCase();
      st.find = q.length < 2 ? null : new Set(T.N.flatMap((n, i) => (n.asc && n.asc !== asc) || n.kind === 'c' || !text(i).includes(q) ? [] : [i]));
      if (st.find?.size) v = fit(cv, st.find, 0.3);
      paint();
    });

    // Mouse: wheel zooms, drag moves, click toggles. Touch: drag, pinch, tap.
    const clampK = k => Math.max(0.012, Math.min(1.2, k)), pts = new Map(); let moved = 0, pinch = 0;
    const world = e => { const r = cv.getBoundingClientRect(); return [v.x + (e.clientX - r.left - r.width / 2) / v.k, v.y + (e.clientY - r.top - r.height / 2) / v.k]; };
    const zoomAt = (e, k) => { const [x, y] = world(e), n = clampK(k); v = { x: x - (x - v.x) * v.k / n, y: y - (y - v.y) * v.k / n, k: n }; paint(); };
    function hit(e, slack) {
      const [x, y] = world(e); let best = -1, d = 1e9;
      T.N.forEach((n, i) => { if (n.asc && n.asc !== asc) return; const q = Math.hypot(n.x - x, n.y - y); if (q < Math.max(R[n.kind], slack / v.k) && q < d) { d = q; best = i; } });
      return best;
    }
    function showTip(e, i) {
      if (i < 0 || T.N[i].kind === 'c') { tip.style.display = 'none'; return; }
      const n = T.N[i], l = look(i, cls), opt = st.option.get(i), way = st.path?.size, num = st.num.get(i);
      tip.innerHTML = `<b>${esc(n.kind === 's' ? T.asc[n.asc]?.name || l.name : opt ? opt[1] : l.name)}</b>${KIND[n.kind] ? `<i>${KIND[n.kind]}</i>` : ''}${(opt ? opt[3] : l.stats).map(s => `<div>${esc(T.stats[s])}</div>`).join('')}
        ${num ? `<u>Suggested point ${num}${at > 0 ? ' of this stage' : ''}</u>` : ''}${st.ws.has(i) ? `<u>Weapon set ${st.ws.get(i)}</u>` : ''}${way ? `<u>${way} point${way === 1 ? '' : 's'} to take</u>` : ''}`;
      tip.style.display = 'block';
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      tip.style.left = Math.max(4, Math.min(x + 16, r.width - tip.offsetWidth - 6)) + 'px';
      tip.style.top = Math.max(4, y + 16 + tip.offsetHeight > r.height ? y - tip.offsetHeight - 12 : y + 16) + 'px';
    }
    cv.addEventListener('wheel', e => { e.preventDefault(); if (st) zoomAt(e, v.k * Math.exp(-e.deltaY * 0.0014)); }, { passive: false });
    cv.onpointerdown = e => { if (!st) return; cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, e); moved = pts.size === 1 ? 0 : 99; pinch = 0; };
    cv.onpointermove = e => {
      if (!st) return;
      const p = pts.get(e.pointerId);
      if (!p) {
        const i = hit(e, 5);
        if (i !== hover) { hover = i; st.path = plan && i >= 0 && !st.on.has(i) && !'cs'.includes(T.N[i].kind || '-') ? new Set(wayTo(i) || []) : null; paint(); }
        cv.style.cursor = plan && i >= 0 ? 'pointer' : 'grab';
        return showTip(e, i);
      }
      if (pts.size === 2) {
        const q = [...pts].find(([id]) => id !== e.pointerId)[1], d = Math.hypot(e.clientX - q.clientX, e.clientY - q.clientY);
        if (pinch) zoomAt({ clientX: (e.clientX + q.clientX) / 2, clientY: (e.clientY + q.clientY) / 2 }, v.k * d / pinch);
        pinch = d; pts.set(e.pointerId, e);
      } else if (moved > 6 || Math.hypot(e.clientX - p.clientX, e.clientY - p.clientY) > 6) {
        moved = 99; v = { ...v, x: v.x - (e.clientX - p.clientX) / v.k, y: v.y - (e.clientY - p.clientY) / v.k };
        tip.style.display = 'none'; pts.set(e.pointerId, e); paint();
      }
    };
    cv.onpointerup = e => {
      if (!pts.delete(e.pointerId) || moved > 6 || !st) return;
      const i = hit(e, e.pointerType === 'touch' ? 14 : 5); hover = i;
      if (plan && i >= 0) { toggle(i); showTip(e, -1); } else { showTip(e, i); paint(); }
    };
    cv.onpointercancel = e => pts.delete(e.pointerId);
    cv.onpointerleave = () => { if (pts.size || !st) return; tip.style.display = 'none'; hover = -1; st.path = null; paint(); };
    refresh(true);
    // Where a node is on the screen and what would be saved, for the browser test.
    box._test = { toBuild, at: id => { const n = T.N[indexOf(id)], r = cv.getBoundingClientRect(); return [r.left + r.width / 2 + (n.x - v.x) * v.k, r.top + r.height / 2 + (n.y - v.y) * v.k]; } };
  }

  const css = document.createElement('style');
  css.textContent = `.tcard{display:block;width:100%;height:230px;border:1px solid var(--border);border-radius:8px;background:#0a0c10;cursor:zoom-in;margin:6px 0;padding:0}
  .tov{position:fixed;inset:0;z-index:50;background:var(--bg);display:flex;flex-direction:column;font-size:13px;outline:0}
  .tbar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid var(--border);background:var(--card)} .tbar .ttl{font-size:15px;margin-right:6px} .tbar .stg{margin:0;flex:1}
  .tov button,.tov input{background:var(--card2);color:var(--text);border:1px solid var(--border);border-radius:6px;font:inherit;font-size:12px;padding:4px 10px} .tov button{cursor:pointer} .tov button:disabled{opacity:.4;cursor:default} .tov button:hover:not(:disabled),.tov .stg button.on{border-color:var(--accent)}
  .tmain{flex:1;display:flex;min-height:0} .tcv{flex:1;position:relative;min-width:0;min-height:0} .tcv canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab} .tmsg{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted)}
  .ttip{position:absolute;display:none;max-width:300px;pointer-events:none;background:rgba(13,15,19,.95);border:1px solid var(--accent);border-radius:8px;padding:8px 10px;font-size:12px;color:#b9c6ff} .ttip b{display:block;color:#f0dcae;font-size:13px} .ttip i{display:block;font-style:normal;color:var(--muted);font-size:11px} .ttip u{display:block;text-decoration:none;color:var(--good);margin-top:3px}
  .tside{width:310px;overflow:auto;padding:10px 14px;border-left:1px solid var(--border);background:var(--card)} .tside h4{margin:14px 0 4px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)} .tside h4 span{text-transform:none;letter-spacing:0;font-weight:400} .tside .warn{color:#e0bf7a;font-size:12px;margin-top:6px} .tside .err{color:var(--bad);font-size:12px}
  .tkey{display:flex;flex-wrap:wrap;gap:3px 12px;font-size:11px;color:var(--muted);margin-top:4px} .tkey i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}
  .tplan{margin-top:10px;padding:10px;background:var(--bg);border:1px solid var(--border);border-radius:8px;display:grid;gap:8px} .tplan .act{display:flex;gap:6px;flex-wrap:wrap;align-items:center} .tplan label{color:var(--muted);font-size:12px} .tplan .tlv{width:58px} .tplan .tnm{display:grid;gap:3px}
  .tord{list-style:none;margin:0;padding:0} .tord li{display:flex;gap:4px;padding:4px 0;border-top:1px solid var(--border);font-size:12px} .tord li:first-child{border-top:0} .tord li>span{display:flex;flex-wrap:wrap;gap:3px 10px;align-items:center} .tord em{font-style:normal;color:#8fc2ff} .tord li>b{flex:none;width:44px;color:var(--good);font-variant-numeric:tabular-nums}
  .tnd{display:inline-flex;align-items:center;gap:5px;vertical-align:middle} .tnd.kn{color:#f0dcae} .tnd.kk{color:#ffb36b;font-weight:600} .tnd.kj{color:#9fd3ff} .tsp{display:inline-block;flex:none;border-radius:50%;box-shadow:0 0 0 1px #6b5a35} .tlist{display:flex;flex-wrap:wrap;gap:5px 12px;font-size:12px}
  @media (max-width:820px){.tmain{flex-direction:column} .tside{width:auto;max-height:42%;border-left:0;border-top:1px solid var(--border)} .tbar .stg{order:9;flex:1 0 100%} .tbar .ttl{flex:1 0 100%} .tbar .tfind{flex:1;min-width:110px} .tcard{height:190px}}`;
  document.head.append(css);
  return { load, preview, open, state, orderHtml, nodeHtml, indexOf, ready: () => !!T, data: () => T };
})();
