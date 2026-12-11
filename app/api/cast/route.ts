import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { affordablePower, endTurn, MAX_SPELL_CHARS, MAX_TURNS, resolveSpell, type CastResponse, type Duel, type Turn } from "../../../lib/game";
import { decodeDuel, encodeDuel } from "../../../lib/duel-token";
import { allow, clientIp, LIMITS, markTurn, turnPlayed, visitorId } from "../../../lib/rate-limit";
import { judgeTurn, RefereeError } from "../../../lib/referee";
import { saveTurn } from "../../../lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fail = (error: string, status: number) => Response.json({ error }, { status });

// POST /api/cast — body { token, spell }. Plays one full turn: the player's spell, then the enemy's counter-spell.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const duel = decodeDuel(body?.token);
  if (!duel) return fail("This duel isn't valid. Start a new one.", 400);

  const spell = typeof body?.spell === "string" ? body.spell.trim() : "";
  if (!spell) return fail("Say the words of your spell.", 400);
  if (spell.length > MAX_SPELL_CHARS) return fail(`Spells are ${MAX_SPELL_CHARS} characters at most.`, 400);
  if (duel.status !== "active" || duel.turn >= MAX_TURNS) return fail("This duel is over.", 409);
  if (turnPlayed(duel.id, duel.turn)) return fail("That turn was already played.", 409);
  const vid = await visitorId();
  if (!allow(`cast:v:${vid}`, LIMITS.castsPerVisitor) || !allow(`cast:ip:${clientIp(req)}`, LIMITS.castsPerIp)) {
    return fail("Your magic is exhausted for now. Come back in a little while.", 429);
  }

  let ruling;
  try {
    ruling = await judgeTurn(duel, spell);
  } catch (err) {
    if (err instanceof RefereeError) return fail("The spell slipped through your fingers. Try different words.", 422);
    if (err instanceof Anthropic.RateLimitError) return fail("Too many wizards casting at once. Try again in a moment.", 503);
    console.error("cast failed", err);
    return fail("The magic sputtered. Try again.", 502);
  }

  const before: Duel = structuredClone(duel);
  const playerResult = resolveSpell(duel, "player", ruling.player);
  let enemyResult = null;
  if (duel.enemy_hp > 0) {
    // The enemy never fizzles: cap its power at what it can afford.
    const cap = affordablePower(duel, "enemy");
    enemyResult = resolveSpell(duel, "enemy", { ...ruling.enemy, power: Math.max(1, Math.min(ruling.enemy.power, cap)) });
  }

  const turnNumber = duel.turn + 1;
  markTurn(duel.id, duel.turn);
  endTurn(duel, spell, playerResult, enemyResult);

  const turn: Turn = {
    id: randomUUID(),
    duel_id: duel.id,
    turn_number: turnNumber,
    created_at: new Date().toISOString(),
    player_spell_text: spell,
    arbiter_verdict: ruling.verdict,
    arbiter_mood: ruling.mood,
    player_result: playerResult,
    enemy_result: enemyResult,
  };

  // Supabase is the record of every turn; its unique (duel, turn) key refuses replayed tokens
  // across all server instances (the in-memory check above only covers one).
  if ((await saveTurn(before, duel, turn, vid)) === "replay") return fail("That turn was already played.", 409);

  return Response.json({ duel, turn, token: encodeDuel(duel) } satisfies CastResponse);
}
