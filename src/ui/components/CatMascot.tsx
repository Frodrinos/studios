import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { prefersReducedMotion } from './primitives';

export type CatMood = 'sleeping' | 'listening' | 'thinking' | 'pleased' | 'worried';
export type CatPetPhase = 'idle' | 'playing' | 'blink';

export const CAT_PET_SEQUENCE_MS = 4600;
export const CAT_PET_REDUCED_BLINK_MS = 400;
export const CAT_GLANCE_MS = 400;

export interface CatMascotProps {
  mood: CatMood;
  variant?: 'badge' | 'illustration';
  size?: number;
  interactive?: boolean;
  /** A new value makes the badge cat flick an ear and glance down (a question was detected). */
  glanceKey?: string | number | null;
  /** A new positive value plays the petting reaction, as a click does. */
  petKey?: number;
  label?: string;
  onMouseDown?: (event: ReactMouseEvent) => void;
  className?: string;
}

const MOOD_ACCENT: Record<CatMood, { glow: string; stroke: string }> = {
  sleeping: { glow: 'rgba(167, 139, 250, 0.14)', stroke: 'var(--sf-text-faint)' },
  listening: { glow: 'var(--sf-teal-soft)', stroke: 'var(--sf-ok)' },
  thinking: { glow: 'var(--sf-accent-soft)', stroke: 'var(--sf-accent)' },
  pleased: { glow: 'var(--sf-magenta-soft)', stroke: 'var(--sf-purple)' },
  worried: { glow: 'var(--sf-danger-soft)', stroke: 'var(--sf-danger)' },
};

/** Open eyes blink while petting or listening; other moods draw their own eyes. */
function openEyesAnimation(petPhase: CatPetPhase, isListening: boolean): string | null {
  if (petPhase === 'blink') return 'sf-pet-short-blink';
  if (petPhase === 'playing') return 'sf-pet-blink';
  return isListening ? 'sf-cat-blink' : null;
}

