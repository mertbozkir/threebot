import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Pill, Spinner } from "./ui";

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

/**
 * A screen split out of the app shell. The first open downloads its chunk and shows a loading
 * state; the loaded component is cached, so later mounts render straight through. A failed
 * download (offline on the first open) shows a retry instead of a blank pane. React's own
 * `lazy` retries about 400 ms after it has shown a fallback, which makes every open that slow,
 * so the chunk is tracked here instead.
 */
export function lazyScreen<P extends object>(load: Loader<P>, label: string, options: { overlay?: boolean; onClose?: () => void } = {}) {
  let cached: ComponentType<P> | null = null;
  let request: Promise<{ default: ComponentType<P> }> | null = null;
  return function LazyScreen(props: P) {
    const [component, setComponent] = useState<ComponentType<P> | null>(cached);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
      if (component) return;
      let current = true;
      (request ??= load()).then(
        (module) => { cached = module.default; if (current) setComponent(() => module.default); },
        () => { request = null; if (current) setFailed(true); },
      );
      return () => { current = false; };
    }, [component, attempt]);
    const retry = () => { request = null; setFailed(false); setAttempt((n) => n + 1); };
    if (component) {
      const Loaded = component;
      return <Loaded {...props} />;
    }
    if (failed) {
      const body = (
        <div role="alert" className="rounded-2xl border border-line bg-elevated p-6 text-center shadow-[var(--shadow-pop)]">
          <div className="text-[15px] font-medium">Couldn't load {label}</div>
          <p className="mt-2 max-w-[320px] text-[13px] text-muted">Check your connection, then try again. It may need to download once.</p>
          <div className="mt-4 flex justify-center gap-2">
            <Pill onClick={retry}>Try again</Pill>
            {options.onClose && <Pill variant="soft" onClick={options.onClose}>Close</Pill>}
          </div>
        </div>
      );
      return options.overlay
        ? <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)] p-4">{body}</div>
        : <div className="grid flex-1 place-items-center bg-chat p-8">{body}</div>;
    }
    const loading = <div role="status" className="flex items-center gap-2 text-[13px] text-muted"><Spinner size={14} />Loading {label}…</div>;
    return options.overlay
      ? <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)] p-4">{loading}</div>
      : <div className="grid flex-1 place-items-center bg-chat p-8">{loading}</div>;
  };
}

/**
 * A small piece of a bigger screen, like a board link in a chat message. It keeps showing
 * `fallback` until the module is there, and stays on the fallback if the download fails.
 */
export function lazyInline<P extends object>(load: Loader<P>) {
  let cached: ComponentType<P> | null = null;
  let request: Promise<{ default: ComponentType<P> }> | null = null;
  return function LazyInline(props: P & { fallback: ReactNode }) {
    const { fallback, ...rest } = props;
    const [component, setComponent] = useState<ComponentType<P> | null>(cached);
    useEffect(() => {
      if (component) return;
      let current = true;
      (request ??= load()).then(
        (module) => { cached = module.default; if (current) setComponent(() => module.default); },
        () => { request = null; },
      );
      return () => { current = false; };
    }, [component]);
    if (!component) return <>{fallback}</>;
    const Loaded = component;
    return <Loaded {...rest as P} />;
  };
}
