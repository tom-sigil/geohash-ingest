import { GeohashStore, type PointEvent } from "./index.js";

async function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function main(): Promise<void> {
  const store = new GeohashStore({ precision: 7 });

  // Subscribe to a bounding box covering central London.
  const events: PointEvent[] = [];
  const sub = store.subscribe(
    { minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 },
    (batch) => {
      console.log(`[subscriber] ${batch.length} event(s):`);
      for (const e of batch) console.log("  ", e);
      events.push(...batch);
    },
  );

  // Add a point in London -> subscriber fires.
  store.ingest({ id: "a", lat: 51.5074, lon: -0.1278 });
  // Add a point in Manchester -> outside bbox, no fire.
  store.ingest({ id: "b", lat: 53.4808, lon: -2.2426 });
  await delay(0); // listeners are synchronous; this just separates ticks.

  // Move point "a" to Manchester -> remove event fires for London box.
  store.ingest({ id: "a", lat: 53.4808, lon: -2.2426 });

  // Move it back to a different London location -> add event fires.
  store.ingest({ id: "a", lat: 51.51, lon: -0.1 });

  sub.unsubscribe();
  store.ingest({ id: "a", lat: 51.515, lon: -0.095 }); // no fire (unsubscribed)

  console.log(`\nTotal events received: ${events.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
