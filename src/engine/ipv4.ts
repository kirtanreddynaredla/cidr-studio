/**
 * IPv4 primitives. All addresses are unsigned 32-bit integers held in a JS
 * `number` (exactly representable; no floating-point rounding is involved in
 * any boundary calculation). `ip-num` is used for strict dotted-quad parsing.
 */
import { IPv4 } from 'ip-num'

export const MAX_IPV4 = 0xffffffff
export const ADDRESS_SPACE = 2 ** 32

export type Ok<T> = { ok: true; value: T }
export type Err<C extends string = string> = { ok: false; code: C; error: string }
export type Result<T, C extends string = string> = Ok<T> | Err<C>

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value })
export const err = <C extends string>(code: C, error: string): Err<C> => ({ ok: false, code, error })

const DOTTED_QUAD = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** Parse a strict dotted-quad IPv4 address (no leading zeros, no short forms). */
export function parseIPv4(text: string): Result<number, 'format' | 'octet' | 'leading-zero'> {
  const t = text.trim()
  const m = DOTTED_QUAD.exec(t)
  if (!m) return err('format', `"${t}" is not a dotted-quad IPv4 address (expected a.b.c.d)`)
  for (let i = 1; i <= 4; i++) {
    const oct = m[i]
    if (oct.length > 1 && oct.startsWith('0')) {
      return err('leading-zero', `Octet "${oct}" has a leading zero, which is ambiguous (octal); remove it`)
    }
    if (Number(oct) > 255) return err('octet', `Octet "${oct}" is greater than 255`)
  }
  try {
    return ok(Number(IPv4.fromDecimalDottedString(t).getValue()))
  } catch {
    return err('format', `"${t}" is not a valid IPv4 address`)
  }
}

export function formatIPv4(n: number): string {
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`
}

/** Number of addresses in a block of the given prefix length. */
export function blockSize(prefix: number): number {
  return 2 ** (32 - prefix)
}

/** Netmask as unsigned integer. */
export function maskInt(prefix: number): number {
  return prefix === 0 ? 0 : (MAX_IPV4 << (32 - prefix)) >>> 0
}

export function maskString(prefix: number): string {
  return formatIPv4(maskInt(prefix))
}

export function wildcardString(prefix: number): string {
  return formatIPv4((~maskInt(prefix)) >>> 0)
}
