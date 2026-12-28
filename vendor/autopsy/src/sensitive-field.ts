/**
 * What a recording may say about a form field: its label, never what's in it. The probe and the blur
 * detector both read the rules here, so they can't come apart.
 */

/** Words that name a private field, once the name is split into words (`newPassword`, `card_number`). */
const NAME = /pass ?(?:word|wd|code|phrase)|\b(?:pwd|secret|token|cvv2?|cvc2?|csc|ssn|otp\d*|totp|(?:one time|verification|security|reset|recovery|backup|2fa|mfa|pin|sign ?in|log ?in|confirmation|two factor|authentication|app|entry|gate|door|alarm|access|lock ?box|key ?box) ?(?:code|password)s?|(?:smtp|db|user|admin|root|mail|ftp|database) pass|(?:api|access|secret|private|license|signing|webhook|set ?up|manual entry|recovery|preshared) ?key|cc (?:number|csc|exp)|(?:credit )?card ?(?:number|no)|credit card|social security)\b|\bpin$/;
/** "Token name" and "password hint" say something about one; they don't hold one. */
const ABOUT = /\b(?:name|hint|label|type|desc\w+|policy|strength|expir\w+|length|lifetime|address)s?\W*(?:\(.*)?$/;
const words = (s: string) => s.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[-_.:]+/g, " ").toLowerCase();
/** Whether a field's name, id or autocomplete says it holds a password, a key, a code or a card. */
export const privateName = (s: string) => NAME.test((s = words(s.slice(0, 200)))) && !ABOUT.test(s);
const CONTACT = /\b(?:email|username|tel)\b/;

/** Input types that hold a choice or a caption, not something a person entered. */
const BUTTON = /^(?:submit|button|reset|image)$/i;
const CHOICE = /^(?:checkbox|radio|range|color|file)$/i;

const attr = (el: Element, k: string) => el.getAttribute(k)?.trim() ?? "";
const isField = (el: Element) => el.tagName === "INPUT" || el.tagName === "TEXTAREA";
/** Somewhere a person types: a field (not a button drawn with <input>), or an editor in the page. */
export const isFilledIn = (el: Element) => el.tagName === "TEXTAREA" || (el.tagName === "INPUT" ? !BUTTON.test(attr(el, "type")) : (el as HTMLElement).isContentEditable === true);

/** The attribute that says a field holds something private, as a selector (`[type="password"]`), or "". */
export function sensitiveAttrOf(el: Element | null): string {
  if (!el || !isField(el)) return "";
  const t = attr(el, "type").toLowerCase();
  if (BUTTON.test(t) || CHOICE.test(t)) return "";
  if (t === "password") return `[type="${t}"]`;
  for (const k of ["autocomplete", "name"]) {
    const v = attr(el, k);
    if (privateName(v) || CONTACT.test(words(v))) return `[${k}="${v.slice(0, 32)}"]`;
  }
  return /^(?:email|tel)$/.test(t) ? `[type="${t}"]` : "";
}

/** Whether a field's selector says it holds something private. */
export const sensitiveSelector = (sel: string) => {
  const at = /\[(?:type|name|autocomplete)=["']?([^"'\]]*)/.exec(sel)?.[1] ?? "";
  const own = sel.slice(sel.lastIndexOf(">") + 1).replace(/\[[^\]]*\]/g, "");
  return privateName(at) || privateName(own) || CONTACT.test(words(at));
};

const label = (el: Element) => {
  const tag = (el as HTMLInputElement).labels?.[0];
  return attr(el, "aria-label") || attr(el, "placeholder") || attr(el, "title") || (tag && !tag.contains(el) ? (tag.textContent ?? "").trim() : "");
};

/** Fields that were a password field when last looked at: "Show password" changes the type, not what's in it. */
const passwords = new WeakSet<Element>();
/** Whether what a field holds is private because of what the field is for, whatever it looks like. */
export function holdsPrivate(el: Element): boolean {
  if (!isField(el)) return false;
  const t = attr(el, "type").toLowerCase();
  if (t === "password") passwords.add(el);
  if (BUTTON.test(t) || CHOICE.test(t)) return false;
  return passwords.has(el) || ["autocomplete", "name", "id"].some((k) => privateName(attr(el, k))) || privateName(label(el).slice(0, 40));
}

const SHAPES = /-----BEGIN|\b(?:AKIA|ASIA)[A-Z0-9]{12}|:\/\/[^\s/@:]{0,80}:[^\s/@]{1,200}@|hooks\.\w|\bsk-[\w-]{20}|\bAIza[\w-]{20}|_pat_\w{12}|\b[a-z]{2,8}_(?:[a-z]{2,8}_)?(?=[A-Za-z_-]{0,40}\d)[A-Za-z0-9]{20}|(?:password|passwd|secret|token|api_?key)["']?(?:=|: ?(?=\D{0,20}\d))["']?[^\s"']{6}|\/[^\s/]{0,40}(?:reset|invite|magic|verify)[^\s/]{0,40}\/[^\s/]{12}/i;
const luhn = (d: string) => [...d].reverse().reduce((n, c, i) => n + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][+c]! : +c), 0) % 10 === 0;
/** A run of letters and digits too jumbled to be words: `getUserByIdV2FromCache` reads as words, a key doesn't. */
const jumbled = (r: string) => /\d/.test(r) && /[a-z]/.test(r) && /[A-Z]/.test(r) && r.length / r.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g)!.length < 2.6;

/** A key, a card number or a login in a field's value: told by its look alone, on the page, and never sent. */
export function looksSecret(value: string): boolean {
  const v = value.slice(0, 50_000);
  if (SHAPES.test(v)) return true;
  for (const [d] of v.matchAll(/(?<![\d.])\d(?:[ -]?\d){14,15}(?!\d)/g)) if (luhn(d.replace(/\D/g, "")) && !/^\d{4}-\d\d-\d\d/.test(d)) return true;
  // Links to documents carry long ids of their own; one that signs somebody in is told by its shape above.
  const runs = v.replace(/https?:\/\/[^\s?]*/g, " ").match(/[A-Za-z0-9]{16,}/g) ?? [];
  return runs.some(jumbled);
}
/** Whether a field's label repeats what's in the field. */
export const holdsTyped = (el: Element, said: string) => {
  const v = isFilledIn(el) ? ((el as HTMLInputElement).value ?? el.textContent ?? "").trim() : "";
  return v.length > 2 && !CHOICE.test(attr(el, "type")) && said.includes(v.slice(0, 40));
};
const LOOKS_EMAIL = /[^\s@]@[^\s@]+\.[a-z]/i;

/**
 * The text a recording keeps for a field: its label. When what's in it is private or looks like a secret
 * the label ends in "[secret]", for an email address in "[email]", so the video can be covered there.
 */
export function fieldText(el: Element): string {
  const v = (el as HTMLInputElement).value ?? el.textContent ?? "";
  const choice = CHOICE.test(attr(el, "type"));
  // Some pages copy what's typed into the label or title.
  const said = !choice && v.length > 2 ? label(el).split(v).join("").trim() : label(el);
  // Not an address and not on its way to being one: a password pasted into the wrong field.
  const misplaced = /^email$/i.test(attr(el, "type")) && !v.includes("@") && /\d/.test(v) && v.length >= 8;
  const holds = !v || choice ? "" : misplaced || holdsPrivate(el) || looksSecret(v) ? "[secret]" : LOOKS_EMAIL.test(v.slice(0, 400)) ? "[email]" : "";
  return holds ? `${said.slice(0, 28)} ${holds}`.trim() : said;
}
