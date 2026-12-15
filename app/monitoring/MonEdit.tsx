import React, { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "@/utils/toast";
import { Alert, Dimensions, LayoutChangeEvent, Text, Vibration, View } from "react-native";
import { MD2Colors, MD3Colors } from "react-native-paper";
import { useSharedValue } from "react-native-reanimated";
import { Modal } from "react-native-reanimated-modal";

import { Point } from "@/types/types";
import MonCanvas, {VertexSharedValue, PolygonSharedValue} from "./MonCanvas"; // Importamos el componente visual
import EditorActionButton from "./components/EditorActionButton";
import EditorPanel from "./components/EditorPanel";
import History, { PATH_OP } from "./path/History";
import Path, { VERTEX_OPERATION } from "./path/Path";
import Vertex from "./path/Vertex";
import MonitorDrawingsTable, { MonitorDrawingRecord } from "@/database/tables/MonitorDrawingsTable";
import MonitoringsTable from "@/database/tables/MonitoringsTable";
import FarmFormTable from "@/database/tables/FarmFormTable";
import AppButton from "@/components/ui/app-button";
import HowItWorksButton from "@/components/ui/how-it-works-button";
import { useModuleTour } from "@/hooks/useModuleTour";
import { TOUR_IDS } from "@/constants/tours/tourIds";
import { buildMonEditTourSteps } from "@/constants/tours/monEdit";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { toReference, toScreen } from "./drawingUtilities/coordinates";
import GpsTracer from "./GpsTracer";
import { defaultSamplingPathInside, fitWithRotation, MeterPoint, polygonAreaSquareMeters, samplingPointsForHectares } from "./gps/geo";
import { GPS_FIT_HANDLE_MARGIN_PX, GPS_FIT_MIN_SPAN_M, GPS_FIT_ROTATION_TOLERANCE } from "@/constants/config";

export type MonitorDrawingData = {
  polygon: PolygonSharedValue;
  samplingPath: PolygonSharedValue;
}

const BOUNDS = {
  top:50,
  bottom:86,
  left:15,
  right:15
}

const polygonBasePoints = [
  { x: 50, y: 200 },
  { x: 350, y: 200 },
  { x: 350, y: 500 },
  { x: 50, y: 500 },
];

// Recorrido por defecto dentro del polígono base: zigzag con los puntos que
// correspondan a las hectáreas de la finca (sin hectáreas, la W de 5 puntos).
const samplingPathBasePoints = (hectares: number | null = null) =>
  defaultSamplingPathInside(polygonBasePoints, samplingPointsForHectares(hectares));

const formatHectares = (ha: number) =>
  ha.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

enum MONITOR_MODE {
  EDIT,
  DELETE,
  LOCK,
}

export enum EDIT_PATH {
  NONE,
  POLYGON,
  W_PATH,
}

type MonEditProps = {
  tryGoToSamplingMode: (monitoringId?: number) => void;
  drawingData: MonitorDrawingRecord | null;
}

export default function MonEdit(props: MonEditProps) {
  const insets = useSafeAreaInsets();
  const dims = useRef<{ x: number; y: number }>({x:0,y:0});
  const [showEditEndModal, setShowEditEndModal] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [showWVertexInfluenceJS, setShowWVertexInfluenceJS] = useState(false);
  const [modeJS, setModeJS] = useState<MONITOR_MODE>(MONITOR_MODE.EDIT);
  const [showGpsTracer, setShowGpsTracer] = useState(false);

  const resetUndoRef = useRef<View | null>(null);
  const helpRef = useRef<View | null>(null);
  const modesRef = useRef<View | null>(null);
  const { startModuleTour } = useModuleTour();

  const handleStartTour = () => {
    startModuleTour(TOUR_IDS.MON_EDIT, () =>
      buildMonEditTourSteps({
        resetUndoRef,
        helpRef,
        modesRef,
        windowSize: Dimensions.get('window'),
      }),
    );
  };

  const showWVertexInfluence = useSharedValue(false);
  const mode = useSharedValue<MONITOR_MODE>(MONITOR_MODE.EDIT);

  const vertexToEditId = useSharedValue<string | null>(null);
  const pathToEdit = useSharedValue<EDIT_PATH>(EDIT_PATH.NONE);
  
  // Lo guardado está en unidades de referencia: se pasa a píxeles de esta pantalla.
  const polygon = useRef(new Path(toScreen(props.drawingData?.polygon || polygonBasePoints)));
  const samplingPath = useRef(new Path(toScreen(props.drawingData?.samplingPath || samplingPathBasePoints()), false));
  const history = useRef(new History());
  // Hectáreas de la finca (para el número de puntos al dibujar a mano) y si ya se usó el trazado GPS.
  const farmHectaresRef = useRef<number | null>(null);
  const gpsTracedRef = useRef(false);

  const polygonSharedData = useSharedValue<PolygonSharedValue>([]);
  const samplingPathSharedData = useSharedValue<PolygonSharedValue>([]);

  const generateSharedValue = () => {
    polygonSharedData.set(polygon.current.generateLinkedList());
    samplingPathSharedData.set(samplingPath.current.generateLinkedList());
  };

  useEffect(() => {
    generateSharedValue();
    // Monitoreo nuevo dibujado a mano: el número de puntos sale de las hectáreas de la finca.
    FarmFormTable.getForm()
      .then((form) => {
        farmHectaresRef.current = form?.hectareas ?? null;
        const untouched = history.current.elements.length === 0 && !gpsTracedRef.current;
        if (props.drawingData || !untouched || farmHectaresRef.current == null) return;
        samplingPath.current = new Path(toScreen(samplingPathBasePoints(farmHectaresRef.current)), false);
        generateSharedValue();
      })
      .catch((err) => console.log("No se pudieron leer las hectáreas de la finca", err));
  }, []);

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    dims.current = { x:width, y:height };
  };

  // Posición de los botones flotantes (mismas coordenadas que el lienzo), para que
  // el encuadre del trazado GPS no deje vértices debajo de ellos.
  type PanelRect = { x: number; y: number; width: number; height: number };
  const panelRects = useRef<{ help?: PanelRect; resetUndo?: PanelRect; modes?: PanelRect }>({});
  const trackPanel = (key: "help" | "resetUndo" | "modes") => (event: LayoutChangeEvent) => {
    panelRects.current[key] = event.nativeEvent.layout;
  };

  const isPointInsideBounds = (point: Point)=>{
    return  point.x > BOUNDS.left && 
            point.x < dims.current.x -BOUNDS.right &&
            point.y > BOUNDS.top &&
            point.y < dims.current.y - BOUNDS.bottom
  }

  // Vértice más cercano al dedo entre el polígono y el recorrido (sin prioridad fija).
  const findNearestVertex = (point: Point): { vertex: Vertex; path: EDIT_PATH } | null => {
    const inPolygon = polygon.current.getNearestVertexWithDistance(point);
    const inSampling = samplingPath.current.getNearestVertexWithDistance(point);
    if (inPolygon && (!inSampling || inPolygon.distance <= inSampling.distance)) {
      return { vertex: inPolygon.vertex, path: EDIT_PATH.POLYGON };
    }
    if (inSampling) {
      return { vertex: inSampling.vertex, path: EDIT_PATH.W_PATH };
    }
    return null;
  };

  // MANEJADORES DE GESTOS (Pasados a MonCanvas)
  const handlePanStart = useCallback((point: Point) => {
    if (mode.value !== MONITOR_MODE.EDIT) return;
    const nearest = findNearestVertex(point);
    pathToEdit.value = nearest ? nearest.path : EDIT_PATH.NONE;
    vertexToEditId.value = nearest ? nearest.vertex.id : null;
  }, []);

  const handlePan = useCallback((point: Point) => {
    "worklet";
    const sharedData = pathToEdit.value === EDIT_PATH.POLYGON ? polygonSharedData : samplingPathSharedData;
    if (vertexToEditId.value) {
      const currentData = [...sharedData.value];
      const index = currentData.findIndex((v) => v.id === vertexToEditId.value);
      if (index !== -1) {
        currentData[index] = { ...currentData[index], x: point.x, y: point.y };
        sharedData.value = currentData;
      }
    }
  }, []);

  const handlePanEnd = useCallback((point: Point) => {
    if (vertexToEditId.value && pathToEdit.value !== EDIT_PATH.NONE) {
      let before: Point | undefined;
      const sharedData = pathToEdit.value === EDIT_PATH.POLYGON ? polygonSharedData : samplingPathSharedData;
      const dataJS = pathToEdit.value === EDIT_PATH.POLYGON ? polygon : samplingPath;

      if ((
          (pathToEdit.value === EDIT_PATH.POLYGON && Path.isOnePathInsideAnother(polygonSharedData.value, samplingPathSharedData.value)) ||
          (pathToEdit.value === EDIT_PATH.W_PATH && Path.isPointInsidePolygon(polygonSharedData.value, point))
        ) && isPointInsideBounds(point)
      ) {
        before = dataJS.current.vertices.get(vertexToEditId.value)?.getAsPoint() as Point;
        dataJS.current = new Path(
          sharedData.value.map((v) => ({ x: v.x, y: v.y, id: v.id })),
          pathToEdit.value === EDIT_PATH.POLYGON
        );
      } else {
        Vibration.vibrate(50);
      }

      if (before) {
        history.current.addElement({
          path: pathToEdit.value,
          operation: PATH_OP.MOVE,
          vertexId: vertexToEditId.value,
          before: before as Point,
          after: point,
        });
      }
      vertexToEditId.value = null;
      generateSharedValue();
    }
  }, []);

  const handleTap = useCallback((point: Point) => {
    if (mode.value === MONITOR_MODE.LOCK) return;

    if (mode.value === MONITOR_MODE.DELETE) {
      const nearest = findNearestVertex(point);
      if (nearest) {
        const { vertex, path: pathToChange } = nearest;
        const dataJS = pathToChange === EDIT_PATH.POLYGON ? polygon : samplingPath;
        const vertexPosition = vertex.getAsPoint();

        // Al quitar un vértice del polígono el recorrido debe seguir dentro.
        let canDelete = true;
        if (pathToChange === EDIT_PATH.POLYGON) {
          const remaining = polygonSharedData.value.filter((v) => v.id !== vertex.id);
          canDelete = Path.isOnePathInsideAnother(remaining, samplingPathSharedData.value);
        }

        const result = canDelete ? dataJS.current.deleteVertex(vertex) : null;
        if (result !== VERTEX_OPERATION.VERTEX_DELETED) {
          showToast("No se puede eliminar ese vértice");
          Vibration.vibrate(50);
        } else {
          history.current.addElement({
            path: pathToChange,
            operation: PATH_OP.DELETE,
            vertexId: vertex.id,
            prevId: dataJS.current.lastEdgesEdited[0],
            nextId: dataJS.current.lastEdgesEdited[1],
            before: vertexPosition,
          });
        }
      }
      generateSharedValue();
      return;
    }

    vertexToEditId.value = null;
    // Tocar cerca de un vértice existente es un intento de seleccionarlo, no de agregar.
    if (findNearestVertex(point)) return;

    const polygonDistance = polygon.current.getNearestEdgeDistance(point);
    const samplingDistance = Path.isPointInsidePolygon(polygonSharedData.value, point)
      ? samplingPath.current.getNearestEdgeDistance(point)
      : null;

    let pathToChange: EDIT_PATH;
    if (polygonDistance !== null && (samplingDistance === null || polygonDistance <= samplingDistance)) {
      pathToChange = EDIT_PATH.POLYGON;
    } else if (samplingDistance !== null) {
      pathToChange = EDIT_PATH.W_PATH;
    } else {
      return;
    }

    const dataJS = pathToChange === EDIT_PATH.POLYGON ? polygon : samplingPath;
    if (dataJS.current.addVertexInPoint(point) === VERTEX_OPERATION.VERTEX_ADDED) {
      history.current.addElement({
        path: pathToChange,
        operation: PATH_OP.INSERT,
        vertexId: dataJS.current.lastVertexAdded?.id as string,
        prevId: dataJS.current.lastEdgesEdited[0],
        nextId: dataJS.current.lastEdgesEdited[1],
        after: point,
      });
      generateSharedValue();
    }
  }, []);

  const changeMode = (mo: MONITOR_MODE) => {
    mode.value = mo;
    setModeJS(mo);
    if (mo === MONITOR_MODE.LOCK)
      setShowEditEndModal(true);
  };

  const toggleWVertexInfluence = () => {
    showToast(!showWVertexInfluence.value ? "Áreas de influencia activadas" : "Áreas de influencia desactivadas");
    setShowWVertexInfluenceJS(!showWVertexInfluence.value);
    showWVertexInfluence.value = !showWVertexInfluence.value;
  };

  const colorBasedInMonitorMode = (desiredMode: MONITOR_MODE) => {
    return modeJS === desiredMode ? MD2Colors.green600 : MD3Colors.neutral40;
  };

  /**
   * Recibe el polígono recorrido (en metros), lo gira y escala para que ocupe la
   * mayor parte del espacio libre y genera una W dentro. El espacio libre es la
   * franja de la zona editable (BOUNDS) que queda entre el botón de ayuda y los
   * paneles de abajo, medidos en pantalla.
   */
  const handleGpsFinish = (polygonMeters: MeterPoint[]) => {
    const m = GPS_FIT_HANDLE_MARGIN_PX;
    const { help, resetUndo, modes } = panelRects.current;
    const top = Math.max(BOUNDS.top, help ? help.y + help.height : 0) + m;
    const bottom = Math.min(dims.current.y - BOUNDS.bottom, resetUndo?.y ?? Infinity, modes?.y ?? Infinity) - m;
    const area = {
      x: BOUNDS.left + m,
      y: top,
      width: dims.current.x - BOUNDS.left - BOUNDS.right - 2 * m,
      height: bottom - top,
    };
    const { points: polygonPoints } = fitWithRotation(polygonMeters, area, GPS_FIT_MIN_SPAN_M, GPS_FIT_ROTATION_TOLERANCE);

    // Área real del terreno: el trazado GPS está en metros.
    const hectares = polygonAreaSquareMeters(polygonMeters) / 10000;
    const pointsCount = samplingPointsForHectares(hectares);

    gpsTracedRef.current = true;
    history.current = new History();
    polygon.current = new Path(polygonPoints);
    samplingPath.current = new Path(defaultSamplingPathInside(polygonPoints, pointsCount), false);
    generateSharedValue();
    changeMode(MONITOR_MODE.EDIT);
    setShowGpsTracer(false);
    offerFarmHectares(hectares, pointsCount);
  };

  // Propone guardar el área medida como extensión de la finca; sólo se guarda si el usuario acepta.
  const offerFarmHectares = (hectares: number, pointsCount: number) => {
    const rounded = Math.round(hectares * 100) / 100;
    const current = farmHectaresRef.current;
    const message =
      `El terreno mide ≈ ${formatHectares(rounded)} ha (aproximado, depende de la precisión del GPS).\n` +
      `Se pusieron ${pointsCount} puntos de muestreo; puede ajustarlos.` +
      (current != null ? `\n\nLa finca tiene registradas ${formatHectares(current)} ha.` : "");
    Alert.alert("Trazado GPS listo", message, [
      { text: "Ahora no", style: "cancel" },
      {
        text: "Guardar en la finca",
        onPress: () => {
          FarmFormTable.setHectareas(rounded)
            .then(() => {
              farmHectaresRef.current = rounded;
              showToast(`Extensión de la finca: ${formatHectares(rounded)} ha`);
            })
            .catch((err) => {
              console.log("No se pudieron guardar las hectáreas de la finca", err);
              showToast("No se pudo guardar la extensión de la finca");
            });
        },
      },
    ]);
  };

  const undoAction = ()=>{
    const res = history.current.undo(
      new Map([
        [EDIT_PATH.POLYGON, polygon.current],
        [EDIT_PATH.W_PATH, samplingPath.current],
      ])
    );

    if (res) {
      const [pathEdited, path] = res;
      pathEdited === EDIT_PATH.POLYGON ? (polygon.current = path) : (samplingPath.current = path);
      generateSharedValue();
    }
  }

  return (
    <>
      <View onLayout={handleLayout} style={{ position: "absolute", width: "100%", height: "100%", bottom:0, backgroundColor:"#fffbf0" }}/>

      {/* RENDERIZADO DEL CANVAS SEPARADO */}
      <MonCanvas
        polygonSharedData={polygonSharedData}
        samplingPathSharedData={samplingPathSharedData}
        showWVertexInfluence={showWVertexInfluence}
        onPanStart={handlePanStart}
        onPan={handlePan}
        onPanEnd={handlePanEnd}
        onTap={handleTap}
      />

      <Text style={{ position:"absolute", width:"100%", textAlign:"right", bottom:60, right:4,  color: MD3Colors.neutral30, fontSize: 16, fontStyle: "italic" }}>
        {MONITOR_MODE.EDIT === modeJS ? "MOVER o AGREGAR PUNTO" : ""}
        {MONITOR_MODE.DELETE === modeJS ? "ELIMINAR PUNTO" : ""}
        {MONITOR_MODE.LOCK === modeJS ? "EDICIÓN BLOQUEADA" : ""}
      </Text>

      {/* BOTÓN AYUDA: Lanza el tour interactivo del módulo */}
      <View style={{ position: "absolute", right: 4, top: insets.top + 8 }} ref={helpRef} collapsable={false} onLayout={trackPanel("help")}>
        <HowItWorksButton onPress={handleStartTour} />
      </View>

      {/* BOTÓN DESHACER (UNDO) */}
      <View ref={resetUndoRef} collapsable={false} onLayout={trackPanel("resetUndo")} style={{ position: "absolute", left: 4, bottom: 6 }}>
        <EditorPanel>
          <EditorActionButton icon="restart" action={() => setShowResetModal(true)} />
          <EditorActionButton icon="undo" action={undoAction} />
        </EditorPanel>
      </View>

      {/* PANEL DE ACCIONES Y MODOS */}
      <View ref={modesRef} collapsable={false} onLayout={trackPanel("modes")} style={{ position: "absolute", right: 4, bottom: 6 }}>
        <EditorPanel flexDirection="row">
          <EditorActionButton icon="crosshairs-gps" action={() => setShowGpsTracer(true)} />
          <EditorActionButton iconColor={colorBasedInMonitorMode(MONITOR_MODE.EDIT)} icon="pencil" action={() => changeMode(MONITOR_MODE.EDIT)} />
          <EditorActionButton iconColor={showWVertexInfluenceJS ? MD2Colors.green600 : MD3Colors.neutral40} icon="texture-box" action={toggleWVertexInfluence} />
          <EditorActionButton iconColor={colorBasedInMonitorMode(MONITOR_MODE.DELETE)} icon="trash-can-outline" action={() => changeMode(MONITOR_MODE.DELETE)} />
          <EditorActionButton iconColor={colorBasedInMonitorMode(MONITOR_MODE.LOCK)} icon="check-outline" action={() => changeMode(MONITOR_MODE.LOCK)} />
        </EditorPanel>
      </View>

      {/* MODAL DE REINICIO */}
      <Modal visible={showResetModal} onBackdropPress={()=>setShowResetModal(false)}>
        <View style={{ backgroundColor: "white", padding: 20, borderRadius: 10, margin: 20 }}>
          <Text style={{ fontSize: 22, fontWeight: "bold", marginHorizontal: "auto" }}>Reiniciar Trazado</Text>
          <Text style={{ fontSize: 16, textAlign: "center", marginVertical: 30 }}>¿Está seguro de que desea reiniciar el polígono?</Text>
          <View style={{ display: "flex", flexDirection: "row", marginTop: 10, marginHorizontal: "auto", gap: 10 }}>
            <AppButton
              title="Aceptar"
              onPress={() => {
                history.current = new History();
                polygon.current = new Path(toScreen(polygonBasePoints));
                samplingPath.current = new Path(toScreen(samplingPathBasePoints(farmHectaresRef.current)), false);
                generateSharedValue();
                setShowResetModal(false);
              }}
            />
            <AppButton title="Cancelar" onPress={() => setShowResetModal(false)} />
          </View>
        </View>
      </Modal>

      {/*MODAL DE FIN DE EDICION E INICIO DEL MONITOREO*/}
      <Modal visible={showEditEndModal} onBackdropPress={()=>setShowEditEndModal(false)}>
        <View style={{ backgroundColor: "white", padding: 20, borderRadius: 10, margin: 20 }}>
          <Text style={{ fontSize: 22, fontWeight: "bold", marginHorizontal: "auto", marginBottom: 5 }}>Iniciar Monitoreo</Text>
          <Text style={{ fontSize: 16, textAlign: "center", marginVertical: 10 }}>
            ¿Desea iniciar el monitoreo con el trazado actual?
          </Text>
          <Text style={{ fontSize: 15, textAlign: "center", marginVertical: 5, color: MD3Colors.neutral40 }}>
            El trazado no podrá ser editado una vez iniciado el monitoreo, pero podrá ser visualizado y utilizado para el seguimiento.
          </Text>
          <View style={{ display: "flex", flexDirection: "column", marginTop: 25,  marginBottom:10, marginHorizontal: "auto", gap: 10 }}>
            <AppButton
              title="Sí, iniciar monitoreo"
              onPress={() => {
                setShowEditEndModal(false);
                MonitorDrawingsTable.insert({
                  // Se guarda en unidades de referencia, independiente de esta pantalla.
                  polygon: toReference(polygon.current.generateLinkedList()),
                  samplingPath: toReference(samplingPath.current.generateLinkedList()),
                  })
                  .then(newDrawingId => MonitoringsTable.insert({ id_monitor_drawing: newDrawingId }))
                  .then(newMonitoringId => props.tryGoToSamplingMode(newMonitoringId))
                  .catch(error => console.error("Error al iniciar el monitoreo", error));
              }}
            />
            <AppButton title="No, seguir editando" onPress={() => setShowEditEndModal(false)} />
          </View>
        </View>
      </Modal>

      {/* TRAZADO CON GPS: el permiso se pide recién al abrir esta pantalla */}
      {showGpsTracer && (
        <GpsTracer onFinish={handleGpsFinish} onCancel={() => setShowGpsTracer(false)} />
      )}
    </>
  );
}