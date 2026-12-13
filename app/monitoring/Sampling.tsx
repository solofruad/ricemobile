import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "@/utils/toast";
import { Dimensions, ScrollView, Text, TouchableOpacity, Vibration, View } from "react-native";
import { Icon, MD3Colors } from "react-native-paper";
import Animated, { useSharedValue, withSpring } from "react-native-reanimated";
import { Modal } from "react-native-reanimated-modal";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MonitorDrawingRecord } from "@/database/tables/MonitorDrawingsTable";
import { ObjectDetectionResult } from "@/src/ObjectDetection";
import { Point } from "@/types/types";
import CamScan from "../cameraScan/camscan";
import ScanCanvas from "../cameraScan/ScanCanvas";
import MonCanvas from "./MonCanvas";
import EditorActionButton from "./components/EditorActionButton";
import EditorPanel from "./components/EditorPanel";
import Path from "./path/Path";
import { toScreen } from "./drawingUtilities/coordinates";
import Vertex from "./path/Vertex";
import SamplingsTable from "@/database/tables/SamplingsTable";
import MonitoringsTable from "@/database/tables/MonitoringsTable";
import { buildSamplingsMatrix, SamplingData, summarizeDetections } from "./samplingUtils";
import { getDiseaseColorMap } from "./diseaseColors";
import MonitoringsPanel, { MonitoringDetailData } from "./MonitoringsPanel";
import MonitoringDetail from "./MonitoringDetail";
import AppButton from "@/components/ui/app-button";
import HowItWorksButton from "@/components/ui/how-it-works-button";
import { useModuleTour } from "@/hooks/useModuleTour";
import { TOUR_IDS } from "@/constants/tours/tourIds";
import { buildSamplingTourSteps, ReferenciasTourSampling } from "@/constants/tours/sampling";

const MAX_SAMPLES_PER_POINT = 5;

const PANEL_SPRING = { damping: 18, stiffness: 180, mass: 0.6 };

type VertexSharedValue = { x: number; y: number; id: string };
type PolygonSharedValue = Array<VertexSharedValue>;

type SamplingProps = {
  forcefullyGoToEditMode: () => void;
  drawingData: MonitorDrawingRecord | null;
  monitoringId?: number | null;
};

