export function pluralSlavic(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/** The count with the matching noun form: `2 файла`. */
export function formatSlavicCount(count: number, one: string, few: string, many: string): string {
  return `${count} ${pluralSlavic(count, one, few, many)}`;
}

export function formatCompactCount(count: number): string {
  const safe = Math.max(0, Math.round(count));
  if (safe >= 1_000_000) {
    const millions = safe / 1_000_000;
    return `~${millions >= 10 ? Math.round(millions) : Number(millions.toFixed(1))}M`;
  }
  if (safe >= 1_000) {
    const thousands = safe / 1_000;
    return `~${thousands >= 10 ? Math.round(thousands) : Number(thousands.toFixed(1))}k`;
  }
  return String(safe);
}

export function formatDurationParts(
  ms: number,
  units: { sec: string; min: string; hour: string },
): string {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} ${units.sec}`;
  const totalMinutes = Math.ceil(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} ${units.min}`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} ${units.hour} ${minutes} ${units.min}` : `${hours} ${units.hour}`;
}

/** Section-by-section overrides of a strings object: each listed section replaces only the keys it names. */
export type StringOverrides<T> = { [K in keyof T]?: Partial<T[K]> };

export function withOverrides<T extends object>(base: T, overrides: StringOverrides<T>): T {
  const merged = { ...base } as Record<string, unknown>;
  for (const [key, section] of Object.entries(overrides)) {
    merged[key] = { ...(merged[key] as object), ...(section as object) };
  }
  return merged as T;
}
