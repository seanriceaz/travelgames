import { cookies } from 'next/headers';

const COOKIE = 'tg_device';

// Each phone gets a random id in a cookie. Colors claimed in a game are tied to it,
// so a color can't be switched or stolen for the rest of that game.
export async function deviceId(): Promise<string> {
  const jar = await cookies();
  const existing = jar.get(COOKIE)?.value;
  if (existing) return existing;
  const id = crypto.randomUUID();
  jar.set(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 60 * 60 * 24 * 365, path: '/' });
  return id;
}
