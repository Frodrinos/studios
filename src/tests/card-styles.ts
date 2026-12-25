/**
 * Shadow DOM stylesheet for the standalone Tests answer card (Alt+Q).
 * Uses system fonts only (never widens web_accessible_resources), follows OS/browser prefers-color-scheme
 * with a protective outer halo for arbitrary light/dark websites, and stops motion under reduced motion
 * or when Settings.animations is off.
 */

import mathCss from '@/src/ui/overlay/math.css?inline';

export const TESTS_CARD_Z_INDEX = 2147483647;

export const TESTS_CARD_CSS = `
:host {
  all: initial !important;
  display: block !important;
  position: fixed !important;
  inset: 0 !important;
  width: 0 !important;
  height: 0 !important;
  overflow: visible !important;
  z-index: ${TESTS_CARD_Z_INDEX} !important;
  margin: 0 !important;
  border: 0 !important;
  padding: 0 !important;
  background: transparent !important;
  pointer-events: none !important;
  color-scheme: light;

  --sf-font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --sf-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  --sf-surface: #ffffff;
  --sf-tests-bg: rgba(255, 255, 255, 0.97);
  --sf-bg-subtle: rgba(243, 240, 252, 0.92);
  --sf-bg-code: rgba(76, 29, 149, 0.08);
  --sf-answer-surface: rgba(124, 58, 237, 0.06);
  --sf-answer-border: rgba(124, 58, 237, 0.16);
  --sf-card-halo: rgba(19, 15, 38, 0.09);

  --sf-border: rgba(109, 40, 217, 0.16);
  --sf-border-subtle: rgba(109, 40, 217, 0.09);
  --sf-border-hover: rgba(124, 58, 237, 0.36);

  --sf-text: #27223e;
  --sf-text-strong: #130f26;
  --sf-text-muted: #534c6f;
  --sf-text-faint: #675f85;

  --sf-accent: #7c3aed;
  --sf-accent-soft: rgba(124, 58, 237, 0.11);
  --sf-btn-bg: #554293;
  --sf-btn-gradient: linear-gradient(160deg, #6550a8 0%, #554293 54%, #4a3980 100%);
  --sf-btn-gradient-hover: linear-gradient(160deg, #6f5ab5 0%, #5c489e 54%, #503e8b 100%);
  --sf-btn-border: rgba(46, 26, 102, 0.2);
  --sf-btn-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.22),
    inset 0 -1px 0 rgba(20, 12, 48, 0.16),
    0 1px 3px rgba(46, 16, 101, 0.14),
    0 4px 10px -4px rgba(82, 63, 142, 0.24);
  --sf-btn-accent-fg: #4b3982;

  --sf-danger: #e11d48;
  --sf-danger-soft: rgba(225, 29, 72, 0.1);
  --sf-warn: #924600;
  --sf-warn-soft: rgba(217, 119, 6, 0.12);
  --sf-ok: #059669;
  --sf-ok-soft: rgba(5, 150, 105, 0.11);

  --sf-card-shadow:
    0 0 0 1px var(--sf-card-halo),
    0 18px 42px -12px rgba(20, 12, 52, 0.24),
    0 4px 12px -2px rgba(20, 12, 52, 0.1);

  --sf-mascot-body: #fdfcff;
  --sf-mascot-stroke: #1e1b4b;
  --sf-mascot-ear: rgba(244, 114, 182, 0.36);
  --sf-mascot-blush: rgba(244, 114, 182, 0.44);

  --sf-accent-line: linear-gradient(
    90deg,
    transparent 0%,
    rgba(124, 58, 237, 0.5) 28%,
    rgba(192, 38, 211, 0.36) 56%,
    rgba(13, 148, 136, 0.42) 80%,
    transparent 100%
  );
}

:host([data-sf-hidden="true"]) {
  display: none !important;
  visibility: hidden !important;
}

@media (prefers-color-scheme: dark) {
  :host {
    color-scheme: dark;

    --sf-surface: #131122;
    --sf-tests-bg: rgba(17, 15, 30, 0.97);
    --sf-bg-subtle: rgba(31, 27, 54, 0.88);
    --sf-bg-code: rgba(167, 139, 250, 0.18);
    --sf-answer-surface: rgba(139, 92, 246, 0.13);
    --sf-answer-border: rgba(167, 139, 250, 0.24);
    --sf-card-halo: rgba(255, 255, 255, 0.09);

    --sf-border: rgba(167, 139, 250, 0.2);
    --sf-border-subtle: rgba(167, 139, 250, 0.11);
    --sf-border-hover: rgba(196, 181, 253, 0.4);

    --sf-text: #e4e1f5;
    --sf-text-strong: #f8f7ff;
    --sf-text-muted: #afa8cf;
    --sf-text-faint: #9089b5;

    --sf-accent: #a78bfa;
    --sf-accent-soft: rgba(139, 92, 246, 0.2);
    --sf-btn-bg: #574596;
    --sf-btn-gradient: linear-gradient(160deg, #6955ad 0%, #574596 54%, #4a3a82 100%);
    --sf-btn-gradient-hover: linear-gradient(160deg, #745fbb 0%, #614ea3 54%, #53428f 100%);
    --sf-btn-border: rgba(212, 200, 255, 0.18);
    --sf-btn-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.18),
      inset 0 -1px 0 rgba(10, 6, 28, 0.28),
      0 1px 3px rgba(4, 2, 14, 0.34),
      0 4px 12px -4px rgba(87, 69, 150, 0.36);
    --sf-btn-accent-fg: #d6ccf5;

    --sf-danger: #fb7185;
    --sf-danger-soft: rgba(251, 113, 133, 0.16);
    --sf-warn: #fbbf24;
    --sf-warn-soft: rgba(251, 191, 36, 0.15);
    --sf-ok: #34d399;
    --sf-ok-soft: rgba(52, 211, 153, 0.15);

    --sf-card-shadow:
      0 0 0 1px var(--sf-card-halo),
      0 20px 48px -12px rgba(4, 2, 14, 0.78),
      0 6px 18px -4px rgba(4, 2, 14, 0.56);

    --sf-mascot-body: #25203d;
    --sf-mascot-stroke: #ebe8ff;
    --sf-mascot-ear: rgba(244, 114, 182, 0.38);
    --sf-mascot-blush: rgba(244, 114, 182, 0.46);

    --sf-accent-line: linear-gradient(
      90deg,
      transparent 0%,
      rgba(167, 139, 250, 0.5) 28%,
      rgba(232, 121, 249, 0.35) 56%,
      rgba(45, 212, 191, 0.38) 80%,
      transparent 100%
    );
  }
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

.sf-tests-card {
  position: fixed;
  top: 16px;
  right: 16px;
  pointer-events: auto;
  width: 320px;
  min-width: 260px;
  max-width: min(360px, calc(100vw - 24px));
  max-height: 360px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  border: 1px solid var(--sf-border);
  background-color: var(--sf-tests-bg);
  box-shadow: var(--sf-card-shadow);
  color: var(--sf-text);
  font-family: var(--sf-font-sans);
  line-height: 1.45;
  backdrop-filter: blur(10px);
  -webkit-font-smoothing: antialiased;
  user-select: none;
  animation: sf-tests-enter 180ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
}

.sf-tests-accent {
  height: 1.5px;
  width: 100%;
  flex-shrink: 0;
  background-image: var(--sf-accent-line);
  opacity: 0.78;
}

.sf-tests-header {
  height: 34px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 8px 0 11px;
  border-bottom: 1px solid var(--sf-border-subtle);
  cursor: grab;
}

.sf-tests-header[data-dragging="true"] {
  cursor: grabbing;
}

.sf-tests-header-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
}

.sf-tests-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--sf-text-strong);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sf-tests-subtitle {
  font-size: 11px;
  font-weight: 400;
  color: var(--sf-text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sf-tests-header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.sf-tests-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--sf-text-muted);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  transition: background-color 150ms ease, color 150ms ease, transform 150ms ease;
}

.sf-tests-icon-btn:hover {
  background-color: var(--sf-bg-subtle);
  color: var(--sf-text-strong);
}

.sf-tests-icon-btn:active {
  transform: scale(0.94);
}

.sf-tests-icon-btn[data-sf-copied="true"] {
  background-color: var(--sf-ok-soft);
  color: var(--sf-ok);
}

.sf-tests-body {
  padding: 12px 13px 13px;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  user-select: text;
}

.sf-tests-steps {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sf-tests-step {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  line-height: 1.35;
}

.sf-tests-step-active {
  color: var(--sf-text-strong);
  font-weight: 500;
}

.sf-tests-step-done {
  color: var(--sf-text-muted);
  font-weight: 400;
}

.sf-tests-step-pending {
  color: var(--sf-text-faint);
  opacity: 0.6;
}

.sf-tests-context-note {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--sf-text-muted);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sf-tests-context-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 2px 8px;
  border-radius: 9999px;
  border: 1px solid var(--sf-border);
  background-color: var(--sf-bg-subtle);
  color: var(--sf-text-muted);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.35;
  align-self: flex-start;
}

.sf-tests-context-chip span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sf-tests-step-icon {
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sf-tests-step-icon-done {
  background-color: var(--sf-ok-soft);
  color: var(--sf-ok);
}

.sf-tests-step-icon-pending {
  border: 1.5px solid var(--sf-border);
}

.sf-paw-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  width: 18px;
  justify-content: center;
  flex-shrink: 0;
}

.sf-paw-dot {
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background-color: var(--sf-accent);
  animation: sf-paw-bounce 1.2s ease-in-out infinite;
}

.sf-paw-dot:nth-child(2) {
  animation-delay: 160ms;
}

.sf-paw-dot:nth-child(3) {
  animation-delay: 320ms;
}

.sf-tests-answer-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  padding: 9px 11px;
  border-radius: 10px;
  background-color: var(--sf-answer-surface);
  border: 1px solid var(--sf-answer-border);
}

.sf-tests-answer-headline {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: -0.015em;
  color: var(--sf-text-strong);
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.sf-tests-answer-headline > span:not(.sf-tests-answer-prefix) {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.sf-tests-answer-prefix {
  font-size: 13px;
  font-weight: 600;
  color: var(--sf-btn-accent-fg);
}

.sf-tests-multi-list {
  list-style: none;
  margin: 2px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.sf-tests-multi-item {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--sf-text-strong);
  line-height: 1.3;
}

.sf-tests-multi-item > span:not(.sf-tests-opt-badge) {
  min-width: 0;
  overflow-wrap: anywhere;
}

.sf-tests-opt-badge {
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 6px;
  background-color: var(--sf-accent-soft);
  color: var(--sf-btn-accent-fg);
  font-size: 11.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sf-tests-why {
  margin: 0;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--sf-text-muted);
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.sf-tests-prose {
  margin: 0;
  min-width: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--sf-text);
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.sf-tests-prose strong,
.sf-tests-why strong {
  color: var(--sf-text-strong);
  font-weight: 600;
}

.sf-tests-prose code,
.sf-tests-why code,
.sf-tests-answer-headline code {
  font-family: var(--sf-font-mono);
  font-size: 0.9em;
  padding: 1px 5px;
  border-radius: 4px;
  background-color: var(--sf-bg-code);
  color: var(--sf-text-strong);
  overflow-wrap: anywhere;
}

.sf-tests-with-math {
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
  /* Room for a raised script on the first line, without moving the text. */
  padding-block: 3px;
  margin-block: -3px;
}

.sf-tests-card .sf-tests-code-block {
  display: block;
  padding: 6px 8px;
  overflow-x: auto;
  overflow-wrap: normal;
  scrollbar-width: thin;
  white-space: pre;
}

.sf-tests-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.sf-tests-shortcut-hint {
  font-size: 11px;
  color: var(--sf-text-faint);
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.sf-kbd {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  height: 17px;
  border-radius: 4px;
  border: 1px solid var(--sf-border);
  background-color: var(--sf-bg-subtle);
  font-family: var(--sf-font-mono);
  font-size: 10px;
  font-weight: 600;
  color: var(--sf-text-muted);
}

.sf-btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border-radius: 8px;
  background-image: var(--sf-btn-gradient);
  background-color: var(--sf-btn-bg);
  border: 1px solid var(--sf-btn-border);
  color: #ffffff;
  box-shadow: var(--sf-btn-shadow);
  font-family: var(--sf-font-sans);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: transform 150ms ease, filter 150ms ease;
}

.sf-btn-primary:hover {
  background-image: var(--sf-btn-gradient-hover);
}

.sf-btn-primary:active {
  transform: scale(0.97);
}

.sf-btn-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  background-color: var(--sf-bg-subtle);
  border: 1px solid var(--sf-border);
  color: var(--sf-text-strong);
  font-family: var(--sf-font-sans);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, transform 150ms ease;
}

.sf-btn-secondary:hover {
  background-color: var(--sf-accent-soft);
  border-color: var(--sf-border-hover);
  color: var(--sf-btn-accent-fg);
}

.sf-btn-secondary:active {
  transform: scale(0.97);
}

.sf-btn-secondary[data-sf-copied="true"] {
  background-color: var(--sf-ok-soft);
  border-color: var(--sf-ok);
  color: var(--sf-ok);
}

.sf-tests-callout {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.sf-tests-callout-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}

.sf-tests-badge {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.sf-tests-badge-accent {
  background-color: var(--sf-accent-soft);
  color: var(--sf-accent);
}

.sf-tests-badge-warn {
  background-color: var(--sf-warn-soft);
  color: var(--sf-warn);
}

.sf-tests-badge-danger {
  background-color: var(--sf-danger-soft);
  color: var(--sf-danger);
}

.sf-tests-callout-text {
  margin: 0;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--sf-text-strong);
  overflow-wrap: anywhere;
}

.sf-tests-notice-actions {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 7px;
}

.sf-tests-notice-cancel {
  height: 28px;
  padding: 0 11px;
}

@keyframes sf-tests-enter {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes sf-paw-bounce {
  0%, 80%, 100% {
    opacity: 0.35;
    transform: translateY(0) scale(0.88);
  }
  40% {
    opacity: 1;
    transform: translateY(-2.5px) scale(1.08);
  }
}

@media (prefers-reduced-motion: reduce) {
  .sf-tests-card,
  .sf-paw-dot {
    animation: none !important;
  }
  .sf-tests-icon-btn,
  .sf-btn-primary,
  .sf-btn-secondary {
    transition-duration: 0.01ms !important;
    transform: none !important;
  }
}

.sf-tests-card[data-sf-motion="off"],
.sf-tests-card[data-sf-motion="off"] .sf-paw-dot {
  animation: none !important;
}

.sf-tests-card[data-sf-motion="off"] .sf-tests-icon-btn,
.sf-tests-card[data-sf-motion="off"] .sf-btn-primary,
.sf-tests-card[data-sf-motion="off"] .sf-btn-secondary {
  transition-duration: 0.01ms !important;
  transform: none !important;
}

${mathCss}`;
