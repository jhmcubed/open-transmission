import "@testing-library/jest-dom/vitest";

// jsdom draws nothing. Each canvas gets a 2D context that takes every call, so the lanes run as they would in a page.
// (The timeline package's own tests do the same.)
if (typeof HTMLCanvasElement !== "undefined") {
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  const context = (canvas: HTMLCanvasElement) => {
    const props: Record<PropertyKey, unknown> = { canvas };
    return new Proxy(props, {
      get: (o, k) => (k in o ? o[k] : k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}),
      set: (o, k, v) => ((o[k] = v), true),
    });
  };
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) contexts.set(this, context(this));
    return contexts.get(this);
  } as never;
  // (and no layout: a ResizeObserver that never fires)
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
}
