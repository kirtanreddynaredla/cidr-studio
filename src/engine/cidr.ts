import { blockSize, formatIPv4, ok, parseIPv4, type Result } from './ipv4'

/** A CIDR block: `start` is the network address (always aligned to the block). */
export interface Cidr {
  readonly start: number
  readonly prefix: number
}

export interface Interval {
  /** inclusive */
  readonly start: number
  /** inclusive */
  readonly end: number
}

export const cidrSize = (c: Cidr): number => blockSize(c.prefix)
export const cidrEnd = (c: Cidr): number => c.start + blockSize(c.prefix) - 1
export const cidrToString = (c: Cidr): string => `${formatIPv4(c.start)}/${c.prefix}`
export const cidrInterval = (c: Cidr): Interval => ({ start: c.start, end: cidrEnd(c) })
export const cidrEquals = (a: Cidr, b: Cidr): boolean => a.start === b.start && a.prefix === b.prefix

export function isAligned(start: number, prefix: number): boolean {
  return start % blockSize(prefix) === 0
}

export function makeCidr(start: number, prefix: number): Cidr {
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) throw new RangeError(`Invalid prefix ${prefix}`)
  if (!Number.isInteger(start) || start < 0 || start > 0xffffffff) throw new RangeError(`Invalid address ${start}`)
  if (!isAligned(start, prefix)) throw new RangeError(`${formatIPv4(start)}/${prefix} is not aligned to its prefix`)
  return { start, prefix }
}

export type CidrErrorCode = 'format' | 'address' | 'prefix' | 'misaligned'
export type CidrParseError = {
  ok: false
  code: CidrErrorCode
  error: string
  /** For misaligned input: the correctly aligned block that contains the address. */
  suggestion?: Cidr
}

export interface ParseCidrOptions {
  /** Accept a bare address as a /32 host route. Default false. */
  allowBareHost?: boolean
}

/** Strict CIDR parser: rejects misaligned host bits rather than silently masking them. */
export function parseCidr(text: string, opts: ParseCidrOptions = {}): { ok: true; value: Cidr } | CidrParseError {
  const t = text.trim()
  if (!t) return { ok: false, code: 'format', error: 'Enter a CIDR such as 10.0.0.0/16' }
  const slash = t.indexOf('/')
  let addrText = t
  let prefix = 32
  if (slash === -1) {
    if (!opts.allowBareHost) return { ok: false, code: 'format', error: `"${t}" is missing a prefix length (e.g. ${t}/24)` }
  } else {
    addrText = t.slice(0, slash)
    const pText = t.slice(slash + 1).trim()
    if (!/^\d{1,2}$/.test(pText)) return { ok: false, code: 'prefix', error: `"${pText}" is not a valid prefix length (0–32)` }
    prefix = Number(pText)
    if (prefix > 32) return { ok: false, code: 'prefix', error: `Prefix /${prefix} is out of range (0–32)` }
  }
  const addr: Result<number> = parseIPv4(addrText)
  if (!addr.ok) return { ok: false, code: 'address', error: addr.error }
  if (!isAligned(addr.value, prefix)) {
    const network = addr.value - (addr.value % blockSize(prefix))
    return {
      ok: false,
      code: 'misaligned',
      error: `${formatIPv4(addr.value)}/${prefix} has host bits set; the network address for this prefix is ${formatIPv4(network)}/${prefix}`,
      suggestion: { start: network, prefix },
    }
  }
  return ok<Cidr>({ start: addr.value, prefix })
}

export function contains(outer: Cidr, inner: Cidr): boolean {
  return inner.prefix >= outer.prefix && inner.start >= outer.start && cidrEnd(inner) <= cidrEnd(outer)
}

export function containsAddress(c: Cidr, addr: number): boolean {
  return addr >= c.start && addr <= cidrEnd(c)
}

export function overlaps(a: Cidr, b: Cidr): boolean {
  return a.start <= cidrEnd(b) && b.start <= cidrEnd(a)
}

/** Parent block (one bit shorter), or null for /0. */
export function parentOf(c: Cidr): Cidr | null {
  if (c.prefix === 0) return null
  const p = c.prefix - 1
  return { start: c.start - (c.start % blockSize(p)), prefix: p }
}

/** The sibling that shares a parent with `c`, or null for /0. */
export function siblingOf(c: Cidr): Cidr | null {
  if (c.prefix === 0) return null
  const size = blockSize(c.prefix)
  const isLower = c.start % (size * 2) === 0
  return { start: isLower ? c.start + size : c.start - size, prefix: c.prefix }
}

/** The two halves of a block, or null for /32. */
export function halves(c: Cidr): [Cidr, Cidr] | null {
  if (c.prefix === 32) return null
  const p = c.prefix + 1
  return [
    { start: c.start, prefix: p },
    { start: c.start + blockSize(p), prefix: p },
  ]
}

export function compareCidr(a: Cidr, b: Cidr): number {
  return a.start - b.start || a.prefix - b.prefix
}

/** Number of child blocks produced by splitting `c` to `newPrefix`. */
export function splitCount(c: Cidr, newPrefix: number): number {
  return 2 ** (newPrefix - c.prefix)
}

export const MAX_SPLIT_CHILDREN = 4096

/** Split a block into equal blocks of `newPrefix`. Throws for invalid requests. */
export function splitCidr(c: Cidr, newPrefix: number): Cidr[] {
  if (!Number.isInteger(newPrefix) || newPrefix <= c.prefix || newPrefix > 32) {
    throw new RangeError(`Cannot split ${cidrToString(c)} into /${newPrefix}`)
  }
  const n = splitCount(c, newPrefix)
  if (n > MAX_SPLIT_CHILDREN) throw new RangeError(`Splitting ${cidrToString(c)} into /${newPrefix} would create ${n.toLocaleString('en-US')} blocks (limit ${MAX_SPLIT_CHILDREN})`)
  const step = blockSize(newPrefix)
  const out: Cidr[] = []
  for (let i = 0; i < n; i++) out.push({ start: c.start + i * step, prefix: newPrefix })
  return out
}

/** Whether a set of blocks are exactly the two children of their common parent. */
export function areSiblings(a: Cidr, b: Cidr): boolean {
  const s = siblingOf(a)
  return s !== null && cidrEquals(s, b)
}

/** Smallest single CIDR that contains both blocks. */
export function commonAncestor(a: Cidr, b: Cidr): Cidr {
  let p = Math.min(a.prefix, b.prefix)
  for (; p > 0; p--) {
    const size = blockSize(p)
    if (Math.floor(a.start / size) === Math.floor(b.start / size)) break
  }
  const size = blockSize(p)
  return { start: a.start - (a.start % size), prefix: p }
}
