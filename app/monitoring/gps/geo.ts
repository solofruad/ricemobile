import { Point } from "@/types/types";
import Path from "../path/Path";
import { DEFAULT_SAMPLING_POINTS, SAMPLING_POINTS_BY_HECTARES } from "@/constants/config";

/** Una lectura del GPS. accuracy = radio de precisión en metros (null si el sistema no lo da). */
export type GeoFix = {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  timestamp: number;
};

/** Punto en metros sobre un plano local: x hacia el este, y hacia el sur (como la pantalla). */
export type MeterPoint = Point;

export type Area = { x: number; y: number; width: number; height: number };

export type Fit = { scale: number; offsetX: number; offsetY: number };

const toRad = (deg: number) => (deg * Math.PI) / 180;

// Metros por grado según la latitud (aproximación WGS84). Sobra para fincas de unos km.
const metersPerDegree = (latitude: number) => {
  const phi = toRad(latitude);
  return {
    lat: 111132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi),
    lon: 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi),
  };
};

/** Proyección equirectangular alrededor de origin: devuelve metros (x este, y sur). */
export const toLocalMeters = (fix: { latitude: number; longitude: number }, origin: { latitude: number; longitude: number }): MeterPoint => {
  const m = metersPerDegree(origin.latitude);
  return {
    x: (fix.longitude - origin.longitude) * m.lon,
    y: -(fix.latitude - origin.latitude) * m.lat,
  };
};

/** Área (m²) de un polígono cerrado en metros (fórmula del área por vértices / shoelace). */
export const polygonAreaSquareMeters = (points: MeterPoint[]): number => {
  let twiceArea = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    twiceArea += points[j].x * points[i].y - points[i].x * points[j].y;
  }
  return Math.abs(twiceArea) / 2;
};

/** Puntos de muestreo según las hectáreas (SAMPLING_POINTS_BY_HECTARES); sin hectáreas, la W de siempre. */
export const samplingPointsForHectares = (hectares: number | null | undefined): number => {
  if (hectares == null || !Number.isFinite(hectares) || hectares <= 0) return DEFAULT_SAMPLING_POINTS;
  for (const [maxHectares, points] of SAMPLING_POINTS_BY_HECTARES) {
    if (hectares <= maxHectares) return points;
  }
  return SAMPLING_POINTS_BY_HECTARES[SAMPLING_POINTS_BY_HECTARES.length - 1][1];
};

export const distanceMeters = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const p = toLocalMeters(b, a);
  return Math.sqrt(p.x * p.x + p.y * p.y);
};

/**
 * Promedia lecturas descartando las de precisión peor que maxAccuracy.
 * Cada lectura pesa 1/precisión², así las más precisas cuentan más.
 * Devuelve null si no queda ninguna lectura útil.
 */
export const averageFixes = (fixes: GeoFix[], maxAccuracy: number): GeoFix | null => {
  const usable = fixes.filter((f) => f.accuracy !== null && f.accuracy <= maxAccuracy);
  if (usable.length === 0) return null;

  let weightSum = 0, lat = 0, lon = 0, acc = 0;
  for (const f of usable) {
    const w = 1 / Math.max(f.accuracy as number, 1) ** 2;
    weightSum += w;
    lat += f.latitude * w;
    lon += f.longitude * w;
    acc += (f.accuracy as number) * w;
  }
  return {
    latitude: lat / weightSum,
    longitude: lon / weightSum,
    accuracy: acc / weightSum,
    timestamp: usable[usable.length - 1].timestamp,
  };
};

/**
 * Escala con la que un rectángulo de spanX × spanY metros cabe en el área.
 * Un eje de tamaño cero no limita. Sólo si todo está en un mismo punto se usa
 * minSpanMeters como tamaño del encuadre (evita dividir entre cero).
 */
const scaleToFit = (spanX: number, spanY: number, area: Area, minSpanMeters: number): number => {
  const EPS = 1e-9;
  if (Math.max(spanX, spanY) < EPS) return Math.min(area.width, area.height) / minSpanMeters;
  return Math.min(spanX < EPS ? Infinity : area.width / spanX, spanY < EPS ? Infinity : area.height / spanY);
};

/**
 * Escala (uniforme) y centra un conjunto de puntos en metros para que ocupen
 * todo lo posible del área de pantalla, por juntos que estén.
 */
export const computeFit = (points: MeterPoint[], area: Area, minSpanMeters: number): Fit => {
  if (points.length === 0) {
    return { scale: Math.min(area.width, area.height) / minSpanMeters, offsetX: area.x + area.width / 2, offsetY: area.y + area.height / 2 };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const scale = scaleToFit(maxX - minX, maxY - minY, area, minSpanMeters);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  return {
    scale,
    offsetX: area.x + area.width / 2 - centerX * scale,
    offsetY: area.y + area.height / 2 - centerY * scale,
  };
};

export const applyFit = (fit: Fit, p: MeterPoint): Point => ({
  x: p.x * fit.scale + fit.offsetX,
  y: p.y * fit.scale + fit.offsetY,
});

const rotatePoint = (p: Point, cos: number, sin: number): Point => ({
  x: p.x * cos - p.y * sin,
  y: p.x * sin + p.y * cos,
});

/** Escala con la que cabrían los puntos en el área si se giraran deg grados. */
const scaleForRotation = (points: Point[], area: Area, minSpan: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    const r = rotatePoint(p, cos, sin);
    minX = Math.min(minX, r.x); maxX = Math.max(maxX, r.x);
    minY = Math.min(minY, r.y); maxY = Math.max(maxY, r.y);
  }
  return scaleToFit(maxX - minX, maxY - minY, area, minSpan);
};

