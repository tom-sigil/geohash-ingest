import type { BoundingBox, LngLat } from "./geohash.js";

export type { BoundingBox, LngLat };

export interface PointRecord extends LngLat {
  id: string;
}

export type PointEventType = "add" | "update" | "remove";

export interface PointEvent {
  type: PointEventType;
  id: string;
  lat?: number;
  lon?: number;
  /** Geohash of the cell the point now occupies (empty for `remove`). */
  geohash: string;
  /** Previous geohash, for `update`/`remove` when the point moved cells. */
  previousGeohash?: string;
}

export type Listener = (events: PointEvent[]) => void;

export interface Subscription {
  /** Stop receiving events for this subscription. */
  unsubscribe: () => void;
}
