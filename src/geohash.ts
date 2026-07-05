/**
 * Base32 geohash encoding/decoding plus bounding-box coverage helpers.
 *
 * At a given precision `p`, the world is partitioned into a regular grid of
 * `2^lonBits` columns by `2^latBits` rows, where each character contributes 5
 * alternating bits starting with longitude:
 *   lonBits = ceil(5p / 2)
 *   latBits = floor(5p / 2)
 *
 * Longitude cells uniformly divide [-180, 180) and latitude cells [-90, 90).
 */

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
const DECODE_MAP = new Map<string, number>();
for (let i = 0; i < BASE32.length; i++) DECODE_MAP.set(BASE32[i], i);

export interface LngLat {
  lat: number;
  lon: number;
}

export interface BoundingBox {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}

export interface CellBounds extends BoundingBox {
  /** Precision (length) of the geohash that produced this cell. */
  precision: number;
}

/** Number of longitude bits for a geohash of length `precision`. */
export function lonBitCount(precision: number): number {
  return Math.ceil((5 * precision) / 2);
}

/** Number of latitude bits for a geohash of length `precision`. */
export function latBitCount(precision: number): number {
  return Math.floor((5 * precision) / 2);
}

/** Width (degrees) of a single cell at the given precision. */
export function cellWidth(precision: number): number {
  return 360 / Math.pow(2, lonBitCount(precision));
}

/** Height (degrees) of a single cell at the given precision. */
export function cellHeight(precision: number): number {
  return 180 / Math.pow(2, latBitCount(precision));
}

function clampLat(lat: number): number {
  if (lat < -90) return -90;
  if (lat > 90) return 90;
  return lat;
}

function clampLon(lon: number): number {
  if (lon < -180) return -180;
  if (lon >= 180) return 179.99999999;
  return lon;
}

function lonToIndex(lon: number, precision: number): number {
  const w = cellWidth(precision);
  const idx = Math.floor((clampLon(lon) + 180) / w);
  return Math.min(idx, Math.pow(2, lonBitCount(precision)) - 1);
}

function latToIndex(lat: number, precision: number): number {
  const h = cellHeight(precision);
  const idx = Math.floor((clampLat(lat) + 90) / h);
  return Math.min(idx, Math.pow(2, latBitCount(precision)) - 1);
}

/** Encode a (lonIdx, latIdx) pair into a geohash of the given precision. */
export function encodeIndices(lonIdx: number, latIdx: number, precision: number): string {
  const lonBits = lonBitCount(precision);
  const latBits = latBitCount(precision);
  let hash = "";
  let cur = 0;
  let bit = 4; // MSB first within each 5-bit chunk
  for (let i = 0; i < 5 * precision; i++) {
    let v: number;
    if (i % 2 === 0) {
      // longitude bit
      v = (lonIdx >> (lonBits - 1 - i / 2)) & 1;
    } else {
      v = (latIdx >> (latBits - 1 - Math.floor(i / 2))) & 1;
    }
    if (v) cur |= 1 << bit;
    bit--;
    if (bit < 0) {
      hash += BASE32[cur];
      cur = 0;
      bit = 4;
    }
  }
  return hash;
}

/** Encode a lat/lon point to a geohash of the given precision. */
export function encode(point: LngLat, precision: number): string {
  return encodeIndices(lonToIndex(point.lon, precision), latToIndex(point.lat, precision), precision);
}

/** Decode a geohash into its (lonIdx, latIdx) grid coordinates. */
export function decodeIndices(geohash: string): { lonIdx: number; latIdx: number; precision: number } {
  const precision = geohash.length;
  let lonIdx = 0;
  let latIdx = 0;
  for (let i = 0; i < precision; i++) {
    const c = geohash[i];
    const val = DECODE_MAP.get(c);
    if (val === undefined) throw new Error(`Invalid geohash character: ${c}`);
    for (let b = 4; b >= 0; b--) {
      const bit = (val >> b) & 1;
      const pos = i * 5 + (4 - b);
      if (pos % 2 === 0) {
        lonIdx = (lonIdx << 1) | bit;
      } else {
        latIdx = (latIdx << 1) | bit;
      }
    }
  }
  return { lonIdx, latIdx, precision };
}

