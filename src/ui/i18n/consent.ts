import type { AnswerLanguage } from '@/src/core/contracts';

/** Base URL for the English privacy policy and its translations on GitHub Pages. */
export const PRIVACY_POLICY_URL = 'https://frodrinos.github.io/studios/privacy/';

/** The privacy policy in the interface language. */
export function privacyPolicyUrl(language: AnswerLanguage): string {
  return `${PRIVACY_POLICY_URL}${language === 'en' ? '' : `${language}/`}`;
}

function consentPolicyUrl(language: AnswerLanguage): string {
  return `${privacyPolicyUrl(language)}#what-happens-when-you-agree`;
}

export interface ConsentSurfaceStrings {
  consent: {
    /** The consent block's one line, for cloud routes: the service and the endpoint host. */
    sentTo: (service: string, host: string | null) => string;
    /** Chrome built-in AI: captions never leave this device. */
    staysOnDevice: (service: string) => string;
    /** Ollama and other loopback endpoints: captions stay on the user's computer. */
    staysOnComputer: (service: string) => string;
    policyLink: string;
    policyUrl: string;
    agree: string;
    /** Short UI labels around the block. */
    allow: string;
    withdraw: string;
    missingBadge: string;
    outdatedBadge: string;
    /** Tisha's status line in the popup and Settings while the active connection has no consent. */
    mascotWaiting: string;
  };
}

export const CONSENT_EN: ConsentSurfaceStrings = {
  consent: {
    sentTo: (service, host) => (host ? `Captions will be sent to ${service} (${host})` : `Captions will be sent to ${service}`),
    staysOnDevice: (service) => `Captions stay on this device (${service})`,
    staysOnComputer: (service) => `Captions stay on your computer (${service})`,
    policyLink: 'Privacy policy',
    policyUrl: consentPolicyUrl('en'),
    agree: 'Agree',
    allow: 'Allow',
    withdraw: 'Withdraw consent',
    missingBadge: 'Permission needed',
    outdatedBadge: 'Renew permission',
    mascotWaiting: 'Tisha is waiting for your permission',
  },
};

export const CONSENT_RU: ConsentSurfaceStrings = {
  consent: {
    sentTo: (service, host) => (host ? `Субтитры отправляются в ${service} (${host})` : `Субтитры отправляются в ${service}`),
    staysOnDevice: (service) => `Субтитры остаются на этом устройстве (${service})`,
    staysOnComputer: (service) => `Субтитры остаются на вашем компьютере (${service})`,
    policyLink: 'Политика конфиденциальности',
    policyUrl: consentPolicyUrl('ru'),
    agree: 'Согласиться',
    allow: 'Разрешить',
    withdraw: 'Отозвать согласие',
    missingBadge: 'Нужно разрешение',
    outdatedBadge: 'Нужно разрешить снова',
    mascotWaiting: 'Тиша ждёт вашего разрешения',
  },
};

export const CONSENT_UK: ConsentSurfaceStrings = {
  consent: {
    sentTo: (service, host) => (host ? `Субтитри надсилаються до ${service} (${host})` : `Субтитри надсилаються до ${service}`),
    staysOnDevice: (service) => `Субтитри залишаються на цьому пристрої (${service})`,
    staysOnComputer: (service) => `Субтитри залишаються на вашому комп’ютері (${service})`,
    policyLink: 'Політика конфіденційності',
    policyUrl: consentPolicyUrl('uk'),
    agree: 'Погодитися',
    allow: 'Дозволити',
    withdraw: 'Відкликати згоду',
    missingBadge: 'Потрібен дозвіл',
    outdatedBadge: 'Потрібно дозволити знову',
    mascotWaiting: 'Тиша чекає на ваш дозвіл',
  },
};
