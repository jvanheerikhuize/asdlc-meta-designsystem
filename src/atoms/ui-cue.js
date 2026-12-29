const TEMPLATE = document.createElement('template');
TEMPLATE.innerHTML = `
  <style>
    :host {
      position: absolute;
      width: var(--border-width);
      height: var(--border-width);
      overflow: hidden;
      clip-path: inset(50%);
    }

    :host([hidden]) {
      display: none;
    }
  </style>
`;

// One note per tone of the data colors, from one pentatonic scale, so that any two sound well together.
const NOTES = { neutral: 440, 1: 587.33, 2: 880, 3: 392, 4: 659.25, 5: 493.88, 6: 783.99, 7: 329.63, 8: 293.66, 9: 987.77, 10: 1174.66 };

// Per cue its strokes: [ratio to the note, seconds after the start, loudness, length].
const CUES = {
  select: [[2, 0, 0.3, 0.3]],
  start: [[1, 0, 0.7, 1]],
  done: [[1, 0, 0.7, 0.6], [1.5, 0.13, 0.8, 1]],
  fail: [[1.189, 0, 0.7, 0.6], [1, 0.16, 0.8, 1]],
  success: [[1, 0, 0.6, 0.5], [1.25, 0.1, 0.6, 0.5], [1.5, 0.2, 0.8, 1]],
  attention: [[1.5, 0, 0.9, 1], [1.5, 0.28, 0.9, 1], [2, 0.56, 1, 1]],
  complete: [[1, 0, 0.8, 1.3], [1.25, 0.14, 0.8, 1.3], [1.5, 0.28, 0.8, 1.3], [2, 0.42, 0.8, 1.3]],
  alarm: [[1, 0, 0.9, 0.5], [0.75, 0.22, 0.9, 0.5], [1, 0.44, 0.9, 0.5], [0.75, 0.66, 1, 1.3]],
};

// A glass bell: partials as [ratio, loudness, attack, decay in seconds].
const BELL = [[1, 0.16, 0.006, 0.9], [2.76, 0.035, 0.004, 0.35], [5.4, 0.012, 0.003, 0.15]];

/**
 * Interface sound Atom: invisible, makes short glass bells itself without a sound file.
 * It only adds to what is visible: a page must say the same in text.
 */
export class UiCue extends HTMLElement {
  static cues = Object.keys(CUES);

  #context = null;
  #gain = null;
  #last = -Infinity;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.appendChild(TEMPLATE.content.cloneNode(true));
  }

  connectedCallback() {
    this.setAttribute('aria-hidden', 'true');
  }

  disconnectedCallback() {
    this.#context?.close();
    this.#context = null;
  }

  /** Schedules a cue on any audio context, also an offline one. */
  static render(context, output, name, tone = 'neutral', at = context.currentTime + 0.01) {
    const note = NOTES[tone] ?? NOTES.neutral;
    for (const [ratio, delay, loudness, length] of CUES[name] ?? []) {
      for (const [partial, peak, attack, decay] of BELL) {
        const start = at + delay;
        const end = start + attack + decay * length;
        const osc = context.createOscillator();
        const env = context.createGain();
        osc.frequency.value = note * ratio * partial;
        env.gain.setValueAtTime(0.0001, start);
        env.gain.exponentialRampToValueAtTime(peak * loudness, start + attack);
        env.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(env).connect(output);
        osc.start(start);
        osc.stop(end + 0.05);
      }
    }
  }

  /** Plays a cue. Returns false when it stays silent: muted, unknown, or right after another one. */
  play(name, { tone = 'neutral' } = {}) {
    const asked = performance.now();
    if (this.hasAttribute('muted') || !CUES[name] || asked - this.#last < 150) return false;
    this.#last = asked;
    if (!this.#context) {
      this.#context = new AudioContext();
      this.#gain = this.#context.createGain();
      this.#gain.connect(this.#context.destination);
    }
    const volume = this.hasAttribute('volume') ? Number(this.getAttribute('volume')) : 60;
    this.#gain.gain.value = (Math.min(100, Math.max(0, volume || 0)) / 100) ** 1.5;
    const context = this.#context;
    // A browser holds sound back until the first click or key. What waited too long is dropped, not played late.
    context.resume().then(() => {
      if (performance.now() - asked < 400) UiCue.render(context, this.#gain, name, tone);
    }).catch(() => {});
    return true;
  }
}

if (!customElements.get('ui-cue')) {
  customElements.define('ui-cue', UiCue);
}