function BadgeCatSvg({
  mood,
  size,
  petPhase,
  glancing = false,
  glanceSeq = 0,
}: {
  mood: CatMood;
  size: number;
  petPhase: CatPetPhase;
  glancing?: boolean;
  glanceSeq?: number;
}) {
  const isPlaying = petPhase === 'playing';
  const accent = MOOD_ACCENT[isPlaying ? 'pleased' : mood];
  const isSleeping = mood === 'sleeping' && !isPlaying;
  const isListening = mood === 'listening' && !isPlaying;
  const isThinking = mood === 'thinking' && !isPlaying;
  const isPleased = mood === 'pleased' && !isPlaying;
  const isWorried = mood === 'worried' && !isPlaying;
  const isGlancing = glancing && isThinking;
  const openEyesClass = openEyesAnimation(petPhase, isListening);

  const bodyAnim = isPlaying
    ? 'sf-pet-badge-dance'
    : isPleased
      ? 'sf-cat-purr'
      : isWorried
        ? 'sf-cat-worry'
        : isSleeping
          ? 'sf-cat-breathe'
          : '';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <circle cx="14" cy="15" r="11.5" fill={accent.glow} />

      <g className={bodyAnim}>
        {/* Left ear */}
        <g
          className={
            isPlaying
              ? 'sf-pet-ear-flick-l'
              : !isGlancing && (isListening || isThinking)
                ? 'sf-cat-ear-perk-l'
                : undefined
          }
          transform={isWorried ? 'rotate(-10 8 10)' : isSleeping ? 'rotate(-5 8 11)' : undefined}
        >
          <path
            d="M6.4 13.3 L5.3 5.7 C5.2 4.6 6.4 3.9 7.3 4.5 L12.3 8.1"
            fill="var(--sf-mascot-body)"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M7.3 10.6 L6.8 6.8 L10.2 8.9 Z" fill="var(--sf-mascot-ear)" />
        </g>

        {/* Right ear (flicks when a question is detected) */}
        <g
          key={isGlancing ? `ear-glance-${glanceSeq}` : 'ear-steady'}
          className={
            isPlaying
              ? 'sf-pet-ear-flick-r'
              : isGlancing
                ? 'sf-cat-ear-flick-once'
                : isListening || isThinking
                  ? 'sf-cat-ear-perk-r'
                  : undefined
          }
          transform={isWorried ? 'rotate(10 20 10)' : isSleeping ? 'rotate(5 20 11)' : undefined}
        >
          <path
            d="M21.6 13.3 L22.7 5.7 C22.8 4.6 21.6 3.9 20.7 4.5 L15.7 8.1"
            fill="var(--sf-mascot-body)"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M20.7 10.6 L21.2 6.8 L17.8 8.9 Z" fill="var(--sf-mascot-ear)" />
        </g>

        {/* Head */}
        <path
          d="M5.4 15.2 C5.4 10.4 9.1 7.6 14 7.6 C18.9 7.6 22.6 10.4 22.6 15.2 C22.6 20.1 18.9 23.2 14 23.2 C9.1 23.2 5.4 20.1 5.4 15.2 Z"
          fill="var(--sf-mascot-body)"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="1.45"
        />

        {/* Forehead stripes */}
        <path
          d="M14 7.8 v2.1 M12.1 8.2 l0.35 1.5 M15.9 8.2 l-0.35 1.5"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="1.05"
          strokeLinecap="round"
          opacity="0.32"
        />

        {/* Whiskers */}
        <path
          d="M3.1 16.5 L5.4 16.9 M3.6 19 L5.9 18.5 M24.9 16.5 L22.6 16.9 M24.4 19 L22.1 18.5"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="1.15"
          strokeLinecap="round"
          opacity="0.55"
        />

        {/* Cheeks */}
        {(isPlaying || isPleased || isSleeping) && (
          <>
            <ellipse cx="8.7" cy="17.8" rx="1.6" ry="0.95" fill="var(--sf-mascot-blush)" />
            <ellipse cx="19.3" cy="17.8" rx="1.6" ry="0.95" fill="var(--sf-mascot-blush)" />
          </>
        )}

        {/* Eyes */}
        {openEyesClass ? (
          <g className={openEyesClass}>
            <ellipse cx="10.4" cy="15.1" rx="1.35" ry="1.6" fill="var(--sf-mascot-stroke)" />
            <ellipse cx="17.6" cy="15.1" rx="1.35" ry="1.6" fill="var(--sf-mascot-stroke)" />
            <circle cx="10.9" cy="14.5" r="0.48" fill="var(--sf-mascot-body)" />
            <circle cx="18.1" cy="14.5" r="0.48" fill="var(--sf-mascot-body)" />
          </g>
        ) : isSleeping ? (
          <g stroke="var(--sf-mascot-stroke)" strokeWidth="1.45" strokeLinecap="round">
            <path d="M8.7 15.3 Q10.4 16.8 12.1 15.3" />
            <path d="M15.9 15.3 Q17.6 16.8 19.3 15.3" />
          </g>
        ) : isThinking ? (
          <g
            key={isGlancing ? `eyes-glance-${glanceSeq}` : 'eyes-steady'}
            className={isGlancing ? 'sf-cat-glance-down' : undefined}
          >
            <ellipse cx="10.8" cy="14.6" rx="1.3" ry="1.5" fill="var(--sf-mascot-stroke)" />
            <ellipse cx="18" cy="14.6" rx="1.3" ry="1.5" fill="var(--sf-mascot-stroke)" />
            <circle cx="11.3" cy="14" r="0.45" fill="var(--sf-mascot-body)" />
            <circle cx="18.5" cy="14" r="0.45" fill="var(--sf-mascot-body)" />
          </g>
        ) : isPleased ? (
          <g stroke="var(--sf-mascot-stroke)" strokeWidth="1.5" strokeLinecap="round">
            <path d="M8.7 15.5 Q10.4 13.5 12.1 15.5" />
            <path d="M15.9 15.5 Q17.6 13.5 19.3 15.5" />
          </g>
        ) : (
          <g>
            <path
              d="M8.5 13.4 L11.7 12.4 M19.5 13.4 L16.3 12.4"
              stroke="var(--sf-mascot-stroke)"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
            <circle cx="10.4" cy="15.6" r="1.35" fill="var(--sf-mascot-stroke)" />
            <circle cx="17.6" cy="15.6" r="1.35" fill="var(--sf-mascot-stroke)" />
            <circle cx="10.9" cy="15.1" r="0.45" fill="var(--sf-mascot-body)" />
            <circle cx="18.1" cy="15.1" r="0.45" fill="var(--sf-mascot-body)" />
          </g>
        )}

        {/* Nose and mouth */}
        <path
          d="M13.2 17.1 L14.8 17.1 L14 18 Z"
          fill={isWorried ? 'var(--sf-danger)' : 'var(--sf-mascot-collar)'}
        />
        {isPlaying || isPleased ? (
          <path
            d="M12.2 19 Q13.1 20.1 14 19 Q14.9 20.1 15.8 19"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        ) : isWorried ? (
          <path
            d="M12.6 19.8 Q14 18.8 15.4 19.8"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M12.8 19 Q13.4 19.6 14 19 Q14.6 19.6 15.2 19"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.15"
            strokeLinecap="round"
            opacity="0.85"
          />
        )}
      </g>

      {/* Mood badge */}
      {isSleeping && (
        <text
          x="21.5"
          y="7.5"
          fill="var(--sf-text-faint)"
          fontSize="6.5"
          fontWeight="700"
          className="sf-cat-zzz-1"
        >
          z
        </text>
      )}
      {isThinking && (
        <circle
          cx="23.5"
          cy="6.5"
          r="2.1"
          fill={accent.stroke}
          className="sf-pulse"
        />
      )}
      {isListening && (
        <circle cx="23.5" cy="21.5" r="2.6" fill="var(--sf-ok)" stroke="var(--sf-surface)" strokeWidth="1.2" />
      )}
      {(isPleased || isPlaying) && (
        <path
          d="M23.2 4.2 L23.9 5.8 L25.5 6.5 L23.9 7.2 L23.2 8.8 L22.5 7.2 L20.9 6.5 L22.5 5.8 Z"
          fill="var(--sf-mascot-bell)"
          className={isPlaying ? 'sf-pet-spark' : 'sf-cat-spark'}
        />
      )}
      {isWorried && (
        <circle cx="23.5" cy="21.5" r="2.6" fill="var(--sf-danger)" stroke="var(--sf-surface)" strokeWidth="1.2" />
      )}
    </svg>
  );
}

