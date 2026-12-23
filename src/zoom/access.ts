/**
 * The optional Zoom host permission. Google Meet is the default and needs nothing extra; Zoom access is
 * requested only when the user picks Zoom, from that click (Chrome requires a user gesture), and given
 * back when the user returns to Meet.
 */
import { browser } from '#imports';
import { ZOOM_HOST_PERMISSION } from '@/src/core/runtime-messages';

const ZOOM_ORIGINS = { origins: [ZOOM_HOST_PERMISSION] };

/** Call directly from the click that picks Zoom, before any other await. */
export async function requestZoomAccess(): Promise<boolean> {
  try {
    return await browser.permissions.request(ZOOM_ORIGINS);
  } catch {
    return false;
  }
}

export async function hasZoomAccess(): Promise<boolean> {
  try {
    return await browser.permissions.contains(ZOOM_ORIGINS);
  } catch {
    return false;
  }
}

export async function releaseZoomAccess(): Promise<void> {
  try {
    await browser.permissions.remove(ZOOM_ORIGINS);
  } catch {
    // Not granted.
  }
}
