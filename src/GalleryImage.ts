import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File, Paths } from "expo-file-system";

// Lado mayor máximo de la imagen que se envía al detector (similar a una foto de la cámara).
const MAX_SIDE = 4096;

// Solo en desarrollo: si existe este archivo en la carpeta de documentos de la app, el
// botón de galería lo usa (y lo borra) en lugar de abrir el selector del sistema.
// Permite automatizar pruebas por adb, que no puede tocar archivos en el selector de Android:
//   adb push foto.jpg /data/local/tmp/foto.jpg
//   adb shell run-as com.anonymous.myapp cp /data/local/tmp/foto.jpg files/dev-gallery-next.jpg
const DEV_NEXT_IMAGE = "dev-gallery-next.jpg";

function takeDevGalleryImage(): string | null {
  if (!__DEV__) return null;
  const marker = new File(Paths.document, DEV_NEXT_IMAGE);
  if (!marker.exists) return null;
  const copy = new File(Paths.cache, `dev-gallery-${Date.now()}.jpg`);
  marker.copy(copy);
  marker.delete();
  return copy.uri;
}

async function pickFromLibrary(): Promise<string | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: false,
    allowsMultipleSelection: false,
    quality: 1,
  });
  if (picked.canceled || !picked.assets?.length) return null;
  return picked.assets[0].uri;
}

/**
 * Abre la galería del dispositivo y devuelve una copia JPEG lista para el detector,
 * o null si el usuario cancela.
 *
 * Normalización (para que quede igual que una foto tomada con la cámara):
 * - Se aplica la orientación EXIF a los píxeles: el detector nativo ignora EXIF.
 * - Se rota -90°: ScanCanvas siempre gira +90° la imagen cruda (los JPEG de la cámara
 *   salen apaisados, como el sensor), así la foto se ve derecha sea vertical u horizontal.
 * - Se guarda como JPEG nuevo en la caché (en iOS la galería suele ser HEIC y el backend
 *   espera image/jpeg). Nunca se toca el archivo original del usuario.
 */
export async function pickImageForDetection(): Promise<string | null> {
  const sourceUri = takeDevGalleryImage() ?? (await pickFromLibrary());
  if (!sourceUri) return null;

  let image = await ImageManipulator.manipulate(sourceUri).rotate(-90).renderAsync();

  const longest = Math.max(image.width, image.height);
  if (longest > MAX_SIDE) {
    const factor = MAX_SIDE / longest;
    image = await ImageManipulator.manipulate(image)
      .resize({ width: Math.round(image.width * factor), height: Math.round(image.height * factor) })
      .renderAsync();
  }

  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
  return saved.uri;
}