/** The curled-up sleeping cat; also the first and last pose of the petting sequence. */
function CurledCatBody({ petPhase }: { petPhase: CatPetPhase }) {
  const isReducedBlink = petPhase === 'blink';
  const groupClass = petPhase === 'playing' ? 'sf-pet-curled-tuck' : 'sf-cat-breathe';

  return (
    <g className={groupClass}>
      <path
        d="M17 56.5 C16.5 39.5 29 30 46 30 C61.5 30 71 40 69.5 56 C69 61.5 63.5 63.5 56 63.5 L26 63.5 C20 63.5 17.3 60.5 17 56.5 Z"
        fill="var(--sf-mascot-body)"
        stroke="var(--sf-mascot-stroke)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M46 31.2 C58 31.2 67 39 68 52 C61 48 53 46 46 47 C45 39 45 34 46 31.2 Z"
        fill="var(--sf-mascot-shade)"
      />
      <path
        d="M48 31.5 C47.5 35.5 48 38.5 50 40.5 M55 33.5 C54 37.5 54.5 40 56.5 42"
        stroke="var(--sf-mascot-stroke)"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.28"
      />

      {/* Curled tail */}
      <path
        d="M66.5 56.5 C74 55 75.5 47 69 44.5 C63 42.2 57.5 50 51 55.5 C47.5 58.4 43 60 39 60"
        fill="var(--sf-mascot-body)"
        stroke="var(--sf-mascot-stroke)"
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Tucked head */}
      <g>
        <path
          d="M21 43.5 L19.2 33.5 C19 32 20.6 31.2 21.8 32 L28.5 36.6"
          fill="var(--sf-mascot-body)"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M22.2 40 L21.4 35.2 L26 38 Z" fill="var(--sf-mascot-ear)" />

        <path
          d="M41.5 42.5 L42.8 33.5 C43 32 41.4 31.2 40.2 32 L33.8 36.6"
          fill="var(--sf-mascot-body)"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M40.2 39.5 L40.8 35.2 L36.4 38 Z" fill="var(--sf-mascot-ear)" />

        <ellipse
          cx="31.5"
          cy="47.5"
          rx="13.5"
          ry="11"
          fill="var(--sf-mascot-body)"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="2"
        />

        {isReducedBlink ? (
          <g className="sf-pet-short-blink">
            <ellipse cx="26.5" cy="47.2" rx="1.9" ry="2.2" fill="var(--sf-mascot-stroke)" />
            <ellipse cx="36.5" cy="47.2" rx="1.9" ry="2.2" fill="var(--sf-mascot-stroke)" />
            <circle cx="27.2" cy="46.4" r="0.7" fill="var(--sf-mascot-body)" />
            <circle cx="37.2" cy="46.4" r="0.7" fill="var(--sf-mascot-body)" />
          </g>
        ) : (
          <path
            d="M24.2 47.4 Q26.5 49.8 28.8 47.4 M34.2 47.4 Q36.5 49.8 38.8 47.4"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        )}

        <ellipse cx="23.5" cy="51.2" rx="2.4" ry="1.3" fill="var(--sf-mascot-blush)" />
        <ellipse cx="39.5" cy="51.2" rx="2.4" ry="1.3" fill="var(--sf-mascot-blush)" />
        <path d="M30.4 50.4 L32.6 50.4 L31.5 51.8 Z" fill="var(--sf-mascot-collar)" />

        <path
          d="M14.5 49.5 L18.5 50.2 M15.3 53.2 L19.2 52.5 M44.5 50.2 L48.5 49.5 M43.8 52.5 L47.7 53.2"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="1.4"
          strokeLinecap="round"
          opacity="0.48"
        />

        <ellipse
          cx="38"
          cy="61.2"
          rx="4.8"
          ry="2.8"
          fill="var(--sf-mascot-body)"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="1.9"
        />
      </g>
    </g>
  );
}

