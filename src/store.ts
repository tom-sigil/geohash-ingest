import {
  type BoundingBox,
  contains,
  cover,
  coverSize,
  encode,
} from "./geohash.js";
import type { LngLat } from "./geohash.js";
import type {
  Listener,
  PointEvent,
  PointRecord,
  Subscription,
} from "./types.js";

interface SubscriptionEntry {
  id: number;
  bbox: BoundingBox;
  listener: Listener;
}

export interface GeohashStoreOptions {
  /** Geohash length used for the spatial index. Default: 7 (~153m cells). */
  precision?: number;
  /**
   * Maximum number of cells a single subscription may cover before it is
   * treated as a "global" subscription (checked against every event). Default:
   * 4096. Prevents enumerating billions of cells for very large bboxes.
   */
  maxCoverCells?: number;
}

/**
 * A geohash-indexed point store with bounding-box subscriptions.
 *
 * Points are bucketed by their geohash cell at the configured precision.
 * Subscribers register a bounding box; the store computes the set of cells that
 * cover that box and indexes the subscriber under each cell. When a point is
 * ingested or removed, only subscribers registered under the affected cell(s)
 * are considered, and each is filtered to events that actually fall inside its
 * bounding box.
 */
export class GeohashStore {
  private readonly precision: number;
  private readonly maxCoverCells: number;
  private readonly points = new Map<string, PointRecord & { geohash: string }>();
  /** cell -> set of point ids living in that cell. */
  private readonly cellIndex = new Map<string, Set<string>>();
  /** cell -> subscriptions registered under that cell. */
  private readonly subIndex = new Map<string, Set<SubscriptionEntry>>();
  /** Subscriptions whose bbox is too large to index by cells. */
  private readonly globalSubs = new Set<SubscriptionEntry>();
  private nextSubId = 0;

  constructor(opts: GeohashStoreOptions = {}) {
    this.precision = opts.precision ?? 7;
    this.maxCoverCells = opts.maxCoverCells ?? 4096;
  }

  getPrecision(): number {
    return this.precision;
  }

  /** Number of points currently stored. */
  size(): number {
    return this.points.size;
  }

  /** Ingest one or more points, notifying subscribers in a single batch. */
  ingest(input: PointRecord | PointRecord[]): void {
    const points = Array.isArray(input) ? input : [input];
    if (points.length === 0) return;

    const events: PointEvent[] = [];
    /** affected cells -> events that touch them. */
    const affectedCells = new Set<string>();

    for (const p of points) {
      const newGeohash = encode(p, this.precision);
      const existing = this.points.get(p.id);

      if (existing) {
        if (existing.geohash === newGeohash && existing.lat === p.lat && existing.lon === p.lon) {
          // No change at all.
          continue;
        }
        if (existing.geohash !== newGeohash) {
          // Point moved cells: emit a remove for the old cell and an add for the new one.
          this.removeFromCell(existing.geohash, p.id);
          affectedCells.add(existing.geohash);
          events.push({
            type: "remove",
            id: p.id,
            lat: existing.lat,
            lon: existing.lon,
            geohash: "",
            previousGeohash: existing.geohash,
          });
          this.addToCell(newGeohash, p.id);
          affectedCells.add(newGeohash);
          events.push({
            type: "add",
            id: p.id,
            lat: p.lat,
            lon: p.lon,
            geohash: newGeohash,
            previousGeohash: existing.geohash,
          });
        } else {
          // Same cell, coordinates changed (still within the cell).
          events.push({
            type: "update",
            id: p.id,
            lat: p.lat,
            lon: p.lon,
            geohash: newGeohash,
            previousGeohash: existing.geohash,
          });
        }
      } else {
        this.addToCell(newGeohash, p.id);
        affectedCells.add(newGeohash);
        events.push({ type: "add", id: p.id, lat: p.lat, lon: p.lon, geohash: newGeohash });
      }

      this.points.set(p.id, { ...p, geohash: newGeohash });
    }

    if (events.length > 0) this.notify(affectedCells, events);
  }

