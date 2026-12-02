import { NextResponse } from 'next/server';
import { act, claim, force, start, vote, viewFor, GameError, type Action, type Vote } from '@/lib/game';
import { load, update, NotFound } from '@/lib/store';
import { deviceId } from '@/lib/device';
import { COLORS, type Color } from '@/lib/map';

type Ctx = { params: Promise<{ code: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { code } = await params;
  const device = await deviceId();
  const row = await load(code.toUpperCase());
  if (!row) return NextResponse.json({ error: 'No game with that code.' }, { status: 404 });
  return NextResponse.json({ version: row.version, ...viewFor(row.state, device) });
}

export async function POST(req: Request, { params }: Ctx) {
  const { code } = await params;
  const device = await deviceId();
  const body = await req.json().catch(() => ({}));
  const color = body.color as Color;
  if (body.color !== undefined && !COLORS.includes(color)) {
    return NextResponse.json({ error: 'Unknown color.' }, { status: 400 });
  }
  try {
    const { game, version } = await update(code.toUpperCase(), (g) => {
      switch (body.op) {
        case 'claim': return claim(g, device, color, String(body.name ?? ''));
        case 'start': return start(g, device);
        case 'act': return act(g, device, color, body.action as Action);
        case 'vote': return vote(g, device, color, body.vote as Vote);
        case 'force': return force(g, device);
        default: throw new GameError('Unknown request.');
      }
    });
    return NextResponse.json({ version, ...viewFor(game, device) });
  } catch (e) {
    if (e instanceof NotFound) return NextResponse.json({ error: 'No game with that code.' }, { status: 404 });
    if (e instanceof GameError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error(e);
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 });
  }
}
