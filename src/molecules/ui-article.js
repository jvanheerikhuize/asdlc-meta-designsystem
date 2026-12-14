import '../atoms/ui-heading.js';
import '../atoms/ui-link.js';
import '../atoms/ui-text.js';

const TEMPLATE = document.createElement('template');
TEMPLATE.innerHTML = `
  <style>
    :host {
      display: block;
    }

    :host([hidden]) {
      display: none;
    }

    article {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      max-width: var(--measure-prose);
    }

    [hidden] {
      display: none;
    }

    ::slotted([slot="media"]) {
      display: block;
      margin-block-end: var(--space-2);
    }

    .headline::part(heading) {
      font: var(--type-article-title);
      letter-spacing: var(--tracking-body);
      color: var(--color-heading);
    }

    :host([size="lead"]) .headline::part(heading) {
      font: var(--type-article-headline);
      letter-spacing: var(--tracking-heading);
    }

    :host([size="compact"]) .headline::part(heading) {
      font: var(--type-h5);
    }

    .deck::part(text) {
      font: var(--type-article-deck);
      color: var(--color-fg-secondary);
    }

    :host(:not([size="lead"])) .deck::part(text) {
      font: var(--type-body);
    }

    :host([size="compact"]) .deck::part(text) {
      font: var(--type-small);
    }

    .body {
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      margin-block-start: var(--space-2);
    }

    ::slotted(:not([slot])) {
      margin: 0;
      font: var(--type-article-body);
      color: var(--color-fg);
    }
  </style>
  <article part="article">
    <slot name="media"></slot>
    <ui-text class="kicker" variant="overline" tone="accent" exportparts="text: kicker" hidden></ui-text>
    <ui-heading class="headline" level="2" exportparts="heading: headline"><ui-link class="link" variant="quiet" hidden></ui-link><span class="plain"></span></ui-heading>
    <ui-text class="deck" exportparts="text: deck" hidden></ui-text>
    <ui-text class="byline" variant="caption" tone="muted" exportparts="text: byline" hidden></ui-text>
    <div class="body" part="body"><slot></slot></div>
  </article>
`;

/**
 * Article Molecule: kicker, headline, deck and byline as one block, with the body in the default slot.
 * Composes <ui-text>, <ui-heading> and <ui-link>; the headline links out when href is set.
 */
export class UiArticle extends HTMLElement {
  static observedAttributes = ['kicker', 'headline', 'href', 'target', 'deck', 'byline', 'size', 'level'];

  #kicker;
  #heading;
  #link;
  #plain;
  #deck;
  #byline;
  #body;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.appendChild(TEMPLATE.content.cloneNode(true));
    this.#kicker = shadow.querySelector('.kicker');
    this.#heading = shadow.querySelector('.headline');
    this.#link = shadow.querySelector('.link');
    this.#plain = shadow.querySelector('.plain');
    this.#deck = shadow.querySelector('.deck');
    this.#byline = shadow.querySelector('.byline');
    this.#body = shadow.querySelector('.body');
    shadow.querySelector('.body slot').addEventListener('slotchange', (e) => {
      this.#body.hidden = e.target.assignedNodes().every((n) => n.nodeType === Node.TEXT_NODE && !n.textContent.trim());
    });
  }

  connectedCallback() {
    this.#sync();
  }

  attributeChangedCallback() {
    this.#sync();
  }

  #sync() {
    if (!this.#heading) return;
    const text = (name, el) => {
      const value = this.getAttribute(name) ?? '';
      el.textContent = value;
      el.hidden = !value;
    };
    text('kicker', this.#kicker);
    text('deck', this.#deck);
    text('byline', this.#byline);
    const level = this.getAttribute('level') || (this.getAttribute('size') === 'lead' ? '2' : '3');
    this.#heading.setAttribute('level', level);
    const headline = this.getAttribute('headline') ?? '';
    const href = this.getAttribute('href');
    this.#link.hidden = !href;
    this.#plain.hidden = Boolean(href);
    if (href) {
      this.#link.setAttribute('href', href);
      const target = this.getAttribute('target');
      if (target) {
        this.#link.setAttribute('target', target);
        this.#link.setAttribute('rel', 'noopener noreferrer');
      } else {
        this.#link.removeAttribute('target');
        this.#link.removeAttribute('rel');
      }
      this.#link.textContent = headline;
      this.#plain.textContent = '';
    } else {
      this.#link.removeAttribute('href');
      this.#link.textContent = '';
      this.#plain.textContent = headline;
    }
  }
}

if (!customElements.get('ui-article')) {
  customElements.define('ui-article', UiArticle);
}
