"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import Wizard, { type WizardState } from "./Wizard";
import { DEMO_SPELLS } from "./demo-spells";
import type { EffectsHandle, Point } from "./EffectsLayer";
import { MAX_HP, MAX_MANA, MAX_SPELL_CHARS, MAX_TURNS, type ArbiterMood, type CastResponse, type Caster, type Duel, type SpellResult, type Turn } from "../../lib/game";

// PixiJS reads `window`, so the effects layer loads only in the browser, after the page appears.
const EffectsLayer = dynamic(() => import("./EffectsLayer"), { ssr: false });

const EXAMPLES = [
  { icon: "🐝", text: "A swarm of burning bees that chase him" },
  { icon: "🌊", text: "A tidal wave of hot tomato soup" },
  { icon: "⚡", text: "Lightning that tells bad jokes on impact" },
];

type View = Pick<Duel, "player_hp" | "player_mana" | "enemy_hp" | "enemy_mana" | "player_shield" | "enemy_shield">;
type Floater = { id: number; side: Caster; text: string; kind: "dmg" | "heal" | "shield" | "info" };
type Card = { name: string; line: string; caster: Caster; power: number; golden: boolean };
type ArbiterState = { state: "idle" | "judging" | ArbiterMood; verdict: string };

const START_VIEW: View = { player_hp: MAX_HP, player_mana: MAX_MANA, enemy_hp: MAX_HP, enemy_mana: MAX_MANA, player_shield: 0, enemy_shield: 0 };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const other = (c: Caster): Caster => (c === "player" ? "enemy" : "player");
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function Game() {
  const [phase, setPhase] = useState<"landing" | "duel">("landing");
  const [duel, setDuel] = useState<Duel | null>(null);
  const [token, setToken] = useState("");
  const [view, setView] = useState<View>(START_VIEW);
  const [states, setStates] = useState<Record<Caster, WizardState>>({ player: "idle", enemy: "idle" });
  const [log, setLog] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [spell, setSpell] = useState("");
  const [fxReady, setFxReady] = useState(false);
  const [demoName, setDemoName] = useState("");
  const [card, setCard] = useState<Card | null>(null);
  const [floaters, setFloaters] = useState<Floater[]>([]);
  const [arbiter, setArbiter] = useState<ArbiterState>({ state: "idle", verdict: "" });
  const [strike, setStrike] = useState<Caster | null>(null);

  const arena = useRef<HTMLDivElement>(null);
  const wiz = { player: useRef<HTMLDivElement>(null), enemy: useRef<HTMLDivElement>(null) };
  const fx = useRef<EffectsHandle | null>(null);
  const floaterId = useRef(0);
  const onFxReady = useCallback((h: EffectsHandle | null) => {
    fx.current = h;
    setFxReady(!!h);
    // Dev only: lets you test spell effects from the console without calling Claude.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __fx?: EffectsHandle | null }).__fx = h;
  }, []);

  const setWizard = (side: Caster, s: WizardState) => setStates((prev) => ({ ...prev, [side]: s }));

  const float = (side: Caster, text: string, kind: Floater["kind"]) => {
    const id = ++floaterId.current;
    setFloaters((f) => [...f, { id, side, text, kind }]);
    setTimeout(() => setFloaters((f) => f.filter((x) => x.id !== id)), 1600);
  };

  const shake = (power: number) => {
    if (!arena.current || reducedMotion()) return;
    const d = 2 + power * 1.6;
    arena.current.animate(
      [0, 1, 2, 3, 4, 5].map((i) => ({ transform: i === 5 ? "none" : `translate(${(Math.random() - 0.5) * d * 2}px, ${(Math.random() - 0.5) * d}px)` })),
      { duration: 120 + power * 30, easing: "ease-out" },
    );
  };

  // Where spells start (the staff orb) and land (the body).
  const points = (side: Caster): { orb: Point; body: Point; ground: number } => {
    const r = wiz[side].current?.getBoundingClientRect();
    if (!r) return { orb: { x: 0, y: 0 }, body: { x: 0, y: 0 }, ground: 0 };
    const orbX = side === "player" ? r.left + r.width * 0.8 : r.left + r.width * 0.2;
    return { orb: { x: orbX, y: r.top + r.height * 0.32 }, body: { x: r.left + r.width / 2, y: r.top + r.height * 0.55 }, ground: r.bottom };
  };

  /** Plays one spell: title card, effect, then hit feedback and the bar change for that spell. */
  const playSpell = async (r: SpellResult, golden = false) => {
    const me = r.caster;
    const them = other(me);
    setWizard(me, "casting");
    setCard({ name: r.fizzled ? `${r.name}… fizzled` : r.name, line: r.fizzled ? r.fizzle_line : r.narration, caster: me, power: r.fizzled ? 1 : r.power, golden: golden && !r.fizzled });

    // Law 4: a cheating spell never leaves the caster's hands. The Arbiter strikes them instead.
    if (r.struck > 0 || r.cheat) {
      await wait(500);
      setStrike(me);
      setWizard(me, "hit");
      shake(9);
      setView((v) => ({ ...v, [`${me}_mana`]: Math.max(0, v[`${me}_mana`] - r.mana_cost), [`${me}_hp`]: Math.max(0, v[`${me}_hp`] - r.struck) }));
      if (r.struck > 0) float(me, `-${r.struck} ⚡`, "dmg");
      await wait(1600);
      setStrike(null);
      setWizard(me, "idle");
      setCard(null);
      await wait(150);
      return;
    }

    const from = points(me).orb;
    const to = points(them).body;
    if (fx.current) await fx.current.play(r, from, to, { groundY: points(them).ground, golden });
    else await wait(800);

    setView((v) => {
      const n = { ...v };
      n[`${me}_mana`] = Math.max(0, v[`${me}_mana`] - r.mana_cost);
      if (r.fizzled) return n;
      if (r.effect === "damage" || r.effect === "stun") {
        n[`${them}_hp`] = Math.max(0, v[`${them}_hp`] - r.amount);
        n[`${them}_shield`] = Math.max(0, v[`${them}_shield`] - r.blocked);
      } else if (r.effect === "heal") n[`${me}_hp`] = Math.min(MAX_HP, v[`${me}_hp`] + r.amount);
      else if (r.effect === "shield") n[`${me}_shield`] = v[`${me}_shield`] + r.amount;
      return n;
    });

    if (r.fizzled) float(me, "fizzle…", "info");
    else if (r.effect === "damage" || r.effect === "stun") {
      if (r.amount > 0) {
        setWizard(them, "hit");
        float(them, `-${r.amount}`, "dmg");
        shake(r.power);
      }
      if (r.blocked > 0) float(them, `🛡 ${r.blocked} blocked`, "shield");
      if (r.effect === "stun") float(them, "stunned!", "info");
    } else if (r.effect === "heal") float(me, `+${r.amount}`, "heal");
    else if (r.effect === "shield") float(me, `🛡 +${r.amount}`, "shield");

    await wait(r.power >= 8 ? 1500 : 1100);
    setWizard(me, "idle");
    setWizard(them, "idle");
    setCard(null);
    await wait(150);
  };

  const cast = async (text: string, tok = token) => {
    const words = text.trim();
    if (!words || busy || !tok) return;
    setBusy(true);
    setError("");
    setSpell("");
    setWizard("player", "charging");
    setArbiter({ state: "judging", verdict: "" });
    try {
      const res = await fetch("/api/cast", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: tok, spell: words }) });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "The magic sputtered. Try again.");
        setSpell(words);
        setWizard("player", "idle");
        setArbiter({ state: "idle", verdict: "" });
        return;
      }
      const { duel: next, turn, token: nextToken } = data as CastResponse;
      setToken(nextToken);
      setWizard("player", "idle");
      // The Arbiter's verdict comes first, then the spells.
      setArbiter({ state: turn.arbiter_mood, verdict: turn.arbiter_verdict });
      await wait(1900);
      setArbiter((a) => ({ ...a, verdict: "" }));
      await playSpell(turn.player_result, turn.arbiter_mood === "delighted");
      setArbiter({ state: "idle", verdict: "" });
      if (turn.enemy_result) await playSpell(turn.enemy_result);
      setView(next); // includes end-of-turn mana regen
      setDuel(next);
      setLog((l) => [turn, ...l]);
      if (next.status === "won") setWizard("enemy", "defeated");
      if (next.status === "lost") setWizard("player", "defeated");
    } catch {
      setError("Lost contact with the arcane realm. Check your connection and try again.");
      setSpell(words);
      setWizard("player", "idle");
      setArbiter({ state: "idle", verdict: "" });
    } finally {
      setBusy(false);
    }
  };

  const startDuel = async (firstSpell?: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/duel", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Couldn't start a duel. Try again.");
        return;
      }
      setDuel(data.duel);
      setToken(data.token);
      setView(data.duel);
      setLog([]);
      setStates({ player: "idle", enemy: "idle" });
      setPhase("duel");
      setBusy(false);
      if (firstSpell) await cast(firstSpell, data.token);
    } catch {
      setError("Couldn't reach the arena. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // Attract mode: on the landing view, the wizards trade pre-written spells on a loop (no Claude calls).
  useEffect(() => {
    if (phase !== "landing" || !fxReady) return;
    let stopped = false;
    (async () => {
      await wait(900);
      for (let i = 0; !stopped; i = (i + 1) % DEMO_SPELLS.length) {
        const { spell: r, mood } = DEMO_SPELLS[i];
        const me = r.caster;
        const them = other(me);
        if (mood) {
          setArbiter({ state: "judging", verdict: "" });
          await wait(700);
          if (stopped) break;
          setArbiter({ state: mood, verdict: "" });
        }
        setDemoName(`${r.visual.glyph} ${r.name}`);
        setWizard(me, "casting");
        const p = points(me);
        await fx.current?.play(r, p.orb, points(them).body, { groundY: points(them).ground, golden: mood === "delighted" });
        if (stopped) break;
        if (r.effect === "damage") {
          setWizard(them, "hit");
          shake(r.power);
        }
        await wait(700);
        setWizard(me, "idle");
        setWizard(them, "idle");
        setArbiter({ state: "idle", verdict: "" });
        setDemoName("");
        await wait(900);
      }
    })();
    return () => {
      stopped = true;
      setDemoName("");
      setArbiter({ state: "idle", verdict: "" });
      setStates({ player: "idle", enemy: "idle" });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, fxReady]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    cast(spell);
  };

  const over = duel && duel.status !== "active" && !busy;
  const turnLabel = duel ? `Turn ${Math.min(duel.turn + 1, MAX_TURNS)} / ${MAX_TURNS}` : "";

  return (
    <main className={`game game--${phase} ${card ? "game--card" : ""}`}>
      <div ref={arena} className="arena">
        <div className="sky" />
        <div className="stars stars--far" />
        <div className="stars stars--near" />
        <div className="moon" />
        <div className="ground" />

        <div className={`arbiter arbiter--${arbiter.state}`} aria-hidden>
          <div className="arbiter__shaft" />
          <div className="arbiter__halo" />
          <div className="arbiter__rays" />
          <div className="arbiter__ring" />
          <div className="arbiter__motes">
            <i />
            <i />
            <i />
            <i />
          </div>
          <div className="arbiter__orb" />
        </div>

        {(["player", "enemy"] as const).map((side) => (
          <div key={side} className={`fighter fighter--${side}`}>
            {phase === "duel" && duel && (
              <Bars
                name={side === "player" ? duel.player_name : duel.enemy_name}
                hp={view[`${side}_hp`]}
                mana={view[`${side}_mana`]}
                shield={view[`${side}_shield`]}
                side={side}
              />
            )}
            {strike === side && <div className="strike" aria-hidden />}
            <Wizard side={side} state={states[side]} ref={wiz[side]} />
            {floaters
              .filter((f) => f.side === side)
              .map((f) => (
                <span key={f.id} className={`floater floater--${f.kind}`}>
                  {f.text}
                </span>
              ))}
          </div>
        ))}
      </div>

      <EffectsLayer onReady={onFxReady} />

      {arbiter.verdict && (
        <div key={arbiter.verdict} className={`verdict verdict--${arbiter.state}`} role="status">
          {arbiter.verdict}
        </div>
      )}

      {card && (
        <div key={card.name} className={`title-card title-card--${card.caster} ${card.power >= 8 ? "title-card--big" : ""} ${card.golden ? "title-card--golden" : ""}`}>
          <div className="title-card__name">{card.name}</div>
          <div className="title-card__line">{card.line}</div>
        </div>
      )}

      {phase === "landing" && demoName && (
        <div key={demoName} className="demo-caption" aria-hidden>
          {demoName}
        </div>
      )}

      {phase === "landing" && (
        <section className="landing">
          <p className="landing__kicker">Wizard Duel</p>
          <h1 className="landing__title">Cast anything.</h1>
          <p className="landing__sub">In Verbalis, words are magic. The Arbiter decides how much.</p>
          <div className="chips">
            {EXAMPLES.map((ex) => (
              <button key={ex.text} className="chip" disabled={busy} onClick={() => startDuel(ex.text)}>
                <span aria-hidden>{ex.icon}</span> {ex.text}
              </button>
            ))}
          </div>
          <button className="btn-primary" disabled={busy} onClick={() => startDuel()}>
            {busy ? "Summoning…" : "Start duel"}
          </button>
          <a className="grimoire-link" href="/grimoire">
            📖 Read the Grand Grimoire
          </a>
          {error && <p className="error">{error}</p>}
        </section>
      )}

      {phase === "duel" && duel && (
        <>
          <div className="hud-top">
            <span className="turn-pill">{turnLabel}</span>
            <span className="vs">
              vs <strong>{duel.enemy_name}</strong>
            </span>
          </div>

          {log.length > 0 && (
            <ol className="log" aria-label="Battle log">
              {log.slice(0, 6).map((t) => (
                <li key={t.id}>
                  <div className="log__verdict">“{t.arbiter_verdict}”</div>
                  <LogLine r={t.player_result} who="You" />
                  {t.enemy_result && <LogLine r={t.enemy_result} who="Foe" />}
                </li>
              ))}
            </ol>
          )}

          {!over && (
            <form className="cast-bar" onSubmit={onSubmit}>
              {busy && <div className="channeling">channeling…</div>}
              {error && <p className="error">{error}</p>}
              <div className={`cast-input ${busy ? "cast-input--busy" : ""}`}>
                <input
                  value={spell}
                  onChange={(e) => setSpell(e.target.value)}
                  maxLength={MAX_SPELL_CHARS}
                  placeholder="Describe your spell… e.g. a frozen lance of singing icicles"
                  disabled={busy}
                  aria-label="Your spell"
                  autoFocus
                />
                <button type="submit" disabled={busy || !spell.trim()}>
                  Cast
                </button>
              </div>
              <div className="cast-meta">
                <span>{spell.length} / {MAX_SPELL_CHARS}</span>
                <span>Stronger spells cost more mana. Be specific!</span>
              </div>
            </form>
          )}

          {over && (
            <section className="end-screen">
              <h2 className={`end-screen__title end-screen__title--${duel.status}`}>
                {duel.status === "won" ? "Victory!" : duel.status === "lost" ? "Defeated…" : "A draw!"}
              </h2>
              <p className="end-screen__verdict">
                {duel.status === "won"
                  ? "“Your words have weight. They will be remembered.”"
                  : duel.status === "lost"
                    ? "“Rest, apprentice. Speak better next time.”"
                    : "“Neither of you bored the Arbiter entirely. That will do.”"}
              </p>
              {duel.status === "won" && bestSpell(log) && (
                <p>
                  <strong>{bestSpell(log)}</strong> has been written into the Grand Grimoire.
                </p>
              )}
              <button className="btn-primary" onClick={() => startDuel()} disabled={busy}>
                Duel again
              </button>
              <a className="grimoire-link" href="/grimoire">
                📖 {duel.status === "won" ? "See your spell in the Grand Grimoire" : "Read the Grand Grimoire"}
              </a>
              {error && <p className="error">{error}</p>}
            </section>
          )}
        </>
      )}
    </main>
  );
}

/** The apprentice's strongest landed spell, for the Grand Grimoire line. */
function bestSpell(log: Turn[]): string | null {
  const landed = log.map((t) => t.player_result).filter((r) => !r.fizzled && !r.cheat);
  if (!landed.length) return null;
  return landed.reduce((a, b) => (b.power > a.power ? b : a)).name;
}

function Bars({ name, hp, mana, shield, side }: { name: string; hp: number; mana: number; shield: number; side: Caster }) {
  return (
    <div className={`bars bars--${side}`}>
      <div className="bars__name">
        {name}
        {shield > 0 && <span className="bars__shield">🛡 {shield}</span>}
      </div>
      <div className="bar bar--hp" role="meter" aria-label={`${name} health`} aria-valuenow={hp} aria-valuemin={0} aria-valuemax={MAX_HP}>
        <div className="bar__fill" style={{ width: `${(hp / MAX_HP) * 100}%` }} />
        <span className="bar__label">{hp} HP</span>
      </div>
      <div className="bar bar--mana" role="meter" aria-label={`${name} mana`} aria-valuenow={mana} aria-valuemin={0} aria-valuemax={MAX_MANA}>
        <div className="bar__fill" style={{ width: `${(mana / MAX_MANA) * 100}%` }} />
        <span className="bar__label">{mana} mana</span>
      </div>
    </div>
  );
}

function LogLine({ r, who }: { r: SpellResult; who: string }) {
  const outcome = r.cheat
    ? `⚡ struck -${r.struck}`
    : r.fizzled
    ? "fizzled"
    : r.effect === "heal"
      ? `+${r.amount} HP`
      : r.effect === "shield"
        ? `🛡 +${r.amount}`
        : `${r.amount} dmg${r.effect === "stun" ? " + stun" : ""}`;
  return (
    <div className={`log__line log__line--${r.caster}`}>
      <span className="log__glyph">{r.visual.glyph}</span>
      <span className="log__who">{who}</span> <span className="log__name">{r.name}</span>
      <span className="log__outcome">{outcome}</span>
    </div>
  );
}
