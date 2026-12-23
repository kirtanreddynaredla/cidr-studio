/**
 * Subnet semantics: Standard (conventional / RFC 3021) and AWS VPC.
 * Everything here is derived from the CIDR; nothing is hard-coded per prefix.
 */
import { type Cidr, cidrEnd, cidrSize } from './cidr'
import { err, formatIPv4, maskString, ok, wildcardString, type Result } from './ipv4'

export type Mode = 'standard' | 'aws'
/** `rfc3021`: /31 has 2 usable (point-to-point), /32 has 1. `legacy`: /31 and /32 have 0 usable hosts. */
export type HostSemantics = 'rfc3021' | 'legacy'

export const AWS_MIN_PREFIX = 16
export const AWS_MAX_PREFIX = 28
export const AWS_RESERVED_COUNT = 5

export interface ReservedAddress {
  ip: string
  address: number
  label: string
  reason: string
}

export interface SubnetInfo {
  cidr: string
  network: string
  mask: string
  wildcard: string
  first: string
  last: string
  /** Broadcast address; null where the concept does not apply (/31, /32). */
  broadcast: string | null
  total: number
  /** Conventional usable hosts per the selected host semantics. */
  usable: number
  firstUsable: string | null
  lastUsable: string | null
  awsReserved: number
  awsAssignable: number
  /** Short note on special-case semantics (/31, /32). */
  note: string | null
}

export function conventionalUsable(prefix: number, sem: HostSemantics = 'rfc3021'): number {
  const total = 2 ** (32 - prefix)
  if (prefix === 32) return sem === 'rfc3021' ? 1 : 0
  if (prefix === 31) return sem === 'rfc3021' ? 2 : 0
  return total - 2
}

export function awsReservedAddresses(c: Cidr): ReservedAddress[] {
  const size = cidrSize(c)
  const all: { offset: number; label: string; reason: string }[] = [
    { offset: 0, label: 'Network address', reason: 'Network address of the subnet' },
    { offset: 1, label: 'AWS VPC router', reason: 'Reserved by AWS for the VPC router' },
    {
      offset: 2,
      label: 'AWS DNS reservation',
      reason: 'Reserved by AWS for the Amazon-provided DNS (base of each subnet range plus two)',
    },
    { offset: 3, label: 'AWS future use', reason: 'Reserved by AWS for future use' },
    {
      offset: size - 1,
      label: 'AWS reserved final address',
      reason: 'Network broadcast address; broadcast is not supported in a VPC, so AWS reserves it',
    },
  ]
  const seen = new Set<number>()
  const out: ReservedAddress[] = []
  for (const r of all) {
    if (r.offset >= size) continue
    const address = c.start + r.offset
    if (seen.has(address)) continue
    seen.add(address)
    out.push({ ip: formatIPv4(address), address, label: r.label, reason: r.reason })
  }
  return out
}

export function awsAssignable(c: Cidr): number {
  return Math.max(0, cidrSize(c) - awsReservedAddresses(c).length)
}

export function subnetInfo(c: Cidr, sem: HostSemantics = 'rfc3021'): SubnetInfo {
  const total = cidrSize(c)
  const end = cidrEnd(c)
  const usable = conventionalUsable(c.prefix, sem)
  let broadcast: string | null = formatIPv4(end)
  let firstUsable: string | null
  let lastUsable: string | null
  let note: string | null = null
  if (c.prefix === 32) {
    broadcast = null
    firstUsable = lastUsable = usable ? formatIPv4(c.start) : null
    note = 'Single-host route (/32): one address, no network/broadcast distinction'
  } else if (c.prefix === 31) {
    broadcast = null
    firstUsable = usable ? formatIPv4(c.start) : null
    lastUsable = usable ? formatIPv4(end) : null
    note =
      sem === 'rfc3021'
        ? 'Point-to-point link (RFC 3021): both addresses are usable, there is no broadcast'
        : 'Legacy semantics: a /31 has no usable hosts (enable RFC 3021 for point-to-point links)'
  } else {
    firstUsable = formatIPv4(c.start + 1)
    lastUsable = formatIPv4(end - 1)
  }
  const reserved = awsReservedAddresses(c).length
  return {
    cidr: `${formatIPv4(c.start)}/${c.prefix}`,
    network: formatIPv4(c.start),
    mask: maskString(c.prefix),
    wildcard: wildcardString(c.prefix),
    first: formatIPv4(c.start),
    last: formatIPv4(end),
    broadcast,
    total,
    usable,
    firstUsable,
    lastUsable,
    awsReserved: reserved,
    awsAssignable: Math.max(0, total - reserved),
    note,
  }
}

/** Addresses available to hosts in the given mode (conventional usable or AWS-assignable). */
export function hostCapacity(c: Cidr, mode: Mode, sem: HostSemantics = 'rfc3021'): number {
  return mode === 'aws' ? awsAssignable(c) : conventionalUsable(c.prefix, sem)
}

/**
 * Longest prefix (smallest subnet) that holds `hosts` hosts in the given mode.
 * AWS accounts for the five reserved addresses and is limited to /16–/28.
 */
export function prefixForHosts(hosts: number, mode: Mode, sem: HostSemantics = 'rfc3021'): Result<number> {
  if (!Number.isInteger(hosts) || hosts < 1) return err('hosts', 'Required host count must be a whole number of at least 1')
  const lo = mode === 'aws' ? AWS_MIN_PREFIX : 0
  const hi = mode === 'aws' ? AWS_MAX_PREFIX : 32
  for (let p = hi; p >= lo; p--) {
    const cap = hostCapacity({ start: 0, prefix: p }, mode, sem)
    if (cap >= hosts) return ok(p)
  }
  return err(
    'hosts',
    mode === 'aws'
      ? `${hosts.toLocaleString('en-US')} hosts exceed the largest AWS subnet (/${AWS_MIN_PREFIX}, ${(2 ** 16 - AWS_RESERVED_COUNT).toLocaleString('en-US')} assignable)`
      : `${hosts.toLocaleString('en-US')} hosts exceed the IPv4 address space`,
  )
}
