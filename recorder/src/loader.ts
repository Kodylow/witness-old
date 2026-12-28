/**
 * The script an app's page loads. About 1 KB: it decides whether recording is allowed here at all, notes errors
 * thrown while the page starts, and fetches the recorder once the page is usable.
 */
import { type WitnessConfig, isExcluded } from "./config";

export interface Early { stack: string; epoch: number; rejection: boolean }
export interface WitnessGlobal { config: WitnessConfig; early: Early[]; consent: (yes: boolean) => void; stop?: () => void }

const w = window as unknown as { witness?: WitnessGlobal; __witnessConfig?: WitnessConfig };
const cfg = w.__witnessConfig;
delete w.__witnessConfig;

if (cfg && !w.witness && (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl !== true && !isExcluded(cfg, location.pathname)) {
  const early: Early[] = [];
  let agreed = !cfg.requireConsent;
  let asked = false;
  const note = (e: Event) => {
    const r = e.type === "error" ? (e as ErrorEvent).error : (e as PromiseRejectionEvent).reason;
    if (early.length < 20 && (r || e instanceof ErrorEvent)) early.push({ stack: String(r?.stack || (e as ErrorEvent).message || r).slice(0, 4000), epoch: performance.timeOrigin + e.timeStamp, rejection: e.type !== "error" });
  };
  addEventListener("error", note);
  addEventListener("unhandledrejection", note);
  const load = () => {
    if (asked || !agreed || document.readyState !== "complete" || isExcluded(cfg, location.pathname)) return;
    asked = true;
    const s = document.createElement("script");
    s.src = `${cfg.endpoint}/recorder.js`;
    s.async = true;
    // The recorder hears errors itself from here on. If it can't load, the page never notices.
    s.onload = s.onerror = () => (removeEventListener("error", note), removeEventListener("unhandledrejection", note), s.remove());
    document.head.appendChild(s);
  };
  const soon = () => ("requestIdleCallback" in window ? requestIdleCallback(load, { timeout: 3000 }) : setTimeout(load, 500));
  w.witness = {
    config: cfg,
    early,
    consent(yes) {
      agreed = yes;
      if (yes) soon();
      else {
        early.length = 0;
        w.witness?.stop?.();
      }
    },
  };
  if (document.readyState === "complete") soon();
  else addEventListener("load", soon, { once: true });
}