/** The sitting cat for awake moods; it stands up during the petting sequence. */
function SittingCatBody({
  mood,
  petPhase,
  fromSleeping,
}: {
  mood: CatMood;
  petPhase: CatPetPhase;
  fromSleeping: boolean;
}) {
  const isPlaying = petPhase === 'playing';
  const isListening = mood === 'listening' && !isPlaying;
  const isThinking = mood === 'thinking' && !isPlaying;
  const isPleased = mood === 'pleased' && !isPlaying;
  const isWorried = mood === 'worried' && !isPlaying;
  const openEyesClass = openEyesAnimation(petPhase, isListening);

  const bodyAnim = isPlaying
    ? fromSleeping
      ? 'sf-pet-rise-from-sleep'
      : 'sf-pet-rise-from-sit'
    : isPleased
      ? 'sf-cat-purr'
      : isWorried
        ? 'sf-cat-worry'
        : 'sf-cat-breathe';

  const tailAnim = isPlaying
    ? 'sf-pet-tail-happy'
    : isThinking
      ? 'sf-cat-tail-swish'
      : isWorried
        ? undefined
        : 'sf-cat-tail-idle';

  return (
    <g className={bodyAnim}>
      {/* Tail, behind the body */}
      <g className={tailAnim}>
        <path
          d={
            isWorried
              ? 'M56 60 C64 60 68 56 69 51'
              : 'M56 59 C68 58 75 49 71 39.5 C69 34.8 64.5 34.8 65 39'
          }
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="6.2"
          strokeLinecap="round"
        />
        <path
          d={
            isWorried
              ? 'M56 60 C64 60 68 56 69 51'
              : 'M56 59 C68 58 75 49 71 39.5 C69 34.8 64.5 34.8 65 39'
          }
          stroke="var(--sf-mascot-body)"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </g>

      {/* Body */}
      <path
        d="M28 63 C27.2 48.5 33 41 44 41 C55 41 60.8 48.5 60 63 C59.8 66 55.5 67 44 67 C32.5 67 28.2 66 28 63 Z"
        fill="var(--sf-mascot-body)"
        stroke="var(--sf-mascot-stroke)"
        strokeWidth="2"
      />
      <ellipse cx="44" cy="56.5" rx="9" ry="7.5" fill="var(--sf-mascot-shade)" opacity="0.7" />

      {/* Collar and bell */}
      <path
        d="M34.2 43.2 Q44 47.4 53.8 43.2"
        stroke="var(--sf-mascot-collar)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <circle
        cx="44"
        cy="46.5"
        r="2.4"
        fill="var(--sf-mascot-bell)"
        stroke="var(--sf-mascot-stroke)"
        strokeWidth="1.2"
      />

      {/* Front paws */}
      <path
        d="M35 66.5 C35 61.5 41.2 61.5 41.5 66.5 M46.5 66.5 C46.8 61.5 53 61.5 53 66.5"
        fill="var(--sf-mascot-body)"
        stroke="var(--sf-mascot-stroke)"
        strokeWidth="1.9"
        strokeLinecap="round"
      />

      {/* Head (tilts while petted) */}
      <g
        className={isPlaying ? 'sf-pet-head-tilt' : undefined}
        transform={!isPlaying && isThinking ? 'rotate(-3 44 30)' : undefined}
      >
        {/* Left ear */}
        <g
          className={
            isPlaying
              ? 'sf-pet-ear-flick-l'
              : isListening || isThinking
                ? 'sf-cat-ear-perk-l'
                : undefined
          }
          transform={isWorried ? 'rotate(-13 33 21)' : undefined}
        >
          <path
            d="M29.8 25.8 L28 13.4 C27.8 11.7 29.7 10.6 31.1 11.5 L39.5 17.5"
            fill="var(--sf-mascot-body)"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M31.2 21.8 L30.4 15.2 L36.1 18.8 Z" fill="var(--sf-mascot-ear)" />
        </g>

        {/* Right ear */}
        <g
          className={
            isPlaying
              ? 'sf-pet-ear-flick-r'
              : isListening || isThinking
                ? 'sf-cat-ear-perk-r'
                : undefined
          }
          transform={isWorried ? 'rotate(13 55 21)' : undefined}
        >
          <path
            d="M58.2 25.8 L60 13.4 C60.2 11.7 58.3 10.6 56.9 11.5 L48.5 17.5"
            fill="var(--sf-mascot-body)"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M56.8 21.8 L57.6 15.2 L51.9 18.8 Z" fill="var(--sf-mascot-ear)" />
        </g>

        {/* Head */}
        <path
          d="M27.8 29.5 C27.8 21.3 34.4 16.5 44 16.5 C53.6 16.5 60.2 21.3 60.2 29.5 C60.2 38.2 53.6 43.2 44 43.2 C34.4 43.2 27.8 38.2 27.8 29.5 Z"
          fill="var(--sf-mascot-body)"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="2"
        />

        {/* Forehead stripes */}
        <path
          d="M44 17 v3.5 M40.6 17.6 l0.6 2.6 M47.4 17.6 l-0.6 2.6"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.3"
        />

        {/* Whiskers */}
        <path
          d="M22.5 31.6 L27.6 32.3 M23.3 35.6 L28.2 34.8 M65.5 31.6 L60.4 32.3 M64.7 35.6 L59.8 34.8"
          stroke="var(--sf-mascot-stroke)"
          strokeWidth="1.45"
          strokeLinecap="round"
          opacity="0.52"
        />

        {/* Cheeks */}
        <ellipse
          cx="33.5"
          cy="34.2"
          rx="2.8"
          ry="1.5"
          fill="var(--sf-mascot-blush)"
          opacity={isPlaying || isPleased ? 0.95 : 0.45}
        />
        <ellipse
          cx="54.5"
          cy="34.2"
          rx="2.8"
          ry="1.5"
          fill="var(--sf-mascot-blush)"
          opacity={isPlaying || isPleased ? 0.95 : 0.45}
        />

        {/* Eyes */}
        {openEyesClass ? (
          <g className={openEyesClass}>
            <ellipse cx="37.2" cy="29.4" rx="2.3" ry="2.7" fill="var(--sf-mascot-stroke)" />
            <ellipse cx="50.8" cy="29.4" rx="2.3" ry="2.7" fill="var(--sf-mascot-stroke)" />
            <circle cx="38" cy="28.3" r="0.85" fill="var(--sf-mascot-body)" />
            <circle cx="51.6" cy="28.3" r="0.85" fill="var(--sf-mascot-body)" />
          </g>
        ) : isThinking ? (
          <g>
            <ellipse cx="38" cy="28.6" rx="2.2" ry="2.6" fill="var(--sf-mascot-stroke)" />
            <ellipse cx="51.6" cy="28.6" rx="2.2" ry="2.6" fill="var(--sf-mascot-stroke)" />
            <circle cx="38.8" cy="27.6" r="0.8" fill="var(--sf-mascot-body)" />
            <circle cx="52.4" cy="27.6" r="0.8" fill="var(--sf-mascot-body)" />
          </g>
        ) : isPleased ? (
          <g stroke="var(--sf-mascot-stroke)" strokeWidth="2.1" strokeLinecap="round">
            <path d="M34.2 30.2 Q37.2 26.6 40.2 30.2" />
            <path d="M47.8 30.2 Q50.8 26.6 53.8 30.2" />
          </g>
        ) : (
          <g>
            <path
              d="M34.2 26.4 L39.4 24.8 M53.8 26.4 L48.6 24.8"
              stroke="var(--sf-mascot-stroke)"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <circle cx="37.2" cy="30.2" r="2.35" fill="var(--sf-mascot-stroke)" />
            <circle cx="50.8" cy="30.2" r="2.35" fill="var(--sf-mascot-stroke)" />
            <circle cx="38" cy="29.3" r="0.85" fill="var(--sf-mascot-body)" />
            <circle cx="51.6" cy="29.3" r="0.85" fill="var(--sf-mascot-body)" />
          </g>
        )}

        {/* Nose and mouth */}
        <path
          d="M42.5 32.8 L45.5 32.8 L44 34.5 Z"
          fill={isWorried ? 'var(--sf-danger)' : 'var(--sf-mascot-collar)'}
        />
        {isPlaying || isPleased ? (
          <path
            d="M40.6 35.8 Q42.3 37.9 44 35.8 Q45.7 37.9 47.4 35.8"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        ) : isWorried ? (
          <path
            d="M41.4 37.2 Q44 35.4 46.6 37.2"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M41.6 35.8 Q42.8 37.1 44 35.8 Q45.2 37.1 46.4 35.8"
            stroke="var(--sf-mascot-stroke)"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        )}
      </g>
    </g>
  );
}

