import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, claim, start, act, vote, optionsFor, viewFor, force, player, resolveTurn, checkWin } from '../lib/game.ts';
import { adjacent } from '../lib/map.ts';
import { plainText } from '../lib/events.ts';

const last = (g: any, c: string) => g.history[c].at(-1).events.map(plainText) as string[];

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

test('map hallways go both ways', () => {
  assert.deepEqual(adjacent('cafeteria').sort(), ['bridge', 'greenhouse', 'security', 'storage']);
  assert.ok(adjacent('medbay').includes('bridge') && adjacent('bridge').includes('medbay'));
});

test('a color, once claimed, is locked to that phone', () => {
  const g = newGame('ABCD', 'host');
  claim(g, 'host', 'Red', 'Dad');
  assert.throws(() => claim(g, 'kid', 'Red', 'Kid'));
  claim(g, 'host', 'Blue', 'Grandma'); // pass-the-phone: two seats, one device
  start(g, 'host', seeded(1));
  const v = viewFor(g, 'host');
  assert.equal(v.seats.length, 2);
  assert.throws(() => act(g, 'kid', 'Red', { type: 'wait' }));
});

test('roles: 2 killers and 1 doctor', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', '');
  start(g, 'h', seeded(7));
  assert.equal(g.players.filter((p) => p.role === 'killer').length, 2);
  assert.equal(g.players.filter((p) => p.role === 'doctor').length, 1);
});

test('kill is witnessed, doctor revives', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', ''); claim(g, 'h', 'Green', ''); claim(g, 'h', 'Yellow', '');
  start(g, 'h', seeded(3));
  const set = (c: any, role: any) => (player(g, c).role = role);
  for (const p of g.players) { p.role = 'worker'; p.room = 'medbay'; }
  set('Red', 'killer'); set('Orange', 'killer'); set('Green', 'doctor');
  // Bots elsewhere so they don't interfere.
  for (const p of g.players) if (!p.human) p.room = 'reactor';
  act(g, 'h', 'Red', { type: 'kill', target: 'Blue' });
  act(g, 'h', 'Blue', { type: 'wait' });
  act(g, 'h', 'Green', { type: 'wait' });
  act(g, 'h', 'Yellow', { type: 'wait' });
  assert.equal(player(g, 'Blue').alive, false);
  assert.ok(last(g, 'Yellow').some((l) => l.includes('Red take out Blue')));
  assert.ok(last(g, 'Green').some((l) => l.includes('Red take out Blue')));
  assert.ok(optionsFor(g, 'Green').some((o) => o.kind === 'heal'));
  // No cooldown: the killer could strike again right away (Yellow is still here).
  assert.ok(optionsFor(g, 'Red').some((o) => o.kind === 'kill'));
  act(g, 'h', 'Red', { type: 'wait' });
  act(g, 'h', 'Green', { type: 'heal', target: 'Blue' });
  act(g, 'h', 'Yellow', { type: 'wait' });
  if (g.phase === 'play') assert.equal(player(g, 'Blue').alive, true);
});

test('hallway passing is reported', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', '');
  start(g, 'h', seeded(5));
  for (const p of g.players) { p.role = 'worker'; if (!p.human) p.room = 'reactor'; }
  player(g, 'Teal').role = 'killer'; player(g, 'Brown').role = 'killer';
  player(g, 'Red').room = 'medbay'; player(g, 'Blue').room = 'bridge';
  act(g, 'h', 'Red', { type: 'move', to: 'bridge' });
  act(g, 'h', 'Blue', { type: 'move', to: 'medbay' });
  assert.ok(last(g, 'Red').some((l) => l.includes('passed Blue')));
});

