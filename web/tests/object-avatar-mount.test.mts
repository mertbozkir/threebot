// How ObjectAvatar mounts its canvas: flat silhouette first, one idle-slice build near the viewport,
// live sizes at once. Drives the real component in happy-dom under StrictMode, with the renderer
// mocked (a canvas appended to the host) and IntersectionObserver / requestIdleCallback under
// the test's control.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";
import type { AvatarDefinition } from "open-bot-avatar";
import { buildOnce, domWindow } from "./support.mts";
import { fileURLToPath } from "node:url";

const channels: MessageChannel[] = [];
globalThis.MessageChannel = class extends MessageChannel { constructor() { super(); channels.push(this); } };
const window = domWindow(new Window({ url: "https://avatar-mount.test/" }));
for (const key of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "localStorage", "sessionStorage", "location", "history", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: (window as unknown as Record<string, unknown>)[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Intersection events happen only through the observer's own lifecycle, and observing is observable.
 * A real observer always delivers an initial callback, so observing fires one for a visible node. */
const observers: { fire(isIntersecting: boolean): void }[] = [];
let observersCreated = 0;
class FakeIntersectionObserver {
  fireBound: (isIntersecting: boolean) => void;
  constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
    this.fireBound = (isIntersecting) => callback([{ isIntersecting }]);
    observersCreated += 1;
    observers.push({ fire: this.fireBound });
  }
  observe() { queueMicrotask(() => this.fireBound(true)); }
  disconnect() { observers.splice(observers.findIndex((observer) => observer.fire === this.fireBound), 1); }
  unobserve() {}
}
Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: FakeIntersectionObserver });

/** Idle callbacks queue until the test drains them, mirroring one build per idle slice. */
const idleQueue: (() => void)[] = [];
Object.defineProperty(globalThis, "requestIdleCallback", {
  configurable: true,
  value: (callback: () => void) => { idleQueue.push(callback); return idleQueue.length; },
});
Object.defineProperty(globalThis, "cancelIdleCallback", { configurable: true, value: () => {} });

const src = fileURLToPath(new URL("../src/", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "bot-avatar-mount-"));
// The renderer mock is a real module on disk so the alias gives the component and the test the same
// instance: the component's bare import bypasses plugin resolveId (Vite resolves node_modules first).
const mockPath = join(directory, "avatar-dom-mock.mjs");
await writeFile(mockPath, `export const log = [];\n` +
  `export function resetLog() { log.length = 0; }\n` +
  `export function mountAvatar(host, options) {\n` +
  `  log.push({ kind: "mount", still: options.still });\n` +
  `  const canvas = host.ownerDocument.createElement("canvas");\n` +
  `  host.append(canvas);\n` +
  `  return { destroy() { log.push({ kind: "destroy" }); canvas.remove(); }, update() { log.push({ kind: "update" }); } };\n` +
  `}\n`);
const bundle = await buildOnce({
  configFile: false,
  logLevel: "silent",
  define: { "process.env.NODE_ENV": '"development"' },
  resolve: { alias: [{ find: /^open-bot-avatar\/dom$/, replacement: mockPath }] },
  ssr: { noExternal: true },
  plugins: [{
    name: "object-avatar-mount-test",
    resolveId: (id) => id.endsWith("virtual:object-avatar-mount-test") ? "\0object-avatar-mount-test" : undefined,
    load: (id) => id === "\0object-avatar-mount-test" ?
      `export { createElement, act } from "react";\n` +
      `export { createRoot } from "react-dom/client";\n` +
      `export { ObjectAvatar } from ${JSON.stringify(`${src}components/ObjectAvatar.tsx`)};\n` +
      `export { log, resetLog } from ${JSON.stringify(mockPath)};\n` :
      undefined,
  }],
  build: { ssr: "virtual:object-avatar-mount-test", write: false, rollupOptions: { output: { entryFileNames: "entry.mjs", chunkFileNames: "[name]-[hash].mjs" } } },
});
for (const output of bundle.output) {
  const path = join(directory, output.fileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, output.type === "chunk" ? output.code : output.source);
}
type MountLog = { kind: "mount" | "destroy" | "update"; still?: boolean };
type EntryModule = {
  createElement: (type: unknown, props: unknown, ...children: unknown[]) => unknown;
  act: (fn: () => void | Promise<void>) => Promise<unknown>;
  createRoot: (host: HTMLElement) => { render(node: unknown): void; unmount(): void };
  ObjectAvatar: (props: { definition: AvatarDefinition; color?: string; size: number; state: string; still?: boolean }) => unknown;
  log: MountLog[];
  resetLog: () => void;
};
const { createElement: h, act, createRoot, ObjectAvatar, log, resetLog } =
  await import(pathToFileURL(join(directory, "entry.mjs")).href) as unknown as EntryModule;

