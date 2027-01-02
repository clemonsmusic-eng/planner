type FileInfo = Pick<File, 'name' | 'type'>;

export const isNativePlan = (file: Pick<File, 'name'>) => /\.sh3[dx]$/i.test(file.name);
const isPdf = (file: FileInfo) => /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
export const isInventoryPlan = (file: FileInfo) => isNativePlan(file) || isPdf(file);

const imageTypes = new Map(Object.entries({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml',
}));

// iOS Files may hide custom extensions if the input has an accept filter.
// Check after selection. Sweet Home files can have a blank or ZIP MIME type.
export function floorPlanUploadType(file: FileInfo): string | undefined {
  if (isNativePlan(file)) return 'application/octet-stream';
  if (isPdf(file)) return 'application/pdf';
  if (file.type.startsWith('image/')) return file.type;
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1];
  return extension && imageTypes.get(extension.toLowerCase());
}