test('random full games always finish', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = seeded(seed);
    const g = newGame('ABCD', 'h');
    claim(g, 'h', 'Red', ''); claim(g, 'p2', 'Blue', ''); claim(g, 'p2', 'Green', '');
    start(g, 'h', rng);
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 2000) {
      const v1 = viewFor(g, 'h'), v2 = viewFor(g, 'p2');
      if (g.phase === 'play') {
        const seats = [...v1.seats.map((s) => ['h', s] as const), ...v2.seats.map((s) => ['p2', s] as const)];
        const live = seats.filter(([, s]) => s.alive);
        if (!live.length) { force(g, 'h', rng); continue; }
        for (const [dev, s] of live) {
          if (g.phase !== 'play') break;
          if (g.pending[s.color]) continue;
          const opts = s.options.filter((o) => o.kind !== 'meeting' || rng() < 0.05);
          act(g, dev, s.color, opts[Math.floor(rng() * opts.length)].action, rng);
        }
      } else if (g.phase === 'meeting') {
        const seats = [...v1.seats.map((s) => ['h', s] as const), ...v2.seats.map((s) => ['p2', s] as const)];
        const live = seats.filter(([, s]) => s.canVote);
        if (!live.length) { force(g, 'h', rng); continue; }
        for (const [dev, s] of live) {
          if (g.phase !== 'meeting') break;
          const o = v1.meeting!.options;
          vote(g, dev, s.color, o[Math.floor(rng() * o.length)], rng);
        }
      }
    }
    assert.equal(g.phase, 'over', `seed ${seed} did not finish`);
    assert.ok(g.winner);
  }
});

test('sabotage blocks tasks, is witnessed, and can be repaired', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', '');
  start(g, 'h', seeded(9));
  for (const p of g.players) { p.role = 'worker'; if (!p.human) p.room = 'reactor'; }
  player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
  player(g, 'Red').room = 'medbay'; player(g, 'Blue').room = 'medbay';
  g.tasks = [{ room: 'medbay', name: 'Run a body scan', done: false }];
  act(g, 'h', 'Red', { type: 'sabotage' });
  act(g, 'h', 'Blue', { type: 'task', index: 0 });
  assert.ok(g.broken.includes('medbay'));
  assert.equal(g.tasks[0].done, false);
  assert.ok(last(g, 'Blue').some((l) => l.includes('Red sabotage Medbay')));
  assert.ok(!optionsFor(g, 'Blue').some((o) => o.kind === 'task'));
  act(g, 'h', 'Red', { type: 'wait' });
  act(g, 'h', 'Blue', { type: 'repair' });
  assert.ok(!g.broken.includes('medbay'));
});

test('history records a scene per turn, including bodies', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', ''); claim(g, 'h', 'Green', '');
  start(g, 'h', seeded(4));
  for (const p of g.players) { p.role = 'worker'; if (!p.human) p.room = 'reactor'; }
  player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
  for (const c of ['Red', 'Blue', 'Green'] as const) player(g, c).room = 'storage';
  act(g, 'h', 'Red', { type: 'kill', target: 'Blue' });
  act(g, 'h', 'Blue', { type: 'wait' });
  act(g, 'h', 'Green', { type: 'wait' });
  const h = g.history.Green!;
  assert.equal(h.length, 2);
  assert.deepEqual(h[1].end.rooms.storage!.bodies, ['Blue']);
  assert.ok(h[1].events.some((e) => e.k === 'kill' && e.victim === 'Blue'));
});

test('computer killers never strike with a visible witness', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = seeded(seed);
    const g = newGame('ABCD', 'h');
    claim(g, 'h', 'Red', '');
    start(g, 'h', rng);
    while (g.phase !== 'over' && g.turn < 80) {
      const before = new Map(g.players.map((p) => [p.color, { room: p.room, hidden: p.hidden }]));
      const visibleCount = (room: string, c: string) =>
        g.players.filter((p) => p.alive && !p.hidden && p.room === room && p.color !== c).length;
      const snapshot = g.players.filter((p) => !p.human && p.role === 'killer' && p.alive)
        .map((k) => ({ k: k.color, n: visibleCount(k.room, k.color) }));
      force(g, 'h', rng);
      for (const { k, n } of snapshot) {
        const ev = g.history[k]?.at(-1)?.events ?? [];
        if (ev.some((e) => e.k === 'kill' && e.me)) assert.equal(n, 1, `seed ${seed}: ${k} killed in a crowd`);
        if (ev.some((e) => e.k === 'sabotage' && e.me)) assert.equal(n, 0, `seed ${seed}: ${k} sabotaged in a crowd`);
      }
      void before;
    }
  }
});

