// Which screen is open. The address bar never changes: marker names in it
// would end up in the browser's history, which many people sync or share.
import { useCallback, useEffect, useRef, useState } from "react";

export type Route =
  | { at: "over" }
  | { at: "list"; sheet?: string; group?: string; q?: string }
  | { at: "marker"; id: string }
  | { at: "dyn"; id?: string }
  | { at: "rep" }
  | { at: "cab"; tab?: "data" }
  | { at: "create" }
  | { at: "recover" };

export function useRouter() {
  const stack = useRef<{ route: Route; scroll: number }[]>([{ route: { at: "over" }, scroll: 0 }]);
  const index = useRef(0);
  const [route, show] = useState<Route>(stack.current[0].route);
  const move = useRef<{ scroll: number; focus: boolean } | null>(null);
  const [moves, setMoves] = useState(0);

  useEffect(() => {
    history.scrollRestoration = "manual";
    history.replaceState({ i: 0 }, "");
    const onPop = (e: PopStateEvent) => {
      const i = Math.min(Number((e.state as { i?: number } | null)?.i ?? 0), stack.current.length - 1);
      stack.current[index.current].scroll = scrollY;
      index.current = i;
      move.current = { scroll: stack.current[i].scroll, focus: true };
      show(stack.current[i].route);
      setMoves((n) => n + 1);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  // After the new screen is drawn: scroll to its top (or back to where it was) and tell screen readers.
  useEffect(() => {
    const m = move.current;
    if (!m) return;
    move.current = null;
    scrollTo(0, m.scroll);
    if (m.focus) document.querySelector<HTMLElement>("#main h1")?.focus({ preventScroll: true });
  }, [moves]);

  /** `replace`: the current screen changes in place, without a step back to it. */
  const go = useCallback((next: Route, replace = false) => {
    stack.current[index.current].scroll = scrollY;
    if (!replace) {
      index.current++;
      stack.current.length = index.current;
      history.pushState({ i: index.current }, "");
      move.current = { scroll: 0, focus: true };
    }
    stack.current[index.current] = { route: next, scroll: replace ? scrollY : 0 };
    show(next);
    setMoves((n) => n + 1);
  }, []);
  const back = useCallback(() => (index.current > 0 ? history.back() : go({ at: "over" }, true)), [go]);
  return { route, go, back };
}
