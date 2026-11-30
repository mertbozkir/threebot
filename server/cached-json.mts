import { promises as fs, type BigIntStats } from "node:fs";

const signature = (stat: BigIntStats) =>
  `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;

export function createJsonCache() {
  const cache = new Map<string, { signature: string; birthtimeMs: number; value: unknown }>();
  return {
    invalidate: (file: string) => cache.delete(file),
    retain(files: ReadonlySet<string>) {
      for (const file of cache.keys()) if (!files.has(file)) cache.delete(file);
    },
    async read(file: string) {
      try {
        const before = await fs.stat(file, { bigint: true });
        const key = signature(before);
        const hit = cache.get(file);
        if (hit?.signature === key) return { value: structuredClone(hit.value), birthtimeMs: hit.birthtimeMs };
        const handle = await fs.open(file, "r");
        try {
          const value: unknown = JSON.parse(await handle.readFile("utf8"));
          const after = await handle.stat({ bigint: true });
          const birthtimeMs = Number(after.birthtimeMs);
          if (key === signature(after)) cache.set(file, { signature: key, birthtimeMs, value: structuredClone(value) });
          else cache.delete(file);
          return { value, birthtimeMs };
        } finally {
          await handle.close();
        }
      } catch (error) {
        cache.delete(file);
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
  };
}

export async function mapMetadata<T, U>(entries: readonly T[], read: (entry: T) => Promise<U>) {
  const batchSize = 16;
  const values: U[] = [];
  for (let start = 0; start < entries.length; start += batchSize) {
    const batch = await Promise.allSettled(entries.slice(start, start + batchSize).map(read));
    for (const result of batch) {
      if (result.status === "rejected") throw result.reason;
      values.push(result.value);
    }
  }
  return values;
}
