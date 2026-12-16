function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => normalize(entry));
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const entry = source[key];
      if (entry === undefined) continue;
      sorted[key] = normalize(entry);
    }
    return sorted;
  }
  return value;
}

/** Deterministic JSON stringification used for content hashes. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(normalize(value));
}
