import type { BBox, Viewport } from "./types";

interface City {
  name: string;
  center: [lat: number, lng: number];
  zoom: number;
  bbox: BBox;
}

export const cities = {
  kazan: {
    name: "Казань",
    center: [55.8, 49.1055],
    zoom: 14,
    bbox: [49.06, 55.775, 49.155, 55.825],
  },
  samara: {
    name: "Самара",
    center: [53.1975, 50.094],
    zoom: 14,
    bbox: [50.05, 53.175, 50.145, 53.225],
  },
  saratov: {
    name: "Саратов",
    center: [51.5285, 46.0365],
    zoom: 14,
    bbox: [45.995, 51.505, 46.085, 51.555],
  },
} satisfies Record<string, City>;

export type CityId = keyof typeof cities;
export const defaultCity: CityId = "kazan";

export function isCityId(value: string): value is CityId {
  return Object.hasOwn(cities, value);
}

export function cityViewports(viewport: Viewport, city: City): Viewport[] {
  const [west, south, east, north] = viewport.bbox;
  const [cityWest, citySouth, cityEast, cityNorth] = city.bbox;
  const bottom = Math.max(south, citySouth);
  const top = Math.min(north, cityNorth);
  if (bottom >= top) return [];

  const ranges: [number, number][] =
    west <= east
      ? [[west, east]]
      : [
          [west, 180],
          [-180, east],
        ];
  const overlaps: Viewport[] = [];
  for (const [left, right] of ranges) {
    const from = Math.max(left, cityWest);
    const to = Math.min(right, cityEast);
    if (from < to)
      overlaps.push({ bbox: [from, bottom, to, top], zoom: viewport.zoom });
  }
  return overlaps;
}
