import '../atoms/ui-button.js';
import '../atoms/ui-icon.js';
import '../atoms/ui-input.js';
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

    .verdict {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2);
    }

    .why {
      flex: 1 1 var(--size-thumbnail-lg);
      min-width: 0;
    }

    [hidden] {
      display: none;
    }
  </style>
  <div class="verdict" part="verdict" role="group">
    <ui-button class="like" variant="ghost" size="sm" aria-pressed="false" exportparts="button: like"><ui-icon name="thumbs-up" size="sm"></ui-icon></ui-button>
    <ui-button class="dislike" variant="ghost" size="sm" aria-pressed="false" exportparts="button: dislike"><ui-icon name="thumbs-down" size="sm"></ui-icon></ui-button>
    <ui-input class="why" exportparts="input: reason" hidden></ui-input>
    <ui-text class="state" variant="caption" tone="muted" aria-live="polite"></ui-text>
  </div>
`;

/**
 * Verdict Molecule: like or dislike in one tap, then an optional reason.
 * Composes <ui-button>, <ui-icon>, <ui-input> and <ui-text>. Emits ui-verdict on each tap and when a reason is given.
 */
export class UiVerdict extends HTMLElement {
  static observedAttributes = ['value', 'reason', 'label', 'like-label', 'dislike-label', 'placeholder', 'saved-label', 'disabled'];

  #group;
  #like;
  #dislike;
  #why;
  #state;
  #reported = '';

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.appendChild(TEMPLATE.content.cloneNode(true));
    this.#group = shadow.querySelector('.verdict');
    this.#like = shadow.querySelector('.like');
    this.#dislike = shadow.querySelector('.dislike');
    this.#why = shadow.querySelector('.why');
    this.#state = shadow.querySelector('.state');
    this.#like.addEventListener('ui-press', () => this.#pick('like'));
    this.#dislike.addEventListener('ui-press', () => this.#pick('dislike'));
    // Enter or leaving the field gives the reason; ui-change fires on both.
    this.#why.addEventListener('ui-change', (e) => {
      e.stopPropagation();
      this.#give(e.detail.value.trim());
    });
    this.#why.addEventListener('ui-input', (e) => e.stopPropagation());
    this.#why.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.#give(this.#why.value.trim());
    });
  }

  get value() {
    return this.getAttribute('value') || '';
  }

  set value(v) {
    if (v) this.setAttribute('value', v);
    else this.removeAttribute('value');
  }

  get reason() {
    return this.getAttribute('reason') || '';
  }

  connectedCallback() {
    this.#sync();
  }

  attributeChangedCallback() {
    this.#sync();
  }

  #pick(choice) {
    if (this.hasAttribute('disabled')) return;
    const value = this.value === choice ? '' : choice;
    this.value = value;
    this.removeAttribute('reason');
    this.#why.value = '';
    this.#emit();
    if (value) requestAnimationFrame(() => this.#why.focus());
  }

  #give(reason) {
    if (!this.value || reason === this.reason) return;
    if (reason) this.setAttribute('reason', reason);
    else this.removeAttribute('reason');
    this.#emit();
  }

  #emit() {
    this.#reported = `${this.value}|${this.reason}`;
    this.#state.textContent = this.value ? (this.getAttribute('saved-label') ?? 'Noted') : '';
    this.dispatchEvent(new CustomEvent('ui-verdict', {
      bubbles: true,
      composed: true,
      detail: { value: this.value, reason: this.reason },
    }));
  }

  #sync() {
    if (!this.#group) return;
    const value = this.value;
    const disabled = this.hasAttribute('disabled');
    this.#group.setAttribute('aria-label', this.getAttribute('label') ?? 'Your verdict');
    this.#like.setAttribute('aria-label', this.getAttribute('like-label') ?? 'I like this');
    this.#dislike.setAttribute('aria-label', this.getAttribute('dislike-label') ?? 'Not for me');
    this.#like.setAttribute('aria-pressed', String(value === 'like'));
    this.#dislike.setAttribute('aria-pressed', String(value === 'dislike'));
    for (const el of [this.#like, this.#dislike, this.#why]) el.toggleAttribute('disabled', disabled);
    this.#why.setAttribute('placeholder', this.getAttribute('placeholder') ?? 'Why? (optional)');
    this.#why.setAttribute('aria-label', this.getAttribute('placeholder') ?? 'Why? (optional)');
    this.#why.hidden = !value;
    if (this.#why.value !== this.reason && this.shadowRoot.activeElement !== this.#why) this.#why.value = this.reason;
    if (`${value}|${this.reason}` !== this.#reported) this.#state.textContent = '';
  }
}

if (!customElements.get('ui-verdict')) {
  customElements.define('ui-verdict', UiVerdict);
}
