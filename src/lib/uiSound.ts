/**
 * Ruiditos de la UI (Web Audio API, sin assets): tick para acciones y jingle
 * de "check out" al cobrar. Se comparten entre Agenda y Almacén con UNA sola
 * preferencia (localStorage `al-sound`): si se silencia en un lado, se
 * silencia en los dos.
 */
let ctx: AudioContext | null = null;

let enabled = (() => {
  try { return window.localStorage.getItem('al-sound') !== '0'; } catch { return true; }
})();

export function isUiSoundEnabled(): boolean {
  return enabled;
}

export function setUiSoundEnabled(v: boolean): void {
  enabled = v;
  try { window.localStorage.setItem('al-sound', v ? '1' : '0'); } catch { /* ignore */ }
}

function ac(): AudioContext | null {
  if (!enabled) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Una nota con envolvente corta (ataque + caída), nada de clicks digitales. */
function tone(freq: number, at: number, dur: number, gain = 0.07, type: OscillatorType = 'sine'): void {
  const c = ac();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t = c.currentTime + at;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** Tick corto y suave para acciones simples. */
export function playClick(): void {
  tone(1150, 0, 0.07, 0.05, 'triangle');
}

/**
 * "Ka-ching" de cobro confirmado: arpegio C6-G6-C7 con un armónico arriba
 * para que suene a caja registradora, no a bip de microcontrolador.
 */
export function playCheckout(): void {
  tone(1046.5, 0, 0.10, 0.10, 'triangle');      // Do6
  tone(1568.0, 0.08, 0.14, 0.10, 'triangle');   // Sol6
  tone(2093.0, 0.16, 0.42, 0.09);               // Do7 (brillo)
  tone(2637.0, 0.16, 0.30, 0.035);              // armónico suave encima
}

/**
 * Avisos entrantes (invitación al equipo, etc.): dos notas ascendentes
 * tipo "ding-dong", suave, para que se note sin asustar.
 */
export function playNotify(): void {
  tone(1318.5, 0, 0.12, 0.08, 'triangle');      // Mi6
  tone(1760.0, 0.11, 0.22, 0.08, 'triangle');   // La6
  tone(2637.0, 0.11, 0.18, 0.025);              // armónico suave encima
}