test('sus moments: kills, sabotage, leaving a body, loitering', async () => {
  const { findSus, susTally } = await import('../lib/sus.ts');
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', ''); claim(g, 'h', 'Green', '');
  start(g, 'h', seeded(11));
  for (const p of g.players) { p.role = 'worker'; if (!p.human) p.room = 'reactor'; }
  player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
  for (const c of ['Red', 'Blue', 'Green'] as const) player(g, c).room = 'storage';
  act(g, 'h', 'Red', { type: 'kill', target: 'Blue' });
  act(g, 'h', 'Blue', { type: 'wait' });
  act(g, 'h', 'Green', { type: 'wait' });
  // Red walks away from the body while Green watches.
  act(g, 'h', 'Red', { type: 'move', to: 'cafeteria' });
  act(g, 'h', 'Green', { type: 'wait' });
  const sus = findSus(g.history.Green!, 'Green');
  assert.ok(sus.some((m) => m.who === 'Red' && m.weight === 3));
  assert.ok(sus.some((m) => m.who === 'Red' && m.weight === 2));
  assert.equal(susTally(sus)[0][0], 'Red');
});

test('a room left broken too long wins it for the killers', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', '');
  start(g, 'h', seeded(2));
  for (const p of g.players) { p.role = 'worker'; p.room = 'cafeteria'; }
  player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
  player(g, 'Red').room = 'reactor';
  // Rather than play ten turns, wind the clock forward.
  act(g, 'h', 'Red', { type: 'sabotage' });
  if (g.phase !== 'play') return; // a bot called a meeting; nothing to check here
  assert.ok(g.broken.includes('reactor'));
  g.brokenAt.reactor = g.turn - 10;
  assert.equal(checkWin(g), true);
  assert.equal(g.winner, 'killers');
});

test('only killers hide, only in rooms with hiding spots, and getting caught is sus', async () => {
  const { findSus } = await import('../lib/sus.ts');
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', '');
  start(g, 'h', seeded(21));
  for (const p of g.players) { p.role = 'worker'; if (!p.human) p.room = 'storage'; }
  player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
  // Nobody can hide in the Cafeteria; workers can't hide anywhere.
  assert.ok(!optionsFor(g, 'Red').some((o) => o.kind === 'hide'));
  player(g, 'Red').room = 'medbay'; player(g, 'Blue').room = 'medbay';
  assert.ok(optionsFor(g, 'Red').some((o) => o.kind === 'hide'));
  assert.ok(!optionsFor(g, 'Blue').some((o) => o.kind === 'hide'));
  act(g, 'h', 'Red', { type: 'hide' });
  act(g, 'h', 'Blue', { type: 'wait' });
  assert.equal(player(g, 'Red').hidden, true);
  // Hiding lasts: Blue can't see Red now.
  assert.ok(!optionsFor(g, 'Red').some((o) => o.label === `Hide in Medbay`));
  assert.ok(optionsFor(g, 'Red').some((o) => o.label === 'Stay hidden'));
  const sus = findSus(g.history.Blue!, 'Blue');
  assert.ok(sus.some((m) => m.who === 'Red' && m.weight === 2));
  // Coming out to strike in one turn.
  act(g, 'h', 'Red', { type: 'kill', target: 'Blue' });
  act(g, 'h', 'Blue', { type: 'wait' });
  assert.equal(player(g, 'Red').hidden, false);
  assert.equal(player(g, 'Blue').alive, false);
});

