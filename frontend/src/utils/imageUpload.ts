const MAX_INPUT_FILE_BYTES = 12 * 1024 * 1024; // 12 MB raw photo before client resize
const MAX_DIMENSION_PX = 640;
const OUTPUT_QUALITY = 0.84;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer la imagen seleccionada.'));
      }
    };
    reader.onerror = () => {
      reject(new Error('No se pudo leer el archivo de imagen.'));
    };
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('El archivo no es una imagen válida o está dañado.'));
    img.src = src;
  });
}

/**
 * Validates, resizes (max 640px edge), and compresses a local product image file
 * into a lightweight WebP/JPEG data URL ready for local backend storage.
 */
export async function prepareProductImageDataUrl(file: File): Promise<string> {
  if (!ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    throw new Error(
      'Formato no compatible. Seleccione una foto JPG, PNG o WebP.'
    );
  }

  if (file.size === 0) {
    throw new Error('El archivo de imagen está vacío.');
  }

  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error(
      'La foto seleccionada supera los 12 MB. Use una imagen más liviana.'
    );
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const image = await loadImageElement(rawDataUrl);

  const srcWidth = image.naturalWidth || image.width;
  const srcHeight = image.naturalHeight || image.height;
  if (srcWidth <= 0 || srcHeight <= 0) {
    throw new Error('No se pudieron leer las dimensiones de la imagen.');
  }

  const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(srcWidth, srcHeight));
  const targetWidth = Math.max(1, Math.round(srcWidth * scale));
  const targetHeight = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Preserve transparency cleanly only for PNG/WebP; fill warm alabaster backdrop for JPEG.
  const prefersWebp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
  if (prefersWebp) {
    ctx.drawImage(image, 0, 0, targetWidth, targetHeight);
    return canvas.toDataURL('image/webp', OUTPUT_QUALITY);
  }

  ctx.fillStyle = '#fcfaf6';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(image, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL('image/jpeg', OUTPUT_QUALITY);
}
