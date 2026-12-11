import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ArbiterMood, Duel, Turn } from "./game";

// Server-only Supabase access with the secret key. The browser never sees it.
// If Supabase isn't configured or is down, the game keeps playing; saves are logged and skipped.

let client: SupabaseClient | null | undefined;
function db(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  client = url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  if (!client) console.warn("Supabase not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY); duels won't be saved");
  return client;
}

const duelRow = (d: Duel) => ({
  id: d.id,
  player_name: d.player_name,
  enemy_name: d.enemy_name,
  enemy_personality: d.enemy_personality,
  player_hp: d.player_hp,
  player_mana: d.player_mana,
  enemy_hp: d.enemy_hp,
  enemy_mana: d.enemy_mana,
  turn: d.turn,
  status: d.status,
});

export async function saveNewDuel(d: Duel, visitorId: string) {
  const sb = db();
  if (!sb) return;
  const { error } = await sb.from("duels").insert({ ...duelRow(d), created_at: d.created_at, visitor_id: visitorId });
  if (error) console.error("saveNewDuel failed", error.message);
}

/**
 * Records one played turn. Returns "replay" if this turn of this duel was already saved
 * (someone resent an old duel token), so the caller can refuse it.
 */
export async function saveTurn(before: Duel, after: Duel, turn: Turn, visitorId: string): Promise<"ok" | "replay" | "skipped"> {
  const sb = db();
  if (!sb) return "skipped";
  try {
    // Make sure the duel row exists (e.g. if saving it at the start failed).
    const ensure = await sb.from("duels").upsert({ ...duelRow(before), created_at: before.created_at, visitor_id: visitorId }, { onConflict: "id", ignoreDuplicates: true });
    if (ensure.error) throw ensure.error;

    const ins = await sb.from("turns").insert({
      id: turn.id,
      duel_id: turn.duel_id,
      turn_number: turn.turn_number,
      created_at: turn.created_at,
      player_spell_text: turn.player_spell_text,
      arbiter_verdict: turn.arbiter_verdict,
      arbiter_mood: turn.arbiter_mood,
      player_result: turn.player_result,
      enemy_result: turn.enemy_result,
    });
    if (ins.error) {
      if (ins.error.code === "23505") return "replay"; // unique (duel_id, turn_number)
      throw ins.error;
    }

    const upd = await sb.from("duels").update({ ...duelRow(after), updated_at: new Date().toISOString() }).eq("id", after.id);
    if (upd.error) throw upd.error;
    return "ok";
  } catch (err) {
    console.error("saveTurn failed", err instanceof Error ? err.message : err);
    return "skipped";
  }
}

export type GrimoireEntry = {
  id: string;
  created_at: string;
  spell_text: string;
  spell_name: string;
  power: number;
  glyph: string;
  element: string;
  arbiter_verdict: string;
  arbiter_mood: ArbiterMood;
  enemy_name: string;
};

/** The strongest spells from won duels. Null if Supabase isn't reachable. */
export async function getGrimoire(limit = 40): Promise<GrimoireEntry[] | null> {
  const sb = db();
  if (!sb) return null;
  const { data, error } = await sb
    .from("grand_grimoire")
    .select("*")
    .order("power", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.error("getGrimoire failed", error.message);
    return null;
  }
  return data as GrimoireEntry[];
}

/** Totals for the Grimoire header. */
export async function getStats(): Promise<{ duels: number; spells: number } | null> {
  const sb = db();
  if (!sb) return null;
  const [d, t] = await Promise.all([
    sb.from("duels").select("id", { count: "exact", head: true }),
    sb.from("turns").select("id", { count: "exact", head: true }),
  ]);
  if (d.error || t.error) return null;
  return { duels: d.count ?? 0, spells: t.count ?? 0 };
}
