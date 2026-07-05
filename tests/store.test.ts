import { describe, expect, it, vi } from "vitest";
import { GeohashStore, type PointEvent } from "../src/index.js";

function collect(fn: (e: PointEvent[]) => void) {
  const seen: PointEvent[][] = [];
  const cb = vi.fn((batch: PointEvent[]) => {
    seen.push(batch);
    fn?.(batch);
  });
  return { cb, seen };
}

describe("GeohashStore ingest", () => {
  it("stores points and sizes correctly", () => {
    const store = new GeohashStore({ precision: 7 });
    store.ingest([
      { id: "a", lat: 51.5074, lon: -0.1278 },
      { id: "b", lat: 53.4808, lon: -2.2426 },
    ]);
    expect(store.size()).toBe(2);
    expect(store.get("a")?.geohash.length).toBe(7);
  });

  it("treats re-ingesting the same point with identical coords as a no-op", () => {
    const store = new GeohashStore();
    const { cb } = collect();
    const sub = store.subscribe({ minLat: -90, minLon: -180, maxLat: 90, maxLon: 180 }, cb);
    store.ingest({ id: "a", lat: 10, lon: 10 });
    store.ingest({ id: "a", lat: 10, lon: 10 }); // no event
    expect(cb).toHaveBeenCalledTimes(1);
    sub.unsubscribe();
  });
});

describe("GeohashStore subscribe", () => {
  it("fires on add inside bbox", () => {
    const store = new GeohashStore({ precision: 7 });
    const { cb } = collect();
    const sub = store.subscribe({ minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 }, cb);
    store.ingest({ id: "a", lat: 51.5074, lon: -0.1278 });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0][0]).toMatchObject({ type: "add", id: "a" });
    sub.unsubscribe();
  });

  it("does not fire for points outside bbox", () => {
    const store = new GeohashStore({ precision: 7 });
    const { cb } = collect();
    const sub = store.subscribe({ minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 }, cb);
    store.ingest({ id: "b", lat: 53.4808, lon: -2.2426 });
    expect(cb).not.toHaveBeenCalled();
    sub.unsubscribe();
  });

  it("emits remove then add when a point moves across cells", () => {
    const store = new GeohashStore({ precision: 7 });
    const { cb } = collect();
    const sub = store.subscribe(
      { minLat: 51.4, minLon: -0.2, maxLat: 51.6, maxLon: 0 },
      cb,
    );
    store.ingest({ id: "a", lat: 51.5074, lon: -0.1278 });
    // Move far away to Manchester.
    store.ingest({ id: "a", lat: 53.4808, lon: -2.2426 });
    expect(cb).toHaveBeenCalledTimes(2);
    const second = cb.mock.calls[1][0];
    expect(second.length).toBe(1);
    expect(second[0].type).toBe("remove");
    sub.unsubscribe();
  });

  it("filters to only in-bbox events in a batch", () => {
    const store = new GeohashStore({ precision: 7 });
    const { cb } = collect();
    const sub = store.subscribe({ minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 }, cb);
    store.ingest([
      { id: "in1", lat: 51.5074, lon: -0.1278 },
      { id: "out1", lat: 53.4808, lon: -2.2426 },
      { id: "in2", lat: 51.51, lon: -0.1 },
    ]);
    expect(cb).toHaveBeenCalledTimes(1);
    const batch = cb.mock.calls[0][0];
    expect(batch.map((e) => e.id).sort()).toEqual(["in1", "in2"]);
    sub.unsubscribe();
  });

  it("stops delivery after unsubscribe", () => {
    const store = new GeohashStore({ precision: 7 });
    const { cb } = collect();
    const sub = store.subscribe({ minLat: -90, minLon: -180, maxLat: 90, maxLon: 180 }, cb);
    store.ingest({ id: "a", lat: 1, lon: 1 });
    sub.unsubscribe();
    store.ingest({ id: "b", lat: 2, lon: 2 });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("query returns only in-bbox points", () => {
    const store = new GeohashStore({ precision: 7 });
    store.ingest([
      { id: "a", lat: 51.5074, lon: -0.1278 },
      { id: "b", lat: 53.4808, lon: -2.2426 },
      { id: "c", lat: 51.51, lon: -0.1 },
    ]);
    const result = store.query({ minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 });
    expect(result.map((p) => p.id).sort()).toEqual(["a", "c"]);
  });

  it("handles remove for non-existent id", () => {
    const store = new GeohashStore();
    expect(store.remove("nope")).toBe(false);
  });

  it("supports multiple subscribers on overlapping bboxes", () => {
    const store = new GeohashStore({ precision: 7 });
    const { cb: cb1 } = collect();
    const { cb: cb2 } = collect();
    const sub1 = store.subscribe({ minLat: 51.0, minLon: -1, maxLat: 52, maxLon: 0 }, cb1);
    const sub2 = store.subscribe({ minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 }, cb2);
    store.ingest({ id: "a", lat: 51.5074, lon: -0.1278 });
    expect(cb1).toHaveBeenCalledTimes(1);
    expect(cb2).toHaveBeenCalledTimes(1);
    sub1.unsubscribe();
    sub2.unsubscribe();
  });
});
