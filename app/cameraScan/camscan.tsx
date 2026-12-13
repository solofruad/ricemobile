import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, Dimensions, Platform, Pressable, GestureResponderEvent } from 'react-native';
import { Camera, CameraController, useCameraDevice, useCameraPermission, usePhotoOutput } from 'react-native-vision-camera';

import { writeAsync } from '@lodev09/react-native-exify';

import { ObjectDetection, ObjectDetectionResult } from '@/src/ObjectDetection';
import { pickImageForDetection } from '@/src/GalleryImage';
import { showToast } from '@/utils/toast';
import { CameraFocusInfo } from '@/src/CameraFocusInfo';
import { Button, Icon, IconButton, MD3Colors } from "react-native-paper";
import { SafeAreaProvider,  useSafeAreaInsets } from 'react-native-safe-area-context';
import CameraPermisionUI from './camUtilities/CameraPermisionUI';
import ScanControledCanvas from './ScanControledCanvas';
import TopToolbar from './camUtilities/TopToolbar';
import { FocusAfState } from './camUtilities/FocusSlider';
import { filterDetectionsByConfidence } from '@/app/monitoring/samplingUtils';
import HowItWorksButton from '@/components/ui/how-it-works-button';
import { useModuleTour } from '@/hooks/useModuleTour';
import { TOUR_IDS } from '@/constants/tours/tourIds';
import { buildDeteccionTourSteps } from '@/constants/tours/deteccion';

const MIN_FOCUS_DISTANCE = 15;
const FOCUS_MARKER_SIZE = 64;

type CamScanProps = {
  onResult?: (result: { photo_dir: string; detection: ObjectDetectionResult[] }) => void;
  onClose?: () => void;
  showTourButton?: boolean;
}

