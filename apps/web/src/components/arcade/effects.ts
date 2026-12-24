/* Small, dependency-free game feedback: typed sound tones and a gentle confetti burst. */

export type GameTone = "correct" | "wrong" | "win" | "lose" | "click";

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (audioContext) return audioContext;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioContext = new Ctor();
    return audioContext;
  } catch {
    return null;
  }
}

function blip(ctx: AudioContext, frequency: number, startOffset: number, duration: number, type: OscillatorType, volume: number): void {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime + startOffset;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.03);
}

/** Play a short synthesized tone. Calling this from a click or key event unlocks audio. */
export function playGameTone(kind: GameTone, enabled: boolean): void {
  if (!enabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume();
    if (kind === "correct") {
      blip(ctx, 660, 0, 0.09, "triangle", 0.055);
      blip(ctx, 880, 0.08, 0.12, "triangle", 0.055);
    } else if (kind === "wrong") {
      blip(ctx, 240, 0, 0.14, "sine", 0.045);
      blip(ctx, 185, 0.11, 0.18, "sine", 0.04);
    } else if (kind === "click") {
      blip(ctx, 520, 0, 0.04, "sine", 0.025);
    } else if (kind === "win") {
      [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => blip(ctx, frequency, index * 0.1, 0.18, "triangle", 0.055));
    } else if (kind === "lose") {
      blip(ctx, 349.23, 0, 0.16, "sine", 0.045);
      blip(ctx, 261.63, 0.15, 0.24, "sine", 0.04);
    }
  } catch {
    // Audio is a nice extra; never let it break a round.
  }
}

/** A short, calm confetti burst. Skips when disabled or when the user prefers reduced motion. */
export function fireConfetti(enabled: boolean, colors: readonly string[]): void {
  if (!enabled || typeof window === "undefined" || typeof document === "undefined") return;
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const container = document.createElement("div");
    container.setAttribute("aria-hidden", "true");
    Object.assign(container.style, {
      position: "fixed",
      inset: "0",
      pointerEvents: "none",
      overflow: "hidden",
      zIndex: "90",
    });
    document.body.appendChild(container);
    const palette = colors.length > 0 ? colors : ["#ffe45c", "#5b7cff", "#ff8a6c", "#5eead4"];
    const count = 56;
    let maxLife = 0;
    for (let i = 0; i < count; i += 1) {
      const piece = document.createElement("span");
      const size = 7 + Math.random() * 7;
      const left = 12 + Math.random() * 76;
      const drift = (Math.random() - 0.5) * 320;
      const duration = 1800 + Math.random() * 1400;
      const delay = Math.random() * 180;
      maxLife = Math.max(maxLife, duration + delay);
      Object.assign(piece.style, {
        position: "absolute",
        left: `${left}vw`,
        top: "-16px",
        width: `${size}px`,
        height: `${size * (Math.random() > 0.5 ? 1 : 1.7)}px`,
        background: palette[i % palette.length],
        borderRadius: Math.random() > 0.55 ? "999px" : "2px",
        opacity: "0.95",
        willChange: "transform, opacity",
      });
      container.appendChild(piece);
      if (typeof piece.animate === "function") {
        piece.animate(
          [
            { transform: "translate3d(0, 0, 0) rotate(0deg)", opacity: 1 },
            { transform: `translate3d(${drift * 0.45}px, ${window.innerHeight * 0.5}px, 0) rotate(${360 + Math.random() * 240}deg)`, opacity: 1, offset: 0.55 },
            { transform: `translate3d(${drift}px, ${window.innerHeight + 60}px, 0) rotate(${720 + Math.random() * 360}deg)`, opacity: 0 },
          ],
          { duration, delay, easing: "cubic-bezier(0.2, 0.65, 0.35, 1)", fill: "both" },
        );
      }
    }
    window.setTimeout(() => container.remove(), maxLife + 200);
  } catch {
    // Confetti is optional; ignore unsupported browser cases.
  }
}