test('the computer doctor revives a body unless someone sus is watching', () => {
  const setup = (watcherSus: boolean) => {
    const g = newGame('ABCD', 'h');
    claim(g, 'h', 'Red', '');
    start(g, 'h', seeded(31));
    for (const p of g.players) { p.role = 'worker'; p.room = 'reactor'; }
    player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
    player(g, 'Purple').role = 'doctor';
    player(g, 'Purple').room = 'medbay'; player(g, 'Blue').room = 'medbay';
    player(g, 'Blue').alive = false;
    player(g, 'Red').room = watcherSus ? 'medbay' : 'navigation';
    if (watcherSus) {
      g.history.Purple!.push({ turn: 1, kind: 'turn', events: [{ k: 'sabotage', who: 'Red', room: 'medbay' }], end: g.history.Purple![0].end });
    }
    act(g, 'h', 'Red', { type: 'wait' });
    return player(g, 'Blue').alive;
  };
  assert.equal(setup(false), true);
  assert.equal(setup(true), false);
});

test('computer killers vote for the player they saw revive someone', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', '');
  start(g, 'h', seeded(41));
  for (const p of g.players) p.role = 'worker';
  player(g, 'Teal').role = 'killer'; player(g, 'Brown').role = 'killer'; player(g, 'Purple').role = 'doctor';
  g.history.Teal!.push({ turn: 1, kind: 'turn', events: [{ k: 'heal', who: 'Purple', target: 'Blue', room: 'medbay' }], end: g.history.Teal![0].end });
  act(g, 'h', 'Red', { type: 'meeting' });
  vote(g, 'h', 'Red', 'skip');
  const last = g.history.Red!.at(-1)!;
  const tally = last.events.find((e) => e.k === 'votes') as any;
  assert.ok(tally.tally.some(([v]: [string]) => v === 'Purple'));
});

test('screams next door, kills on camera, and warm bodies', () => {
  const g = newGame('ABCD', 'h');
  for (const c of ['Red', 'Blue', 'Green', 'Yellow', 'Orange'] as const) claim(g, 'h', c, '');
  start(g, 'h', seeded(51));
  for (const p of g.players) { p.role = 'worker'; if (!p.human) p.room = 'navigation'; }
  player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
  player(g, 'Red').room = 'storage'; player(g, 'Blue').room = 'storage';
  player(g, 'Green').room = 'engines';   // next door to Storage
  player(g, 'Yellow').room = 'security'; // its cameras cover Storage
  player(g, 'Orange').room = 'reactor';  // next door, and walks into Storage
  act(g, 'h', 'Red', { type: 'kill', target: 'Blue' });
  act(g, 'h', 'Blue', { type: 'wait' });
  act(g, 'h', 'Green', { type: 'wait' });
  act(g, 'h', 'Yellow', { type: 'wait' });
  act(g, 'h', 'Orange', { type: 'move', to: 'storage' });
  assert.ok(last(g, 'Green').some((l) => l.includes('scream from Storage')));
  assert.ok(last(g, 'Yellow').some((l) => l.includes('Storage camera') && l.includes('Red take out Blue')));
  assert.ok(last(g, 'Orange').some((l) => l.includes("Blue's body in Storage. It's still warm")));
  assert.deepEqual(g.history.Orange!.at(-1)!.end.rooms.storage!.fresh, ['Blue']);
});

test('meeting results show every ballot', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', '');
  start(g, 'h', seeded(61));
  act(g, 'h', 'Red', { type: 'meeting' });
  vote(g, 'h', 'Red', 'Blue');
  const ev = g.history.Red!.at(-1)!.events.find((e) => e.k === 'ballots') as any;
  assert.equal(ev.ballots.length, 10);
  assert.ok(ev.ballots.some(([v, t]: [string, string]) => v === 'Red' && t === 'Blue'));
});

