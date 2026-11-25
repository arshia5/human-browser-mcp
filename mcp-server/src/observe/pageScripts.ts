/** In-page, READ-ONLY scripts (plain strings so no transpiler helpers are injected). They never click/type/scroll/focus/navigate and never mutate page DOM. */
const COMMON = String.raw`
const SENSITIVE_RE = /pass|pwd|secret|token|otp|cvv|cvc|card|ssn|iban|pin\b|auth/i;
function pathOf(el) {
  const steps = []; let n = el;
  while (n && n.nodeType === 1) {
    const p = n.parentNode;
    if (!p) break;
    const kids = p.children || []; let i = 0; for (; i < kids.length; i++) if (kids[i] === n) break;
    steps.push(String(i));
    if (p.nodeType === 11) { steps.push('S'); n = p.host; continue; }
    n = p.nodeType === 9 ? null : p;
  }
  return steps.reverse().join('.');
}
function fromPath(path) {
  let cur = document; const toks = path.split('.');
  for (const t of toks) {
    if (t === 'S') { cur = cur.shadowRoot; if (!cur) return null; continue; }
    cur = (cur.children || [])[Number(t)]; if (!cur) return null;
  }
  return cur && cur.nodeType === 1 ? cur : null;
}
function fingerprint(el) {
  const dyn = el.isContentEditable === true || /^(input|textarea|select)$/i.test(el.tagName);
  const t = dyn ? (el.getAttribute('aria-label') || '') : (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
  return el.tagName.toLowerCase() + '|' + (el.id || '') + '|' + (el.getAttribute('name') || '') + '|' + t;
}
function isSensitive(el) {
  const type = (el.getAttribute('type') || '').toLowerCase();
  if (type === 'password') return true;
  const ac = (el.getAttribute('autocomplete') || '');
  return /cc-|one-time-code|current-password|new-password/.test(ac) || SENSITIVE_RE.test(el.getAttribute('name') || '') || SENSITIVE_RE.test(el.id || '') || el.hasAttribute('data-sensitive');
}
function rectOf(el) { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }
function describe(el) { if (!el) return null; const r = el.getRootNode && el.getRootNode(); return { tag: el.tagName.toLowerCase(), id: el.id || null, name: el.getAttribute('name'), role: el.getAttribute('role'), path: pathOf(el), inShadow: !!(r && r.nodeType === 11) }; }
function deepActive() { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; }
function visibleInfo(el) {
  const cs = getComputedStyle(el), r = el.getBoundingClientRect();
  const vw = innerWidth, vh = innerHeight;
  const hidden = cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0 || r.width === 0 || r.height === 0;
  const ix = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)), iy = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
  const inView = ix > 0 && iy > 0;
  let hit = null, occluded = false;
  if (!hidden && inView) {
    const cx = Math.max(0, Math.min(r.left + r.width / 2, vw - 1)), cy = Math.max(0, Math.min(r.top + r.height / 2, vh - 1));
    let top = document.elementFromPoint(cx, cy);
    while (top && top.shadowRoot) { const inner = top.shadowRoot.elementFromPoint(cx, cy); if (!inner || inner === top) break; top = inner; }
    const same = top && (top === el || el.contains(top) || (top.getRootNode && top.getRootNode().host && el.contains(top.getRootNode().host)) || top.contains(el) && top === el);
    occluded = !same; if (occluded) hit = describe(top);
  }
  return { hidden, inView, occluded, blocker: hit, area: ix * iy, pointerEvents: cs.pointerEvents };
}
function editableInfo(el) {
  const tag = el.tagName.toLowerCase(), type = (el.getAttribute('type') || 'text').toLowerCase();
  const textTypes = ['text', 'search', 'email', 'url', 'tel', 'password', 'number'];
  const editableInput = (tag === 'input' && textTypes.includes(type)) || tag === 'textarea';
  const ce = el.isContentEditable === true;
  const disabled = !!el.disabled || el.getAttribute('aria-disabled') === 'true';
  const readOnly = !!el.readOnly || el.getAttribute('aria-readonly') === 'true';
  return { editable: (editableInput || ce) && !disabled && !readOnly, disabled, readOnly, contentEditable: ce, multiline: tag === 'textarea' || (ce && el.tagName !== 'INPUT') };
}
function valueInfo(el) {
  const tag = el.tagName.toLowerCase(); let v = null;
  if (tag === 'input' || tag === 'textarea' || tag === 'select') v = el.value; else if (el.isContentEditable) v = el.innerText;
  if (v == null) return null; const sens = isSensitive(el);
  return sens ? { redacted: true, length: v.length } : { value: v.slice(0, 500), length: v.length, truncated: v.length > 500 };
}
`;
export const COLLECT_SRC = `(opts) => { ${COMMON}
  const max = opts.maxElements || 400; const out = []; let truncated = false; const scrollers = [];
  const interactiveSel = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=menuitem],[role=tab],[role=textbox],[role=combobox],[role=option],[tabindex],[contenteditable=""],[contenteditable=true],label,h1,h2,h3,dialog,[role=dialog],iframe,[aria-modal=true]';
  function walk(root) {
    const nodes = root.querySelectorAll('*');
    for (const el of nodes) {
      if (el.shadowRoot) walk(el.shadowRoot);
      const cs = el.nodeType === 1 ? getComputedStyle(el) : null;
      if (cs && (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowX === 'auto' || cs.overflowX === 'scroll') && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && el !== document.documentElement && el !== document.body)
        scrollers.push({ ref: pathOf(el), tag: el.tagName.toLowerCase(), id: el.id || null, rect: rectOf(el), scrollTop: el.scrollTop, scrollLeft: el.scrollLeft, scrollHeight: el.scrollHeight, scrollWidth: el.scrollWidth, clientHeight: el.clientHeight, clientWidth: el.clientWidth });
      if (!el.matches(interactiveSel)) continue;
      if (out.length >= max) { truncated = true; continue; }
      const v = visibleInfo(el), e = editableInfo(el), tag = el.tagName.toLowerCase();
      out.push({ ref: pathOf(el), fp: fingerprint(el), tag, id: el.id || null, name: el.getAttribute('name'), type: el.getAttribute('type'), role: el.getAttribute('role'), label: (el.getAttribute('aria-label') || '').slice(0, 120),
        text: tag === 'input' || tag === 'textarea' ? '' : (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 120), href: tag === 'a' ? el.getAttribute('href') : undefined,
        rect: rectOf(el), visible: !v.hidden && v.inView, hidden: v.hidden, inViewport: v.inView, occluded: v.occluded, blocker: v.blocker, ...e, focused: deepActive() === el, value: valueInfo(el),
        checked: typeof el.checked === 'boolean' ? el.checked : undefined, expanded: el.getAttribute('aria-expanded'), inShadow: !!(el.getRootNode() && el.getRootNode().nodeType === 11) });
    }
  }
  walk(document);
  const se = document.scrollingElement || document.documentElement; const af = deepActive();
  return { url: location.href, title: document.title, readyState: document.readyState,
    viewport: { width: innerWidth, height: innerHeight, scrollX: scrollX, scrollY: scrollY, devicePixelRatio: devicePixelRatio, visualScale: (window.visualViewport && window.visualViewport.scale) || 1 },
    document: { width: se.scrollWidth, height: se.scrollHeight, remainingY: Math.max(0, se.scrollHeight - innerHeight - scrollY), remainingX: Math.max(0, se.scrollWidth - innerWidth - scrollX) },
    window: { screenX: screenX, screenY: screenY, outerWidth: outerWidth, outerHeight: outerHeight, innerWidth: innerWidth, innerHeight: innerHeight, availLeft: screen.availLeft, availTop: screen.availTop },
    focus: { documentHasFocus: document.hasFocus(), visibility: document.visibilityState, active: describe(af), activeFp: af ? fingerprint(af) : null },
    scrollContainers: scrollers.slice(0, 50), elements: out, truncated,
    text: opts.includeText === false ? undefined : (document.body ? document.body.innerText.slice(0, opts.maxText || 4000) : '') };
}`;
export const RESOLVE_SRC = `(arg) => { ${COMMON}
  const el = fromPath(arg.ref); if (!el) return { found: false };
  const fp = fingerprint(el); const v = visibleInfo(el), e = editableInfo(el), r = rectOf(el);
  const vw = innerWidth, vh = innerHeight;
  // visible portion center (clip to viewport and to clipping scroll ancestors)
  let l = Math.max(0, r.x), t = Math.max(0, r.y), rr = Math.min(vw, r.x + r.w), b = Math.min(vh, r.y + r.h);
  for (let p = el.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX + cs.overflowY)) { const pr = p.getBoundingClientRect(); l = Math.max(l, pr.left); t = Math.max(t, pr.top); rr = Math.min(rr, pr.right); b = Math.min(b, pr.bottom); } }
  const center = rr > l && b > t ? { x: (l + rr) / 2, y: (t + b) / 2 } : null; const visRect = center ? { x: l, y: t, w: rr - l, h: b - t } : null;
  let hitOk = false, hit = null; const probe = arg.point || center;
  if (probe && probe.x >= 0 && probe.y >= 0 && probe.x < vw && probe.y < vh) { let top = document.elementFromPoint(probe.x, probe.y); while (top && top.shadowRoot) { const inner = top.shadowRoot.elementFromPoint(probe.x, probe.y); if (!inner || inner === top) break; top = inner; }
    hitOk = !!top && (top === el || el.contains(top) || (top.getRootNode && top.getRootNode().host && el.contains(top.getRootNode().host))); hit = describe(top); }
  const sc = []; for (let p = el.parentElement; p; p = p.parentElement) { const pcs = getComputedStyle(p); const sy = p.scrollHeight > p.clientHeight + 1 && /(auto|scroll)/.test(pcs.overflowY), sx = p.scrollWidth > p.clientWidth + 1 && /(auto|scroll)/.test(pcs.overflowX); if (sy || sx) sc.push({ ref: pathOf(p), sy: sy, sx: sx, scrollTop: p.scrollTop, scrollHeight: p.scrollHeight, clientHeight: p.clientHeight }); }
  const selInfo = el.tagName === 'SELECT' ? { multiple: el.multiple, selectedIndex: el.selectedIndex, options: Array.from(el.options).slice(0, 300).map(function (o, i) { return { i: i, label: (o.label || o.textContent || '').trim().slice(0, 100), value: o.value.slice(0, 100), disabled: o.disabled || (o.parentElement && o.parentElement.tagName === 'OPTGROUP' && o.parentElement.disabled), selected: o.selected }; }) } : null;
  return { found: true, visRect: visRect, select: selInfo, fp, rect: r, center, hitOk, hit, ...v, ...e, value: valueInfo(el), checked: typeof el.checked === 'boolean' ? el.checked : undefined, focused: deepActive() === el,
    viewport: { width: vw, height: vh, scrollX: scrollX, scrollY: scrollY, devicePixelRatio: devicePixelRatio, visualScale: (window.visualViewport && window.visualViewport.scale) || 1 },
    window: { screenX: screenX, screenY: screenY, outerWidth: outerWidth, outerHeight: outerHeight, innerWidth: innerWidth, innerHeight: innerHeight },
    scrollAncestors: sc.slice(0, 8), inShadow: !!(el.getRootNode() && el.getRootNode().nodeType === 11) };
}`;
/** Cheap state signature used for click verification (no raw values; only lengths/hashes). */
export const SIGNATURE_SRC = `(arg) => { ${COMMON}
  function h(s) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(16); }
  const body = document.body; const text = body ? body.innerText : '';
  const dialogs = Array.from(document.querySelectorAll('dialog[open],[role=dialog],[aria-modal=true]')).filter(function (d) { const r = d.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(d).visibility !== 'hidden'; }).length;
  const af = deepActive(); let target = null; const grid = []; for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.1, 0.5, 0.9]) { const e = document.elementFromPoint(Math.min(innerWidth - 1, innerWidth * fx), Math.min(innerHeight - 1, innerHeight * fy)); grid.push(e ? pathOf(e) : '-'); }
  const layoutHash = h(grid.join('|'));
  if (arg && arg.ref) { const el = fromPath(arg.ref); if (el) { const v = valueInfo(el); target = { fp: fingerprint(el), rect: rectOf(el), checked: el.checked, expanded: el.getAttribute('aria-expanded'), pressed: el.getAttribute('aria-pressed'), disabled: !!el.disabled, cls: h(el.className && el.className.toString ? el.className.toString() : ''), valueHash: v && v.value !== undefined ? h(v.value) : null, valueLength: v ? v.length : null, connected: el.isConnected }; } else target = { gone: true }; }
  let deep = '', hosts = 0; (function walk(root) { for (const el of root.querySelectorAll('*')) { if (el.shadowRoot && hosts < 200) { hosts++; deep += el.shadowRoot.textContent.slice(0, 500) + '|' + el.shadowRoot.querySelectorAll('*').length + ';'; walk(el.shadowRoot); } } })(document);
  return { url: location.href, title: document.title, readyState: document.readyState, elementCount: document.getElementsByTagName('*').length, textLen: text.length, textHash: h(text.slice(0, 20000) + '#' + deep), dialogs, layoutHash, hash: location.hash, origin: performance.timeOrigin,
    scrollX: scrollX, scrollY: scrollY, docHeight: (document.scrollingElement || document.documentElement).scrollHeight, focus: af ? { fp: fingerprint(af), path: pathOf(af), tag: af.tagName.toLowerCase(), rect: rectOf(af), editable: editableInfo(af).editable, value: valueInfo(af) } : null, hasFocus: document.hasFocus(), target };
}`;
export const SCROLLER_SRC = `(arg) => { ${COMMON}
  if (!arg || !arg.ref) { const se = document.scrollingElement || document.documentElement; return { found: true, scrollTop: scrollY, scrollLeft: scrollX, scrollHeight: se.scrollHeight, scrollWidth: se.scrollWidth, clientHeight: innerHeight, clientWidth: innerWidth, rect: { x: 0, y: 0, w: innerWidth, h: innerHeight } }; }
  const el = fromPath(arg.ref); if (!el) return { found: false };
  return { found: true, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft, scrollHeight: el.scrollHeight, scrollWidth: el.scrollWidth, clientHeight: el.clientHeight, clientWidth: el.clientWidth, rect: rectOf(el) };
}`;
/** Passive probe: records the last mouse position the page actually received. Adds one passive listener on window; mutates no DOM. */
export const PROBE_INSTALL_SRC = `() => { if (window.__ghiProbe) return true; const st = { n: 0, last: null }; window.__ghiProbe = st;
  const f = (e) => { st.n++; st.last = { clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, t: performance.now(), type: e.type, trusted: e.isTrusted }; };
  window.addEventListener('mousemove', f, { passive: true, capture: true }); window.addEventListener('mousedown', f, { passive: true, capture: true }); window.addEventListener('mouseup', f, { passive: true, capture: true }); return true; }`;