/**
 * Gira, escala (uniforme, sin espejar) y centra los puntos para que ocupen la
 * mayor parte posible del área. Prueba giros de -89° a 90° (el rectángulo
 * envolvente se repite cada 180°) y refina alrededor del mejor. Si sin girar se
 * alcanza `tolerance` × la mejor escala, no gira: así una forma casi cuadrada
 * conserva el norte arriba. Si no, usa el giro exacto de la mejor escala.
 */
export const fitWithRotation = (
  points: MeterPoint[],
  area: Area,
  minSpan: number,
  tolerance: number
): { points: Point[]; angle: number; scale: number } => {
  if (points.length === 0) return { points: [], angle: 0, scale: 1 };

  const samples: Array<{ deg: number; scale: number }> = [];
  for (let deg = -89; deg <= 90; deg += 1) {
    samples.push({ deg, scale: scaleForRotation(points, area, minSpan, deg) });
  }
  const coarseBest = samples.reduce((a, b) => (b.scale > a.scale ? b : a));
  for (let deg = coarseBest.deg - 1; deg <= coarseBest.deg + 1; deg += 0.05) {
    samples.push({ deg, scale: scaleForRotation(points, area, minSpan, deg) });
  }
  const best = samples.reduce((a, b) => (b.scale > a.scale ? b : a));
  const unrotated = samples.find((s) => s.deg === 0)!;
  const chosen = unrotated.scale >= best.scale * tolerance ? unrotated : best;

  const rad = (chosen.deg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const rotated = points.map((p) => rotatePoint(p, cos, sin));
  const fit = computeFit(rotated, area, minSpan);
  return { points: rotated.map((p) => applyFit(fit, p)), angle: chosen.deg, scale: fit.scale };
};

/** Tramos [xIzq, xDer] dentro del polígono sobre la horizontal y (regla par-impar). */
const insideIntervalsAtY = (polygon: Point[], y: number): Array<[number, number]> => {
  const xs: number[] = [];
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > y) !== (b.y > y)) {
      xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
  }
  xs.sort((m, n) => m - n);
  const intervals: Array<[number, number]> = [];
  for (let k = 0; k + 1 < xs.length; k += 2) intervals.push([xs[k], xs[k + 1]]);
  return intervals;
};

// Forma de la W por defecto, como fracción del rectángulo envolvente
// (la misma que la W base del editor sobre el polígono base).
const W_FRACTIONS: Point[] = [
  { x: 0.77, y: 1 / 6 },
  { x: 0.2, y: 0.3 },
  { x: 0.77, y: 0.5 },
  { x: 0.2, y: 0.7 },
  { x: 0.77, y: 5 / 6 },
];

/**
 * Zigzag de `count` puntos como fracción del rectángulo envolvente. Con 5 es la
 * W de siempre; con otra cantidad alterna derecha/izquierda (0.77 / 0.2) con
 * alturas repartidas por igual entre 1/6 y 5/6.
 */
const zigzagFractions = (count: number): Point[] => {
  if (count === W_FRACTIONS.length) return W_FRACTIONS;
  if (count <= 1) return [{ x: 0.5, y: 0.5 }];
  return Array.from({ length: count }, (_, i) => ({
    x: i % 2 === 0 ? 0.77 : 0.2,
    y: 1 / 6 + (i * (2 / 3)) / (count - 1),
  }));
};

/**
 * Recorrido de muestreo por defecto (zigzag de `count` puntos) dentro del polígono.
 * Se coloca sobre el rectángulo envolvente y, si algún punto queda fuera
 * (polígonos cóncavos), se mueve horizontalmente al tramo interior más cercano
 * en su misma altura, dejando un margen al borde.
 */
export const defaultSamplingPathInside = (polygon: Point[], count: number = DEFAULT_SAMPLING_POINTS): Point[] => {
  if (polygon.length < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polygon) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const width = maxX - minX, height = maxY - minY;

  return zigzagFractions(count).map((f) => {
    const point = { x: minX + f.x * width, y: minY + f.y * height };
    if (Path.isPointInsidePolygon(polygon, point)) return point;

    const intervals = insideIntervalsAtY(polygon, point.y);
    if (intervals.length === 0) return point;

    let best: Point = point;
    let bestDistance = Infinity;
    for (const [left, right] of intervals) {
      const inset = (right - left) * 0.2;
      const x = Math.min(Math.max(point.x, left + inset), right - inset);
      const distance = Math.abs(x - point.x);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { x, y: point.y };
      }
    }
    return best;
  });
};
