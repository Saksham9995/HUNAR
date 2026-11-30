/**
 * Swappable Map Provider Abstraction
 * Default: Leaflet + OpenStreetMap (free, zero API key required).
 * To switch to Google Maps later, set NEXT_PUBLIC_MAP_PROVIDER=google and
 * implement GoogleMapsRenderer with NEXT_PUBLIC_GOOGLE_MAPS_API_KEY.
 */
export type MapProviderName = "leaflet" | "google";

export function getActiveMapProvider(): MapProviderName {
  const configured = process.env.NEXT_PUBLIC_MAP_PROVIDER;
  if (configured === "google" && process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY) {
    return "google";
  }
  return "leaflet";
}

export function buildExternalDirectionsUrl(lat: number, lng: number, label?: string): string {
  const query = encodeURIComponent(label ? `${lat},${lng} (${label})` : `${lat},${lng}`);
  return `https://www.google.com/maps/dir/?api=1&destination=${query}`;
}
