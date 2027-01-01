import { PICTURE_TYPE } from "@solyx/api/settings";

/** What the picker offers, each an image Chromium reads. */
export const PICTURE_SOURCES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/avif",
  "image/gif",
];

// The long side of a 4K screen, past which a window shows no more of a picture.
const MAX_SIDE = 3840;

/**
 * The picture as it is saved: no larger than a window shows, and without what a photo says of
 * where it was taken, since drawing it keeps its pixels alone. Rejects for what is no image.
 */
export async function toPicture(source: Blob): Promise<File> {
  const bitmap = await createImageBitmap(source);

  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");

    if (!context) throw new Error("This window cannot draw a picture");

    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);

    const blob = await canvas.convertToBlob({
      type: PICTURE_TYPE,
      quality: 0.85,
    });

    return new File([blob], "picture.webp", { type: PICTURE_TYPE });
  } finally {
    bitmap.close();
  }
}
