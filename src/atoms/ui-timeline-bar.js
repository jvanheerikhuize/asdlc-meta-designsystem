const TEMPLATE = document.createElement('template');
TEMPLATE.innerHTML = `
  <style>
    :host {
      display: block;
      min-width: 0;
      height: 100%;
      --_tone: var(--color-neutral);
    }

    :host([hidden]) {
      display: none;
    }

    :host([tone="1"]) { --_tone: var(--color-data-1); }
    :host([tone="2"]) { --_tone: var(--color-data-2); }
    :host([tone="3"]) { --_tone: var(--color-data-3); }
    :host([tone="4"]) { --_tone: var(--color-data-4); }
    :host([tone="5"]) { --_tone: var(--color-data-5); }
    :host([tone="6"]) { --_tone: var(--color-data-6); }
    :host([tone="7"]) { --_tone: var(--color-data-7); }
    :host([tone="8"]) { --_tone: var(--color-data-8); }
    :host([tone="9"]) { --_tone: var(--color-data-9); }
    :host([tone="10"]) { --_tone: var(--color-data-10); }

    button {
      position: relative;
      display: block;
      box-sizing: border-box;
      container-type: size;
      contain-intrinsic-block-size: 1lh; /* its height in a place that sets none */
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
      border: 0;
      border-radius: var(--radius-sm);
      background: var(--_tone);
      color: var(--color-fg-inverse);
      font: var(--type-caption);
      font-weight: var(--weight-bold);
      white-space: nowrap;
      cursor: var(--cursor-interactive);
      transition: opacity var(--duration-fast) var(--ease-standard);
    }

    button:hover {
      opacity: var(--opacity-muted);
    }

    button:focus-visible {
      outline: var(--focus-width) solid var(--color-info);
      outline-offset: var(--focus-offset);
    }

    :host([state="failed"]) button {
      display: flex;
      align-items: center;
      justify-content: center;
      border: var(--border-width-strong) solid var(--color-danger);
      background: var(--color-danger-subtle);
      color: var(--color-danger-text);
    }

    :host([state="live"]) button::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(90deg, transparent, var(--color-border-strong), transparent);
      animation: sweep var(--duration-pulse) var(--ease-linear) infinite;
    }

    /* Hatched and hollow: nobody works in this stretch, somebody is waited for. */
    :host([state="waiting"]) button {
      border: var(--border-width) dashed var(--_tone);
      background: repeating-linear-gradient(135deg, transparent 0 var(--space-1), var(--color-card-active) var(--space-1) var(--space-2));
      color: var(--color-fg);
    }

    /* A caption that does not fit wraps to a second line, which is out of sight: a word is whole or not there. */
    .caption {
      display: block;
      height: 1lh;
      overflow: hidden;
      white-space: normal;
      padding-inline-end: var(--space-1);
      text-align: center;
    }

    .caption::before {
      content: "";
      display: inline-block;
      width: var(--space-1);
    }

    .word {
      display: inline-block;
      white-space: nowrap;
    }

    /* Lower than one line the caption would be cut through; the cross of a failed bar stays. */
    @container (height < 1lh) {
      .word {
        display: none;
      }
    }

    :host([state="failed"]) .caption {
      padding: 0;
    }

    :host([state="failed"]) .caption::before {
      content: none;
    }

    :host([variant="section"]) button {
      padding: 0 var(--space-2);
      border-inline-start: var(--border-width-strong) solid var(--color-border-strong);
      border-radius: 0;
      background: var(--color-card);
      color: var(--color-fg-secondary);
      font-weight: var(--weight-regular);
      text-align: start;
      text-overflow: ellipsis;
    }

    :host([variant="section"][selected]) button {
      background: var(--color-card-active);
      color: var(--color-fg);
    }

    :host([selected]:not([variant="section"])) button {
      box-shadow: 0 0 0 var(--border-width-strong) var(--color-bg), 0 0 0 var(--border-width-accent) var(--color-fg);
    }

    @keyframes sweep {
      from { transform: translateX(-100%); }
      to { transform: translateX(100%); }
    }

    @media (prefers-reduced-motion: reduce) {
      button {
        transition: none;
      }

      :host([state="live"]) button::after {
        animation: none;
      }
    }
  </style>
  <button type="button" part="bar"></button>
`;

/**
 * Timeline bar Atom: one stretch of time that can be chosen. A failed bar also carries a cross, not only a colour.
 * A caption is a word or two inside the bar, shown only when it fits.
 */
export class UiTimelineBar extends HTMLElement {
  static observedAttributes = ['label', 'caption', 'state', 'variant', 'selected'];

  #button;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open', delegatesFocus: true });
    shadow.appendChild(TEMPLATE.content.cloneNode(true));
    this.#button = shadow.querySelector('button');
    this.#button.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('ui-press', { bubbles: true, composed: true }));
    });
  }

  connectedCallback() {
    this.#sync();
  }

  attributeChangedCallback() {
    this.#sync();
  }

  #sync() {
    const label = this.getAttribute('label') || '';
    const state = this.getAttribute('state') || 'done';
    const section = this.getAttribute('variant') === 'section';
    const caption = section ? '' : (this.getAttribute('caption') || '').trim();
    const cross = !section && state === 'failed' ? '✕' : '';
    const text = section ? label : [cross, caption].filter(Boolean).join(' ');
    if (this.#button.textContent !== text) {
      if (caption) {
        const line = Object.assign(document.createElement('span'), { className: 'caption' });
        line.append(cross && `${cross} `, Object.assign(document.createElement('span'), { className: 'word', textContent: caption }));
        this.#button.replaceChildren(line);
      } else this.#button.textContent = text;
    }
    this.#button.setAttribute('aria-label', section || state === 'done' ? label : `${label}, ${state === 'live' ? 'running' : state}`);
    this.#button.setAttribute('aria-pressed', String(this.hasAttribute('selected')));
  }
}

if (!customElements.get('ui-timeline-bar')) {
  customElements.define('ui-timeline-bar', UiTimelineBar);
}