export const PROBE_READ_SRC = `() => window.__ghiProbe ? { n: window.__ghiProbe.n, last: window.__ghiProbe.last } : null`;
/** Read-only element search by accessible text / role / label / placeholder / CSS selector (Playwright-style locator). Never mutates the page. */
export const FIND_SRC = `(q) => { ${COMMON}
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=menuitem],[role=tab],[role=textbox],[role=combobox],[role=option],[role=switch],[role=radio],[tabindex],[contenteditable=""],[contenteditable=true],label';
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const lc = (s) => norm(s).toLowerCase();
  function roleOf(el) {
    const r = el.getAttribute('role'); if (r) return r.split(' ')[0]; const t = el.tagName.toLowerCase(), ty = (el.getAttribute('type') || 'text').toLowerCase();
    if (t === 'a') return el.hasAttribute('href') ? 'link' : null; if (t === 'button') return 'button'; if (/^h[1-6]$/.test(t)) return 'heading'; if (t === 'select') return 'combobox'; if (t === 'textarea') return 'textbox';
    if (t === 'input') return ty === 'checkbox' ? 'checkbox' : ty === 'radio' ? 'radio' : /^(button|submit|reset|image)$/.test(ty) ? 'button' : ty === 'search' ? 'searchbox' : 'textbox';
    if (t === 'summary') return 'button'; if (t === 'img') return 'img'; return null;
  }
  function labelOf(el) { let l = ''; if (el.labels) for (const x of el.labels) l += ' ' + x.textContent; const lb = el.getAttribute('aria-labelledby'); if (lb) for (const id of lb.split(' ')) { const n = el.getRootNode().getElementById ? el.getRootNode().getElementById(id) : null; if (n) l += ' ' + n.textContent; } return norm(l + ' ' + (el.getAttribute('aria-label') || '')); }
  function nameOf(el) { const t = el.tagName.toLowerCase(); const a = norm(el.getAttribute('aria-label')); if (a) return a; if (t === 'input' && /^(button|submit|reset)$/i.test(el.getAttribute('type') || '')) return norm(el.value); if (t === 'input' || t === 'textarea' || t === 'select') return labelOf(el) || norm(el.getAttribute('placeholder')) || norm(el.getAttribute('name')); return norm(el.innerText || el.textContent) || norm(el.getAttribute('title')) || norm(el.getAttribute('alt')); }
  const want = { text: q.text != null ? lc(q.text) : null, role: q.role ? String(q.role).toLowerCase() : null, label: q.label != null ? lc(q.label) : null, placeholder: q.placeholder != null ? lc(q.placeholder) : null, name: q.name != null ? lc(q.name) : null };
  const exact = q.exact === true; const eq = (have, w) => exact ? have === w : have.indexOf(w) >= 0;
  const all = []; (function walk(root) { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } })(document);
  let pool = all; if (q.selector) { pool = []; (function walk(root) { let m = []; try { m = root.querySelectorAll(q.selector); } catch (e) { throw new Error('Invalid CSS selector'); } for (const el of m) pool.push(el); for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot); })(document); }
  if (q.tag) pool = pool.filter((el) => el.tagName.toLowerCase() === String(q.tag).toLowerCase());
  function test(el, interactiveOnly) {
    if (interactiveOnly && !el.matches(INTERACTIVE) && !/^h[1-6]$/i.test(el.tagName)) return null;
    const nm = lc(nameOf(el)); let exactHit = false;
    if (want.role && lc(roleOf(el) || '') !== want.role) return null;
    if (want.name != null) { if (!eq(nm, want.name)) return null; exactHit = nm === want.name; }
    if (want.text != null) { const own = lc(el.innerText || el.textContent || '') ; const alt = lc(el.value && el.tagName !== 'LI' ? el.value : ''); const hay = own || alt || nm; if (!eq(hay, want.text) && !eq(nm, want.text)) return null; exactHit = hay === want.text || nm === want.text; }
    if (want.label != null) { if (!eq(lc(labelOf(el)), want.label)) return null; exactHit = lc(labelOf(el)) === want.label; }
    if (want.placeholder != null) { if (!eq(lc(el.getAttribute('placeholder')), want.placeholder)) return null; }
    return { exactHit };
  }
  const textual = want.text != null && !q.selector && !want.role && want.label == null && want.name == null && want.placeholder == null;
  let hits = []; const consider = (interactiveOnly) => { hits = []; for (const el of pool) { const t = test(el, interactiveOnly); if (t) hits.push({ el, exact: t.exactHit }); } };
  consider(!q.selector && (want.text != null || want.name != null) && !want.role); if (hits.length === 0 && textual) consider(false);
  if (textual && hits.length > 0 && !hits[0].el.matches(INTERACTIVE)) { const set = new Set(hits.map((h) => h.el)); hits = hits.filter((h) => { for (const o of set) if (o !== h.el && h.el.contains(o)) return false; return true; }); }
  const out = []; for (const h of hits) { const el = h.el, v = visibleInfo(el), e = editableInfo(el); if (v.hidden && q.includeHidden !== true) continue;
    out.push({ ref: pathOf(el), fp: fingerprint(el), tag: el.tagName.toLowerCase(), href: el.tagName === 'A' && el.hasAttribute('href') ? el.href : undefined, role: roleOf(el), name: nameOf(el).slice(0, 80), exact: h.exact, inViewport: v.inView, disabled: e.disabled, editable: e.editable, rect: rectOf(el) }); }
  out.sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0));
  return { total: out.length, matches: out.slice(0, q.max || 12) };
}`;

/** For each candidate point: would a wheel event there scroll the intended target (the given container, or the document when none)? Read-only: finds the innermost scrollable ancestor of the element under the point. */
export const SCROLLSAFE_SRC = `(arg) => { ${COMMON}
  function scrollableAncestor(el) { for (let p = el; p && p.nodeType === 1; p = p.parentElement || (p.getRootNode && p.getRootNode().host) || null) { if (p === document.documentElement || p === document.body) return null; const cs = getComputedStyle(p); if ((/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 1) || (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1)) return p; } return null; }
  const want = arg.want ? fromPath(arg.want) : null;
  return arg.pts.map(function (pt) { let top = document.elementFromPoint(pt.x, pt.y); while (top && top.shadowRoot) { const inner = top.shadowRoot.elementFromPoint(pt.x, pt.y); if (!inner || inner === top) break; top = inner; } if (!top) return false; const sa = scrollableAncestor(top); return want ? sa === want : sa === null; });
}`;
