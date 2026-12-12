export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The source rectangle for a `cover` fit: the largest centred-on-the-focal-
 * point region of the image that matches the layer's aspect ratio. `focal`
 * components are 0–1 (0.5 = centre). */
export function coverCropRect(
  imageWidth: number,
  imageHeight: number,
  boxWidth: number,
  boxHeight: number,
  focal: { x: number; y: number } = { x: 0.5, y: 0.5 },
): CropRect {
  const imageRatio = imageWidth / imageHeight;
  const boxRatio = boxWidth / boxHeight;
  const cropByWidth = imageRatio > boxRatio;
  const cropWidth = cropByWidth ? imageHeight * boxRatio : imageWidth;
  const cropHeight = cropByWidth ? imageHeight : imageWidth / boxRatio;
  const fx = Math.min(1, Math.max(0, focal.x));
  const fy = Math.min(1, Math.max(0, focal.y));
  return {
    x: (imageWidth - cropWidth) * fx,
    y: (imageHeight - cropHeight) * fy,
    width: cropWidth,
    height: cropHeight,
  };
}
