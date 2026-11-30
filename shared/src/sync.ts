// Целостность синхронизации состояния: детерминированный JSON + FNV-1a 64-bit
// и трекер последовательности room:state. Без зависимостей и Node-API —
// модуль работает и в браузере, и в Node.

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) out[key] = canonicalize(source[key]);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

// Два независимых 32-битных лейна FNV-1a (разные offset basis) вместо BigInt:
// Math.imul + >>> 0 детерминированы в браузере и Node и на порядок быстрее
// на больших payload (data-URL рисунков).
const FNV32_PRIME = 0x01000193;
const FNV32_OFFSET_A = 0x811c9dc5;
const FNV32_OFFSET_B = 0xcbf29ce4;

export function hashState(value: unknown): string {
  const text = canonicalJson(value);
  let a = FNV32_OFFSET_A;
  let b = FNV32_OFFSET_B;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, FNV32_PRIME) >>> 0;
    b = Math.imul(b ^ code, FNV32_PRIME) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

export interface StateMeta {
  seq: number;
  hash: string;
  full: boolean;
}

export type SyncStatus =
  | 'ok'
  | 'resynced'
  | 'gap'
  | 'stale'
  | 'hash_mismatch'
  | 'no_meta';

export interface SyncResult {
  status: SyncStatus;
  expected?: number;
}

export class SyncTracker {
  private seq: number | null = null;
  private awaitingResync = false;

  get lastSeq(): number | null {
    return this.seq;
  }

  accept(state: unknown, meta?: StateMeta): SyncResult {
    if (!meta) return { status: 'no_meta' };
    if (hashState(state) !== meta.hash) return { status: 'hash_mismatch' };
    if (meta.full && (this.seq === null || meta.seq >= this.seq)) {
      this.seq = meta.seq;
      this.awaitingResync = false;
      return { status: 'resynced' };
    }
    if (this.awaitingResync) {
      return { status: 'gap', expected: (this.seq ?? 0) + 1 };
    }
    if (this.seq === null) {
      this.seq = meta.seq;
      return { status: 'ok' };
    }
    if (meta.seq === this.seq + 1) {
      this.seq = meta.seq;
      return { status: 'ok' };
    }
    if (meta.seq > this.seq + 1) {
      this.awaitingResync = true;
      return { status: 'gap', expected: this.seq + 1 };
    }
    return { status: 'stale' };
  }

  reset(): void {
    this.seq = null;
    this.awaitingResync = false;
  }
}
