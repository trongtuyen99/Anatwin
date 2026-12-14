type Attrs = Record<string, string | number | boolean | EventListener | undefined>;

type TagOf<T extends string> = T extends `${infer K}.${string}` ? K : T;
type ElOf<T extends string> = TagOf<T> extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[TagOf<T>] : HTMLElement;

/** Tiny element builder: h("div.card", { onclick }, child...) */
export function h<T extends string>(
  tag: T,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): ElOf<T> {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name) as ElOf<T>;
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c != null && c !== false) el.append(c);
  return el;
}

export const fmt = (v: number, digits = 0) =>
  Number.isFinite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "–";

/** Animate a number into an element (F6 count-up). */
export function countUp(el: HTMLElement, to: number, digits = 0, ms = 700) {
  const t0 = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - t0) / ms);
    el.textContent = fmt(to * (1 - Math.pow(1 - t, 3)), digits);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
