import { cleanText } from './text';
import type { LatLng } from './types';

export interface City {
  name: string;
  aliases: readonly string[];
  /** Default drop point: the centroid of the city's restaurants in the dataset. */
  center: LatLng;
}

export const CITIES: readonly City[] = [
  { name: 'Bengaluru', aliases: ['Bangalore'], center: { lat: 12.968, lng: 77.5871 } },
  { name: 'Mumbai', aliases: ['Bombay'], center: { lat: 19.059, lng: 72.8782 } },
  { name: 'Delhi', aliases: ['New Delhi'], center: { lat: 28.6225, lng: 77.2146 } },
  { name: 'Hyderabad', aliases: ['Secunderabad'], center: { lat: 17.3892, lng: 78.4804 } },
  { name: 'Pune', aliases: ['Poona'], center: { lat: 18.5116, lng: 73.8745 } },
  { name: 'Chennai', aliases: ['Madras'], center: { lat: 13.0689, lng: 80.2747 } },
];

export function findCity(input: string): City | undefined {
  const wanted = cleanText(input).toLowerCase();
  return CITIES.find((c) => [c.name, ...c.aliases].some((n) => n.toLowerCase() === wanted));
}
