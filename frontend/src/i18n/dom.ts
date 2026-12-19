/**
 * Keyed translations for imperative DOM (the map engine builds its UI without React).
 * An element remembers its message key and arguments in data attributes; when the language changes,
 * localizeTree() re-renders those strings in place, so controls, listeners and the 3D scene are untouched.
 *
 *   text(el, 'map.hud.title')                       -> textContent
 *   attr(el, 'aria-label', 'map.camera.zoomIn')     -> any attribute
 *   label(button, 'map.info.close')                 -> aria-label + visible tooltip (data-tooltip)
 *   template: <h2 data-i18n="map.hud.title"></h2>    -> filled by applyTranslations(root)
 */
import { t, type MessageKey, type MessageParams } from './translate';
import { subscribeLanguage } from './state';

/** Arguments may themselves be messages ({ $t: key }), resolved at render time so they follow language switches too. */
export type BoundParams = Record<string, string | number | { $t: MessageKey }>;
type AttrBinding = Record<string, [MessageKey, BoundParams?]>;

const resolve = (params?: BoundParams): MessageParams | undefined =>
  params && Object.fromEntries(Object.entries(params).map(([name, value]) => [name, typeof value === 'object' ? t(value.$t) : value]));
const readParams = (element: HTMLElement): BoundParams | undefined => {
  const raw = element.dataset.i18nArgs;
  return raw ? (JSON.parse(raw) as BoundParams) : undefined;
};

export function text<T extends HTMLElement>(element: T, key: MessageKey, params?: BoundParams): T {
  element.dataset.i18n = key;
  if (params) element.dataset.i18nArgs = JSON.stringify(params);
  else delete element.dataset.i18nArgs;
  element.textContent = t(key, resolve(params));
  return element;
}

export function attr<T extends HTMLElement>(element: T, name: string, key: MessageKey, params?: BoundParams): T {
  const bindings: AttrBinding = element.dataset.i18nAttr ? JSON.parse(element.dataset.i18nAttr) : {};
  bindings[name] = params ? [key, params] : [key];
  element.dataset.i18nAttr = JSON.stringify(bindings);
  element.setAttribute(name, t(key, resolve(params)));
  return element;
}

/** Sets aria-label and the visible tooltip text (data-tooltip) of an icon button to the same message. */
export function label<T extends HTMLElement>(element: T, key: MessageKey, params?: BoundParams): T {
  attr(element, 'aria-label', key, params);
  return attr(element, 'data-tooltip', key, params);
}

/** Creates an element whose text is a message. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, key?: MessageKey, params?: BoundParams, className?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (key) text(element, key, params);
  return element;
}

/** Re-renders every bound string under root in the current language. */
export function applyTranslations(root: ParentNode) {
  const self = root instanceof HTMLElement ? [root] : [];
  for (const element of [...self, ...root.querySelectorAll<HTMLElement>('[data-i18n]')]) {
    if (element.dataset.i18n) element.textContent = t(element.dataset.i18n as MessageKey, resolve(readParams(element)));
  }
  for (const element of [...self, ...root.querySelectorAll<HTMLElement>('[data-i18n-attr]')]) {
    if (!element.dataset.i18nAttr) continue;
    for (const [name, [key, params]] of Object.entries(JSON.parse(element.dataset.i18nAttr) as AttrBinding))
      element.setAttribute(name, t(key, resolve(params)));
  }
}

/** Keeps root translated: applies now and on every language change. Returns the cleanup. */
export function localizeTree(root: ParentNode): () => void {
  applyTranslations(root);
  return subscribeLanguage(() => applyTranslations(root));
}
