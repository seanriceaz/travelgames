'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { Action, GameView, SeatView, Vote } from '@/lib/game';
import { COLORS, COLOR_HEX, type Color, type RoomId } from '@/lib/map';
import ShipMap, { framesFor } from './ShipMap';
import { ballotParts, describe, type GameEvent, type HistoryEntry, type Part } from '@/lib/events';
import { findSus, sinceLastMeeting, susTally, type SusMoment } from '@/lib/sus';

type View = GameView & { version: number };

function Dot({ color, size = 18, dead = false }: { color: Color; size?: number; dead?: boolean }) {
  return (
    <span className={`dot ${dead ? 'dead' : ''}`} title={dead ? `${color} (dead)` : color}
      style={{ background: COLOR_HEX[color], width: size, height: size }} />
  );
}

function Line({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) => typeof p === 'string'
        ? <span key={i}>{p}</span>
        : <span key={i} className="chip"><Dot color={p.color} size={12} dead={p.dead} />{p.color}</span>)}
    </>
  );
}

function Events({ events }: { events: GameEvent[] }) {
  return <ul className="report">{events.map((e, i) => <li key={i}><Line parts={describe(e)} /></li>)}</ul>;
}

function entryTitle(h: HistoryEntry) {
  return h.kind === 'start' ? 'Launch' : h.kind === 'meeting' ? 'Emergency meeting' : `Turn ${h.turn}`;
}

function Who({ colors, empty, dead = false }: { colors: Color[]; empty: string; dead?: boolean }) {
  if (!colors.length) return <span className="muted">{empty}</span>;
  return (
    <span className="who">
      {colors.map((c) => <span key={c} className="chip"><Dot color={c} size={12} dead={dead} />{c}</span>)}
    </span>
  );
}

