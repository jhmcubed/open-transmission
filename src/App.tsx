import { useCallback, useEffect, useRef, useState } from "react";
import { loadTransmission, mediaBase, NotFound, TRANSMISSIONS, type Transmission } from "./transmission/load";
import { clockOf } from "./transmission/model";
import { asReleased, readPlace, reloaded, routeOf, writePlace, type Place } from "./url";
import { TransmissionView } from "./views/Transmission";

type State =
  | { kind: "index" }
  | { kind: "loading"; route: string }
  | { kind: "ready"; tx: Transmission; initial: Place }
  | { kind: "missing"; route: string }
  | { kind: "failed"; route: string; why: string };

/** The page: the transmissions there are at /, and one at /<route>, its place in the address. */
export default function App({ get = fetch }: { get?: typeof fetch }) {
  const [state, setState] = useState<State>(() => {
    const route = routeOf(location.pathname, location.search);
    return route ? { kind: "loading", route } : { kind: "index" };
  });

  useEffect(() => {
    if (state.kind !== "loading") return;
    let live = true;
    loadTransmission(state.route, mediaBase(location), get).then(
      // (a refresh starts the listening over: the release as released, whatever was soloed, muted or moved)
      (tx) => {
        if (!live) return;
        const place = readPlace(clockOf(tx.song), location.pathname, location.search);
        setState({ kind: "ready", tx, initial: reloaded() ? asReleased(place) : place });
      },
      (e) => live && setState(e instanceof NotFound ? { kind: "missing", route: state.route } : { kind: "failed", route: state.route, why: String(e.message ?? e) }),
    );
    return () => {
      live = false;
    };
  }, [state, get]);

  useEffect(() => {
    document.title = state.kind === "ready" ? `${state.tx.manifest.title} ✼ open transmission` : "open transmission";
  }, [state]);

  // the address follows the page, a moment after it settles
  const timer = useRef(0);
  const tx = state.kind === "ready" ? state.tx : null;
  const onPlace = useCallback(
    (p: Place) => {
      if (!tx) return;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const next = writePlace(clockOf(tx.song), p, location.search);
        if (next !== location.pathname + location.search) history.replaceState(null, "", next);
      }, 250);
    },
    [tx],
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  if (state.kind === "ready") return <TransmissionView tx={state.tx} initial={state.initial} onPlace={onPlace} />;
  return (
    <main className="front">
      <h1>open transmission ✼</h1>
      <p>the project files behind the intercepted transmissions, declassified. every channel, every insert and every note, as it was saved, in time with the signal.</p>
      <p className="dim plain">
        plain language: a ghillie song's FL Studio project, opened in the browser. the song plays in time with its own arrangement; solo or mute any mixer insert, and open
        one to see its plugins and its notes.
      </p>
      {state.kind === "loading" && <p className="dim">receiving {state.route}…</p>}
      {state.kind === "missing" && <p className="dim">no transmission called {state.route}.</p>}
      {state.kind === "failed" && <p className="dim">{state.route} didn't come through ({state.why}). try again in a moment.</p>}
      {state.kind !== "loading" && (
        <ul className="list">
          {TRANSMISSIONS.map((t) => (
            <li key={t.route}>
              <a href={`/${t.route}`}>{t.title}</a> <span className="dim">{t.feat && `✼ feat. ${t.feat} `}✼ released {t.released}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="dim">
        <a href="https://github.com/jhmcubed/open-transmission">source</a> ✼ <a href="https://ghillie.wiki">ghillie.wiki</a>
      </p>
      <p className="faint">FL Studio is Image-Line's. this isn't affiliated with Image-Line.</p>
    </main>
  );
}
