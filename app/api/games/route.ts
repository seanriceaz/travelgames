import { NextResponse } from 'next/server';
import { newGame } from '@/lib/game';
import { insert } from '@/lib/store';
import { deviceId } from '@/lib/device';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';

export async function POST() {
  const device = await deviceId();
  for (let i = 0; i < 10; i++) {
    const code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
    if (await insert(newGame(code, device))) return NextResponse.json({ code });
  }
  return NextResponse.json({ error: 'Could not make a game. Try again.' }, { status: 500 });
}
