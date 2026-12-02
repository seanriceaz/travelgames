'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create() {
    setBusy(true);
    setError('');
    const res = await fetch('/api/games', { method: 'POST' });
    const data = await res.json();
    if (data.code) router.push(`/g/${data.code}`);
    else { setError(data.error ?? 'Could not make a game.'); setBusy(false); }
  }

  return (
    <div className="stack">
      <h1 className="title">Starship Whodunit</h1>
      <p className="muted">
        Ten crew members, one ship, two killers. Do your tasks, watch your back, and vote the
        suspects out the airlock before it&apos;s too late.
      </p>
      <button className="big" onClick={create} disabled={busy}>Start a new game</button>
      <form
        className="card stack"
        onSubmit={(e) => { e.preventDefault(); if (code.trim()) router.push(`/g/${code.trim().toUpperCase()}`); }}
      >
        <label htmlFor="code">Join a game</label>
        <div className="row">
          <input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="CODE"
            maxLength={4} autoCapitalize="characters" autoComplete="off" />
          <button type="submit">Join</button>
        </div>
      </form>
      {error && <p className="error">{error}</p>}
      <details className="card">
        <summary>How to play</summary>
        <ul>
          <li>Everyone picks a color. Colors nobody picks are played by the computer.</li>
          <li>Share one phone? Just pick more than one color on it, and pass it around.</li>
          <li>Two players are secretly killers. One is the doctor, who can revive bodies. Everyone else is a worker, and the crew shares one task list.</li>
<<<<<<< HEAD
          <li>Each turn you can walk to a next-door room, do a task, repair a broken room, or stay put. The doctor can revive bodies, but a revived player is too foggy to vote for the rest of the game.</li>
=======
          <li>Each turn you can walk to a next-door room, do a task, repair a broken room, or stay put. The doctor can revive bodies.</li>
>>>>>>> c80ba05baf2cb64e9e825f1742e1e714b2861c73
          <li>Killers can take someone out, sabotage the room they&apos;re in, or hide in rooms marked HIDE. Get caught ducking in or out of a hiding spot and people will notice.</li>
          <li>A sabotaged room blocks tasks. Leave it broken for 10 turns and the killers win.</li>
          <li>Security and the Bridge have cameras that show other rooms.</li>
          <li>Find a body? Report it from wherever you are. Each player can also call one emergency meeting, but only from the Cafeteria. Then everyone votes, and the most votes goes out the airlock.</li>
          <li>The crew wins by finishing the whole task list or catching both killers. The killers win when they match the crew in number.</li>
        </ul>
      </details>
    </div>
  );
}
