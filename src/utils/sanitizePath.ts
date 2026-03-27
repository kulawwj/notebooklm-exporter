const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9"
]);

export function sanitizePathSegment(input: string, fallback = "untitled"): string {
  const trimmed = input.trim();
  const normalized = trimmed
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .slice(0, 120);

  if (!normalized) {
    return fallback;
  }

  if (WINDOWS_RESERVED_NAMES.has(normalized.toUpperCase())) {
    return `${normalized}_file`;
  }

  return normalized;
}
