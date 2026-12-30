import '../atoms/ui-scroll.js';
import '../atoms/ui-text.js';
import '../atoms/ui-timeline-bar.js';
import '../atoms/ui-tooltip.js';
import '../molecules/ui-empty-state.js';

const TEMPLATE = document.createElement('template');
TEMPLATE.innerHTML = `
  <style>
    :host {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      color: var(--color-fg);
      font: var(--type-small);
    }

    :host([hidden]),
    [hidden] {
      display: none;
    }

    ui-scroll,
    ui-scroll::part(scroll) {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
    }

    .lanes {
      position: relative;
      flex: 1;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
      min-width: var(--timeline-min-width, 0);
      min-height: 0;
      padding-inline-end: var(--space-4);
    }

    .lane {
      flex: 1 1 var(--timeline-row-height, var(--control-lg));
      display: flex;
      min-height: max(var(--control-md), var(--rows, 1) * var(--space-5));
      max-height: max(var(--timeline-row-height, var(--control-lg)), calc(var(--control-xl) * 1.5 * var(--rows, 1)));
      border-block-start: var(--border-width) solid var(--color-border);
      transition: opacity var(--duration-fast) var(--ease-standard);
    }

    :host([compact]) .lane {
      flex-basis: var(--timeline-row-height, var(--space-5));
      min-height: max(var(--space-5), var(--rows, 1) * var(--space-3));
    }

    .lane.section,
    :host([compact]) .lane.section {
      flex: none;
      height: calc(var(--control-sm) * var(--rows, 1));
      min-height: 0;
      max-height: none;
    }

    :host([compact]) .lane.section {
      height: max(var(--control-sm), var(--space-6) * var(--rows, 1));
    }

    .lane.axis,
    :host([compact]) .lane.axis {
      flex: none;
      height: var(--space-6);
      min-height: 0;
    }

    .lane.away {
      opacity: var(--opacity-disabled);
    }

    .head {
      position: sticky;
      inset-inline-start: 0;
      z-index: var(--z-raised);
      flex: none;
      display: flex;
      align-items: center;
      gap: var(--space-2);
      box-sizing: border-box;
      width: var(--timeline-head-width, var(--panel-tooltip));
      overflow: hidden;
      background: var(--color-bg);
    }

    :host([compact]) .note {
      display: none;
    }

    .track {
      position: relative;
      flex: 1;
      min-width: 0;
    }

    ui-tooltip {
      position: absolute;
      --_edge: 20%;
      inset-block: calc(var(--_edge) + (100% - 2 * var(--_edge)) * var(--row, 0) / var(--of, 1)) auto;
      height: calc((100% - 2 * var(--_edge)) / var(--of, 1) - var(--border-width-strong));
      inset-inline-start: min(calc(var(--at) * 100%), calc(100% - var(--space-1)));
      width: max(var(--space-1), calc(var(--span) * 100% - var(--border-width-strong)));
    }

    ui-tooltip.stacked {
      --_edge: 8%;
    }

    ui-tooltip.failed {
      min-width: var(--space-4);
    }

    .section ui-tooltip {
      --_edge: var(--space-0-5);
      min-width: var(--space-4);
    }

    ui-timeline-bar {
      flex: 1;
    }

    .rest {
      position: absolute;
      inset-block: 0;
      inset-inline-start: calc(var(--at) * 100%);
      width: calc(var(--span) * 100%);
      background: var(--color-card);
    }

    .grid {
      position: absolute;
      inset-block: 0;
      inset-inline-start: calc(var(--at) * 100%);
      border-inline-start: var(--border-width) solid var(--color-border);
      opacity: var(--opacity-muted);
      pointer-events: none;
    }

    .tick {
      position: absolute;
      inset-block-start: var(--space-0-5);
      inset-inline-start: calc(var(--at) * 100%);
      box-sizing: border-box;
      width: max-content;
      padding-inline: var(--space-1);
      transform: translateX(-50%);
      white-space: nowrap;
    }

    .now {
      position: absolute;
      inset-block: 0;
      inset-inline-start: calc(var(--at) * 100%);
      border-inline-start: var(--border-width) dashed var(--color-fg-muted);
      pointer-events: none;
    }

    @media (prefers-reduced-motion: reduce) {
      .lane {
        transition: none;
      }
    }
  </style>
  <ui-scroll axis="x" exportparts="scroll"><div class="lanes" part="lanes" role="group"></div></ui-scroll>
  <ui-empty-state part="empty" hidden></ui-empty-state>
`;