function IllustrationCatSvg({ mood, size, petPhase }: { mood: CatMood; size: number; petPhase: CatPetPhase }) {
  const isPlaying = petPhase === 'playing';
  const accent = MOOD_ACCENT[isPlaying ? 'pleased' : mood];
  const height = Math.round((size * 76) / 88);

  if (mood === 'sleeping') {
    return (
      <svg
        width={size}
        height={height}
        viewBox="0 0 88 76"
        fill="none"
        aria-hidden="true"
        className="shrink-0 overflow-visible"
      >
        <circle cx="44" cy="40" r="29" fill={accent.glow} />
        <ellipse
          cx="44"
          cy="65"
          rx="28"
          ry="4.8"
          fill="var(--sf-mascot-shadow)"
          className={isPlaying ? 'sf-pet-shadow-sleep' : undefined}
        />

        <CurledCatBody petPhase={petPhase} />

        {isPlaying && (
          <SittingCatBody mood="pleased" petPhase={petPhase} fromSleeping />
        )}

        {!isPlaying && (
          <>
            <text
              x="52"
              y="24"
              fill="var(--sf-text-muted)"
              fontSize="10"
              fontWeight="700"
              className="sf-cat-zzz-1"
            >
              z
            </text>
            <text
              x="61"
              y="16"
              fill="var(--sf-text-faint)"
              fontSize="12.5"
              fontWeight="700"
              className="sf-cat-zzz-2"
            >
              z
            </text>
          </>
        )}

        {isPlaying && (
          <g className="sf-pet-spark">
            <path
              d="M68 12 L69.4 15.2 L72.6 16.6 L69.4 18 L68 21.2 L66.6 18 L63.4 16.6 L66.6 15.2 Z"
              fill="var(--sf-mascot-bell)"
            />
            <circle cx="21" cy="19" r="2" fill="var(--sf-mascot-collar)" opacity="0.7" />
          </g>
        )}
      </svg>
    );
  }

  const isListening = mood === 'listening' && !isPlaying;
  const isThinking = mood === 'thinking' && !isPlaying;
  const isPleased = mood === 'pleased' && !isPlaying;
  const isWorried = mood === 'worried' && !isPlaying;

  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 88 76"
      fill="none"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <circle cx="44" cy="39" r="30" fill={accent.glow} />
      <ellipse cx="44" cy="67" rx="22" ry="4.5" fill="var(--sf-mascot-shadow)" />

      <SittingCatBody mood={mood} petPhase={petPhase} fromSleeping={false} />

      {isListening && (
        <g className="sf-cat-wave" stroke="var(--sf-ok)" strokeWidth="1.7" strokeLinecap="round">
          <path d="M64.5 16.5 Q67.5 19.5 64.5 22.5" />
          <path d="M68.5 14 Q72.5 19.5 68.5 25" opacity="0.6" />
        </g>
      )}

      {isThinking && (
        <g fill="var(--sf-accent)">
          <circle cx="64" cy="18" r="1.8" className="sf-paw-dot" style={{ animationDelay: '0ms' }} />
          <circle cx="69" cy="13.5" r="2.2" className="sf-paw-dot" style={{ animationDelay: '180ms' }} />
          <circle cx="74.5" cy="9" r="2.6" className="sf-paw-dot" style={{ animationDelay: '360ms' }} />
        </g>
      )}

      {(isPleased || isPlaying) && (
        <g className={isPlaying ? 'sf-pet-spark' : 'sf-cat-spark'}>
          <path
            d="M68 12 L69.4 15.2 L72.6 16.6 L69.4 18 L68 21.2 L66.6 18 L63.4 16.6 L66.6 15.2 Z"
            fill="var(--sf-mascot-bell)"
          />
          <circle cx="21" cy="19" r="2" fill="var(--sf-mascot-collar)" opacity="0.7" />
        </g>
      )}

      {isWorried && (
        <path
          d="M66 15 C66 15 69.5 19.2 69.5 21.4 C69.5 23.3 67.9 24.8 66 24.8 C64.1 24.8 62.5 23.3 62.5 21.4 C62.5 19.2 66 15 66 15 Z"
          fill="var(--sf-accent)"
          opacity="0.7"
        />
      )}
    </svg>
  );
}

