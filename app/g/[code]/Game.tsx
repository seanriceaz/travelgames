'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { Action, GameView, SeatView, Vote } from '@/lib/game';
import { COLORS, COLOR_HEX, type Color, type RoomId } from '@/lib/map';
import ShipMap from './ShipMap';

type View = GameView & { version: number };

function Dot({ color, size = 18 }: { color: Color; size?: number }) {
  return <span className="dot" style={{ background: COLOR_HEX[color], width: size, height: size }} />;
}

function Who({ colors, empty }: { colors: Color[]; empty: string }) {
  if (!colors.length) return <span className="muted">{empty}</span>;
  return (
    <span className="who">
      {colors.map((c) => <span key={c} className="chip"><Dot color={c} size={12} />{c}</span>)}
    </span>
  );
}

const ROLE_TEXT = {
  killer: { name: 'Killer', blurb: 'Take out the crew without getting caught. You can fake tasks.' },
  doctor: { name: 'Doctor', blurb: 'Find bodies and bring them back to life. Finish your tasks too.' },
  worker: { name: 'Worker', blurb: 'Finish your tasks and figure out who the killers are.' },
} as const;

export default function Game({ code }: { code: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const versionRef = useRef(-1);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/games/${code}`, { cache: 'no-store' }).catch(() => null);
    if (!res) return;
    if (res.status === 404) { setMissing(true); return; }
    const data = await res.json();
    if (data.version !== versionRef.current) {
      versionRef.current = data.version;
      setView(data);
    }
  }, [code]);

  useEffect(() => {
    // Check for updates every 2 seconds, but not while the phone is locked or the tab is hidden.
    refresh();
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 2000);
    const onShow = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
  }, [refresh]);

  const send = useCallback(async (body: object) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/games/${code}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? 'Something went wrong.');
      else { versionRef.current = data.version; setView(data); }
    } finally {
      setBusy(false);
    }
  }, [code]);

  if (missing) {
    return (
      <div className="stack">
        <h2>No game called {code}</h2>
        <Link href="/" className="button">Back home</Link>
      </div>
    );
  }
  if (!view) return <p className="muted">Boarding the ship…</p>;

  return (
    <div className="stack">
      <header className="topbar">
        <Link href="/" className="brand">Starship Whodunit</Link>
        <span className="code">Game {view.code}{view.turn > 0 && view.phase !== 'over' ? ` · Turn ${view.turn}` : ''}</span>
      </header>
      {error && <p className="error" onClick={() => setError('')}>{error}</p>}
      {view.phase === 'lobby' && <Lobby view={view} send={send} busy={busy} />}
      {(view.phase === 'play' || view.phase === 'meeting') && <Playing view={view} send={send} busy={busy} />}
      {view.phase === 'over' && <GameOver view={view} />}
    </div>
  );
}

type Send = (body: object) => Promise<void>;

// ---------- Lobby ----------

function Lobby({ view, send, busy }: { view: View; send: Send; busy: boolean }) {
  const [picking, setPicking] = useState<Color | null>(null);
  const [name, setName] = useState('');
  const mine = view.roster.filter((p) => p.mine);

  return (
    <div className="stack">
      <div className="card center">
        <div className="muted">Tell everyone to join with code</div>
        <div className="bigcode">{view.code}</div>
      </div>
      <p>
        Tap a color to claim it. It stays yours for the whole game. Sharing a phone? Claim a color
        for each person who&apos;ll use it.
      </p>
      <div className="grid">
        {view.roster.map((p) => (
          <button key={p.color}
            className={`swatch ${p.human ? 'taken' : ''} ${p.mine ? 'mine' : ''}`}
            style={{ background: COLOR_HEX[p.color as Color] }}
            disabled={p.human || busy}
            onClick={() => { setPicking(p.color as Color); setName(''); }}>
            <span>{p.human ? p.name : p.color}</span>
            {p.mine && <small>this phone</small>}
          </button>
        ))}
      </div>
      {picking && (
        <form className="card stack" onSubmit={async (e) => {
          e.preventDefault();
          await send({ op: 'claim', color: picking, name });
          setPicking(null);
        }}>
          <div className="row"><Dot color={picking} />Claim {picking}</div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (optional)" maxLength={16} autoFocus />
          <div className="row">
            <button type="submit" disabled={busy}>Claim {picking}</button>
            <button type="button" className="ghost" onClick={() => setPicking(null)}>Cancel</button>
          </div>
        </form>
      )}
      {mine.length > 0 && (
        <p className="muted">This phone plays: {mine.map((p) => p.name).join(', ')}.</p>
      )}
      {view.isHost ? (
        <button className="big" disabled={busy || !view.roster.some((p) => p.human)} onClick={() => send({ op: 'start' })}>
          Start the game ({view.roster.filter((p) => p.human).length} people, {view.roster.filter((p) => !p.human).length} computer players)
        </button>
      ) : (
        <p className="muted">Waiting for the host to start the game…</p>
      )}
    </div>
  );
}

// ---------- Playing ----------

function needsTurn(view: View, s: SeatView): boolean {
  if (!s.alive) return false;
  if (view.phase === 'play') return !s.submitted;
  if (view.phase === 'meeting') return !s.vote;
  return false;
}

function Playing({ view, send, busy }: { view: View; send: Send; busy: boolean }) {
  const [open, setOpen] = useState<Color | null>(null);
  const [confirmed, setConfirmed] = useState<Color | null>(null);
  const shared = view.seats.length > 1;
  const stepKey = `${view.phase}-${view.turn}`;
  const lastStep = useRef(stepKey);

  // When the turn changes, close any open screen on a shared phone.
  useEffect(() => {
    if (lastStep.current !== stepKey) {
      lastStep.current = stepKey;
      if (shared) { setOpen(null); setConfirmed(null); }
    }
  }, [stepKey, shared]);

  const close = () => { setOpen(null); setConfirmed(null); };

  const banner = (
    <>
      {view.news.length > 0 && <div className={`card news ${view.phase}`}>{view.news.map((n, i) => <p key={i}>{n}</p>)}</div>}
      <Progress view={view} />
    </>
  );

  if (!view.seats.length) {
    return (
      <div className="stack">
        {banner}
        <p>You&apos;re watching this game. Nobody on this phone has a color.</p>
        <Waiting view={view} send={send} busy={busy} />
      </div>
    );
  }

  // One person on this phone: just show their screen.
  if (!shared) {
    return (
      <div className="stack">
        {banner}
        <SeatScreen view={view} seat={view.seats[0]} send={send} busy={busy} />
        <Waiting view={view} send={send} busy={busy} />
      </div>
    );
  }

  // Shared phone: pick who's holding it, behind a curtain.
  const seat = view.seats.find((s) => s.color === open);
  if (seat && confirmed === seat.color) {
    return (
      <div className="stack">
        {banner}
        <SeatScreen view={view} seat={seat} busy={busy}
          send={async (b) => { await send(b); close(); }} />
        <button className="ghost" onClick={close}>Hide my screen and pass the phone</button>
      </div>
    );
  }
  if (seat) {
    return (
      <div className="stack curtain" style={{ borderColor: COLOR_HEX[seat.color as Color] }}>
        <Dot color={seat.color as Color} size={64} />
        <h2>Hand the phone to {seat.name}</h2>
        <p className="muted">Everyone else, look away!</p>
        <button className="big" onClick={() => setConfirmed(seat.color as Color)}>I&apos;m {seat.name}. Show my screen.</button>
        <button className="ghost" onClick={close}>Back</button>
      </div>
    );
  }
  return (
    <div className="stack">
      {banner}
      <h3>{view.phase === 'meeting' ? 'Time to vote.' : 'Who has the phone?'}</h3>
      <div className="stack">
        {view.seats.map((s) => (
          <button key={s.color} className={`seatbtn ${needsTurn(view, s) ? 'todo' : ''}`} onClick={() => setOpen(s.color as Color)}>
            <Dot color={s.color as Color} />
            <span>{s.name}</span>
            <small>{!s.alive ? 'out' : needsTurn(view, s) ? 'needs to go' : 'done'}</small>
          </button>
        ))}
      </div>
      <Waiting view={view} send={send} busy={busy} />
    </div>
  );
}

function Progress({ view }: { view: View }) {
  const { done, total } = view.progress;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="progress" title="Crew tasks finished">
      <div style={{ width: `${pct}%` }} />
      <span>Crew tasks {pct}%</span>
    </div>
  );
}

function Waiting({ view, send, busy }: { view: View; send: Send; busy: boolean }) {
  return (
    <div className="card stack">
      {view.waitingOn.length ? (
        <div>Waiting for: <Who colors={view.waitingOn as Color[]} empty="" /></div>
      ) : (
        <div className="muted">No living players left to wait on.</div>
      )}
      {view.isHost && (
        <button className="ghost" disabled={busy} onClick={() => send({ op: 'force' })}>
          {view.waitingOn.length ? 'Host: skip anyone still deciding' : 'Host: play the next turn'}
        </button>
      )}
    </div>
  );
}

function SeatScreen({ view, seat, send, busy }: { view: View; seat: SeatView; send: Send; busy: boolean }) {
  const role = ROLE_TEXT[seat.role];
  const color = seat.color as Color;
  const move = (to: RoomId) => send({ op: 'act', color, action: { type: 'move', to } satisfies Action });
  const canAct = view.phase === 'play' && seat.alive && !seat.submitted;
  const taskRooms = seat.tasks.filter((t) => !t.done).map((t) => t.room);

  return (
    <div className="stack">
      <div className="card seathead" style={{ borderColor: COLOR_HEX[color] }}>
        <div className="row">
          <Dot color={color} size={28} />
          <strong>{seat.name}</strong>
          <span className={`role ${seat.role}`}>{role.name}</span>
        </div>
        <p className="muted small">{role.blurb}</p>
        {seat.partners.length > 0 && <p className="small">Your fellow killer: <Who colors={seat.partners as Color[]} empty="" /></p>}
      </div>

      {seat.report.length > 0 && (
        <div className="card">
          <h4>What happened</h4>
          <ul className="report">{seat.report.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      )}

      {seat.ejected ? (
        <p className="card">You were sent out the airlock. You can still watch how it ends.</p>
      ) : !seat.alive ? (
        <p className="card">You&apos;re out for now. If the doctor finds your body in {seat.roomName}, you&apos;ll be back.</p>
      ) : (
        <>
          <div className="card">
            <h4>You are in {seat.roomName}{seat.hidden ? ' (hiding)' : ''}</h4>
            <div>Here with you: <Who colors={seat.here.players as Color[]} empty="nobody" /></div>
            {seat.here.bodies.length > 0 && (
              <div className="alert">Bodies here: <Who colors={seat.here.bodies as Color[]} empty="" /></div>
            )}
            {seat.cameras.length > 0 && (
              <div className="cams">
                <h5>Camera feeds</h5>
                {seat.cameras.map((c) => (
                  <div key={c.room} className="small">
                    <strong>{c.roomName}:</strong> <Who colors={c.players as Color[]} empty="empty" />
                    {c.bodies.length > 0 && <span className="alert"> Bodies: {c.bodies.join(', ')}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {view.phase === 'meeting' ? (
            <VotePanel view={view} seat={seat} send={send} busy={busy} />
          ) : seat.submitted ? (
            <div className="card">You chose: <strong>{seat.submitted}</strong>. Waiting for the turn to finish.</div>
          ) : (
            <div className="card stack">
              <h4>Your move</h4>
              <div className="actions">
                {seat.options.map((o, i) => (
                  <button key={i} className={`act ${o.kind}`} disabled={busy}
                    onClick={() => {
                      if (o.kind === 'meeting' && !confirm('Call your one emergency meeting?')) return;
                      send({ op: 'act', color, action: o.action });
                    }}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="card">
        <h4>Map</h4>
        <ShipMap here={seat.room as RoomId} color={color} canMove={canAct && !busy} onMove={move} taskRooms={taskRooms as RoomId[]} />
        <p className="muted small">Tap a glowing room to walk there. Dots mark rooms with your tasks.</p>
      </div>

      <div className="card">
        <h4>Your tasks{seat.role === 'killer' ? ' (fake ones, for show)' : ''}</h4>
        <ul className="tasks">
          {seat.tasks.map((t, i) => (
            <li key={i} className={t.done ? 'done' : ''}>{t.name} <span className="muted">· {roomLabel(t.room)}</span></li>
          ))}
        </ul>
        <p className="muted small">Emergency meetings left: {seat.meetingsLeft}</p>
      </div>
    </div>
  );
}

function roomLabel(id: string) {
  return id === 'engines' ? 'Engine Room' : id[0].toUpperCase() + id.slice(1);
}

function VotePanel({ view, seat, send, busy }: { view: View; seat: SeatView; send: Send; busy: boolean }) {
  const color = seat.color as Color;
  if (seat.vote) {
    return <div className="card">You voted: <strong>{seat.vote === 'skip' ? 'Skip' : seat.vote}</strong>. Waiting for the others.</div>;
  }
  const options = (view.meeting?.options ?? []) as Vote[];
  return (
    <div className="card stack">
      <h4>Emergency meeting</h4>
      <p className="small">Talk it over in the car, then vote. The most votes goes out the airlock. A tie means nobody does.</p>
      <div className="actions">
        {options.filter((o) => o !== color).map((o) => (
          <button key={o} className="act vote" disabled={busy} onClick={() => send({ op: 'vote', color, vote: o })}>
            {o === 'skip' ? 'Skip vote' : <><Dot color={o as Color} size={14} /> {o}</>}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- Game over ----------

function GameOver({ view }: { view: View }) {
  return (
    <div className="stack">
      <div className={`card center over ${view.winner}`}>
        <h2>{view.winner === 'crew' ? 'Crew wins!' : 'Killers win!'}</h2>
        <p>{view.winReason}</p>
      </div>
      {view.news.length > 0 && <div className="card">{view.news.map((n, i) => <p key={i}>{n}</p>)}</div>}
      <div className="card">
        <h4>Who was who</h4>
        <ul className="roster">
          {COLORS.map((c) => {
            const p = view.roster.find((r) => r.color === c)!;
            return (
              <li key={c}>
                <Dot color={c} /> {p.name}{p.human ? '' : ' (computer)'} · <strong>{p.role && ROLE_TEXT[p.role].name}</strong>
                {p.ejected ? ' · airlocked' : p.alive ? '' : ' · taken out'}
              </li>
            );
          })}
        </ul>
      </div>
      <Link href="/" className="button big">Play again</Link>
    </div>
  );
}
