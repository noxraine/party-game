// Артефакты раннера: CSV по прогонам, JSON с агрегатами и порогами.
// Пороги kind='code' (расхождение с формулой кода) валят процесс;
// kind='design' помечаются escalate/fail-design и уходят аналитику.
import fs from 'node:fs';
import path from 'node:path';

export type Row = Record<string, string | number | boolean | null>;

export interface Threshold {
  id: string;
  kind: 'code' | 'design';
  status: 'pass' | 'fail' | 'escalate';
  detail: string;
}

export interface StudyResult {
  study: string;
  rows: Row[];
  thresholds: Threshold[];
  meta: Record<string, unknown>;
}

export function addThreshold(
  list: Threshold[],
  id: string,
  kind: 'code' | 'design',
  ok: boolean,
  detail: string,
): void {
  list.push({ id, kind, status: ok ? 'pass' : kind === 'code' ? 'fail' : 'escalate', detail });
}

export function studyVerdict(thresholds: Threshold[]): 'pass' | 'fail' | 'escalate' {
  if (thresholds.some((t) => t.kind === 'code' && t.status === 'fail')) return 'fail';
  if (thresholds.some((t) => t.status === 'escalate')) return 'escalate';
  return 'pass';
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Row[]): string {
  const headers: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!headers.includes(key)) headers.push(key);
    }
  }
  const lines = [headers.join(',')];
  for (const row of rows) lines.push(headers.map((h) => csvCell(row[h])).join(','));
  return lines.join('\n') + '\n';
}

export function writeStudy(result: StudyResult, outDir: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${result.study}.csv`), toCsv(result.rows));
  const json = {
    study: result.study,
    ...result.meta,
    thresholds: result.thresholds,
    verdict: studyVerdict(result.thresholds),
  };
  fs.writeFileSync(path.join(outDir, `${result.study}.json`), JSON.stringify(json, null, 2) + '\n');
}

// Хи-квадрат равномерности для двух исходов, df=1, alpha=0.05.
export const CHI2_DF1_A005 = 3.841;
export function chi2TwoWay(a: number, b: number): number {
  const expected = (a + b) / 2;
  if (expected === 0) return 0;
  return ((a - expected) ** 2 + (b - expected) ** 2) / expected;
}

export function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length;
}

export function share(xs: boolean[]): number {
  return xs.length === 0 ? 0 : xs.filter(Boolean).length / xs.length;
}
