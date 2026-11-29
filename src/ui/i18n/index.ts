import type { AnswerLanguage } from '@/src/core/contracts';
import { CONSENT_RU, CONSENT_UK, PRIVACY_POLICY_URL, type ConsentSurfaceStrings } from './consent';
import { API_KEY_REQUIRED, formatProviderError } from './errors';
import { ONBOARDING_RU, ONBOARDING_UK, type OnboardingSurfaceStrings } from './onboarding';
import { SETTINGS_RU, SETTINGS_UK, type SettingsSurfaceStrings } from './settings';
import { OVERLAY_RU, OVERLAY_UK, getOverlayStrings, type OverlaySurfaceStrings } from './overlay';
import { POPUP_RU, POPUP_UK, type PopupSurfaceStrings } from './popup';

export { API_KEY_REQUIRED, PRIVACY_POLICY_URL, formatProviderError, getOverlayStrings };
export type { SettingsSurfaceStrings };

/** All strings of the extension pages (popup, onboarding); the overlay bundles only `OverlaySurfaceStrings`. */
export interface UiStrings
  extends Omit<OverlaySurfaceStrings, 'usage' | 'mascot'>,
    Omit<PopupSurfaceStrings, 'usage' | 'mascot'>,
    Omit<SettingsSurfaceStrings, 'mascot'>,
    OnboardingSurfaceStrings,
    ConsentSurfaceStrings {
  usage: OverlaySurfaceStrings['usage'] & PopupSurfaceStrings['usage'];
  mascot: OverlaySurfaceStrings['mascot'] & PopupSurfaceStrings['mascot'] & SettingsSurfaceStrings['mascot'];
}

function mergeLocale(
  overlay: OverlaySurfaceStrings,
  popup: PopupSurfaceStrings,
  settings: SettingsSurfaceStrings,
  onboarding: OnboardingSurfaceStrings,
  consent: ConsentSurfaceStrings,
): UiStrings {
  return {
    ...overlay,
    ...popup,
    ...settings,
    ...onboarding,
    ...consent,
    usage: {
      ...overlay.usage,
      ...popup.usage,
    },
    mascot: {
      ...overlay.mascot,
      ...popup.mascot,
      ...settings.mascot,
    },
  };
}

const RU: UiStrings = mergeLocale(OVERLAY_RU, POPUP_RU, SETTINGS_RU, ONBOARDING_RU, CONSENT_RU);
const UK: UiStrings = mergeLocale(OVERLAY_UK, POPUP_UK, SETTINGS_UK, ONBOARDING_UK, CONSENT_UK);

const DICTIONARIES: Record<AnswerLanguage, UiStrings> = { ru: RU, uk: UK };

export function getStrings(language: AnswerLanguage): UiStrings {
  return DICTIONARIES[language];
}

export function formatUsageSummary(
  answers: number,
  totalTokens: number,
  strings: Pick<UiStrings, 'usage'>,
): string {
  const answersText = strings.usage.formatAnswers(answers);
  if (totalTokens <= 0) return answersText;
  return `${answersText} · ${strings.usage.formatTokens(totalTokens)}`;
}