const REST = 45; // seconds that a shortened pause still takes on the axis
const WAIT = 120; // seconds of waiting that stretch the axis: a long wait is a pause as well
const UNITS = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 43200, 86400];

const list = (host, name) => {
  try {
    const value = JSON.parse(host.getAttribute(name) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
};

/** The real length of a pause, in one rounded unit. */
const length = (seconds) => {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return `+${Math.round(seconds)} s`;
  if (minutes < 120) return `+${minutes} min`;
  return minutes < 2880 ? `+${Math.round(minutes / 60)} h` : `+${Math.round(minutes / 1440)} days`;
};

const make = (tag, className = '') => Object.assign(document.createElement(tag), { className });

/**
 * Timeline Organism: who did what when, in one lane per track on a shared time axis. Times are seconds since 1970.
 * Elements are kept between updates, so focus and an open tooltip survive while work goes on.
 */
export class UiTimeline extends HTMLElement {
  static observedAttributes = ['aria-label', 'tracks', 'items', 'sections', 'sections-label', 'value', 'section', 'track', 'now', 'max-gap', 'min-span', 'empty-text'];

  #lanes;
  #bars = new Map();
  #queued = false;
  #items = [];
  #parts = [];
  #total = 1;
  #focus = null;
  #width = 0;
  #axis = null;
  #resized = new ResizeObserver(([{ contentRect: { width } }]) => { if (width !== this.#width) { this.#width = width; this.#later(); } }); // which labels fit depends on the width

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.appendChild(TEMPLATE.content.cloneNode(true));
    this.#lanes = shadow.querySelector('.lanes');
    this.#lanes.addEventListener('keydown', (event) => this.#onKey(event));
    this.#lanes.addEventListener('focusin', (event) => {
      const id = event.target.closest('ui-timeline-bar')?.dataset.item;
      if (id !== undefined) this.#rove(id);
    });
    this.#lanes.addEventListener('ui-press', (event) => {
      event.stopPropagation();
      const { item, section } = event.target.dataset;
      if (item !== undefined) this.#choose(item);
      else this.#emit('ui-section', section);
    });
  }

  connectedCallback() {
    this.#draw();
  }

  disconnectedCallback() {
    this.#resized.disconnect();
    this.#axis = null;
  }

  attributeChangedCallback() {
    this.#later();
  }

  #later() {
    if (this.#queued || !this.isConnected) return;
    this.#queued = true;
    queueMicrotask(() => { this.#queued = false; this.#draw(); });
  }

  #emit(name, value) {
    this.dispatchEvent(new CustomEvent(name, { detail: { value }, bubbles: true, composed: true }));
  }

  #choose(id) {
    this.setAttribute('value', id);
    this.#emit('ui-change', id);
  }

  #onKey(event) {
    const id = event.target.closest('ui-timeline-bar')?.dataset.item;
    if (id === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    const at = this.#items.findIndex((i) => String(i.id) === id);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: this.#items.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = this.#items[to];
    if (!next) return;
    this.#bars.get(`i${next.id}`).bar.focus();
    if (this.getAttribute('value')) this.#choose(String(next.id));
  }

  /** One tab stop for all bars: the focused one, else the chosen one, else the last. */
  #rove(id) {
    this.#focus = id;
    for (const item of this.#items) this.#bars.get(`i${item.id}`)?.bar.toggleAttribute('data-stop', String(item.id) === id);
    for (const { bar } of this.#bars.values()) {
      if (bar.dataset.item === undefined || bar.hasAttribute('data-stop')) bar.removeAttribute('tabindex');
      else bar.setAttribute('tabindex', '-1');
    }
  }

  #measure(now) {
    const gap = Number(this.getAttribute('max-gap')) || Infinity;
    const parts = [];
    const waits = []; // those that were cut short
    for (const { start, end: until, state } of this.#items) {
      const end = state === 'waiting' ? Math.min(until, start + WAIT) : until;
      if (end < until) waits.push({ start, until });
      const last = parts.at(-1);
      if (!last || start - last.b > gap) parts.push({ a: start, b: end });
      else last.b = Math.max(last.b, end);
    }
    // A long wait reaches up to its end, or up to now while it goes on, also when nothing comes after it.
    const reach = Math.max(-Infinity, ...waits.map((w) => w.until));
    if (parts.length && reach > parts.at(-1).b) {
      if (reach - parts.at(-1).b <= gap) parts.at(-1).b = reach;
      else parts.push({ a: reach, b: reach });
    }
    if (now !== null && parts.length && now - parts.at(-1).b <= gap) parts.at(-1).b = Math.max(parts.at(-1).b, now);
    // A pause in which somebody was waited for lasts as long as that wait, whatever else was done when it began.
    parts.forEach((p, i) => {
      if (!i) return;
      const { b } = parts[i - 1], over = waits.filter((w) => w.start <= b && w.until >= p.a - gap);
      p.pause = Math.max(over.length ? 0 : p.a - b, ...over.map((w) => Math.min(w.until, p.a) - w.start));
    });
    let x = 0;
    for (const p of parts) { p.x = x; x += p.b - p.a + REST; }
    this.#parts = parts;
    this.#total = Math.max(60, Number(this.getAttribute('min-span')) || 0, x - REST);
  }

  /** Items of one lane, in order of time, that overlap each get a row of their own: {id: [row, rows]}. A second of overlap is only rounding. */
  #stack(items) {
    const places = new Map();
    let group = [];
    let ends = [];
    const close = () => { for (const [id, row] of group) places.set(id, [row, ends.length]); group = []; ends = []; };
    for (const { id, start, end } of items) {
      if (ends.every((e) => e <= start + 1)) close();
      const free = ends.findIndex((e) => e <= start + 1);
      const row = free < 0 ? ends.length : free;
      ends[row] = end;
      group.push([id, row]);
    }
    close();
    return places;
  }

  #where(time) {
    const p = this.#parts.findLast((q) => q.a <= time) ?? this.#parts[0];
    return (p.x + Math.min(Math.max(time, p.a), p.b) - p.a) / this.#total;
  }

  #put(element, from, to = from) {
    element.style.setProperty('--at', this.#where(from).toFixed(5));
    element.style.setProperty('--span', (this.#where(to) - this.#where(from)).toFixed(5));
  }

  #row(tip, [row, of]) {
    tip.style.setProperty('--row', row);
    tip.style.setProperty('--of', of);
  }

  #rows(lane, places) {
    const rows = Math.max(1, ...[...places.values()].map(([, of]) => of));
    lane.style.setProperty('--rows', rows);
    return rows;
  }

  #lane(key, className) {
    let lane = this.#lanes.querySelector(`[data-lane="${CSS.escape(key)}"]`);
    if (!lane) {
      lane = make('div', `lane ${className}`);
      lane.dataset.lane = key;
      lane.append(make('div', 'head'), make('div', 'track'));
    }
    return lane;
  }

  #text(className, text, tone) {
    const element = document.createElement('ui-text');
    element.className = className;
    element.setAttribute('variant', className === 'label' ? 'small' : 'caption');
    if (tone) element.setAttribute('tone', tone);
    element.setAttribute('truncate', '');
    element.textContent = text;
    return element;
  }

  #bar(key, track, { label, caption, text, tone, state = 'done', section }) {
    let entry = this.#bars.get(key);
    if (!entry) {
      entry = { tip: document.createElement('ui-tooltip'), bar: document.createElement('ui-timeline-bar') };
      entry.tip.append(entry.bar);
      if (section !== undefined) { entry.bar.setAttribute('variant', 'section'); entry.bar.dataset.section = section; } else entry.bar.dataset.item = key.slice(1);
      this.#bars.set(key, entry);
    }
    const put = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
    put(entry.tip, 'text', text || label);
    entry.tip.className = state;
    put(entry.bar, 'label', label);
    put(entry.bar, 'state', state);
    if (caption) put(entry.bar, 'caption', caption);
    else entry.bar.removeAttribute('caption');
    if (tone) put(entry.bar, 'tone', String(tone));
    else entry.bar.removeAttribute('tone');
    if (entry.tip.parentNode !== track) track.append(entry.tip);
    return entry;
  }

  #draw() {
    const given = this.hasAttribute('now') ? Number(this.getAttribute('now')) : null;
    const tracks = list(this, 'tracks');
    const known = new Set(tracks.map((t) => t.id));
    this.#items = list(this, 'items').filter((i) => known.has(i.track) && Number.isFinite(i.start))
      .map((i) => ({ ...i, live: i.end == null, end: Math.max(i.start + 1, i.end ?? given ?? i.start) }))
      .sort((p, q) => p.start - q.start);
    const empty = this.shadowRoot.querySelector('ui-empty-state');
    empty.hidden = this.#items.length > 0;
    empty.setAttribute('text', this.getAttribute('empty-text') || 'Nothing has happened yet.');
    this.shadowRoot.querySelector('ui-scroll').hidden = !this.#items.length;
    this.shadowRoot.querySelector('ui-scroll').setAttribute('aria-label', this.getAttribute('aria-label') || 'Timeline');
    if (!this.#items.length) { this.#lanes.replaceChildren(); this.#bars.clear(); return; }

    this.shadowRoot.querySelector('ui-scroll').toggleAttribute('follow', given !== null);
    this.#measure(given);
    this.#lanes.setAttribute('aria-label', this.getAttribute('aria-label') || 'Timeline');
    const wanted = [];
    const used = new Set();
    const sections = list(this, 'sections').filter((s) => Number.isFinite(s.start))
      .map((s) => ({ ...s, end: s.end ?? given ?? s.start })).sort((p, q) => p.start - q.start);
    if (sections.length) {
      const lane = this.#lane('sections', 'section');
      lane.firstChild.replaceChildren(this.#text('label', this.getAttribute('sections-label') || 'Sections', 'muted'));
      const places = this.#stack(sections);
      const rows = this.#rows(lane, places); // every section is one row high, also one that overlaps nothing
      for (const s of sections) {
        const { tip, bar } = this.#bar(`s${s.id}`, lane.lastChild, { label: s.label, text: s.text, section: String(s.id) });
        bar.toggleAttribute('selected', String(s.id) === this.getAttribute('section'));
        this.#put(tip, s.start, s.end);
        this.#row(tip, [places.get(s.id)[0], rows]);
        used.add(`s${s.id}`);
      }
      wanted.push(lane);
    }
    for (const track of tracks) {
      const lane = this.#lane(`t${track.id}`, '');
      const head = lane.firstChild;
      const shape = JSON.stringify([track.label, track.note, track.active]);
      if (head.dataset.shape !== shape) {
        head.dataset.shape = shape;
        const slot = document.createElement('slot');
        slot.name = `track-${track.id}`;
        const words = make('div');
        words.append(this.#text('label', track.label), ...(track.note ? [this.#text('note', track.note, track.active ? 'success' : 'muted')] : []));
        const icon = document.createElement('slot');
        icon.name = `icon-${track.id}`;
        slot.append(icon, words);
        head.replaceChildren(slot);
      }
      const only = this.getAttribute('track');
      lane.classList.toggle('away', Boolean(only) && only !== String(track.id));
      const items = this.#items.filter((i) => i.track === track.id);
      const places = this.#stack(items);
      this.#rows(lane, places);
      for (const item of items) {
        const key = `i${item.id}`;
        const { tip, bar } = this.#bar(key, lane.lastChild, { label: item.label, caption: item.caption, text: item.text, tone: item.tone ?? track.tone, state: item.live && item.state !== 'waiting' ? 'live' : item.state });
        bar.toggleAttribute('selected', String(item.id) === this.getAttribute('value'));
        this.#put(tip, item.start, item.end);
        this.#row(tip, places.get(item.id));
        tip.classList.toggle('stacked', places.get(item.id)[1] > 1);
        used.add(key);
      }
      wanted.push(lane);
    }
    for (const [key, { tip }] of this.#bars) if (!used.has(key)) { tip.remove(); this.#bars.delete(key); }

    const axis = this.#lane('axis', 'axis');
    wanted.push(axis);
    for (const lane of [...this.#lanes.children]) if (!wanted.includes(lane)) lane.remove();
    wanted.forEach((lane, n) => { if (this.#lanes.children[n] !== lane) this.#lanes.insertBefore(lane, this.#lanes.children[n] ?? null); });
    this.#rests(wanted.filter((lane) => lane !== axis), this.#ticks(axis.lastChild)); // the labels are measured, so their lane has its place first

    const still = this.#items.find((i) => String(i.id) === this.#focus) ?? this.#items.find((i) => String(i.id) === this.getAttribute('value')) ?? this.#items.at(-1);
    this.#rove(String(still.id));
  }

  #rests(lanes, ticks) {
    const last = this.#parts.at(-1);
    const now = this.hasAttribute('now') ? Math.min(Number(this.getAttribute('now')), last.b) : null;
    for (const lane of lanes) {
      const track = lane.lastChild;
      for (const old of track.querySelectorAll('.rest, .now, .grid')) old.remove();
      for (const p of this.#parts.slice(1)) {
        const rest = make('span', 'rest');
        rest.style.setProperty('--at', (p.x - REST) / this.#total);
        rest.style.setProperty('--span', REST / this.#total);
        track.prepend(rest);
      }
      for (const t of ticks) {
        const grid = make('span', 'grid');
        this.#put(grid, t);
        track.prepend(grid);
      }
      if (now !== null) {
        const line = make('span', 'now');
        this.#put(line, now);
        track.append(line);
      }
    }
  }

  #ticks(track) {
    const unit = UNITS.find((u) => this.#total / u <= 8) ?? UNITS.at(-1);
    const ticks = [];
    for (const p of this.#parts) {
      for (let t = Math.ceil(p.a / unit) * unit; t <= p.b; t += unit) {
        if (!ticks.length || this.#where(t) - this.#where(ticks.at(-1)) > 0.08) ticks.push(t);
      }
    }
    const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', ...(unit < 60 ? { second: '2-digit' } : {}) });
    const label = (className, text, at) => {
      const element = this.#text(className, text, 'muted');
      element.style.setProperty('--at', at.toFixed(5));
      return { element, at };
    };
    // A shortened pause says how long it was, where there is room for it; the newest goes first, then the clock.
    const pauses = this.#parts.slice(1).map((p) => label('tick pause', length(p.pause), (p.x - REST / 2) / this.#total));
    const clocks = ticks.map((t) => ({ t, ...label('tick', clock.format(t * 1000), this.#where(t)) })).filter(({ at }) => at > 0.02 && at < 0.98);
    track.replaceChildren(...[...clocks, ...pauses].map(({ element }) => element));
    if (this.#axis !== track) { this.#resized.disconnect(); this.#resized.observe(this.#axis = track); }
    const room = track.clientWidth;
    const sizes = new Map([...pauses, ...clocks].map(({ element }) => [element, element.offsetWidth]));
    const taken = [];
    const fits = ({ element, at }) => {
      if (!room) return true; // out of sight: drawn again when it gets a size
      const half = sizes.get(element) / 2;
      const middle = Math.min(Math.max(at * room, half), room - half);
      const free = taken.every(([from, to]) => middle + half <= from || middle - half >= to);
      if (!free) { element.remove(); return false; }
      taken.push([middle - half, middle + half]);
      element.style.setProperty('--at', (middle / room).toFixed(5));
      return true;
    };
    [...pauses].reverse().forEach(fits);
    const shown = clocks.filter(fits).map(({ t }) => t);
    return shown;
  }
}

if (!customElements.get('ui-timeline')) {
  customElements.define('ui-timeline', UiTimeline);
}
