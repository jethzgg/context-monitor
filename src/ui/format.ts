import type { Language } from '../shared/types.js';

export function esc(value: unknown): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtNum(
  n: number | undefined,
  lang: Language = 'en'
): string {
  return (n ?? 0).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US');
}

export function fmtCost(n: number | undefined, lang: Language = 'en'): string {
  const val = n ?? 0;
  if (lang === 'vi') {
    if (val > 0 && val < 0.0001) return '<0,0001 US$';
    return `${val.toFixed(4).replace('.', ',')} US$`;
  }
  if (val > 0 && val < 0.0001) return '<$0.0001';
  return `$${val.toFixed(4)}`;
}

export function fmtTime(iso: string | undefined, lang: Language): string {
  if (!iso) return '-';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}
