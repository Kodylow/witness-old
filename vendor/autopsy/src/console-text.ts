/** What a console prints for its arguments: `("password=%s", pw)` is one line, so the rules that mask text read it as one. */
export const printed = ([first = "", ...rest]: string[]): string =>
  [first.replace(/%[sdifoOc]/g, (m) => (m === "%c" ? (rest.shift(), "") : (rest.shift() ?? m))), ...rest].join(" ");
