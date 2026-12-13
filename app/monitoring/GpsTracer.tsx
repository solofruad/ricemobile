import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, LayoutChangeEvent, Linking, Text, Vibration, View } from "react-native";
import { MD3Colors } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Canvas, Circle, DashPathEffect, ImageShader, Path as SkPath, Skia } from "@shopify/react-native-skia";
import { useKeepAwake } from "expo-keep-awake";

import { Point } from "@/types/types";
import { showToast } from "@/utils/toast";
import AppButton from "@/components/ui/app-button";
import { useFieldTexture } from "./drawingUtilities/texture";
import { applyFit, computeFit, distanceMeters, GeoFix, MeterPoint, toLocalMeters } from "./gps/geo";
import { useGpsTracking } from "./gps/useGpsTracking";
import {
  GPS_EXCELLENT_ACCURACY_M,
  GPS_MARK_AVERAGE_MS,
  GPS_MARK_MAX_ACCURACY_M,
  GPS_MIN_DISTANCE_BETWEEN_POINTS_M,
  GPS_FIT_HANDLE_MARGIN_PX,
  GPS_FIT_MIN_SPAN_M,
  GPS_NEAR_START_MARGIN_M,
  GPS_NEAR_START_MIN_ACCURACY_M,
  GPS_READY_ACCURACY_M,
  GPS_TRAIL_MAX_ACCURACY_M,
  GPS_TRAIL_MAX_POINTS,
} from "@/constants/config";

type GpsTracerProps = {
  /** Vértices del polígono en metros (x este, y sur), en el orden en que se marcaron. */
  onFinish: (polygonMeters: MeterPoint[]) => void;
  onCancel: () => void;
};

const accuracyColor = (accuracy: number | null) => {
  if (accuracy === null) return MD3Colors.neutral50;
  if (accuracy <= GPS_EXCELLENT_ACCURACY_M) return "#2c8a14";
  if (accuracy <= GPS_READY_ACCURACY_M) return "#c08a00";
  return "#c0392b";
};

const buildPolyline = (points: Point[], close: boolean) => {
  const path = Skia.Path.Make();
  if (points.length === 0) return path;
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y);
  if (close) path.close();
  return path;
};