/** Bounding box [minLat, minLon, maxLat, maxLon] of a geohash cell. */
export function decodeBbox(geohash: string): CellBounds {
  const { lonIdx, latIdx, precision } = decodeIndices(geohash);
  const w = cellWidth(precision);
  const h = cellHeight(precision);
  return {
    precision,
    minLon: lonIdx * w - 180,
    maxLon: (lonIdx + 1) * w - 180,
    minLat: latIdx * h - 90,
    maxLat: (latIdx + 1) * h - 90,
  };
}

/** Center point of a geohash cell. */
export function decode(geohash: string): LngLat {
  const b = decodeBbox(geohash);
  return { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2 };
}

/** True when `point` lies inside (or on the lower/left edge of) `bbox`. */
export function contains(bbox: BoundingBox, point: LngLat): boolean {
  return (
    point.lat >= bbox.minLat &&
    point.lat < bbox.maxLat &&
    point.lon >= bbox.minLon &&
    point.lon < bbox.maxLon
  );
}

/** True when two bounding boxes overlap. */
export function overlaps(a: BoundingBox, b: BoundingBox): boolean {
  return (
    a.minLat < b.maxLat &&
    a.maxLat > b.minLat &&
    a.minLon < b.maxLon &&
    a.maxLon > b.minLon
  );
}

/**
 * Number of geohash cells (at the given precision) whose rectangles intersect
 * `bbox`. Cheaper than {@link cover} since it does not allocate the cells.
 */
export function coverSize(bbox: BoundingBox, precision: number): number {
  const w = cellWidth(precision);
  const h = cellHeight(precision);
  const maxLonIdx = Math.pow(2, lonBitCount(precision)) - 1;
  const maxLatIdx = Math.pow(2, latBitCount(precision)) - 1;

  const minLonIdx = Math.max(0, Math.min(maxLonIdx, Math.floor((clampLon(bbox.minLon) + 180) / w)));
  const maxLonIdxC = Math.max(0, Math.min(maxLonIdx, Math.floor((clampLon(bbox.maxLon) + 180 - 1e-12) / w)));
  const minLatIdx = Math.max(0, Math.min(maxLatIdx, Math.floor((clampLat(bbox.minLat) + 90) / h)));
  const maxLatIdxC = Math.max(0, Math.min(maxLatIdx, Math.floor((clampLat(bbox.maxLat) + 90 - 1e-12) / h)));

  return (maxLonIdxC - minLonIdx + 1) * (maxLatIdxC - minLatIdx + 1);
}

/**
 * Return the geohash cells (at the given precision) whose rectangles intersect
 * `bbox`. Cells are aligned to the geohash grid so coverage is exact.
 */
export function cover(bbox: BoundingBox, precision: number): string[] {
  const w = cellWidth(precision);
  const h = cellHeight(precision);
  const maxLonIdx = Math.pow(2, lonBitCount(precision)) - 1;
  const maxLatIdx = Math.pow(2, latBitCount(precision)) - 1;

  const minLonIdx = Math.max(0, Math.min(maxLonIdx, Math.floor((clampLon(bbox.minLon) + 180) / w)));
  const maxLonIdxC = Math.max(0, Math.min(maxLonIdx, Math.floor((clampLon(bbox.maxLon) + 180 - 1e-12) / w)));
  const minLatIdx = Math.max(0, Math.min(maxLatIdx, Math.floor((clampLat(bbox.minLat) + 90) / h)));
  const maxLatIdxC = Math.max(0, Math.min(maxLatIdx, Math.floor((clampLat(bbox.maxLat) + 90 - 1e-12) / h)));

  const cells: string[] = [];
  for (let lat = minLatIdx; lat <= maxLatIdxC; lat++) {
    for (let lon = minLonIdx; lon <= maxLonIdxC; lon++) {
      cells.push(encodeIndices(lon, lat, precision));
    }
  }
  return cells;
}
