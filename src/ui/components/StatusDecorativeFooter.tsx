import { useId } from 'react';

interface ConstellationStar {
  left: string;
  top: number;
  size: number;
  color: string;
  delay: string;
}

const CONSTELLATION_STARS: readonly ConstellationStar[] = [
  { left: '14%', top: 10, size: 8, color: 'var(--sf-accent)', delay: '0s' },
  { left: '31%', top: 5, size: 10, color: 'var(--sf-indigo)', delay: '-1.1s' },
  { left: '50%', top: 2, size: 11, color: 'var(--sf-magenta)', delay: '-2.3s' },
  { left: '69%', top: 6, size: 9, color: 'var(--sf-teal)', delay: '-3.4s' },
  { left: '86%', top: 11, size: 8, color: 'var(--sf-accent)', delay: '-1.8s' },
];

// Each wave is two identical 400px tiles with matching ends, so looping translateX(-50%) shows no seam.
const PRIMARY_WAVE_STROKE =
  'M0 22.5 C45 18.2 64 16.5 100 16.5 C136 16.5 155 18.2 200 22.5 C245 26.8 264 28.5 300 28.5 C336 28.5 355 26.8 400 22.5 ' +
  'C445 18.2 464 16.5 500 16.5 C536 16.5 555 18.2 600 22.5 C645 26.8 664 28.5 700 28.5 C736 28.5 755 26.8 800 22.5';
const PRIMARY_WAVE_FILL = `${PRIMARY_WAVE_STROKE} L800 37 L0 37 Z`;

const SECONDARY_WAVE_STROKE =
  'M0 24.5 C45 27.7 64 29 100 29 C136 29 155 27.7 200 24.5 C245 21.3 264 20 300 20 C336 20 355 21.3 400 24.5 ' +
  'C445 27.7 464 29 500 29 C536 29 555 27.7 600 24.5 C645 21.3 664 20 700 20 C736 20 755 21.3 800 24.5';
const SECONDARY_WAVE_FILL = `${SECONDARY_WAVE_STROKE} L800 37 L0 37 Z`;

const TERTIARY_WAVE_STROKE =
  'M0 21 C22 18.7 32 17.8 50 17.8 C68 17.8 78 18.7 100 21 C122 23.3 132 24.2 150 24.2 C168 24.2 178 23.3 200 21 ' +
  'C222 18.7 232 17.8 250 17.8 C268 17.8 278 18.7 300 21 C322 23.3 332 24.2 350 24.2 C368 24.2 378 23.3 400 21 ' +
  'C422 18.7 432 17.8 450 17.8 C468 17.8 478 18.7 500 21 C522 23.3 532 24.2 550 24.2 C568 24.2 578 23.3 600 21 ' +
  'C622 18.7 632 17.8 650 17.8 C668 17.8 678 18.7 700 21 C722 23.3 732 24.2 750 24.2 C768 24.2 778 23.3 800 21';