const fox: AvatarDefinition = { version: 1, id: "fox", name: "Fox", body: { path: "M20 20 H80 V80 H20 Z" }, eyes: { x: 50, y: 46, spacing: 15, scale: 1 } };

// Flush the render and its effects first, then drain the idle queue one callback per act, so each
// build's state update flushes before the queue is re-read. `repaint` skips the drain, for the
// moments between a teardown and its deferred rebuild.
const flush = async (fn?: () => void) => act(async () => { fn?.(); await new Promise((resolve) => setImmediate(resolve)); });
const settle = async (fn?: () => void) => {
  await flush(fn);
  while (idleQueue.length) await flush(() => idleQueue.shift()!());
};
const kind = (name: string) => log.filter((entry: { kind: string }) => entry.kind === name).length;
const canvas = () => host.querySelector("canvas");
const silhouette = () => host.querySelector("span.relative > svg");

let root: ReturnType<typeof createRoot>, host: HTMLElement;
beforeEach(() => {
  resetLog(); observers.length = 0; observersCreated = 0; idleQueue.length = 0;
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
const render = async (props: { size: number; state?: string }) =>
  settle(() => root.render(h(ObjectAvatar, { definition: fox, color: "orange", size: props.size, state: props.state ?? "idle" })));
const repaint = async (props: { size: number; state?: string }) =>
  flush(() => root.render(h(ObjectAvatar, { definition: fox, color: "orange", size: props.size, state: props.state ?? "idle" })));
const unmount = async () => settle(() => root.unmount());
afterEach(async () => { await unmount(); document.body.replaceChildren(); });

after(async () => {
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  await window.happyDOM.close();
  await rm(directory, { recursive: true, force: true });
});

test("a live avatar mounts once at once and never watches the viewport, so entering it cannot rebuild the canvas", async () => {
  await render({ size: 56 });
  assert.equal(kind("mount"), 1);
  assert.equal(kind("destroy"), 0);
  await flush();
  assert.equal(observers.length, 0, "no IntersectionObserver exists for a live avatar");
  await settle(() => observers.forEach((observer) => observer.fire(true)));
  assert.equal(kind("mount"), 1, "entering the viewport must not rebuild a live avatar");
  assert.ok(canvas());
  assert.equal(silhouette(), null);
  await render({ size: 56, state: "working" });
  assert.equal(kind("mount"), 1, "a mood change updates in place");
  assert.ok(kind("update") >= 1);
  await unmount();
  assert.equal(kind("destroy"), 1);
});

test("a list-size avatar paints its silhouette at once and builds once when it nears the viewport", async () => {
  await repaint({ size: 52 });
  assert.equal(kind("mount"), 0, "the build waits for idle time");
  assert.ok(silhouette(), "the flat silhouette is there from the first paint");
  assert.equal(canvas(), null);
  assert.equal(observersCreated, 1, "a deferred avatar watches for the viewport");
  await settle();
  assert.equal(kind("mount"), 1, "the observer's callback builds it, once");
  assert.ok(canvas());
  assert.equal(silhouette(), null);
  assert.equal(observers.length, 0, "once near, it stops watching, so no later intersection can rebuild it");
});

test("a resize from live to list size brings the silhouette back at once and rebuilds the canvas", async () => {
  await render({ size: 56 });
  assert.ok(canvas());
  await repaint({ size: 52 });
  assert.equal(kind("destroy"), 1);
  assert.ok(silhouette(), "the silhouette is back while the rebuild waits");
  assert.equal(canvas(), null, "nothing is left blank between the two");
  await settle();
  assert.equal(kind("mount"), 2, "the deferred rebuild happens");
  assert.ok(canvas());
  assert.equal(silhouette(), null);
});

test("a resize from list size to live mounts the canvas at once with no blank in between", async () => {
  await render({ size: 52 });
  const built = kind("mount");
  assert.ok(canvas());
  await repaint({ size: 56 });
  assert.equal(kind("destroy"), built, "the old canvas came down with the resize");
  assert.ok(canvas(), "the live canvas is up in the same commit");
  assert.equal(silhouette(), null);
  assert.equal(observers.length, 0);
});
