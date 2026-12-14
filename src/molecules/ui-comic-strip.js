import '../atoms/ui-image.js';
import '../atoms/ui-scroll.js';
import '../atoms/ui-text.js';

const TEMPLATE = document.createElement('template');
TEMPLATE.innerHTML = `
  <style>
    :host {
      display: block;
      --_panels: 4;
    }

    :host([hidden]) {
      display: none;
    }

    figure {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      margin: 0;
    }

    .track {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      padding-block-end: var(--space-1);
    }

    .captions {
      display: grid;
      grid-template-columns: repeat(var(--_panels), minmax(0, 1fr));
    }

    /* No column gap: each caption starts exactly where its panel starts. */
    ::slotted([slot="caption"]) {
      margin: 0;
      padding-inline-end: var(--space-3);
      font: var(--type-small);
      color: var(--color-fg-secondary);
    }

    :host([compact]) .captions {
      display: none;
    }

    .foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-2);
    }

    [hidden] {
      display: none;
    }

    /* On a narrow screen two panels fill the width and the strip scrolls sideways. */
    @media (max-width: 640px) {
      :host(:not([compact])) .track {
        width: calc(var(--_panels) * 46%);
      }
    }
  </style>
  <figure part="strip">
    <ui-scroll class="scroll" axis="x" aria-label="Comic strip">
      <div class="track" part="track">
        <ui-image class="art" exportparts="image, frame" radius="md" fit="contain"></ui-image>
        <div class="captions" part="captions"><slot name="caption"></slot></div>
      </div>
    </ui-scroll>
    <figcaption class="foot" part="caption">
      <ui-text class="title" variant="small-strong"></ui-text>
      <slot name="actions"></slot>
    </figcaption>
  </figure>
`;

/**
 * Comic strip Molecule: one image of several panels with a caption under each panel.
 * Composes <ui-image>, <ui-scroll> and <ui-text>; on a narrow screen it scrolls sideways.
 */
export class UiComicStrip extends HTMLElement {
  static observedAttributes = ['src', 'alt', 'heading', 'panels', 'loading'];

  #art;
  #title;
  #scroll;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.appendChild(TEMPLATE.content.cloneNode(true));
    this.#art = shadow.querySelector('.art');
    this.#title = shadow.querySelector('.title');
    this.#scroll = shadow.querySelector('.scroll');
  }

  connectedCallback() {
    this.#sync();
  }

  attributeChangedCallback() {
    this.#sync();
  }

  #sync() {
    if (!this.#art) return;
    for (const name of ['src', 'alt', 'loading']) {
      const value = this.getAttribute(name);
      if (value === null) this.#art.removeAttribute(name);
      else this.#art.setAttribute(name, value);
    }
    const title = this.getAttribute('heading') ?? '';
    this.#title.textContent = title;
    this.#title.hidden = !title;
    this.#scroll.setAttribute('aria-label', title ? `Comic strip: ${title}` : 'Comic strip');
    const panels = Math.min(8, Math.max(1, parseInt(this.getAttribute('panels'), 10) || 4));
    this.style.setProperty('--_panels', String(panels));
  }
}

if (!customElements.get('ui-comic-strip')) {
  customElements.define('ui-comic-strip', UiComicStrip);
}