const ROLE_TEXT = {
  killer: { name: 'Killer', blurb: 'Take out the crew without getting caught. Sabotage rooms, hide in rooms marked HIDE, and fake your tasks. Hunt down the doctor.' },
  doctor: { name: 'Doctor', blurb: 'Find bodies and bring them back to life. Help the crew with the task list too.' },
  worker: { name: 'Worker', blurb: 'Work through the crew task list together and figure out who the killers are.' },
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
  if (view.phase === 'meeting') return s.canVote && !s.vote;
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
      {view.news.length > 0 && <div className={`card news ${view.phase}`}><Events events={view.news} /></div>}
      <Progress view={view} />
      {view.sabotage.map((c) => (
        <div key={c.room} className="card sabotage">
          <strong>{c.roomName} is sabotaged!</strong> Repair it within {c.turnsLeft} {c.turnsLeft === 1 ? 'turn' : 'turns'} or the killers win.
        </div>
      ))}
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
  const history = seat.history;
  const latest = history[history.length - 1];
  const [replay, setReplay] = useState<{ frames: ReturnType<typeof framesFor>; id: number } | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);

  const play = useCallback((index: number, scroll = false) => {
    const entry = history[index];
    if (!entry) return;
    setReplay({ frames: framesFor(history[index - 1]?.end ?? null, entry, color), id: Date.now() });
    if (scroll) mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [history, color]);

  // Killers also track who looks like the doctor (shown in green). Everyone else only sees sus moments.
  const sus = useMemo(
    () => findSus(history, color).filter((m) => m.kind === 'sus' || seat.role === 'killer'),
    [history, color, seat.role],
  );

  // Before a vote: a briefing of sus moments. Reset for each new meeting.
  const [readyFor, setReadyFor] = useState(-1);
  const briefing = view.phase === 'meeting' && seat.canVote && !seat.vote && readyFor !== history.length;

  // After a vote: a results screen until this person taps Continue.
  const ackKey = `tg-ack-${view.code}-${color}`;
  const [acked, setAcked] = useState(() => {
    try { return Number(localStorage.getItem(ackKey) ?? -1); } catch { return -1; }
  });
  const resultIndex = latest?.kind === 'meeting' && view.phase !== 'meeting' ? history.length - 1 : -1;
  const showResult = resultIndex >= 0 && acked < resultIndex;
  const acknowledge = () => {
    setAcked(resultIndex);
    try { localStorage.setItem(ackKey, String(resultIndex)); } catch { /* private mode */ }
  };

  // Each new turn opens on a full-screen recap of what you saw, before you pick your move.
  // Getting taken out gets its own screen instead. Anyone who is out just watches, with no recaps.
  const recapKey = `tg-recap-${view.code}-${color}`;
  const [recapped, setRecapped] = useState(() => {
    try { return Number(localStorage.getItem(recapKey) ?? -1); } catch { return -1; }
  });
  const latestIndex = history.length - 1;
  const died = latest?.kind === 'turn' && latest.events.some((e) => e.k === 'died');
  const showRecap = (latest?.kind === 'turn' || latest?.kind === 'start') && recapped < latestIndex && (seat.alive || died);
  const finishRecap = () => {
    setRecapped(latestIndex);
    try { localStorage.setItem(recapKey, String(latestIndex)); } catch { /* private mode */ }
  };

  // Play the newest turn when it arrives (or when this screen opens on a shared phone).
  const seen = useRef(0);
  useEffect(() => {
    if (history.length > seen.current) {
      seen.current = history.length;
      play(history.length - 1);
    }
  }, [history.length, play]);

  const head = (
      <div className="card seathead" style={{ borderColor: COLOR_HEX[color] }}>
        <div className="row">
          <Dot color={color} size={28} />
          <strong>{seat.name}</strong>
          <span className={`role ${seat.role}`}>{role.name}</span>
        </div>
        <p className="muted small">{role.blurb}</p>
        {seat.partners.length > 0 && <p className="small">Your fellow killer: <Who colors={seat.partners as Color[]} empty="" /></p>}
      </div>
  );

  if (showResult) {
    return (
      <div className="stack">
        {head}
        <MeetingResult entry={latest} sus={sus} me={color} onDone={acknowledge} />
      </div>
    );
  }

  if (showRecap && died) {
    return (
      <div className="stack curtain out">
        <Dot color={color} size={64} dead />
        <h2>You&apos;ve been taken out</h2>
        <p>Someone got you in {seat.roomName}. You didn&apos;t see who.</p>
        <p className="muted">
          From here you just watch. The game won&apos;t wait on you, and you can&apos;t vote.
          If the doctor finds your body, you&apos;ll be back, but too foggy to vote for the rest of the game.
        </p>
        <button className="big" onClick={finishRecap}>Watch the ship</button>
      </div>
    );
  }

  // The very first screen of the game: your secret role.
  if (showRecap && latest.kind === 'start') {
    return (
      <div className={`stack curtain role-${seat.role}`}>
        <Dot color={color} size={64} />
        <p className="muted">{seat.name}, your secret role is</p>
        <h2 className={`role ${seat.role}`}>{role.name}</h2>
        <p>{role.blurb}</p>
        {seat.partners.length > 0 && <p>Your fellow killer is <Who colors={seat.partners as Color[]} empty="" />. Keep it quiet.</p>}
        <p className="muted small">Everyone starts in the Cafeteria.</p>
        <button className="big" onClick={finishRecap}>Pick my first move</button>
      </div>
    );
  }

  if (showRecap) {
    return (
      <div className="stack">
        {head}
        <div className="card stack recap">
          <div className="row spread">
            <h3>What happened · {entryTitle(latest)}</h3>
            <button className="mini" onClick={() => play(latestIndex)}>Replay</button>
          </div>
          <Events events={latest.events} />
        </div>
        <div className="card">
          <ShipMap me={color} scene={seat.scene} replay={replay} here={seat.room as RoomId}
            canMove={false} onMove={move} taskRooms={taskRooms as RoomId[]} />
        </div>
        <button className="big" onClick={() => { setReplay(null); finishRecap(); }}>
          {view.phase === 'meeting' ? 'On to the meeting' : 'Pick my move'}
        </button>
      </div>
    );
  }

  return (
    <div className="stack">
      {head}
      {briefing && (
        <SusBriefing history={history} sus={sus} onReplay={(i) => play(i, true)} onReady={() => setReadyFor(history.length)} />
      )}

      {latest && !briefing && (
        <div className="card">
          <div className="row spread">
            <h4>What happened · {entryTitle(latest)}</h4>
            {latest.kind === 'turn' && <button className="mini" onClick={() => play(history.length - 1)}>Replay</button>}
          </div>
          <Events events={latest.events} />
        </div>
      )}

      <div className="card" ref={mapRef}>
        <ShipMap me={color} scene={seat.scene} replay={replay} here={seat.room as RoomId}
          canMove={canAct && !busy} onMove={move} taskRooms={taskRooms as RoomId[]} />
        <p className="muted small">
          You see your own room{seat.cameras.length ? ' and the camera feeds' : ''}. A dot with an X is a body.
          {canAct ? ' Tap a glowing room to walk there.' : ''} Yellow dots mark rooms with tasks left to do.
        </p>
      </div>

      {seat.ejected ? (
        <p className="card">You were sent out the airlock. You can still watch how it ends.</p>
      ) : !seat.alive ? (
        <p className="card">You&apos;re out for now. If the doctor finds your body in {seat.roomName}, you&apos;ll be back.</p>
      ) : (
        <>
          <div className="card">
            <h4>You are in {seat.roomName}{seat.hidden ? ' (hiding)' : ''}</h4>
            {seat.foggy && <div className="muted small">You&apos;re foggy since the doctor revived you. You can still work, but you can&apos;t vote.</div>}
            <div>Here with you: <Who colors={seat.here.players as Color[]} empty="nobody" /></div>
            {seat.here.bodies.length > 0 && (
              <div className="alert">Bodies here: <Who colors={seat.here.bodies as Color[]} empty="" dead />
                {(seat.here as { fresh?: string[] }).fresh?.length ? ' Still warm!' : ''}</div>
            )}
            {seat.camerasDark && <div className="alert">The cameras are dark until someone repairs this room.</div>}
            {seat.cameras.length > 0 && (
              <div className="cams">
                <h5>Camera feeds</h5>
                {seat.cameras.map((c) => (
                  <div key={c.room} className="small">
                    <strong>{c.roomName}:</strong> <Who colors={c.players as Color[]} empty="empty" />
                    {c.bodies.length > 0 && <span className="alert"> Bodies: <Who colors={c.bodies as Color[]} empty="" dead /></span>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {view.phase === 'meeting' ? (briefing ? null :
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
        <h4>Crew task list · {seat.tasks.filter((t) => t.done).length} of {seat.tasks.length} done{seat.role === 'killer' ? ' (you can only fake these)' : ''}</h4>
        <ul className="tasks">
          {[...seat.tasks].sort((x, y) => Number(x.done) - Number(y.done) || x.room.localeCompare(y.room)).map((t, i) => (
            <li key={i} className={t.done ? 'done' : ''}>{t.name} <span className="muted">· {roomLabel(t.room)}</span></li>
          ))}
        </ul>
        <p className="muted small">Emergency meetings left: {seat.meetingsLeft}</p>
      </div>

      <details className="card history">
        <summary>History ({history.length} {history.length === 1 ? 'entry' : 'entries'})</summary>
        <p className="muted small">Everything you saw, newest first. Tap Replay to watch a turn again on the map.</p>
        {history.map((h, i) => ({ h, i })).reverse().map(({ h, i }) => (
          <div key={i} className={`entry ${h.kind}`}>
            <div className="row spread">
              <strong>{entryTitle(h)}</strong>
              {h.kind === 'turn' && <button className="mini" onClick={() => play(i, true)}>Replay</button>}
            </div>
            <Events events={h.events} />
          </div>
        ))}
      </details>
    </div>
  );
}

function roomLabel(id: string) {
  return id === 'engines' ? 'Engine Room' : id[0].toUpperCase() + id.slice(1);
}

function VotePanel({ view, seat, send, busy }: { view: View; seat: SeatView; send: Send; busy: boolean }) {
  const color = seat.color as Color;
  const ballots = (view.meeting?.ballots ?? []) as [Color, Vote][];
  const soFar = ballots.length > 0 && (
    <div className="small">
      <strong>Votes so far.</strong> <Line parts={ballotParts(ballots as [Color, Color | 'skip'][])} />
      <div className="muted">The computer players vote last, and they notice where the votes are going.</div>
    </div>
  );
  if (!seat.canVote) {
    return (
      <div className="card stack">
        <div>Your memory is too foggy to vote since the doctor brought you back. Listen in and see how it goes.</div>
        {soFar}
      </div>
    );
  }
  if (seat.vote) {
    return (
      <div className="card stack">
        <div>You voted: <strong>{seat.vote === 'skip' ? 'Skip' : seat.vote}</strong>. Waiting for the others.</div>
        {soFar}
      </div>
    );
  }
  const options = (view.meeting?.options ?? []) as Vote[];
  return (
    <div className="card stack">
      <h4>Emergency meeting</h4>
      <p className="small">Talk it over in the car, then vote. The most votes goes out the airlock. A tie means nobody does.</p>
      {soFar}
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
      {view.news.length > 0 && <div className="card"><Events events={view.news} /></div>}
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

const WEIGHT_LABEL: Record<number, string> = { 3: 'Caught in the act', 2: 'Fishy', 1: 'Hmm' };

function SusList({ items, onReplay }: { items: SusMoment[]; onReplay: (i: number) => void }) {
  return (
    <ul className="sus">
      {items.map((m, i) => (
        <li key={i} className={m.kind === 'doctor' ? 'doctor' : `w${m.weight}`}>
          <div className="row spread">
            <span className="susTag">{m.kind === 'doctor' ? 'Possible doctor' : WEIGHT_LABEL[m.weight]} · Turn {m.turn}</span>
            <button className="mini" onClick={() => onReplay(m.index)}>Replay</button>
          </div>
          <Line parts={m.parts} />
        </li>
      ))}
    </ul>
  );
}

function SusBriefing({ history, sus, onReplay, onReady }: {
  history: HistoryEntry[]; sus: SusMoment[]; onReplay: (i: number) => void; onReady: () => void;
}) {
  const cut = sinceLastMeeting(history);
  const recent = sus.filter((m) => m.index >= cut).reverse();
  const earlier = sus.filter((m) => m.index < cut).reverse();
  const tally = susTally(sus).slice(0, 3);
  const doctors = susTally(sus, 'doctor').slice(0, 2);
  return (
    <div className="card stack briefing">
      <h3>Before you vote</h3>
      <p className="small">Here&apos;s everything that looked sus from where you were standing. Talk it over in the car first.</p>
      {tally.length > 0 ? (
        <div className="who">
          {tally.map(([c, t]) => (
            <span key={c} className="chip big"><Dot color={c} size={14} />{c} · {t.count} sus {t.count === 1 ? 'moment' : 'moments'}</span>
          ))}
        </div>
      ) : (
        <p className="muted">You haven&apos;t seen anything sus yet. Trust your gut, or skip.</p>
      )}
      {doctors.length > 0 && (
        <div className="who">
          {doctors.map(([c]) => (
            <span key={c} className="chip big doctor"><Dot color={c} size={14} />{c} · probably the doctor</span>
          ))}
        </div>
      )}
      {recent.length > 0 && (<><h5>Since the last meeting</h5><SusList items={recent} onReplay={onReplay} /></>)}
      {earlier.length > 0 && (
        <details><summary>Earlier ({earlier.length})</summary><SusList items={earlier} onReplay={onReplay} /></details>
      )}
      <button className="big" onClick={onReady}>I&apos;m ready to vote</button>
    </div>
  );
}

function MeetingResult({ entry, sus, me, onDone }: {
  entry: HistoryEntry; sus: SusMoment[]; me: Color; onDone: () => void;
}) {
  const eject = entry.events.find((e) => e.k === 'eject') as Extract<GameEvent, { k: 'eject' }> | undefined;
  const about = eject ? sus.filter((m) => m.who === eject.who) : [];
  return (
    <div className={`card stack center result ${eject ? (eject.killer ? 'caught' : 'oops') : ''}`}>
      <h3>The vote is in</h3>
      <Events events={entry.events.filter((e) => e.k !== 'meeting')} />
      {eject && eject.who === me && <p>That was you. Thanks for playing!</p>}
      {eject && eject.who !== me && (
        about.length
          ? <p className="small">You had {about.length} sus {about.length === 1 ? 'moment' : 'moments'} about <Dot color={eject.who} size={12} dead /> {eject.who}.</p>
          : <p className="small">You hadn&apos;t seen anything sus about <Dot color={eject.who} size={12} dead /> {eject.who}.</p>
      )}
      <button className="big" onClick={onDone}>Back to the ship</button>
    </div>
  );
}
