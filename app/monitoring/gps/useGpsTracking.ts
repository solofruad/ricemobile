import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";
import * as Location from "expo-location";
import {
  GPS_FIX_BUFFER_MS,
  GPS_LAST_FIX_MAX_AGE_MS,
  GPS_MARK_MAX_ACCURACY_M,
  GPS_READY_ACCURACY_M,
  GPS_UPDATE_DISTANCE_M,
  GPS_UPDATE_INTERVAL_MS,
} from "@/constants/config";
import { averageFixes, GeoFix } from "./geo";

export type GpsStatus =
  | "requesting" // pidiendo permiso / arrancando
  | "denied"     // el usuario negó el permiso
  | "disabled"   // la ubicación del teléfono está apagada
  | "searching"  // escuchando, pero la precisión aún no es buena
  | "ready"      // precisión <= GPS_READY_ACCURACY_M
  | "error";

// receivedAt = hora del teléfono al recibir la lectura. El timestamp del GPS puede
// venir atrasado respecto al reloj del teléfono, así que no sirve para la ventana.
type BufferedFix = { fix: GeoFix; receivedAt: number };

/**
 * Escucha el GPS mientras `active` sea true y la app esté en primer plano.
 * El permiso se pide recién al activarse (no al abrir la app). Al desmontar,
 * al desactivarse o al pasar la app a segundo plano se detiene la suscripción,
 * así el chip GPS se apaga y no gasta batería.
 */
export function useGpsTracking(active: boolean) {
  const [status, setStatus] = useState<GpsStatus>("requesting");
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [retryToken, setRetryToken] = useState(0);
  // Permiso concedido y ubicación encendida: recién ahí se escucha el GPS.
  const [canListen, setCanListen] = useState(false);
  const bufferRef = useRef<BufferedFix[]>([]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => setAppActive(state === "active"));
    return () => sub.remove();
  }, []);

  // 1) Permiso y servicios. No depende de AppState: el diálogo de permiso manda
  //    la app a segundo plano, y si esto se reiniciara volvería a preguntar.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setCanListen(false);
    setStatus("requesting");

    (async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (!permission.granted) {
        setCanAskAgain(permission.canAskAgain);
        setStatus("denied");
        return;
      }
      const enabled = await Location.hasServicesEnabledAsync();
      if (cancelled) return;
      if (!enabled) {
        setStatus("disabled");
        return;
      }
      setStatus("searching");
      setCanListen(true);
    })().catch((error) => {
      console.error("Error al pedir el permiso de ubicación", error);
      if (!cancelled) setStatus("error");
    });

    return () => { cancelled = true; };
  }, [active, retryToken]);

  // 2) Escucha del GPS: sólo en primer plano; se apaga al salir para no gastar batería.
  useEffect(() => {
    if (!active || !appActive || !canListen) return;

    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;

    (async () => {
      const sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: GPS_UPDATE_INTERVAL_MS,
          distanceInterval: GPS_UPDATE_DISTANCE_M,
          mayShowUserSettingsDialog: true,
        },
        (location) => {
          const newFix: GeoFix = {
            latitude: location.coords.latitude,
            longitude: location.coords.longitude,
            accuracy: location.coords.accuracy ?? null,
            timestamp: location.timestamp,
          };
          const now = Date.now();
          const buffer = bufferRef.current;
          buffer.push({ fix: newFix, receivedAt: now });
          while (buffer.length && buffer[0].receivedAt < now - GPS_FIX_BUFFER_MS) buffer.shift();
          setFix(newFix);
          setStatus(newFix.accuracy !== null && newFix.accuracy <= GPS_READY_ACCURACY_M ? "ready" : "searching");
        }
      );
      if (cancelled) sub.remove();
      else subscription = sub;
    })().catch((error) => {
      console.error("Error al iniciar el GPS", error);
      if (!cancelled) setStatus("error");
    });

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [active, appActive, canListen]);

  /** Vuelve a intentar (p. ej. después de encender la ubicación o dar el permiso en ajustes). */
  const retry = useCallback(() => setRetryToken((t) => t + 1), []);

  // Al volver a la app desde los ajustes, reintentar solo en los casos que no
  // muestran un diálogo (si no, el propio diálogo provocaría un bucle).
  useEffect(() => {
    if (!active || !appActive) return;
    if (status === "disabled" || (status === "denied" && !canAskAgain)) retry();
  }, [appActive]);

  /**
   * Junta las lecturas que llegan durante durationMs y devuelve su promedio
   * (descartando las de precisión peor que GPS_MARK_MAX_ACCURACY_M), o null.
   * Si no llegó ninguna en ese lapso, usa la última si tiene menos de 5 s.
   */
  const collectAverage = useCallback((durationMs: number): Promise<GeoFix | null> => {
    const start = Date.now();
    return new Promise((resolve) => {
      setTimeout(() => {
        const buffer = bufferRef.current;
        let fixes = buffer.filter((b) => b.receivedAt >= start).map((b) => b.fix);
        if (fixes.length === 0) {
          const last = buffer[buffer.length - 1];
          if (last && Date.now() - last.receivedAt <= GPS_LAST_FIX_MAX_AGE_MS + durationMs) fixes = [last.fix];
        }
        resolve(averageFixes(fixes, GPS_MARK_MAX_ACCURACY_M));
      }, durationMs);
    });
  }, []);

  return { status, fix, canAskAgain, retry, collectAverage };
}
