import type { MouseEvent as ReactMouseEvent } from 'react';
import { ExternalLinkIcon } from './icons';

// Keep in sync with CHATGPT_MANAGE_USAGE_URL in src/providers/chatgpt-auth.ts
// without pulling the ChatGPT OAuth runtime module into popup/overlay bundles.
export const CHATGPT_MANAGE_USAGE_URL = 'https://chatgpt.com/settings/usage';

export interface ChatGptLimitsButtonProps {
  label: string;
  fullWidth?: boolean;
  onMouseDown?: (event: ReactMouseEvent) => void;
}

export function ChatGptLimitsButton({ label, fullWidth = false, onMouseDown }: ChatGptLimitsButtonProps) {
  return (
    <a
      href={CHATGPT_MANAGE_USAGE_URL}
      target="_blank"
      rel="noopener noreferrer"
      data-sf-chatgpt-limits="true"
      onMouseDown={onMouseDown}
      className={`sf-btn-accent inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium no-underline ${fullWidth ? 'w-full' : ''}`}
    >
      <span>{label}</span>
      <ExternalLinkIcon />
    </a>
  );
}
