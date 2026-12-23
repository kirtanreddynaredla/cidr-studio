import type { Allocation } from '@/engine/model'

export const PALETTE = ['#2563eb', '#0d9488', '#d97706', '#9333ea', '#db2777', '#16a34a', '#0891b2', '#ea580c', '#4f46e5', '#65a30d'] as const

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Colour for an allocation: explicit override, else stable per purpose (or per name when no purpose). */
export function allocColor(a: Pick<Allocation, 'color' | 'purpose' | 'name'>): string {
  if (a.color) return a.color
  const key = a.purpose.trim().toLowerCase() || '—'
  return PALETTE[hash(key) % PALETTE.length]
}

export const STATUS_COLORS = {
  invalid: '#dc2626',
  overlap: '#dc2626',
  'out-of-range': '#ea580c',
} as const
