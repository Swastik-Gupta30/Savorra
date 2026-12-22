import type { LatLng } from './types';

const EARTH_RADIUS_KM = 6371.0088;
/** Roads are longer than straight lines; 1.3 is a typical urban factor. */
const ROAD_FACTOR = 1.3;
/** The smallest round limit that covers every restaurant from its city's default drop point. */
export const SERVICE_RADIUS_KM = 16;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

export function straightLineKm(a: LatLng, b: LatLng): number {
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Road distance in km, rounded to 2 decimals. ETA, fees and serviceability all use this value. */
export function roadKm(a: LatLng, b: LatLng): number {
  return Math.round(straightLineKm(a, b) * ROAD_FACTOR * 100) / 100;
}

export function isServiceable(
  address: { city: string },
  restaurant: { city: string },
  distanceKm: number,
): boolean {
  return address.city === restaurant.city && distanceKm <= SERVICE_RADIUS_KM;
}
