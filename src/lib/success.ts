import { getSetting } from "./db";

/** A tiny haptic and optional chime, only after a user action. No audio file or network request. */
export async function successFeedback(): Promise<void> {
  navigator.vibrate?.(15);
  if (!(await getSetting("successSound", false))) return;
  try {
    const ctx = new AudioContext();
    const gain = ctx.createGain(); gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.035, ctx.currentTime); gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    const tone = ctx.createOscillator(); tone.type = "sine"; tone.frequency.setValueAtTime(880, ctx.currentTime); tone.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
    tone.connect(gain); tone.start(); tone.stop(ctx.currentTime + 0.23); tone.onended = () => void ctx.close();
  } catch { /* Sound is optional; a browser may refuse it. */ }
}
