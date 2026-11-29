export function modelDescription(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const description = value.trim().replace(/\s+/g, ' ');
  if (!description) return;
  if (description.length <= 180) return description;
  const prefix = description.slice(0, 179);
  const boundary = prefix.lastIndexOf(' ');
  return `${boundary > 0 ? prefix.slice(0, boundary) : prefix}…`;
}
