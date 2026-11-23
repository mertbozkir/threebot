import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Pill, Spinner } from "./ui";

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

export function lazyScreen<P extends object>(load: Loader<P>, label: string, renderFallback?: (fallback: ReactNode, props: P) => ReactNode) {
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
    const fallback = (
      <div className="grid flex-1 place-items-center p-8">
        {failed ? (
          <div role="alert" className="rounded-2xl border border-line bg-elevated p-6 text-center shadow-[var(--shadow-pop)]">
            <div className="text-[15px] font-medium">Couldn't load {label}</div>
            <p className="mt-2 text-[13px] text-muted">Check your connection, then try again.</p>
            <Pill className="mt-4" onClick={retry}>Try again</Pill>
          </div>
        ) : (
          <div role="status" className="flex items-center gap-2 text-[13px] text-muted"><Spinner size={14} />Loading {label}…</div>
        )}
      </div>
    );
    return renderFallback ? renderFallback(fallback, props) : fallback;
  };
}

export function lazyInlineWithFallback<P extends object>(load: Loader<P>) {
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
