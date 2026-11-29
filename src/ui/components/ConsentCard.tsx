import { useId, type RefObject } from 'react';
import { consentDestination } from '@/src/core/consent';
import type { ProviderConfig } from '@/src/core/contracts';
import { CatMascot } from '@/src/ui/components/CatMascot';
import { ExternalLinkIcon, ProviderGlyph } from '@/src/ui/components/icons';
import { PRIVACY_POLICY_URL, type UiStrings } from '@/src/ui/i18n';
import { getProviderPreset } from '@/src/ui/provider-adapter';

/** An endpoint as people read it: the host for HTTPS, the whole origin otherwise (plain HTTP stays visible). */
function displayHost(endpoint: string | undefined): string | null {
  const raw = endpoint?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:') return url.host;
    return url.protocol === 'http:' ? url.origin : raw;
  } catch {
    return raw;
  }
}

/**
 * Where this connection sends captions: the service name and the endpoint host from the provider
 * metadata, e.g. ChatGPT and api.openai.com. Chrome built-in AI has no endpoint, so no host.
 */
export function consentRecipient(config: Pick<ProviderConfig, 'id' | 'baseUrl'>): {
  name: string;
  host: string | null;
  kind: 'cloud' | 'local';
} {
  const destination = consentDestination(config);
  const preset = getProviderPreset(config.id);
  const host = config.id === 'chrome-ai' ? null : displayHost(destination.origin ?? preset.defaultBaseUrl);
  return { name: preset.name, host, kind: destination.kind };
}

/** The one line of the consent block: where captions go for this connection. */
export function consentLine(
  config: Pick<ProviderConfig, 'id' | 'baseUrl'>,
  copy: UiStrings['consent'],
): string {
  const recipient = consentRecipient(config);
  if (recipient.kind === 'cloud') return copy.sentTo(recipient.name, recipient.host);
  return config.id === 'chrome-ai' ? copy.staysOnDevice(recipient.name) : copy.staysOnComputer(recipient.name);
}

export interface ConsentCardProps {
  config: ProviderConfig;
  strings: UiStrings;
  /** 'page': onboarding step (no frame, Tisha beside the line). 'compact': the 400px popup. */
  variant: 'compact' | 'page';
  busy?: boolean;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onAllow: () => void;
}

/**
 * The per-connection consent block: where captions go, the privacy policy and "Agree". Nothing reads
 * captions for a connection until `onAllow` records consent.
 */
export function ConsentCard({
  config,
  strings,
  variant,
  busy = false,
  headingRef,
  onAllow,
}: ConsentCardProps) {
  const copy = strings.consent;
  const lineId = useId();
  const kind = consentDestination(config).kind;
  const page = variant === 'page';
  const HeadingTag = page ? 'h1' : 'h2';

  return (
    <section
      aria-labelledby={lineId}
      data-sf-consent-card={variant}
      data-sf-consent-provider={config.id}
      data-sf-consent-destination={kind}
      style={
        page
          ? undefined
          : {
              backgroundColor: 'var(--sf-surface)',
              backgroundImage: 'var(--sf-surface-elevated)',
              borderColor: 'var(--sf-border-hover)',
              boxShadow: 'var(--sf-card-shadow)',
            }
      }
      className={`flex min-w-0 shrink-0 flex-col ${
        page ? 'gap-5' : 'sf-enter gap-3 rounded-xl border p-3'
      }`}
    >
      <div className={`flex items-center ${page ? 'gap-3.5' : 'gap-2.5'}`}>
        {page ? (
          <CatMascot mood="listening" size={70} interactive label={strings.mascot.petAction} />
        ) : (
          <span
            aria-hidden="true"
            style={{
              backgroundColor: kind === 'local' ? 'var(--sf-ok-soft)' : 'var(--sf-accent-soft)',
              color: kind === 'local' ? 'var(--sf-ok-text)' : 'var(--sf-accent)',
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          >
            <ProviderGlyph providerId={config.id} size={13} />
          </span>
        )}
        <HeadingTag
          id={lineId}
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          data-sf-consent-line="true"
          className={`min-w-0 flex-1 break-words font-semibold leading-snug text-[var(--sf-text-strong)] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--sf-accent)] ${
            page ? 'text-[17px] tracking-[-0.015em]' : 'text-[12.5px]'
          }`}
        >
          {consentLine(config, copy)}
        </HeadingTag>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <a
          href={PRIVACY_POLICY_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-sf-consent-policy="true"
          className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--sf-accent)] underline-offset-2 hover:underline"
        >
          <span>{copy.policyLink}</span>
          <ExternalLinkIcon />
        </a>
        <button
          type="button"
          data-sf-consent-allow="true"
          disabled={busy}
          onClick={onAllow}
          className={`sf-btn-primary ml-auto cursor-pointer rounded-lg font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sf-accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
            page ? 'h-9 px-5 text-[13px]' : 'h-8 px-4 text-[12.5px]'
          }`}
        >
          {copy.agree}
        </button>
      </div>
    </section>
  );
}
