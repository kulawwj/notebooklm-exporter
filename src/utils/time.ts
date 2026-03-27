export function nowIso(): string {
  return new Date().toISOString();
}

export function toFileTimestamp(value: Date = new Date()): string {
  return value.toISOString().replace(/[:.]/g, "-");
}