test('shared task list: crew check off tasks, killers only pretend', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', '');
  start(g, 'h', seeded(71));
  assert.equal(g.tasks.length, 18);
  for (const p of g.players) { p.role = 'worker'; if (!p.human) p.room = 'reactor'; }
  player(g, 'Red').role = 'killer'; player(g, 'Teal').role = 'killer';
  player(g, 'Red').room = 'storage'; player(g, 'Blue').room = 'storage';
  const idx = g.tasks.findIndex((t) => t.room === 'storage');
  const other = g.tasks.findIndex((t, i) => t.room === 'storage' && i !== idx);
  act(g, 'h', 'Red', { type: 'task', index: idx });
  act(g, 'h', 'Blue', { type: 'task', index: other });
  assert.equal(g.tasks[idx].done, false);
  assert.equal(g.tasks[other].done, true);
  assert.ok(last(g, 'Blue').some((l) => l.includes('Red worked on')));
  // Killers can still fake a finished task; crew can't redo it.
  assert.ok(optionsFor(g, 'Red').some((o) => o.label.includes('already done')));
  assert.ok(!optionsFor(g, 'Blue').some((o) => o.kind === 'task' && (o.action as any).index === other));
});

test('meetings: only from the Cafeteria, but a body can be reported anywhere', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', '');
  start(g, 'h', seeded(81));
  for (const p of g.players) { p.role = 'worker'; p.room = 'reactor'; }
  player(g, 'Teal').role = 'killer'; player(g, 'Brown').role = 'killer';
  player(g, 'Red').room = 'cafeteria';
  assert.ok(optionsFor(g, 'Red').some((o) => o.label === 'Call an emergency meeting'));
  player(g, 'Red').room = 'medbay';
  assert.ok(!optionsFor(g, 'Red').some((o) => o.label === 'Call an emergency meeting'));
  player(g, 'Blue').room = 'medbay'; player(g, 'Blue').alive = false;
  act(g, 'h', 'Red', { type: 'report', body: 'Blue' });
  assert.equal(g.phase, 'meeting');
  assert.equal(player(g, 'Red').meetingsLeft, 1);
});

test('a revived player keeps working but sits out every vote', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Red', ''); claim(g, 'h', 'Blue', '');
  start(g, 'h', seeded(71));
  for (const p of g.players) { p.role = 'worker'; p.room = 'reactor'; }
  player(g, 'Teal').role = 'killer'; player(g, 'Brown').role = 'killer'; player(g, 'Green').role = 'doctor';
  // Blue and Pink were taken out and brought back by the doctor.
  for (const c of ['Blue', 'Pink'] as const) { player(g, c).foggy = true; }
  assert.ok(optionsFor(g, 'Blue').some((o) => o.kind === 'move'));
  player(g, 'Red').room = 'cafeteria';
  act(g, 'h', 'Red', { type: 'meeting' });
  assert.equal(g.phase, 'meeting');
  assert.equal(viewFor(g, 'h').seats.find((s) => s.color === 'Blue')!.canVote, false);
  assert.throws(() => vote(g, 'h', 'Blue', 'skip'), /foggy/);
  vote(g, 'h', 'Red', 'skip'); // Red is the last voter the meeting waits on
  const ev = g.history.Red!.at(-1)!.events.find((e) => e.k === 'ballots') as any;
  assert.equal(ev.ballots.length, 8);
  assert.ok(!ev.ballots.some(([v]: [string]) => v === 'Blue' || v === 'Pink'));
});

test('the doctor reviving someone leaves them foggy', () => {
  const g = newGame('ABCD', 'h');
  claim(g, 'h', 'Green', '');
  start(g, 'h', seeded(73));
  for (const p of g.players) { p.role = 'worker'; p.room = 'reactor'; }
  player(g, 'Teal').role = 'killer'; player(g, 'Brown').role = 'killer'; player(g, 'Green').role = 'doctor';
  player(g, 'Green').room = 'medbay';
  const blue = player(g, 'Blue');
  blue.room = 'medbay'; blue.alive = false; blue.diedTurn = 0;
  act(g, 'h', 'Green', { type: 'heal', target: 'Blue' });
  assert.equal(blue.alive, true);
  assert.equal(blue.foggy, true);
});
