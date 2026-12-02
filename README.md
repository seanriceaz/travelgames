# Starship Whodunit

A turn-based, hidden-killer game for a family road trip. Everyone plays on their own phone, or shares one and passes it around. Live at travelgame.ricefamily.me.

## How it plays

- Up to 10 colors. Each person claims one (or more, on a shared phone). Unclaimed colors are computer players.
- Secret roles: 2 killers, 1 doctor (revives bodies; revived players keep working but can't vote again), and workers (finish tasks).
- Each turn: walk to a next-door room, do a task, hide, stay put, take someone out (killers), revive someone (doctor), or call an emergency meeting.
- Security and the Bridge have camera feeds of three other rooms.
- Meetings bring everyone to the Cafeteria to vote someone out the airlock. Computer players vote for whoever they last saw near a body, otherwise at random.
- The crew wins by finishing all tasks or ejecting both killers. The killers win when they match the crew.

## Development

```
npm install
npm run dev     # http://localhost:3000, games kept in memory
npm test        # game engine tests
```

Set `DATABASE_URL` (Neon Postgres) to store games in a database. The `games` table is created automatically.

Code map:
- `lib/map.ts` — rooms, hallways, cameras, colors
- `lib/game.ts` — the rules engine (pure functions, tested in `tests/`)
- `lib/store.ts` — Postgres or in-memory storage
- `app/api/games` — the API phones talk to
- `app/g/[code]` — the game screen
