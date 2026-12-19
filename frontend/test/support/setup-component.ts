/**
 * Component test setup: jest-dom matchers, the MSW server (every unhandled request fails the test), the browser APIs
 * jsdom lacks (matchMedia, ResizeObserver, the popover API, scrollIntoView), and the API body check from api.ts.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { bodyProblems } from './api';
import { server } from './server';

/** Requests no handler answered. The console catches failed requests, so an error alone could pass unnoticed. */
const unhandled: string[] = [];
beforeAll(() =>
  server.listen({
    onUnhandledFrame: async ({ frame, defaults }) => {
      unhandled.push(await frame.getUnhandledMessage());
      defaults.error();
    },
  }),
);
afterEach(() => {
  cleanup();
  server.resetHandlers();
  sessionStorage.clear();
  localStorage.clear();
  expect(unhandled.splice(0), 'requests with no mocked route').toEqual([]);
  const problems = bodyProblems.splice(0);
  expect(problems, 'request bodies the API would refuse').toEqual([]);
});
afterAll(() => server.close());

if (!window.matchMedia)
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// The popover API (Select and DatePicker open their menus with it): track the open state on the element.
const proto = HTMLElement.prototype as HTMLElement & { showPopover?: () => void; hidePopover?: () => void; togglePopover?: () => boolean };
proto.showPopover ??= function (this: HTMLElement) {
  this.setAttribute('data-popover-open', '');
};
proto.hidePopover ??= function (this: HTMLElement) {
  this.removeAttribute('data-popover-open');
};
proto.togglePopover ??= function (this: HTMLElement) {
  const open = !this.hasAttribute('data-popover-open');
  if (open) this.setAttribute('data-popover-open', '');
  else this.removeAttribute('data-popover-open');
  return open;
};
Element.prototype.scrollIntoView ??= () => {};
