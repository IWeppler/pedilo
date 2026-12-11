import type { MapStyleElement } from "react-native-maps";

/**
 * Mapa en modo oscuro (ADR 0073). En iOS lo resuelve `userInterfaceStyle`; en Android (Google Maps)
 * hace falta este estilo: fondo carbón, calles un poco más claras y el agua azul apagado.
 */
export const DARK_MAP_STYLE: MapStyleElement[] = [
  { elementType: "geometry", stylers: [{ color: "#24221f" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#131211" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#a3a09a" }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#d6d3cd" }] },
  { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#8c8882" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#1f2a1f" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#38352f" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#1b1a18" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#b5b1aa" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#4a453e" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#2c2a26" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#17222e" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#5d6b78" }] },
];
