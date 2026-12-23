import type { OcrClient, OcrResult } from './client';
import type { OcrLanguage } from './messages';
import { regionPixels, type RegionFraction } from './preprocess';
import { labelKey, skipsLabel, structureScreenText, type OcrBox, type OcrLine } from './structure';

export async function decodeCaptureBitmap(dataUrl: string): Promise<ImageBitmap> {
  const comma = dataUrl.indexOf(',');
  const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/jpeg';
  const bytes = Uint8Array.from(atob(dataUrl.slice(comma + 1)), (char) => char.charCodeAt(0));
  return createImageBitmap(new Blob([bytes], { type }));
}

/** The rows of the options, and one more right below them that may be a lost option. The rest of the page does not count. */
function optionRows(lines: OcrLine[], box: OcrBox, count: number): OcrLine[] {
  const step = (box.y1 - box.y0) / count;
  return lines.filter(({ box: b }) => {
    const height = b.y1 - b.y0;
    return Math.abs(b.x0 - box.x0) < 2 * height ? b.y1 > box.y0 && b.y0 < box.y1 + step
      : b.x0 > box.x0 && b.x0 < box.x1 && b.y1 > box.y0 && b.y0 < box.y1;
  });
}

function inspect(lines: OcrLine[]) {
  const structured = structureScreenText(lines);
  const options = structured?.text.options ?? [];
  const prompt = lines.findLastIndex(l => /[?:？]\s*$|select all|выберите все|оберіть усі/iu.test(l.text));
  const rows = structured?.optionsBox ? optionRows(lines, structured.optionsBox, options.length)
    : prompt >= 0 ? lines.slice(prompt + 1) : [];
  const labelled = options.filter(o => o.label);
  const labels = labelled.map(o => labelKey(o.label));
  const missing = labels.length > 0 && (labels.length !== options.length ||
    /^[2-9]$/.test(labels[0]!) || skipsLabel(labelled.map(o => o.label)));
  const suspectMath = options.some(o => /^(?:[a-z]\d+|[Vv][a-z]|[a-z]\?)$/.test(o.text.trim())) &&
    options.some(o => /[()+*/=^?]/.test(o.text));
  const weak = rows.some(l => l.confidence < 45 && l.text.trim().length > 1);
  const possibleList = options.length >= 2 || (prompt >= 0 && rows.filter(r => /[A-Za-zА-Яа-я][.)]/u.test(r.text)).length >= 2);
  return { options, count: options.length, retry: possibleList && (weak || missing || suspectMath || !options.length) };
}

/** One tighter read for text-only providers. Never include pixels outside the selected tile. */
export async function verifyChoices(first: OcrResult, image: string, client: OcrClient, languages: OcrLanguage[],
  region?: RegionFraction, decode = decodeCaptureBitmap): Promise<OcrResult | null> {
  const check = inspect(first.lines);
  if (!check.retry) return first;
  try {
    const bitmap = await decode(image);
    const { width, height } = bitmap;
    bitmap.close();
    const tile = regionPixels(width, height, region);
    const boxes = first.lines.map(l => l.box);
    const left = Math.max(tile.x, Math.min(...boxes.map(b => b.x0)) - 24);
    const top = Math.max(tile.y, Math.min(...boxes.map(b => b.y0)) - 24);
    const right = Math.min(tile.x + tile.width, Math.max(...boxes.map(b => b.x1)) + 48);
    const bottom = Math.min(tile.y + tile.height, Math.max(...boxes.map(b => b.y1)) + 48);
    const second = await client.read(image, {
      x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height,
    }, languages);
    if (!second) return null;
    const reread = inspect(second.lines);
    if (reread.retry || reread.count < Math.max(2, check.count)) return null;
    // A plausible label on the second pass does not resolve a conflicting
    // body. Especially for short symbols one changed character can invert the answer.
    const normalize = (value: string) => value.toLowerCase().replace(/\s/g, '');
    for (const option of check.options) {
      if (!option.label) continue;
      const again = reread.options.find(o => labelKey(o.label) === labelKey(option.label));
      if (!again) return null;
      if (normalize(again.text) !== normalize(option.text) && !/[√²³^]/.test(again.text)) return null;
    }
    return second;
  } catch {
    return null;
  }
}
