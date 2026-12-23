/** [lng, lat] as in GeoJSON. */
type Position = [number, number];
type Ring = Position[];

export type Boundary = { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] };

export interface Area {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface CityGeometry {
  lat: number;
  lng: number;
  radiusKm: number;
  bboxSouth: number;
  bboxWest: number;
  bboxNorth: number;
  bboxEast: number;
}

const KM_PER_DEG_LAT = 111.32;

const isPosition = (p: unknown): p is Position =>
  Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number';
const isRing = (r: unknown): r is Ring => Array.isArray(r) && r.length >= 4 && r.every(isPosition);
const isPolygon = (rings: unknown): rings is Ring[] => Array.isArray(rings) && rings.length > 0 && rings.every(isRing);

/** Validates stored/remote GeoJSON; anything other than a well-formed (Multi)Polygon is null. */
export function parseBoundary(value: unknown): Boundary | null {
  if (!value || typeof value !== 'object') return null;
  const { type, coordinates } = value as { type?: unknown; coordinates?: unknown };
  if (type === 'Polygon' && isPolygon(coordinates)) return { type, coordinates };
  if (type === 'MultiPolygon' && Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(isPolygon)) {
    return { type, coordinates };
  }
  return null;
}

/** Ray casting: is the point inside this closed ring? */
function inRing(lat: number, lng: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** First ring is the outline, the rest are holes. */
function inPolygon(lat: number, lng: number, rings: Ring[]): boolean {
  const [outer, ...holes] = rings;
  return outer !== undefined && inRing(lat, lng, outer) && !holes.some((hole) => inRing(lat, lng, hole));
}

export function pointInBoundary(lat: number, lng: number, boundary: Boundary): boolean {
  return boundary.type === 'Polygon'
    ? inPolygon(lat, lng, boundary.coordinates)
    : boundary.coordinates.some((polygon) => inPolygon(lat, lng, polygon));
}

/** Great-circle distance between two points, in km. */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

/** Distance in km from the origin to segment a-b, all in local km coordinates. */
function distanceToSegment(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSq));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Approximate distance in km from a point to the nearest edge of a boundary (fine at city scale). */
export function distanceToBoundaryKm(lat: number, lng: number, boundary: Boundary): number {
  const kmPerDegLng = KM_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  let min = Infinity;
  for (const ring of polygons.flat()) {
    for (let i = 1; i < ring.length; i++) {
      const [x1, y1] = ring[i - 1]!;
      const [x2, y2] = ring[i]!;
      min = Math.min(
        min,
        distanceToSegment(
          (x1 - lng) * kmPerDegLng,
          (y1 - lat) * KM_PER_DEG_LAT,
          (x2 - lng) * kmPerDegLng,
          (y2 - lat) * KM_PER_DEG_LAT,
        ),
      );
    }
  }
  return min;
}

export function pointInArea(lat: number, lng: number, area: Area): boolean {
  return lat >= area.south && lat <= area.north && lng >= area.west && lng <= area.east;
}

export function cityBBox(city: CityGeometry): Area {
  return { south: city.bboxSouth, west: city.bboxWest, north: city.bboxNorth, east: city.bboxEast };
}

/**
 * Where sources search: the city's bounding box widened to `radiusKm` around the center. Searching
 * wide is fine because results are then kept only if they belong to the city (see cityMembership).
 */
export function searchArea(city: CityGeometry): Area {
  const dLat = city.radiusKm / KM_PER_DEG_LAT;
  const dLng = city.radiusKm / (KM_PER_DEG_LAT * Math.cos((city.lat * Math.PI) / 180));
  return {
    south: Math.min(city.bboxSouth, city.lat - dLat),
    west: Math.min(city.bboxWest, city.lng - dLng),
    north: Math.max(city.bboxNorth, city.lat + dLat),
    east: Math.max(city.bboxEast, city.lng + dLng),
  };
}

export function boundaryPointCount(boundary: Boundary): number {
  return boundary.type === 'Polygon' ? boundary.coordinates.flat().length : boundary.coordinates.flat(2).length;
}

/** Splits an area into a grid of tiles no wider or taller than `maxKm` (big queries time out). */
export function tileArea(area: Area, maxKm = 35): Area[] {
  const midLat = ((area.north + area.south) / 2) * (Math.PI / 180);
  const rows = Math.max(1, Math.ceil(((area.north - area.south) * KM_PER_DEG_LAT) / maxKm));
  const cols = Math.max(1, Math.ceil(((area.east - area.west) * KM_PER_DEG_LAT * Math.cos(midLat)) / maxKm));
  const dLat = (area.north - area.south) / rows;
  const dLng = (area.east - area.west) / cols;
  const tiles: Area[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      tiles.push({
        south: area.south + r * dLat,
        north: area.south + (r + 1) * dLat,
        west: area.west + c * dLng,
        east: area.west + (c + 1) * dLng,
      });
    }
  }
  return tiles;
}
