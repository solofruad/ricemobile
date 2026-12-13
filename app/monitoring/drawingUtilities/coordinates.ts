import { Dimensions } from "react-native";

/**
 * El trazado se guarda (y se envía al backend) en "unidades de referencia":
 * píxeles lógicos del teléfono de referencia (adb shell wm size: 720x1560,
 * density 280). En pantalla se escala según el ancho del dispositivo, así el
 * mismo trazado se ve igual en cualquier teléfono. Los trazados guardados antes
 * de este cambio se hicieron en ese teléfono, por eso siguen siendo válidos.
 */
export const REFERENCE_SCREEN_WIDTH = 720 / 1.75;

type Coords = { x: number; y: number };

const screenFactor = () => Dimensions.get("screen").width / REFERENCE_SCREEN_WIDTH;

/** Unidades de referencia → píxeles de esta pantalla (conserva el resto de campos, p. ej. id). */
export const toScreen = <T extends Coords>(points: T[]): T[] => {
  const factor = screenFactor();
  return points.map((p) => ({ ...p, x: p.x * factor, y: p.y * factor }));
};

/** Píxeles de esta pantalla → unidades de referencia (conserva el resto de campos, p. ej. id). */
export const toReference = <T extends Coords>(points: T[]): T[] => {
  const factor = screenFactor();
  return points.map((p) => ({ ...p, x: p.x / factor, y: p.y / factor }));
};