/** Tisha, the Studios mascot. Its mood follows the assistant's state; a click pets it. */
export function CatMascot({
  mood,
  variant = 'illustration',
  size = variant === 'badge' ? 22 : 68,
  interactive = false,
  glanceKey = null,
  petKey = 0,
  label,
  onMouseDown,
  className = '',
}: CatMascotProps) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [petPhase, setPetPhase] = useState<CatPetPhase>('idle');
  const [petSeqKey, setPetSeqKey] = useState(0);
  const [prevPetKey, setPrevPetKey] = useState(petKey);
  const [prevGlanceKey, setPrevGlanceKey] = useState(glanceKey);
  const [glancing, setGlancing] = useState(false);
  const [glanceSeq, setGlanceSeq] = useState(0);

  if (petKey !== prevPetKey) {
    setPrevPetKey(petKey);
    if (petKey > 0 && petPhase === 'idle') {
      setGlancing(false);
      setPetSeqKey((k) => k + 1);
      setPetPhase(prefersReducedMotion() ? 'blink' : 'playing');
    }
  }

  if (glanceKey !== prevGlanceKey) {
    setPrevGlanceKey(glanceKey);
    const hasTrigger =
      glanceKey !== null && glanceKey !== undefined && glanceKey !== 0 && glanceKey !== '';
    if (hasTrigger && variant === 'badge' && petPhase === 'idle' && !prefersReducedMotion()) {
      setGlancing(true);
      setGlanceSeq((s) => s + 1);
    }
  }

  useEffect(() => {
    if (!glancing) return;
    const timer = window.setTimeout(() => {
      setGlancing(false);
    }, CAT_GLANCE_MS);
    return () => window.clearTimeout(timer);
  }, [glancing, glanceSeq]);

  useEffect(() => {
    if (petPhase === 'idle') return;
    const duration = petPhase === 'blink' ? CAT_PET_REDUCED_BLINK_MS : CAT_PET_SEQUENCE_MS;
    const timer = window.setTimeout(() => {
      setPetPhase('idle');
    }, duration);
    return () => window.clearTimeout(timer);
  }, [petPhase, petSeqKey]);

  const handlePet = useCallback(() => {
    if (petPhase !== 'idle') return;
    setGlancing(false);
    setPetSeqKey((k) => k + 1);
    setPetPhase(prefersReducedMotion(hostRef.current) ? 'blink' : 'playing');
  }, [petPhase]);

  const effectiveMood: CatMood = petPhase === 'playing' ? 'pleased' : mood;
  const activeGlance = glancing && mood === 'thinking' && petPhase === 'idle';
  const svg =
    variant === 'badge' ? (
      <BadgeCatSvg
        key={petSeqKey}
        mood={mood}
        size={size}
        petPhase={petPhase}
        glancing={activeGlance}
        glanceSeq={glanceSeq}
      />
    ) : (
      <IllustrationCatSvg key={petSeqKey} mood={mood} size={size} petPhase={petPhase} />
    );

  if (!interactive) {
    return (
      <span
        ref={hostRef}
        data-sf-mascot="true"
        data-sf-mascot-mood={effectiveMood}
        data-sf-mascot-pet={petPhase === 'idle' ? undefined : petPhase}
        data-sf-mascot-glance={activeGlance ? 'true' : undefined}
        className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      >
        {svg}
      </span>
    );
  }

  return (
    <span ref={hostRef} className={`relative inline-flex shrink-0 items-center justify-center ${className}`}>
      <button
        type="button"
        data-sf-mascot="true"
        data-sf-mascot-mood={effectiveMood}
        data-sf-mascot-pet={petPhase === 'idle' ? undefined : petPhase}
        data-sf-mascot-glance={activeGlance ? 'true' : undefined}
        aria-label={label}
        onMouseDown={onMouseDown}
        onClick={handlePet}
        className="sf-btn-tactile inline-flex cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sf-accent)]"
      >
        {svg}
      </button>
    </span>
  );
}

