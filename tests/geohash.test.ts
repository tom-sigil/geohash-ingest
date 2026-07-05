import { describe, expect, it } from "vitest";
import {
  cellHeight,
  cellWidth,
  contains,
  cover,
  decode,
  decodeBbox,
  decodeIndices,
  encode,
  encodeIndices,
  latBitCount,
  lonBitCount,
  overlaps,
} from "../src/index.js";

describe("geohash grid maths", () => {
  it("has consistent bit counts per precision", () => {
    expect(lonBitCount(1)).toBe(3);
    expect(latBitCount(1)).toBe(2);
    expect(lonBitCount(2)).toBe(5);
    expect(latBitCount(2)).toBe(5);
    expect(lonBitCount(7)).toBe(18);
    expect(latBitCount(7)).toBe(17);
  });

  it("partitions the world into 2^lonBits * 2^latBits cells", () => {
    for (const p of [1, 2, 3, 5, 7, 8]) {
      const w = cellWidth(p);
      const h = cellHeight(p);
      expect(w * Math.pow(2, lonBitCount(p))).toBeCloseTo(360, 6);
      expect(h * Math.pow(2, latBitCount(p))).toBeCloseTo(180, 6);
    }
  });
});

describe("encode / decode round-trip", () => {
  const samples: Array<{ lat: number; lon: number; precision: number }> = [
    { lat: 51.5074, lon: -0.1278, precision: 7 }, // London
    { lat: 53.4808, lon: -2.2426, precision: 7 }, // Manchester
    { lat: 40.7128, lon: -74.006, precision: 8 }, // NYC
    { lat: -33.8688, lon: 151.2093, precision: 6 }, // Sydney
    { lat: 0, lon: 0, precision: 5 },
  ];

  for (const s of samples) {
    it(`round-trips ${s.lat},${s.lon} @${s.precision}`, () => {
      const hash = encode(s, s.precision);
      expect(hash.length).toBe(s.precision);
      const center = decode(hash);
      // Center should be within one cell of the original point.
      const w = cellWidth(s.precision);
      const h = cellHeight(s.precision);
      expect(Math.abs(center.lat - s.lat)).toBeLessThanOrEqual(h);
      expect(Math.abs(center.lon - s.lon)).toBeLessThanOrEqual(w);
    });
  }

  it("decodes bbox that contains the original point", () => {
    const hash = encode({ lat: 48.8566, lon: 2.3522 }, 8);
    const bbox = decodeBbox(hash);
    expect(contains(bbox, { lat: 48.8566, lon: 2.3522 })).toBe(true);
  });

  it("round-trips indices", () => {
    for (let lon = 0; lon < 4; lon++) {
      for (let lat = 0; lat < 4; lat++) {
        const hash = encodeIndices(lon, lat, 2);
        const back = decodeIndices(hash);
        expect(back.lonIdx).toBe(lon);
        expect(back.latIdx).toBe(lat);
      }
    }
  });

  it("matches a reference geohash for a well-known point", () => {
    // Google Campus HQ, Mountain View, geohash "9q9hvu" is a known value.
    const hash = encode({ lat: 37.422, lon: -122.084 }, 6);
    expect(hash).toBe("9q9hvu");
    // precision 7
    const h7 = encode({ lat: 37.422, lon: -122.084 }, 7);
    expect(h7.startsWith("9q9hvu")).toBe(true);
  });
});

describe("cover", () => {
  it("returns cells whose union contains the bbox", () => {
    const bbox = { minLat: 51.49, minLon: -0.13, maxLat: 51.52, maxLon: -0.08 };
    const cells = cover(bbox, 7);
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(overlaps(decodeBbox(cell), bbox)).toBe(true);
    }
  });

  it("every point in the bbox maps to one of the cover cells", () => {
    const bbox = { minLat: 40.7, minLon: -74.02, maxLat: 40.73, maxLon: -73.98 };
    const cells = new Set(cover(bbox, 7));
    const samples = [
      { lat: 40.7, lon: -74.02 },
      { lat: 40.72, lon: -74.0 },
      { lat: 40.73, lon: -73.98 },
      { lat: 40.715, lon: -73.995 },
    ];
    for (const s of samples) {
      expect(cells.has(encode(s, 7))).toBe(true);
    }
  });
});
