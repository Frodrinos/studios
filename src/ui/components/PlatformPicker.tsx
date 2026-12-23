import { useEffect, useState } from 'react';
import type { MeetingPlatform } from '@/src/core/contracts';
import type { UiStrings } from '@/src/ui/i18n';
import { hasZoomAccess, releaseZoomAccess, requestZoomAccess } from '@/src/zoom/access';
import { SegmentedControl } from './primitives';

/** The optional Zoom host permission (see src/zoom/access.ts), injectable for tests. */
export interface PlatformAccessAdapter {
  /** Must be the first await of the click handler: Chrome asks only from a user gesture. */
  request(): Promise<boolean>;
  has(): Promise<boolean>;
  release(): Promise<void>;
}

export const defaultPlatformAccess: PlatformAccessAdapter = {
  request: requestZoomAccess,
  has: hasZoomAccess,
  release: releaseZoomAccess,
};

type Notice = 'declined' | 'missing' | null;

export interface PlatformPickerProps {
  platform: MeetingPlatform;
  strings: UiStrings;
  /** Saves the choice. Zoom is saved only after Chrome granted Zoom access. */
  onChange(platform: MeetingPlatform): Promise<unknown>;
  access?: PlatformAccessAdapter;
}

/**
 * The Google Meet / Zoom switch. Picking Zoom asks Chrome for Zoom access first and stays on Meet when
 * the user declines; going back to Meet gives the access back.
 */
export function PlatformPicker({ platform, strings, onChange, access = defaultPlatformAccess }: PlatformPickerProps) {
  const opts = strings.settings;
  const [notice, setNotice] = useState<Notice>(null);

  // Zoom access can be removed outside Studios (chrome://extensions): check it whenever Zoom is shown.
  useEffect(() => {
    if (platform !== 'zoom') return;
    let active = true;
    void access.has().then((granted) => {
      if (active) setNotice(granted ? null : 'missing');
    });
    return () => {
      active = false;
    };
  }, [platform, access]);

  const pickZoom = async () => {
    const granted = await access.request();
    if (!granted) {
      setNotice(platform === 'zoom' ? 'missing' : 'declined');
      return;
    }
    setNotice(null);
    if (platform !== 'zoom') await onChange('zoom');
  };

  const pickMeet = async () => {
    setNotice(null);
    await onChange('meet');
    await access.release();
  };

  const handleChange = (next: MeetingPlatform) => {
    if (next === platform) return;
    void (next === 'zoom' ? pickZoom() : pickMeet());
  };

  return (
    <div data-sf-platform-picker={platform} className="flex flex-col gap-1.5">
      {/* On narrow windows the switch moves under its label instead of overflowing. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-[12px] font-medium text-[var(--sf-text-muted)]">{opts.platformLabel}</span>
        <SegmentedControl
          label={opts.platformLabel}
          value={platform}
          options={[
            { value: 'meet', label: 'Google Meet' },
            { value: 'zoom', label: 'Zoom' },
          ]}
          onChange={handleChange}
        />
      </div>
      {notice === 'declined' && (
        <p role="status" data-sf-platform-notice="declined" className="text-[11.5px] leading-snug" style={{ color: 'var(--sf-warn)' }}>
          {opts.platformDeclined}
        </p>
      )}
      {notice === 'missing' && (
        <div
          role="status"
          data-sf-platform-notice="missing"
          style={{ backgroundColor: 'var(--sf-warn-soft)' }}
          className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px] leading-snug text-[var(--sf-text-strong)]"
        >
          <span>{opts.platformAccessMissing}</span>
          <button
            type="button"
            data-sf-platform-allow="true"
            onClick={() => void pickZoom()}
            className="sf-btn-primary h-7 shrink-0 cursor-pointer rounded-lg px-3 text-[12px] font-medium"
          >
            {opts.platformAllow}
          </button>
        </div>
      )}
      {platform === 'zoom' && notice === null && (
        <p data-sf-platform-notice="zoom" className="text-[11px] leading-snug text-[var(--sf-text-muted)]">
          {opts.platformZoomNote}
        </p>
      )}
    </div>
  );
}