/** Three pulsing dots shown while an answer is being prepared. */
export function PawDots({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden="true" data-sf-paw-dots="true" className={`inline-flex items-center gap-1 ${className}`}>
      {[0, 1, 2].map((i) => (
        <svg
          key={i}
          width="11"
          height="11"
          viewBox="0 0 14 14"
          fill="var(--sf-accent)"
          className="sf-paw-dot"
          style={{ animationDelay: `${i * 180}ms` }}
        >
          <ellipse cx="7" cy="9.2" rx="3.1" ry="2.4" />
          <circle cx="3.6" cy="5.7" r="1.25" />
          <circle cx="6.2" cy="4.2" r="1.25" />
          <circle cx="8.9" cy="4.4" r="1.25" />
          <circle cx="10.8" cy="6.4" r="1.15" />
        </svg>
      ))}
    </span>
  );
}

interface ConfettiSpec {
  id: number;
  dx: string;
  dy: string;
  rot: string;
  delay: string;
  color: string;
  kind: 'paw' | 'spark';
}

const CELEBRATION_PIECES: ReadonlyArray<ConfettiSpec> = [
  { id: 0, dx: '-34px', dy: '-26px', rot: '-22deg', delay: '0ms', color: 'var(--sf-teal)', kind: 'paw' },
  { id: 1, dx: '-14px', dy: '-38px', rot: '16deg', delay: '50ms', color: 'var(--sf-accent)', kind: 'spark' },
  { id: 2, dx: '12px', dy: '-40px', rot: '-14deg', delay: '80ms', color: 'var(--sf-magenta)', kind: 'paw' },
  { id: 3, dx: '34px', dy: '-28px', rot: '26deg', delay: '40ms', color: 'var(--sf-mascot-bell)', kind: 'spark' },
  { id: 4, dx: '-24px', dy: '-14px', rot: '-30deg', delay: '110ms', color: 'var(--sf-indigo)', kind: 'spark' },
  { id: 5, dx: '26px', dy: '-16px', rot: '20deg', delay: '90ms', color: 'var(--sf-teal)', kind: 'paw' },
];