export default function GpsTracer(props: GpsTracerProps) {
  useKeepAwake();
  const insets = useSafeAreaInsets();
  const { status, fix, canAskAgain, retry, collectAverage } = useGpsTracking(true);
  const texture = useFieldTexture();

  const [marked, setMarked] = useState<GeoFix[]>([]);
  const [trail, setTrail] = useState<GeoFix[]>([]);
  const [marking, setMarking] = useState(false);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => () => { mountedRef.current = false; }, []);

  // Rastro caminado desde que se marcó el primer punto (sólo lecturas razonables).
  useEffect(() => {
    if (!fix || marked.length === 0) return;
    if (fix.accuracy === null || fix.accuracy > GPS_TRAIL_MAX_ACCURACY_M) return;
    setTrail((prev) => (prev.length >= GPS_TRAIL_MAX_POINTS ? [...prev.slice(1), fix] : [...prev, fix]));
  }, [fix]);

  const origin = marked[0] ?? fix;
  const canMark = !marking && fix !== null && fix.accuracy !== null && fix.accuracy <= GPS_MARK_MAX_ACCURACY_M;
  const nearStart =
    marked.length >= 3 && fix !== null &&
    distanceMeters(marked[0], fix) <= Math.max(fix.accuracy ?? 0, GPS_NEAR_START_MIN_ACCURACY_M) + GPS_NEAR_START_MARGIN_M;

  // Todo en metros respecto al primer punto. El encuadre (sin girar) se ajusta en vivo
  // para que quepan los puntos, el rastro, la posición y su círculo de precisión.
  const drawing = useMemo(() => {
    if (!origin || !canvasSize) return null;
    const toM = (f: GeoFix) => toLocalMeters(f, origin);
    const markedM = marked.map(toM);
    const trailM = trail.map(toM);
    const currentM = fix ? toM(fix) : null;

    const acc = fix?.accuracy ?? 0;
    const accuracyExtremes = currentM && acc > 0
      ? [
          { x: currentM.x - acc, y: currentM.y },
          { x: currentM.x + acc, y: currentM.y },
          { x: currentM.x, y: currentM.y - acc },
          { x: currentM.x, y: currentM.y + acc },
        ]
      : [];
    const m = GPS_FIT_HANDLE_MARGIN_PX;
    const fit = computeFit(
      [...markedM, ...trailM, ...(currentM ? [currentM] : []), ...accuracyExtremes],
      { x: m, y: m, width: canvasSize.width - 2 * m, height: canvasSize.height - 2 * m },
      GPS_FIT_MIN_SPAN_M
    );
    const toScreen = (p: MeterPoint) => applyFit(fit, p);
    const markedS = markedM.map(toScreen);
    const currentS = currentM ? toScreen(currentM) : null;
    const last = markedS[markedS.length - 1];

    return {
      polygon: buildPolyline(markedS, markedS.length >= 3),
      trail: buildPolyline(trailM.map(toScreen), false),
      toCurrent: last && currentS ? buildPolyline([last, currentS], false) : null,
      closingPreview: markedS.length >= 2 && currentS ? buildPolyline([currentS, markedS[0]], false) : null,
      vertices: markedS,
      current: currentS,
      accuracyRadius: fix?.accuracy != null ? fix.accuracy * fit.scale : 0,
      metersPerScreenUnit: 1 / fit.scale,
    };
  }, [origin, canvasSize, marked, trail, fix]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setCanvasSize({ width, height });
  };

  const markPoint = async () => {
    if (!canMark) return;
    setMarking(true);
    const average = await collectAverage(GPS_MARK_AVERAGE_MS);
    if (!mountedRef.current) return;
    setMarking(false);
    if (!average) {
      showToast("Señal insuficiente, intente de nuevo");
      Vibration.vibrate(50);
      return;
    }
    const previous = marked[marked.length - 1];
    if (previous && distanceMeters(previous, average) < GPS_MIN_DISTANCE_BETWEEN_POINTS_M) {
      showToast("Este punto está muy cerca del anterior");
      Vibration.vibrate(50);
      return;
    }
    setMarked((prev) => [...prev, average]);
    Vibration.vibrate(80);
  };

  const undoPoint = () => {
    setMarked((prev) => prev.slice(0, -1));
    if (marked.length === 1) setTrail([]);
  };

  const finish = () => {
    if (marked.length < 3) return;
    props.onFinish(marked.map((p) => toLocalMeters(p, marked[0])));
  };

  const cancel = () => {
    if (marked.length === 0) {
      props.onCancel();
      return;
    }
    Alert.alert("Cancelar trazado GPS", "Se perderán los puntos marcados.", [
      { text: "Seguir trazando", style: "cancel" },
      { text: "Cancelar trazado", style: "destructive", onPress: props.onCancel },
    ]);
  };

  const accuracyText = fix?.accuracy != null ? `±${Math.round(fix.accuracy)} m` : "sin lectura aún";

  const statusText = (() => {
    switch (status) {
      case "requesting": return "Solicitando permiso de ubicación…";
      case "denied": return "Sin permiso de ubicación. Se necesita para trazar el terreno con GPS.";
      case "disabled": return "La ubicación del teléfono está apagada. Actívela y toque Reintentar.";
      case "error": return "No se pudo iniciar el GPS.";
      case "searching": return `Buscando señal GPS… ${accuracyText}`;
      case "ready": return `Señal GPS buena ${accuracyText}`;
    }
  })();

  const instruction = (() => {
    if (status !== "searching" && status !== "ready") return null;
    if (marking) return "Quédese quieto: tomando la posición…";
    if (marked.length === 0) {
      return status === "ready"
        ? "Ubíquese en una esquina del terreno y toque Iniciar."
        : "Espere a que la señal mejore. Al aire libre y sin internet puede tardar un par de minutos.";
    }
    if (nearStart) return "Está cerca del punto de inicio: toque Terminar.";
    return "Camine por el borde y toque Marcar punto en cada esquina.";
  })();

  const gpsWorking = status === "searching" || status === "ready";

  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 60, backgroundColor: "#fffbf0" }}>
      {/* Franja negra bajo la barra de estado, como en el resto de módulos */}
      <View style={{ height: insets.top, backgroundColor: "black" }} />
      <View style={{ paddingTop: 8, paddingHorizontal: 12, paddingBottom: 8, backgroundColor: "white", boxShadow: "0px 2px 4px 0px rgba(0,0,0,0.2)" }}>
        <Text style={{ fontSize: 20, fontWeight: "bold", color: MD3Colors.neutral20 }}>Trazado con GPS</Text>
        <Text style={{ fontSize: 15, marginTop: 4, color: gpsWorking ? accuracyColor(fix?.accuracy ?? null) : "#c0392b", fontWeight: "600" }}>
          {statusText}
        </Text>
        {instruction && <Text style={{ fontSize: 15, marginTop: 4, color: MD3Colors.neutral30 }}>{instruction}</Text>}
        {marked.length > 0 && (
          <Text style={{ fontSize: 13, marginTop: 4, color: MD3Colors.neutral40 }}>
            Puntos marcados: {marked.length}
          </Text>
        )}
      </View>

      <View style={{ flex: 1 }} onLayout={handleLayout}>
        {canvasSize && drawing && (
          <Canvas style={{ width: canvasSize.width, height: canvasSize.height }}>
            {drawing.vertices.length >= 3 && texture && (
              <SkPath path={drawing.polygon} style="fill" opacity={0.85}>
                <ImageShader image={texture} tx="repeat" ty="repeat" rect={{ x: 0, y: 0, width: 450, height: 800 }} fit="scaleDown" />
              </SkPath>
            )}
            <SkPath path={drawing.trail} style="stroke" strokeWidth={2} color="rgba(90,90,90,0.35)" />
            {drawing.closingPreview && (
              <SkPath path={drawing.closingPreview} style="stroke" strokeWidth={2} color="rgba(210,81,81,0.4)">
                <DashPathEffect intervals={[6, 8]} />
              </SkPath>
            )}
            <SkPath path={drawing.polygon} style="stroke" strokeWidth={4} color="#d25151" />
            {drawing.toCurrent && (
              <SkPath path={drawing.toCurrent} style="stroke" strokeWidth={3} color="#d25151">
                <DashPathEffect intervals={[10, 8]} />
              </SkPath>
            )}
            {drawing.vertices.map((v, i) => (
              <Circle key={i} cx={v.x} cy={v.y} r={i === 0 ? 10 : 8} color={i === 0 ? "#2c8a14" : "orange"} style="stroke" strokeWidth={3} />
            ))}
            {drawing.current && (
              <>
                <Circle cx={drawing.current.x} cy={drawing.current.y} r={Math.max(drawing.accuracyRadius, 10)} color="rgba(29,191,224,0.18)" />
                <Circle cx={drawing.current.x} cy={drawing.current.y} r={8} color="white" />
                <Circle cx={drawing.current.x} cy={drawing.current.y} r={6} color="#1d8fe0" />
              </>
            )}
          </Canvas>
        )}
        {gpsWorking && !fix && (
          <Text style={{ position: "absolute", top: "45%", width: "100%", textAlign: "center", color: MD3Colors.neutral40, fontSize: 16, fontStyle: "italic" }}>
            Esperando la primera posición…
          </Text>
        )}
        {drawing && (
          <Text style={{ position: "absolute", right: 8, bottom: 6, color: MD3Colors.neutral40, fontSize: 12 }}>
            {`10 m ≈ ${Math.round(10 / drawing.metersPerScreenUnit)} px`}
          </Text>
        )}
      </View>

      <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: insets.bottom + 10, backgroundColor: "white", gap: 8, boxShadow: "0px -2px 4px 0px rgba(0,0,0,0.15)" }}>
        {status === "denied" && (
          <View style={{ flexDirection: "row", gap: 8, justifyContent: "center" }}>
            {!canAskAgain && <AppButton title="Abrir ajustes" onPress={() => Linking.openSettings()} />}
            <AppButton title="Reintentar" onPress={retry} />
          </View>
        )}
        {(status === "disabled" || status === "error") && (
          <View style={{ flexDirection: "row", justifyContent: "center" }}>
            <AppButton title="Reintentar" onPress={retry} />
          </View>
        )}
        {gpsWorking && (
          marked.length === 0 ? (
            <AppButton title={marking ? "Tomando posición…" : "Iniciar"} onPress={markPoint} disabled={!canMark || status !== "ready"} color="#2c8a14" />
          ) : (
            <>
              <AppButton title={marking ? "Tomando posición…" : "Marcar punto"} onPress={markPoint} disabled={!canMark} color="#2c8a14" />
              <View style={{ flexDirection: "row", gap: 8 }}>
                <AppButton title="Deshacer" onPress={undoPoint} disabled={marking} style={{ flex: 1, paddingHorizontal: 8 }} />
                <AppButton title="Terminar" onPress={finish} disabled={marking || marked.length < 3} style={{ flex: 1, paddingHorizontal: 8 }} />
              </View>
            </>
          )
        )}
        <AppButton title="Cancelar" onPress={cancel} color={MD3Colors.neutral50} />
      </View>
    </View>
  );
}
