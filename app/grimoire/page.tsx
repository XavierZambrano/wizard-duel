import Link from "next/link";
import { connection } from "next/server";
import { getGrimoire, getStats, type GrimoireEntry } from "../../lib/db";

export const metadata = {
  title: "The Grand Grimoire — Wizard Duel",
  description: "The strongest spells ever cast in Verbalis, written down by the Arbiter.",
};

// The Grand Grimoire: the strongest spells from won duels, read live from Supabase.
export default async function GrimoirePage() {
  await connection(); // read fresh data on every visit, not at build time
  const [entries, stats] = await Promise.all([getGrimoire(), getStats()]);

  return (
    <main className="grimoire">
      <div className="sky" />
      <div className="stars stars--far" />
      <div className="stars stars--near" />

      <div className="grimoire__inner">
        <header className="grimoire__header">
          <div className="grimoire__orb" aria-hidden />
          <p className="landing__kicker">Wizard Duel</p>
          <h1 className="grimoire__title">The Grand Grimoire</h1>
          <p className="grimoire__sub">The strongest spells that won a duel, written down by the Arbiter.</p>
          {stats && (
            <p className="grimoire__stats">
              {stats.duels.toLocaleString()} {stats.duels === 1 ? "duel" : "duels"} fought · {stats.spells.toLocaleString()} {stats.spells === 1 ? "turn" : "turns"} judged
            </p>
          )}
          <Link href="/" className="btn-primary grimoire__back">
            Cast a spell
          </Link>
        </header>

        {entries === null ? (
          <p className="grimoire__empty">The Grimoire is sealed for a moment. Try again shortly.</p>
        ) : entries.length === 0 ? (
          <p className="grimoire__empty">No apprentice has won a duel yet. The first page is waiting for your spell.</p>
        ) : (
          <ol className="grimoire__list">
            {entries.map((e, i) => (
              <Entry key={e.id} e={e} rank={i + 1} />
            ))}
          </ol>
        )}
      </div>
    </main>
  );
}

function Entry({ e, rank }: { e: GrimoireEntry; rank: number }) {
  return (
    <li className={`grimoire__entry ${e.arbiter_mood === "delighted" ? "grimoire__entry--delighted" : ""}`}>
      <span className="grimoire__rank">{rank}</span>
      <span className="grimoire__glyph" aria-hidden>
        {e.glyph}
      </span>
      <div className="grimoire__body">
        <div className="grimoire__name">
          {e.spell_name}
          <span className="grimoire__power" title={`Power ${e.power} of 10`}>
            {"★".repeat(Math.max(1, Math.min(10, e.power)))}
          </span>
        </div>
        <p className="grimoire__text">“{e.spell_text}”</p>
        <p className="grimoire__meta">
          <em>“{e.arbiter_verdict}”</em> · vs {e.enemy_name} · {new Date(e.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
        </p>
      </div>
    </li>
  );
}
