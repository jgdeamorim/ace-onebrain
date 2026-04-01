/**
 * Builds a brain-media:// protocol URL for serving media files in Electron.
 */
export function buildBrainMediaUrl(appPath: string, fileName: string): string {
  return `brain-media://media/${encodeURIComponent(appPath)}/.brain/media/${encodeURIComponent(fileName)}`;
}