/** A short burst of paw prints and sparkles after a connection is saved. */
export function PawCelebration({ burstKey }: { burstKey: number }) {
  if (burstKey <= 0) return null;

  return (
    <span
      key={burstKey}
      aria-hidden="true"
      data-sf-celebration="true"
      className="pointer-events-none absolute inset-0 overflow-visible"
    >
      {CELEBRATION_PIECES.map((piece) => {
        const style = {
          left: '50%',
          top: '50%',
          animationDelay: piece.delay,
          '--sf-dx': piece.dx,
          '--sf-dy': piece.dy,
          '--sf-rot': piece.rot,
        } as CSSProperties;
        return (
          <svg
            key={piece.id}
            width="13"
            height="13"
            viewBox="0 0 14 14"
            fill={piece.color}
            style={style}
            className="sf-confetti-piece absolute -ml-1.5 -mt-1.5"
          >
            {piece.kind === 'paw' ? (
              <>
                <ellipse cx="7" cy="9.2" rx="3" ry="2.3" />
                <circle cx="3.8" cy="5.8" r="1.2" />
                <circle cx="6.2" cy="4.3" r="1.2" />
                <circle cx="8.8" cy="4.5" r="1.2" />
                <circle cx="10.7" cy="6.4" r="1.1" />
              </>
            ) : (
              <path d="M7 1.5 L8.4 5.6 L12.5 7 L8.4 8.4 L7 12.5 L5.6 8.4 L1.5 7 L5.6 5.6 Z" />
            )}
          </svg>
        );
      })}
    </span>
  );
}
