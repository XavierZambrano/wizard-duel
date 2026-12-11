import { randomUUID } from "node:crypto";
import { newDuel } from "../../../lib/game";
import { encodeDuel } from "../../../lib/duel-token";
import { allow, clientIp, LIMITS, visitorId } from "../../../lib/rate-limit";
import { saveNewDuel } from "../../../lib/db";

export const dynamic = "force-dynamic";

// POST /api/duel — starts a duel. Body (optional): { playerName }. Returns { duel, token }.
export async function POST(req: Request) {
  const vid = await visitorId();
  if (!allow(`duel:v:${vid}`, LIMITS.duelsPerVisitor) || !allow(`duel:ip:${clientIp(req)}`, LIMITS.duelsPerIp)) {
    return Response.json({ error: "You've started too many duels. Rest your wand and try again in a bit." }, { status: 429 });
  }
  const body = await req.json().catch(() => ({}));
  const duel = newDuel(randomUUID(), typeof body?.playerName === "string" ? body.playerName : undefined);
  await saveNewDuel(duel, vid);
  return Response.json({ duel, token: encodeDuel(duel) });
}
