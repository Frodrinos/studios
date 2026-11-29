export const ONBOARDING_STEPS = ['welcome', 'connect', 'consent', 'captions', 'done'] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

export function getStepIndex(step: OnboardingStepId): number {
  return ONBOARDING_STEPS.indexOf(step);
}

export function canGoBack(step: OnboardingStepId): boolean {
  return getStepIndex(step) > 0;
}

/** `consentDecided`: the connection's consent was granted. */
export function canGoNext(step: OnboardingStepId, hasConnection: boolean, consentDecided = false): boolean {
  if (step === 'done') return false;
  if (step === 'connect') return hasConnection;
  if (step === 'consent') return consentDecided;
  return true;
}

export function getNextStep(step: OnboardingStepId): OnboardingStepId {
  const idx = getStepIndex(step);
  return ONBOARDING_STEPS[Math.min(idx + 1, ONBOARDING_STEPS.length - 1)]!;
}

export function getPrevStep(step: OnboardingStepId): OnboardingStepId {
  const idx = getStepIndex(step);
  return ONBOARDING_STEPS[Math.max(idx - 1, 0)]!;
}

export function isFinalStep(step: OnboardingStepId): boolean {
  return step === 'done';
}
