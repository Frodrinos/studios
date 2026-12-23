import type { AnswerLanguage, MeetingPlatform } from '@/src/core/contracts';
import { CONSENT_EN, CONSENT_RU, CONSENT_UK, PRIVACY_POLICY_URL, privacyPolicyUrl, type ConsentSurfaceStrings } from './consent';
import { API_KEY_REQUIRED, formatProviderError } from './errors';
import { withOverrides } from './format';
import { ONBOARDING_EN, ONBOARDING_RU, ONBOARDING_UK, ONBOARDING_ZOOM, type OnboardingSurfaceStrings } from './onboarding';
import { SETTINGS_EN, SETTINGS_RU, SETTINGS_UK, SETTINGS_ZOOM, type SettingsSurfaceStrings } from './settings';
import { OVERLAY_EN, OVERLAY_RU, OVERLAY_UK, OVERLAY_ZOOM, getOverlayStrings, type OverlaySurfaceStrings } from './overlay';
import { POPUP_EN, POPUP_RU, POPUP_UK, POPUP_ZOOM, type PopupSurfaceStrings } from './popup';

export { API_KEY_REQUIRED, PRIVACY_POLICY_URL, formatProviderError, getOverlayStrings, privacyPolicyUrl };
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

const SURFACES = {
  en: { overlay: OVERLAY_EN, popup: POPUP_EN, settings: SETTINGS_EN, onboarding: ONBOARDING_EN, consent: CONSENT_EN },
  ru: { overlay: OVERLAY_RU, popup: POPUP_RU, settings: SETTINGS_RU, onboarding: ONBOARDING_RU, consent: CONSENT_RU },
  uk: { overlay: OVERLAY_UK, popup: POPUP_UK, settings: SETTINGS_UK, onboarding: ONBOARDING_UK, consent: CONSENT_UK },
} as const;

function buildStrings(language: AnswerLanguage, platform: MeetingPlatform): UiStrings {
  const { overlay, popup, settings, onboarding, consent } = SURFACES[language];
  if (platform === 'meet') return mergeLocale(overlay, popup, settings, onboarding, consent);
  // Zoom: the same strings with the Zoom wording wherever a page names the meeting site.
  return mergeLocale(
    withOverrides(overlay, OVERLAY_ZOOM[language]),
    withOverrides(popup, POPUP_ZOOM[language]),
    withOverrides(settings, SETTINGS_ZOOM[language]),
    withOverrides(onboarding, ONBOARDING_ZOOM[language]),
    consent,
  );
}

const DICTIONARIES: Record<MeetingPlatform, Record<AnswerLanguage, UiStrings>> = {
  meet: { en: buildStrings('en', 'meet'), ru: buildStrings('ru', 'meet'), uk: buildStrings('uk', 'meet') },
  zoom: { en: buildStrings('en', 'zoom'), ru: buildStrings('ru', 'zoom'), uk: buildStrings('uk', 'zoom') },
};

/** Strings of the extension pages; `platform` picks the wording that names the meeting site. */
export function getStrings(language: AnswerLanguage, platform: MeetingPlatform = 'meet'): UiStrings {
  return DICTIONARIES[platform][language];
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
