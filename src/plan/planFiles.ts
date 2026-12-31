import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import type { RidePlan } from '../live/protocol.ts';
import { gpxToRoute, maximumGpxBytes } from './gpx.ts';
import { gpxFileName } from './planText.ts';
import { PlanError } from './request.ts';

/** Lets the rider pick a GPX file. Null when they changed their mind. */
export async function importRouteFile(): Promise<RidePlan | null> {
  let copy: File | undefined;
  try {
    // Android has no type for GPX, so filtering by type would hide the files.
    const picked = await getDocumentAsync({ type: '*/*' });
    if (picked.canceled) return null;
    const [{ uri, name }] = picked.assets;
    // The picker made this copy for us.
    copy = new File(uri);
    if (copy.size > maximumGpxBytes) throw new PlanError('file', 'This file is too big. Use a GPX file under 20 MB.');
    return gpxToRoute(await copy.text(), name.replace(/\.[a-z0-9]+$/i, '') || 'Imported ride');
  } catch (error) {
    throw error instanceof PlanError ? error : new PlanError('file', 'Could not open this file. Try again.');
  } finally {
    if (copy?.exists) copy.delete();
  }
}

export async function shareGpx(xml: string, fileName: string) {
  try {
    const file = new File(Paths.cache, gpxFileName(fileName));
    await file.write(xml);
    await shareAsync(file.uri, { mimeType: 'application/gpx+xml', UTI: 'com.topografix.gpx', dialogTitle: 'Share GPX file' });
  } catch {
    throw new PlanError('file', 'Could not share the GPX file. Try again.');
  }
}