  /** Remove a point by id. */
  remove(id: string): boolean {
    const existing = this.points.get(id);
    if (!existing) return false;
    this.points.delete(id);
    this.removeFromCell(existing.geohash, id);
    const event: PointEvent = {
      type: "remove",
      id,
      lat: existing.lat,
      lon: existing.lon,
      geohash: "",
      previousGeohash: existing.geohash,
    };
    this.notify(new Set([existing.geohash]), [event]);
    return true;
  }

  /** Look up a single point by id. */
  get(id: string): (PointRecord & { geohash: string }) | undefined {
    return this.points.get(id);
  }

  /** Return all points whose coordinates fall inside `bbox`. */
  query(bbox: BoundingBox): (PointRecord & { geohash: string })[] {
    const out: (PointRecord & { geohash: string })[] = [];
    for (const cell of cover(bbox, this.precision)) {
      const ids = this.cellIndex.get(cell);
      if (!ids) continue;
      for (const id of ids) {
        const p = this.points.get(id);
        if (p && contains(bbox, p)) out.push(p);
      }
    }
    return out;
  }

  /**
   * Subscribe to changes for any point whose coordinates fall inside `bbox`.
   * Listeners receive batches of {@link PointEvent} entries. The returned
   * handle stops delivery.
   */
  subscribe(bbox: BoundingBox, listener: Listener): Subscription {
    const entry: SubscriptionEntry = { id: this.nextSubId++, bbox, listener };

    if (coverSize(bbox, this.precision) > this.maxCoverCells) {
      // Bbox is too large to enumerate cells; register as a global subscriber.
      this.globalSubs.add(entry);
      return {
        unsubscribe: () => {
          this.globalSubs.delete(entry);
        },
      };
    }

    const cells = cover(bbox, this.precision);
    for (const cell of cells) {
      let set = this.subIndex.get(cell);
      if (!set) {
        set = new Set();
        this.subIndex.set(cell, set);
      }
      set.add(entry);
    }
    return {
      unsubscribe: () => {
        for (const cell of cells) {
          const set = this.subIndex.get(cell);
          if (!set) continue;
          set.delete(entry);
          if (set.size === 0) this.subIndex.delete(cell);
        }
      },
    };
  }

  private addToCell(cell: string, id: string): void {
    let set = this.cellIndex.get(cell);
    if (!set) {
      set = new Set();
      this.cellIndex.set(cell, set);
    }
    set.add(id);
  }

  private removeFromCell(cell: string, id: string): void {
    const set = this.cellIndex.get(cell);
    if (!set) return;
    set.delete(id);
    if (set.size === 0) this.cellIndex.delete(cell);
  }

  private notify(affectedCells: Set<string>, events: PointEvent[]): void {
    /** Collect subscriber -> filtered events. */
    const bySubscriber = new Map<SubscriptionEntry, PointEvent[]>();

    const consider = (sub: SubscriptionEntry) => {
      let bucket = bySubscriber.get(sub);
      if (!bucket) {
        bucket = [];
        bySubscriber.set(sub, bucket);
      }
      for (const e of events) {
        if (bucket.includes(e)) continue; // already seen via another cell
        if (this.eventIntersects(sub.bbox, e)) bucket.push(e);
      }
    };

    for (const cell of affectedCells) {
      const subs = this.subIndex.get(cell);
      if (!subs) continue;
      for (const sub of subs) consider(sub);
    }
    for (const sub of this.globalSubs) consider(sub);

    for (const [sub, evs] of bySubscriber) {
      if (evs.length > 0) sub.listener(evs);
    }
  }

  private eventIntersects(bbox: BoundingBox, e: PointEvent): boolean {
    const point: LngLat | undefined =
      e.type === "remove" && e.lat !== undefined && e.lon !== undefined
        ? { lat: e.lat, lon: e.lon }
        : e.type !== "remove" && e.lat !== undefined && e.lon !== undefined
          ? { lat: e.lat, lon: e.lon }
          : undefined;
    if (point) return contains(bbox, point);
    // Fallback: match by geohash cell overlap (used when coords absent).
    if (e.geohash || e.previousGeohash) {
      return true; // conservative; actual coordinate check above handles real cases
    }
    return false;
  }
}