/** The animated wave footer of the popup Status view and onboarding. It is still under reduced motion. */
export function StatusDecorativeFooter({ awake = false }: { awake?: boolean }) {
  const uid = useId().replace(/:/g, '');
  const primaryStrokeId = `${uid}-sf-wave-primary-stroke`;
  const primaryFillId = `${uid}-sf-wave-primary-fill`;
  const secondaryStrokeId = `${uid}-sf-wave-secondary-stroke`;
  const secondaryFillId = `${uid}-sf-wave-secondary-fill`;
  const tertiaryStrokeId = `${uid}-sf-wave-tertiary-stroke`;

  return (
    <footer
      aria-hidden="true"
      data-sf-status-footer="true"
      data-sf-awake={awake ? 'true' : 'false'}
      className="sf-status-footer pointer-events-none relative w-full min-w-0 shrink-0 overflow-hidden select-none"
    >
      <div className="relative h-[38px] w-full min-w-0 overflow-hidden">
        {/* Fades the waves out at both sides */}
        <div className="sf-footer-ribbon-mask absolute inset-0 overflow-hidden">
          {/* Mist */}
          <div className="sf-footer-mist absolute inset-0" />

          {/* Back wave: a thin line */}
          <div className="sf-footer-wave sf-footer-wave-tertiary absolute inset-y-0 left-0 w-[200%]">
            <svg
              viewBox="0 0 800 38"
              preserveAspectRatio="none"
              fill="none"
              className="block h-full w-full"
            >
              <defs>
                <linearGradient
                  id={tertiaryStrokeId}
                  x1="0"
                  y1="0"
                  x2="800"
                  y2="0"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="var(--sf-indigo)" />
                  <stop offset="16.6%" stopColor="var(--sf-teal)" />
                  <stop offset="33.3%" stopColor="var(--sf-accent)" />
                  <stop offset="44%" stopColor="var(--sf-magenta)" />
                  <stop offset="50%" stopColor="var(--sf-indigo)" />
                  <stop offset="66.6%" stopColor="var(--sf-teal)" />
                  <stop offset="83.3%" stopColor="var(--sf-accent)" />
                  <stop offset="94%" stopColor="var(--sf-magenta)" />
                  <stop offset="100%" stopColor="var(--sf-indigo)" />
                </linearGradient>
              </defs>
              <path
                d={TERTIARY_WAVE_STROKE}
                stroke={`url(#${tertiaryStrokeId})`}
                strokeWidth="0.95"
                strokeLinecap="round"
                style={{ strokeOpacity: 'var(--sf-footer-wave-tertiary-opacity)' }}
              />
            </svg>
          </div>

          {/* Middle wave, drifting the other way, with its veil */}
          <div className="sf-footer-wave sf-footer-wave-secondary absolute inset-y-0 left-0 w-[200%]">
            <svg
              viewBox="0 0 800 38"
              preserveAspectRatio="none"
              fill="none"
              className="block h-full w-full"
            >
              <defs>
                <linearGradient
                  id={secondaryStrokeId}
                  x1="0"
                  y1="0"
                  x2="800"
                  y2="0"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="var(--sf-teal)" />
                  <stop offset="16.6%" stopColor="var(--sf-accent)" />
                  <stop offset="33.3%" stopColor="var(--sf-indigo)" />
                  <stop offset="43%" stopColor="var(--sf-magenta)" />
                  <stop offset="50%" stopColor="var(--sf-teal)" />
                  <stop offset="66.6%" stopColor="var(--sf-accent)" />
                  <stop offset="83.3%" stopColor="var(--sf-indigo)" />
                  <stop offset="93%" stopColor="var(--sf-magenta)" />
                  <stop offset="100%" stopColor="var(--sf-teal)" />
                </linearGradient>
                <linearGradient
                  id={secondaryFillId}
                  x1="0"
                  y1="20"
                  x2="0"
                  y2="36"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="var(--sf-teal)" stopOpacity="1" />
                  <stop offset="78%" stopColor="var(--sf-teal)" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="var(--sf-teal)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d={SECONDARY_WAVE_FILL}
                fill={`url(#${secondaryFillId})`}
                style={{ fillOpacity: 'var(--sf-footer-veil-secondary-top)' }}
              />
              <path
                d={SECONDARY_WAVE_STROKE}
                stroke={`url(#${secondaryStrokeId})`}
                strokeWidth="1.25"
                strokeLinecap="round"
                style={{ strokeOpacity: 'var(--sf-footer-wave-secondary-opacity)' }}
              />
            </svg>
          </div>

          {/* Front wave with its veil and glow */}
          <div className="sf-footer-wave sf-footer-wave-primary absolute inset-y-0 left-0 w-[200%]">
            <svg
              viewBox="0 0 800 38"
              preserveAspectRatio="none"
              fill="none"
              className="block h-full w-full"
            >
              <defs>
                <linearGradient
                  id={primaryStrokeId}
                  x1="0"
                  y1="0"
                  x2="800"
                  y2="0"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="var(--sf-accent)" />
                  <stop offset="16.6%" stopColor="var(--sf-indigo)" />
                  <stop offset="33.3%" stopColor="var(--sf-magenta)" />
                  <stop offset="42%" stopColor="var(--sf-teal)" />
                  <stop offset="50%" stopColor="var(--sf-accent)" />
                  <stop offset="66.6%" stopColor="var(--sf-indigo)" />
                  <stop offset="83.3%" stopColor="var(--sf-magenta)" />
                  <stop offset="92%" stopColor="var(--sf-teal)" />
                  <stop offset="100%" stopColor="var(--sf-accent)" />
                </linearGradient>
                <linearGradient
                  id={primaryFillId}
                  x1="0"
                  y1="16"
                  x2="0"
                  y2="36"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="var(--sf-accent)" stopOpacity="1" />
                  <stop offset="52%" stopColor="var(--sf-magenta)" stopOpacity="0.4" />
                  <stop offset="88%" stopColor="var(--sf-magenta)" stopOpacity="0.06" />
                  <stop offset="100%" stopColor="var(--sf-magenta)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d={PRIMARY_WAVE_FILL}
                fill={`url(#${primaryFillId})`}
                style={{ fillOpacity: 'var(--sf-footer-veil-top)' }}
              />
              <path
                d={PRIMARY_WAVE_STROKE}
                stroke={`url(#${primaryStrokeId})`}
                strokeWidth="4.2"
                strokeLinecap="round"
                strokeOpacity="0.18"
              />
              <path
                d={PRIMARY_WAVE_STROKE}
                stroke={`url(#${primaryStrokeId})`}
                strokeWidth="1.5"
                strokeLinecap="round"
                style={{ strokeOpacity: 'var(--sf-footer-wave-primary-opacity)' }}
              />
            </svg>
          </div>

          {/* Shimmer */}
          <div className="sf-footer-shimmer absolute inset-y-0 left-0 w-[44%]" />
        </div>

        {/* Stars, in their own SVG so they stay square at any width */}
        <div className="absolute inset-0">
          {CONSTELLATION_STARS.map((star, index) => (
            <svg
              key={index}
              width={star.size}
              height={star.size}
              viewBox="0 0 16 16"
              fill="none"
              className="sf-star-twinkle absolute overflow-visible"
              style={{
                left: star.left,
                top: `${star.top}px`,
                marginLeft: `${-star.size / 2}px`,
                animationDelay: star.delay,
              }}
            >
              <circle
                cx="8"
                cy="8"
                r="5.6"
                fill={star.color}
                style={{ fillOpacity: 'var(--sf-footer-star-halo)' }}
              />
              <path
                d="M8 1 Q8.75 7.25 15 8 Q8.75 8.75 8 15 Q7.25 8.75 1 8 Q7.25 7.25 8 1 Z"
                fill={star.color}
              />
              <circle cx="8" cy="8" r="1.25" fill="#ffffff" fillOpacity="0.58" />
            </svg>
          ))}
        </div>
      </div>
    </footer>
  );
}