export default function CamScan({ onResult, onClose, showTourButton = true }: CamScanProps) {
  const insets = useSafeAreaInsets();
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [timesPermissionRejected, setTimesPermissionRejected] = useState(0);
  const [detection, setDetection] = useState<ObjectDetectionResult[] | null>(null);
  const [minFocusDistance, setMinFocusDistance] = useState(MIN_FOCUS_DISTANCE);
  const [showFocusControl, setShowFocusControl] = useState(false);
  const [photoUri, setPhotoUri] = useState('');
  const [isDetecting, setIsDetecting] = useState(false);
  const [isTakingPhoto, setIsTakingPhoto] = useState(false);
  // Cámara apagada mientras se usa la galería: el selector manda la app a segundo plano y,
  // si la cámara se reabre al volver justo cuando llega el resultado, vision-camera da un error fatal.
  const [isUsingGallery, setIsUsingGallery] = useState(false);
  // Anchos naturales de "Galería" y "Enfocar": ambos toman el del más largo.
  const [galleryButtonWidth, setGalleryButtonWidth] = useState(0);
  const [focusButtonWidth, setFocusButtonWidth] = useState(0);
  const sideButtonsMinWidth = Math.max(galleryButtonWidth, focusButtonWidth) || undefined;

  const { hasPermission, requestPermission: askPermission } = useCameraPermission();
  
  const device = useCameraDevice('back');
  // JPEG explicito: en iOS 'native' es HEIC y el backend recibe image/jpeg.
  const photoOutput = usePhotoOutput({ containerFormat: 'jpeg' })
  //@ts-ignore
  const camera = useRef<CameraRef>(null);
  const shutterRef = useRef<View>(null);
  const focusButtonRef = useRef<View>(null);
  const galleryRef = useRef<View>(null);
  // Último foco manual enviado a la cámara (ya convertido por plataforma). Al pausarse la
  // cámara para mostrar el resultado, la sesión se cierra y el foco se pierde: se reaplica en onStarted.
  const lastFocusRef = useRef<number | null>(null);
  const { startModuleTour } = useModuleTour();

  const applyFocus = (value: number) => {
    lastFocusRef.current = value;
    (camera.current?.controller as CameraController | undefined)?.setFocusLocked?.(value)
      .catch((e: any) => console.log("Focus lock error:", e));
  };

  // Modo "tocar para enfocar y bloquear": tocar la vista previa autoenfoca en ese punto;
  // el candado del panel bloquea la distancia que encontro el autoenfoque.
  const [afState, setAfState] = useState<FocusAfState>('manual');
  const [sliderValue, setSliderValue] = useState<number | undefined>(undefined);
  const [focusMarker, setFocusMarker] = useState<{ x: number; y: number; id: number } | null>(null);

  useEffect(() => {
    if (!focusMarker) return;
    const t = setTimeout(() => setFocusMarker(null), 900);
    return () => clearTimeout(t);
  }, [focusMarker]);

  // lensPosition -> valor del slider (dioptrias). Android (parche): ya son dioptrias.
  // iOS: inversa de la conversion de setFocusDepth (0 cerca .. 1 lejos).
  const lensToSlider = (lp: number) =>
    Platform.OS === 'ios' ? (1 - lp) * minFocusDistance : lp;

  const onPreviewTap = (e: GestureResponderEvent) => {
    const { locationX: x, locationY: y } = e.nativeEvent;
    setFocusMarker({ x, y, id: Date.now() });
    lastFocusRef.current = null;
    setAfState('auto');
    camera.current?.focusTo({ x, y }, { modes: ['AF'], autoResetAfter: null })
      .catch((err: any) => console.log("Tap focus error:", err));
  };

  const onLockPress = async () => {
    const controller = camera.current?.controller as CameraController | undefined;
    if (!controller) return;
    try {
      if (afState === 'auto') {
        await controller.lockCurrentFocus();
        const lp = controller.lensPosition;
        lastFocusRef.current = lp;
        const v = lensToSlider(lp);
        // Si el AF enfocó más cerca que el máximo del slider, se amplía el rango para que
        // el slider muestre la distancia real en vez de quedarse en el borde.
        if (v > minFocusDistance) setMinFocusDistance(v);
        setSliderValue(v);
        setAfState('locked');
      } else if (afState === 'locked') {
        await controller.resetFocus();
        lastFocusRef.current = null;
        setAfState('auto');
      }
    } catch (err) {
      console.log("Focus lock error:", err);
      showToast("No se pudo bloquear el enfoque");
    }
  };

  const handleStartTour = () => {
    startModuleTour(TOUR_IDS.DETECCION, () =>
      buildDeteccionTourSteps({
        shutterRef,
        galleryRef,
        focusRef: focusButtonRef,
        windowSize: Dimensions.get('window'),
      }),
    );
  };

  const handleRequestPermission = async (attempts = 1) => {
    try {
      const isGranted = await askPermission();
      if (isGranted) {
        setPermissionGranted(true);
        setTimesPermissionRejected(0);
      } else {
        setTimesPermissionRejected(prev => prev + 1);
        if (attempts < 2) handleRequestPermission(attempts + 1);
      }
    } catch (e) {
      console.warn("No se pudo solicitar el permiso de cámara:", e);
    }
  };

  useEffect(() => {
    if (!hasPermission) {
      handleRequestPermission();
    }
    CameraFocusInfo.getMinFocusDistance().then((diopters: number | null) => {
      if (typeof diopters === "number" && diopters > 0) {
        //Por 1.3 para intentar forzar un poco más el enfoque, ya que la cámara puede estar descalibrada.
        setMinFocusDistance(diopters*1.3);
      }
    });
  }, []);

  const detectAndSetPhotoRoute = (uri: string) => {
    ObjectDetection.detectObjects(uri)
      //@ts-ignore
      .then((res: Array<{ label: string, confidence: number }>) => {
        const filtered = filterDetectionsByConfidence(res as any);
        console.log(filtered);
        setDetection(filtered);
        setPhotoUri(uri);
        setIsDetecting(false);
        setIsUsingGallery(false);
      })
      .catch((e: unknown) => {
        console.error("Error al detectar:", e);
        setIsDetecting(false);
        setIsUsingGallery(false);
        showToast("No se pudo analizar la imagen");
      });
  }

  const pickFromGallery = async () => {
    if (isTakingPhoto || isDetecting || isUsingGallery) return;
    setIsUsingGallery(true);
    try {
      const uri = await pickImageForDetection();
      if (!uri) {
        setIsUsingGallery(false);
        return;
      }
      setIsDetecting(true);
      detectAndSetPhotoRoute(uri);
    } catch (e) {
      console.error("Error al cargar la imagen de la galería:", e);
      setIsDetecting(false);
      setIsUsingGallery(false);
      showToast("No se pudo cargar la imagen");
    }
  };

  const takePicture = async () => {
    if (!camera.current) return;
    if(showFocusControl) {
      (camera.current.controller as CameraController).setZoom(1);
    }

    window.setTimeout(async () => {
      try {
        setIsTakingPhoto(true);
        const photo = await photoOutput.capturePhotoToFile({
          enableShutterSound: false,
          enableRedEyeReduction: false,
        }, {
          onDidCapturePhoto: () => {}
        });
        if(showFocusControl) {
          (camera.current.controller as CameraController).setZoom(1);
        }
        const uri = `file://${photo.filePath}`;
        setIsTakingPhoto(false);
        setIsDetecting(true);
        await writeAsync(uri, { Orientation: 1 });
        detectAndSetPhotoRoute(uri);
      } catch (e) {
        console.error("Error al capturar:", e);
        setIsTakingPhoto(false);
      }

    },showFocusControl ? 1000 : 0);
  };

  const handleResult = (result: { photo_dir: string; detection: ObjectDetectionResult[] }) => {
    setDetection(null);
    setPhotoUri('');
    onResult?.(result);
    onClose?.();
  };

  const handleCancel = () => {
    setDetection(null);
    setPhotoUri('');
    onClose?.();
  };

  if (!hasPermission && timesPermissionRejected >= 1) {
    return <CameraPermisionUI 
              permissionGranted={permissionGranted} 
              timesPermissionRejected={timesPermissionRejected} 
              //@ts-ignore
              requestPermission={handleRequestPermission}/>
  }
  
  if (!device) return (
    <View style={styles.center}>
      <Text style={{ color: "white" }}>Buscando dispositivo de cámara...</Text>
    </View>
  );

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, position: "relative", backgroundColor: "#091520" }}>
          {showTourButton && (
            <View style={{ position: "absolute", top: insets.top + 8, right: 4, zIndex: 10 }}>
              <HowItWorksButton onPress={handleStartTour} />
            </View>
          )}
          <View style={[styles.stageLayer, { }]}>
                <Camera
                  ref={camera}
                  style={styles.camera}
                  device={device}
                  isActive={!(detection && photoUri) && hasPermission && !isUsingGallery}
                  resizeMode='contain'
                  outputs={[photoOutput]}
                  orientationSource='interface'
                  onStarted={() => {
                    if (lastFocusRef.current !== null) applyFocus(lastFocusRef.current);
                  }}
                />

                {showFocusControl && (
                  <Pressable style={styles.camera} onPress={onPreviewTap}
                    accessibilityLabel="Tocar para enfocar">
                    {focusMarker && (
                      <View key={focusMarker.id} pointerEvents="none" style={[styles.focusMarker, {
                        left: focusMarker.x - FOCUS_MARKER_SIZE / 2,
                        top: focusMarker.y - FOCUS_MARKER_SIZE / 2,
                      }]} />
                    )}
                  </Pressable>
                )}

            <View style={styles.buttonContainer}>
              <View ref={shutterRef} collapsable={false} style={styles.shutterRefWrapper}>
                <IconButton
                  icon="camera"
                  onPress={takePicture}
                  mode='contained'
                  iconColor="rgb(87, 87, 87)"
                  containerColor="rgb(255, 255, 255)"
                  size={35}
                  style={{ width: 75, // Custom outer button width
                          height: 75, // Custom outer button height
                          borderRadius: 45,
                          alignItems: 'center',
                          borderWidth: 3, // Border thickness
                          borderColor: '#6a6a6a90', // Border color
                  }}/>
              </View>
            </View>

            {/* Mismo estilo y posición (en espejo) que el botón "Enfocar" de TopToolbar */}
            <View ref={galleryRef} collapsable={false} style={styles.galleryButtonWrapper}
              onLayout={e => setGalleryButtonWidth(e.nativeEvent.layout.width)}>
              <Button
                icon={() => <Icon source="image-multiple" size={28} color="rgb(87, 87, 87)" />}
                mode="contained"
                labelStyle={{ fontSize: 16 }}
                textColor="rgb(87, 87, 87)"
                buttonColor="rgb(255, 255, 255)"
                onPress={pickFromGallery}
                disabled={isTakingPhoto || isDetecting || isUsingGallery}
                accessibilityLabel="Cargar foto desde la galería"
                style={[styles.galleryButton, { minWidth: sideButtonsMinWidth }]}>
                Galería
              </Button>
            </View>

            <TopToolbar
              focusButtonRef={focusButtonRef}
              buttonMinWidth={sideButtonsMinWidth}
              onButtonLayout={setFocusButtonWidth}
              onShow={() => { 
                setShowFocusControl(true);
                (camera.current?.controller as CameraController).setZoom(2); 
              }}
              onHide={() => { 
                setShowFocusControl(false);
                (camera.current?.controller as CameraController).setZoom(1);
              }}
              minFocusDistance={minFocusDistance}
              setFocusDepth={(n) => {
                // Android (parche): dioptrias. iOS: lensPosition 0 (cerca) .. 1 (lejos).
                const value = Platform.OS === 'ios'
                  ? Math.min(Math.max(1 - n / minFocusDistance, 0), 1)
                  : n;
                setAfState('manual');
                applyFocus(value);
              }}
              focusValue={sliderValue}
              afState={afState}
              onLockPress={onLockPress}
            />
          </View>

        {(isDetecting || isTakingPhoto) && (
          <View style={[styles.stageLayer, {
            top: insets.top,
            backgroundColor: isTakingPhoto ? "rgba(255, 255, 255, 0.65)" : "#fffeef", 
            zIndex: 20 
          }]}>
            <Text style={styles.overlayText}>
              {isTakingPhoto ? "Tomando Fotografía..." : "Analizando Fotografía..."}
            </Text>
          </View>
        )}

        {detection && photoUri && (
          <View style={[styles.stageLayer, { top: insets.top,backgroundColor: "#fffeef", zIndex: 20 }]}>
            <ScanControledCanvas 
              detection={detection} 
              photoUri={photoUri} 
              deleteData={() => { setDetection(null); setPhotoUri(''); }}
              onSaveResult={onResult ? handleResult : undefined}
              onCancel={handleCancel}/> 
          </View>
        )}

      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'black' },
  stageLayer: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center' },
  camera: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  buttonContainer: { position: "absolute", bottom: 10, width: "100%", flexDirection: "row", alignItems: "center" },
  shutterRefWrapper: { flex: 1, alignItems: "center", justifyContent: "center" },
  galleryButtonWrapper: { position: "absolute", left: 16, bottom: 30 },
  galleryButton: { borderRadius: 45, alignItems: "center", borderWidth: 3, borderColor: "#6a6a6a90" },
  focusMarker: {
    position: 'absolute', width: FOCUS_MARKER_SIZE, height: FOCUS_MARKER_SIZE,
    borderRadius: FOCUS_MARKER_SIZE / 2, borderWidth: 2, borderColor: '#ffd54f',
  },
  overlayText: { color: MD3Colors.neutral30, fontSize: 24, fontWeight: 'bold' }
});