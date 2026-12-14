import '../atoms/ui-button.js';
import '../atoms/ui-icon.js';
import '../atoms/ui-text.js';

const TEMPLATE = document.createElement('template');
TEMPLATE.innerHTML = `
  <style>
    :host {
      display: inline-block;
    }

    :host([hidden]) {
      display: none;
    }

    .stepper {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
    }

    .label {
      display: flex;
      flex-direction: column;
      align-items: center;
      min-width: var(--size-thumbnail-lg);
      text-align: center;
    }

    [hidden] {
      display: none;
    }
  </style>
  <div class="stepper" part="stepper" role="group">
    <ui-button class="earlier" variant="ghost" size="sm" exportparts="button: earlier"><ui-icon name="arrow-left" size="sm"></ui-icon></ui-button>
    <div class="label" aria-live="polite">
      <ui-text class="date" variant="small-strong" exportparts="text: date"></ui-text>
      <ui-text class="hint" variant="caption" tone="muted" exportparts="text: hint"></ui-text>
    </div>
    <ui-button class="later" variant="ghost" size="sm" exportparts="button: later"><ui-icon name="arrow-right" size="sm"></ui-icon></ui-button>
  </div>
`;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86400000;
const toTime = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const toIso = (time) => new Date(time).toISOString().slice(0, 10);
const localToday = () => {
  const d = new Date();
  return toIso(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

/**
 * Date stepper Molecule: earlier, the date with its age, later.
 * Steps through the dates listed in `dates`, or day by day between `min` and `max`. Emits ui-change with the new date.
 */
export class UiDateStepper extends HTMLElement {
  static observedAttributes = ['value', 'dates', 'min', 'max', 'locale', 'hint', 'label', 'earlier-label', 'later-label', 'disabled'];

  #group;
  #earlier;
  #later;
  #date;
  #hint;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.appendChild(TEMPLATE.content.cloneNode(true));
    this.#group = shadow.querySelector('.stepper');
    this.#earlier = shadow.querySelector('.earlier');
    this.#later = shadow.querySelector('.later');
    this.#date = shadow.querySelector('.date');
    this.#hint = shadow.querySelector('.hint');
    this.#earlier.addEventListener('ui-press', () => this.#step(-1));
    this.#later.addEventListener('ui-press', () => this.#step(1));
  }

  get value() {
    return this.getAttribute('value') || '';
  }

  set value(v) {
    this.setAttribute('value', v);
  }

  connectedCallback() {
    this.#sync();
  }

  attributeChangedCallback() {
    this.#sync();
  }

  /** The dates one may step to, oldest first; null when stepping day by day. */
  #dates() {
    const list = (this.getAttribute('dates') ?? '').split(/[\s,]+/).filter((d) => ISO.test(d));
    return list.length ? [...new Set(list)].sort() : null;
  }

  #neighbour(direction) {
    const value = this.value;
    if (!ISO.test(value)) return null;
    const dates = this.#dates();
    if (dates) {
      const later = dates.filter((d) => d > value);
      const earlier = dates.filter((d) => d < value);
      return direction > 0 ? later[0] ?? null : earlier.at(-1) ?? null;
    }
    const next = toIso(toTime(value) + direction * DAY);
    const min = this.getAttribute('min');
    const max = this.getAttribute('max');
    if (min && ISO.test(min) && next < min) return null;
    if (max && ISO.test(max) && next > max) return null;
    return next;
  }

  #step(direction) {
    const next = this.#neighbour(direction);
    if (!next || this.hasAttribute('disabled')) return;
    this.value = next;
    this.dispatchEvent(new CustomEvent('ui-change', {
      bubbles: true,
      composed: true,
      detail: { value: next },
    }));
  }

  #sync() {
    if (!this.#group) return;
    const value = this.value;
    const locale = this.getAttribute('locale') || undefined;
    const disabled = this.hasAttribute('disabled');
    this.#group.setAttribute('aria-label', this.getAttribute('label') ?? 'Date');
    this.#earlier.setAttribute('aria-label', this.getAttribute('earlier-label') ?? 'Earlier');
    this.#later.setAttribute('aria-label', this.getAttribute('later-label') ?? 'Later');
    this.#earlier.toggleAttribute('disabled', disabled || !this.#neighbour(-1));
    this.#later.toggleAttribute('disabled', disabled || !this.#neighbour(1));
    if (!ISO.test(value)) {
      this.#date.textContent = '';
      this.#hint.textContent = this.getAttribute('hint') ?? '';
      return;
    }
    const when = new Date(toTime(value));
    this.#date.textContent = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(when);
    const days = Math.round((toTime(value) - toTime(localToday())) / DAY);
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
    this.#hint.textContent = this.getAttribute('hint') ?? relative;
  }
}

if (!customElements.get('ui-date-stepper')) {
  customElements.define('ui-date-stepper', UiDateStepper);
}
