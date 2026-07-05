# geohash-ingest

Ingest lat/long points into a geohash index and subscribe to point changes
within a bounding box.

## How it works

- Points are stored in a `GeohashStore` and bucketed by their **geohash cell**
  at a configurable precision (default `7`, ~153 m cells).
- The world is treated as a regular grid: longitude `[-180, 180)` is split into
  `2^ceil(5p/2)` columns and latitude `[-90, 90)` into `2^floor(5p/2)` rows.
  All cell math is derived from the bit-interleaving rules of geohash, so
  coverage is exact (no BFS / neighbor expansion needed).
- `subscribe(bbox, listener)` computes the set of cells that cover the bbox and
  indexes the subscription under each cell. When a point is ingested or
  removed, only subscriptions registered under the affected cell(s) are
  considered, and each listener receives only the events whose coordinates
  actually fall inside its bbox. When a point moves across cells, the old cell
  emits a `remove` and the new cell emits an `add`.

## Usage

```ts
import { GeohashStore } from "geohash-ingest";

const store = new GeohashStore({ precision: 7 });

const sub = store.subscribe(
  { minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 },
  (events) => {
    for (const e of events) console.log(e.type, e.id, e.lat, e.lon);
  },
);

store.ingest({ id: "london", lat: 51.5074, lon: -0.1278 });
store.ingest({ id: "manchester", lat: 53.4808, lon: -2.2426 }); // outside bbox
store.remove("london");

sub.unsubscribe();
```

## Scripts

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run demo        # run src/demo.ts
npm run build       # emit dist/
```

## API

- `new GeohashStore({ precision })` — create a store.
- `store.ingest(point | point[])` — upsert points (add / update / move).
- `store.remove(id)` — delete a point.
- `store.get(id)` — fetch a stored point (includes its `geohash`).
- `store.query(bbox)` — return all stored points inside a bbox.
- `store.subscribe(bbox, listener) -> { unsubscribe }` — receive batches of
  `PointEvent` for any change inside the bbox.
- `encode`, `decode`, `decodeBbox`, `cover`, `contains`, `cellWidth`,
  `cellHeight`, ... — low-level geohash helpers.
