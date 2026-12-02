import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, claim, start, act, vote, optionsFor, viewFor, force, player, resolveTurn } from '../lib/game.ts';
import { adjacent } from '../lib/map.ts';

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
  act(g, 'h', 'Yellow', { type: 'hide' });
  assert.equal(player(g, 'Blue').alive, false);
  assert.ok(g.reports.Yellow!.some((l) => l.includes('Red take out Blue')));
  assert.ok(g.reports.Green!.some((l) => l.includes('Red take out Blue')));
  assert.ok(optionsFor(g, 'Green').some((o) => o.kind === 'heal'));
  // Killer can't strike twice in a row.
  assert.ok(!optionsFor(g, 'Red').some((o) => o.kind === 'kill'));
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
  assert.ok(g.reports.Red!.some((l) => l.includes('passed Blue')));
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
        const live = seats.filter(([, s]) => s.alive);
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