export default function Sampling(props: SamplingProps) {
  const insets = useSafeAreaInsets();
  const [showResetModal, setShowResetModal] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [showMonitoringsPanel, setShowMonitoringsPanel] = useState(false);
  const [selectedMonitoring, setSelectedMonitoring] = useState<MonitoringDetailData | null>(null);
  const [capturedSamples, setCapturedSamples] = useState<SamplingData[][]>([]); // matriz De detecciones
  const [selectedSample, setSelectedSample] = useState<SamplingData | null>(null);
  const [monitoringId, setMonitoringId] = useState<number | null>(props.monitoringId ?? null);
  const [vertexIndex, setVertexIndex] = useState<number>(-1); //indice punto de toma de muestras
  const [sampleIndex, setSampleIndex] = useState<number>(-1); //indice mmuestra en punto de toma de muestras

  const [totalSamplingPoints, setTotalSamplingPoints] = useState(0);
  const vertexIndexRef = useRef(-1);
  const samplesScrollRef = useRef<ScrollView>(null);
  const samplesPanelRef = useRef<View | null>(null);
  const processSamplesRef = useRef<View | null>(null);
  const resetHistoryRef = useRef<View | null>(null);
  const { startModuleTour } = useModuleTour();

  const handleStartTour = () => {
    const refs: ReferenciasTourSampling = {
      samplesPanelRef: vertexIndex !== -1 ? samplesPanelRef : undefined,
      resetHistoryRef,
      processRef: allPointsComplete ? processSamplesRef : undefined,
      samplesVisible: vertexIndex !== -1,
      windowSize: Dimensions.get("window"),
    };
    startModuleTour(TOUR_IDS.SAMPLING, () => buildSamplingTourSteps(refs));
  };
  const pendingSamplesAutoScrollRef = useRef(false);
  const lastVertexIndexRef = useRef(-1);
  const detailOpenedAfterProcessRef = useRef(false);

  const vertexToEdit = useSharedValue<Point | null>(null);
  const animSamplesBottom = useSharedValue(-160);
  const animHelpTextOpacity = useSharedValue(1);
  const animPolygonDisplace = useSharedValue(0);

  // Lo guardado está en unidades de referencia: se pasa a píxeles de esta pantalla.
  const polygon = useRef(new Path(toScreen(props.drawingData?.polygon || [])));
  const samplingPath = useRef(new Path(toScreen(props.drawingData?.samplingPath || []), false));

  const completenessPerSamplingPoint = useSharedValue<Array<number>>([]);

  const polygonSharedData = useSharedValue<PolygonSharedValue>([]);
  const samplingPathSharedData = useSharedValue<PolygonSharedValue>([]);

  useEffect(() => {
    const polygonList = polygon.current.generateLinkedList();
    const samplingList = samplingPath.current.generateLinkedList();
    polygonSharedData.set(polygonList);
    samplingPathSharedData.set(samplingList);
    setTotalSamplingPoints(samplingList.length);

    const idDrawing = props.drawingData?.id;
    if (idDrawing === undefined) return;

    const loadSamples = (idMonitoring: number) => {
      SamplingsTable.getByMonitoringId(idMonitoring)
        .then(records => {
          const matrix = buildSamplingsMatrix(records);
          setCapturedSamples(matrix);
          completenessPerSamplingPoint.set(matrix.map((samples) => (samples?.length || 0) / MAX_SAMPLES_PER_POINT));
        });
    };

    if (monitoringId !== null) {
      loadSamples(monitoringId);
      return;
    }

    MonitoringsTable.getActiveByDrawingId(idDrawing)
      .then(activeMonitoring => {
        if (activeMonitoring) {
          setMonitoringId(activeMonitoring.id);
          loadSamples(activeMonitoring.id);
        } else {
          MonitoringsTable.insert({ id_monitor_drawing: idDrawing })
            .then(newMonitoringId => {
              setMonitoringId(newMonitoringId);
              loadSamples(newMonitoringId);
            })
            .catch(error => console.error("Error al crear el monitoreo", error));
        }
      })
      .catch(error => console.error("Error al buscar el monitoreo activo", error));
  }, []);

  useEffect(() => {
    vertexIndexRef.current = vertexIndex;
  }, [vertexIndex]);

  useEffect(() => {
    const previousVertexIndex = lastVertexIndexRef.current;
    lastVertexIndexRef.current = vertexIndex;

    if (pendingSamplesAutoScrollRef.current) {
      pendingSamplesAutoScrollRef.current = false;
      requestAnimationFrame(() => samplesScrollRef.current?.scrollToEnd({ animated: true }));
      return;
    }

    if (vertexIndex !== previousVertexIndex) {
      requestAnimationFrame(() => samplesScrollRef.current?.scrollTo({ x: 0, animated: false }));
    }
  }, [vertexIndex, capturedSamples]);

  const handlePress = useCallback((open: boolean) => {
    animSamplesBottom.value = withSpring(open ? 0 : -160, PANEL_SPRING);
    animHelpTextOpacity.value = withSpring(open ? 0 : 1, PANEL_SPRING);
    animPolygonDisplace.value = withSpring(open ? 70 : 0, PANEL_SPRING);
  }, []);

  const handleTap = useCallback((point: Point) => {
    let vertex: Vertex | null;
    if ((vertex = samplingPath.current.getNearestVertexToGivenPoint(point))) {
      const actualVertexIndex = samplingPathSharedData.value.findIndex((v) => v.id === vertex!.id);
      setVertexIndex(actualVertexIndex);
      vertexIndexRef.current = actualVertexIndex;
      const pointSamples = capturedSamples[actualVertexIndex];
      const pointSamplesCount = pointSamples?.length || 0;
      if (pointSamplesCount > 0 && pointSamplesCount < MAX_SAMPLES_PER_POINT) {
        pendingSamplesAutoScrollRef.current = true;
      }

      vertexToEdit.set(vertex.getAsPoint());
      handlePress(true);
      Vibration.vibrate(50);
    } else {
      setVertexIndex(-1);
      vertexIndexRef.current = -1;
      vertexToEdit.set(null);
      handlePress(false);
    }
  }, [handlePress, capturedSamples]);

  const openTakePhoto = useCallback(() => {
    setShowCamera(true);
  }, []);

  const handleProcessSamples = useCallback(() => {
    if (monitoringId === null) return;
    MonitoringsTable.markProcessed(monitoringId)
      .then(async () => {
        showToast("Monitoreo procesado");
        try {
          const monitoring = await MonitoringsTable.getProcessedWithDrawingById(monitoringId);
          const records = await SamplingsTable.getByMonitoringId(monitoringId);
          if (monitoring) {
            detailOpenedAfterProcessRef.current = true;
            setSelectedMonitoring({ monitoring, samplings: buildSamplingsMatrix(records) });
          } else {
            props.forcefullyGoToEditMode();
          }
        } catch {
          props.forcefullyGoToEditMode();
        }
        // La subida al backend ocurre únicamente al arrancar la app
        // (sincronizarAlArranque): lo procesado queda pendiente localmente.
      })
      .catch(error => console.error("Error al procesar el monitoreo", error));
  }, [monitoringId, props]);

  const resetSamplingForNewMonitoring = useCallback(() => {
    const idDrawing = props.drawingData?.id;
    if (idDrawing !== undefined) {
      MonitoringsTable.getActiveByDrawingId(idDrawing)
        .then(activeMonitoring => {
          if (activeMonitoring) {
            setMonitoringId(activeMonitoring.id);
          } else {
            MonitoringsTable.insert({ id_monitor_drawing: idDrawing })
              .then(newMonitoringId => setMonitoringId(newMonitoringId))
              .catch(error => console.error("Error al crear el monitoreo", error));
          }
        })
        .catch(error => console.error("Error al buscar el monitoreo activo", error));
    }

    setCapturedSamples([]);
    completenessPerSamplingPoint.set(Array(totalSamplingPoints).fill(0));
    setSelectedSample(null);
    setShowCamera(false);
    setVertexIndex(-1);
    vertexIndexRef.current = -1;
    vertexToEdit.set(null);
    handlePress(false);
    pendingSamplesAutoScrollRef.current = false;
    lastVertexIndexRef.current = -1;
  }, [props.drawingData, totalSamplingPoints, completenessPerSamplingPoint, vertexToEdit, handlePress]);

  const handleCameraResult = useCallback((result: { photo_dir: string; detection: ObjectDetectionResult[] }) => {
    const activeVertexIndex = vertexIndexRef.current;

    if (activeVertexIndex < 0 || monitoringId === null) {
      setShowCamera(false);
      return;
    }

    const sample: SamplingData = {
      id_monitoring: monitoringId,
      index_sampling_point: activeVertexIndex,
      index_photo_in_sampling_point: capturedSamples[activeVertexIndex]?.length || 0,
      photo_dir: result.photo_dir,
      detection: result.detection,
    };

    SamplingsTable.insert(sample).catch((error) => console.error("Error al guardar la muestra", error));

    pendingSamplesAutoScrollRef.current = true;

    setCapturedSamples((prev) => {
      const newR = [...prev];

      if (newR[activeVertexIndex] === undefined) {
        newR[activeVertexIndex] = [];
      }

      newR[activeVertexIndex] = [...newR[activeVertexIndex], sample];

      completenessPerSamplingPoint.set(newR.map((samples) => (samples?.length || 0) / MAX_SAMPLES_PER_POINT));

      return newR;
    });

    setShowCamera(false);
  }, [monitoringId, capturedSamples]);

  const allPointsComplete =
    totalSamplingPoints > 0 &&
    capturedSamples.length >= totalSamplingPoints &&
    capturedSamples.every((samples) => (samples?.length || 0) >= MAX_SAMPLES_PER_POINT);

  const sampleDiseaseColorMap = useMemo(() => {
    const summary = summarizeDetections(capturedSamples);
    return getDiseaseColorMap(summary.diseases.map((d) => d.name));
  }, [capturedSamples]);

  return (
    <>
      <View style={{ position: "absolute", width: "100%", height: "100%", bottom: 0, backgroundColor: "#fffbf0" }} />

      <Animated.View style={{ position: "absolute", width: "100%", height: "100%", bottom: animPolygonDisplace }}>
        <View style={{ position: "relative", width: "100%", height: "100%" }}>
          <MonCanvas
            polygonSharedData={polygonSharedData}
            samplingPathSharedData={samplingPathSharedData}
            markerPos={vertexToEdit}
            completenessPerSamplingPoint={completenessPerSamplingPoint}
            onTap={handleTap}
            samplingMode={true}
          />
        </View>
      </Animated.View>

      {!allPointsComplete ? (
        <Animated.Text
          style={{
            position: "absolute",
            width: "100%",
            textAlign: "center",
            bottom: 16,
            color: MD3Colors.neutral30,
            fontSize: 16,
            fontStyle: "italic",
            opacity: animHelpTextOpacity,
          }}
        >
          SELECCIONE UN PUNTO DEL TRAZADO PARA TOMAR MUESTRAS
        </Animated.Text>
      ) : (
        <Animated.View
          ref={processSamplesRef}
          collapsable={false}
          style={{
            position: "absolute",
            width: "100%",
            bottom: 16,
            opacity: animHelpTextOpacity,
          }}
        >
          <View style={{width:"auto",marginHorizontal:"auto"}}>
            <AppButton title="PROCESAR MUESTRAS TOMADAS" onPress={handleProcessSamples} />
          </View>
        </Animated.View>
      )}

      <View ref={resetHistoryRef} collapsable={false} style={{ position: "absolute", left: 4, top: insets.top + 8 }}>
        <EditorPanel>
          <EditorActionButton icon="delete-outline" action={() => setShowResetModal(true)} />
          <EditorActionButton icon="history" action={() => setShowMonitoringsPanel(true)} />
        </EditorPanel>
      </View>

      <View style={{ position: "absolute", right: 4, top: insets.top + 8 }}>
        <HowItWorksButton onPress={handleStartTour} />
      </View>

      <Animated.View
        ref={samplesPanelRef}
        collapsable={false}
        style={{
          position: "absolute",
          bottom: animSamplesBottom,
          width: "100%",
          boxShadow: [
            {
              offsetX: 10,
              offsetY: 10,
              blurRadius: 5,
              spreadDistance: 8,
              color: "rgba(0,0,0,1)",
              inset: false,
            },
          ],
          paddingVertical: 10,
          paddingHorizontal: 10,
          backgroundColor: "#fffbf0",
        }}
      >
        <Text style={{ color: MD3Colors.neutral30, fontSize: 16, fontStyle: "italic", marginBottom: 8 }}>
          MUESTRAS TOMADAS EN EL PUNTO SELECCIONADO ({capturedSamples[vertexIndex]?.length || 0} de {MAX_SAMPLES_PER_POINT})
        </Text>

        <ScrollView
          ref={samplesScrollRef}
          style={{ width: "100%" }}
          contentContainerStyle={{ display: "flex", flexDirection: "row", gap: 10 }}
          horizontal
          showsHorizontalScrollIndicator={false}
        >
          {capturedSamples[vertexIndex]?.map((sample, index) => (
            <TouchableOpacity
              key={`${sample.photo_dir}-${index}`}
              onPress={() => setSelectedSample(sample)}
              style={{
                borderColor: "rgb(189, 109, 23)",
                borderWidth: 4,
                borderRadius: 10,
                width: 80,
                height: 80,
                alignItems: "center",
                justifyContent: "center",
                padding: 4,
              }}
            >
              <Text style={{ color: MD3Colors.neutral30, fontSize: 20, fontWeight: "bold" }}>
                {sample.detection?.length}
              </Text>
              <Text style={{ color: MD3Colors.neutral30, fontSize: 12, textAlign: "center" }}>
                detección{sample.detection?.length === 1 ? "" : "es"}
              </Text>
            </TouchableOpacity>
          ))}
          {(capturedSamples[vertexIndex]?.length < MAX_SAMPLES_PER_POINT || !capturedSamples[vertexIndex]) && (
            <TouchableOpacity
              style={{
                borderColor: "rgb(189, 109, 23)",
                borderWidth: 4,
                borderRadius: 10,
                width: 80,
                height: 80,
                alignItems: "center",
                justifyContent: "center",
              }}
              onPress={()=>{
                openTakePhoto()
                setSampleIndex(capturedSamples[vertexIndex]?.length)
              }}
            >
              <Icon source="plus-box-outline" size={50} color="rgb(26, 189, 23)" />
            </TouchableOpacity>
          )}
        </ScrollView>
      </Animated.View>

      <Modal visible={showResetModal} onBackdropPress={() => setShowResetModal(false)}>
        <View style={{ backgroundColor: "white", padding: 20, borderRadius: 10, margin: 20 }}>
          <Text style={{ fontSize: 22, fontWeight: "bold", marginHorizontal: "auto", marginBottom: 5 }}>
            Rediseñar Trazado
          </Text>
          <Text style={{ fontSize: 16, textAlign: "center", marginVertical: 10 }}>
            ¿Desea rediseñar el trazado del cultivo a monitorear?
          </Text>
          <Text style={{ fontSize: 15, textAlign: "center", marginVertical: 5, color: MD3Colors.neutral40 }}>
            Cambiar el diseño descartará el trazado actual y las muestras que se hayan tomado hasta ahora.
          </Text>
          <View style={{ display: "flex", flexDirection: "column", marginTop: 25, marginBottom: 10, marginHorizontal: "auto", gap: 10 }}>
            <AppButton
              title="Sí, realizar rediseño"
              onPress={() => {
                setShowResetModal(false);
                if (monitoringId != null) {
                  SamplingsTable.deleteByMonitoringId(monitoringId).catch((error) =>
                    console.error("Error al borrar las muestras", error)
                  );
                }
                props.forcefullyGoToEditMode();
              }}
            />
            <AppButton title="No, seguir monitoreando" onPress={() => setShowResetModal(false)} />
          </View>
        </View>
      </Modal>

      {selectedSample && (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 50, backgroundColor: "#fffeef", display: "flex", gap: 15 }}>
          <Text
            style={{
              color: MD3Colors.neutral30,
              marginHorizontal: "auto",
              fontSize: 24,
              marginTop: 15,
              zIndex: 10,
              backgroundColor: "#fffef4",
              paddingVertical: 5,
              paddingHorizontal: 8,
              borderRadius: 5,
            }}
          >
            Resultados de Reconocimiento
          </Text>
          <View style={{ flex: 2, display: "flex", alignItems: "center" }}>
            <ScanCanvas
              detection={selectedSample.detection}
              photoUri={selectedSample.photo_dir}
              useGestureHandler={true}
              diseaseColorMap={sampleDiseaseColorMap}
            />
          </View>
          <View style={{ display: "flex", flexDirection: "row", marginHorizontal: "auto", marginBottom: 15 }}>
            <AppButton title="Cerrar" onPress={() => setSelectedSample(null)} />
          </View>
        </View>
      )}

      {showCamera && (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 50 }}>
          <CamScan onResult={handleCameraResult} onClose={() => setShowCamera(false)} />
        </View>
      )}

      <MonitoringsPanel
        visible={showMonitoringsPanel}
        onClose={() => setShowMonitoringsPanel(false)}
        onSelectMonitoring={(data) => {
          setShowMonitoringsPanel(false);
          detailOpenedAfterProcessRef.current = false;
          setSelectedMonitoring(data);
        }}
      />

      {selectedMonitoring && (
        <MonitoringDetail
          data={selectedMonitoring}
          onClose={() => {
            setSelectedMonitoring(null);
            if (detailOpenedAfterProcessRef.current) {
              detailOpenedAfterProcessRef.current = false;
              resetSamplingForNewMonitoring();
            }
          }}
        />
      )}
    </>
  );
}