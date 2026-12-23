/** AWS VPC CIDR rules, as documented in the VPC user guide (vpc-cidr-blocks, subnet-sizing). */
import { type Cidr, contains, overlaps, parseCidr, cidrToString } from './cidr'
import { AWS_MAX_PREFIX, AWS_MIN_PREFIX } from './rules'
import { MAX_AWS_PARENTS } from './model'

export const AWS_DOCS = {
  vpcCidr: 'https://docs.aws.amazon.com/vpc/latest/userguide/vpc-cidr-blocks.html',
  subnetSizing: 'https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html',
  subnets: 'https://docs.aws.amazon.com/vpc/latest/userguide/configure-subnets.html',
  quotas: 'https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html',
  routing: 'https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Route_Tables.html',
} as const

export interface AwsFinding {
  severity: 'error' | 'warning'
  message: string
}

const c = (text: string): Cidr => {
  const r = parseCidr(text)
  if (!r.ok) throw new Error(`bad constant ${text}`)
  return r.value
}

const RFC1918 = { a: c('10.0.0.0/8'), b: c('172.16.0.0/12'), c: c('192.168.0.0/16') }
const CGN = c('100.64.0.0/10')
const BENCH = c('198.19.0.0/16')
const DEFAULT_VPC = c('172.31.0.0/16')
const DOCKER = c('172.17.0.0/16')
const FORBIDDEN: { cidr: Cidr; why: string }[] = [
  { cidr: c('0.0.0.0/8'), why: '"this network" range' },
  { cidr: c('127.0.0.0/8'), why: 'loopback range' },
  { cidr: c('169.254.0.0/16'), why: 'link-local range (RFC 5735)' },
  { cidr: c('224.0.0.0/4'), why: 'multicast range' },
]
const TEN_SLASH15 = c('10.0.0.0/15')
const TEN_ZERO_SLASH16 = c('10.0.0.0/16')
const TEN_ONE_SLASH16 = c('10.1.0.0/16')

const isRfc1918 = (x: Cidr) => contains(RFC1918.a, x) || contains(RFC1918.b, x) || contains(RFC1918.c, x)

/** A block that is already associated with the VPC prevents adding `added` (per the AWS restriction table). */
export function associationConflict(existing: Cidr, added: Cidr): string | null {
  const e = cidrToString(existing)
  const a = cidrToString(added)
  if (contains(RFC1918.a, existing) && (contains(RFC1918.b, added) || contains(RFC1918.c, added) || contains(BENCH, added)))
    return `${a} cannot be added to a VPC that has ${e} (10.0.0.0/8): 172.16.0.0/12, 192.168.0.0/16 and 198.19.0.0/16 are blocked`
  if (contains(RFC1918.b, existing) && (contains(RFC1918.a, added) || contains(RFC1918.c, added) || contains(DEFAULT_VPC, added) || contains(BENCH, added)))
    return `${a} cannot be added to a VPC that has ${e} (172.16.0.0/12): 10.0.0.0/8, 192.168.0.0/16, 172.31.0.0/16 and 198.19.0.0/16 are blocked`
  if (contains(RFC1918.c, existing) && (contains(RFC1918.a, added) || contains(RFC1918.b, added) || contains(BENCH, added)))
    return `${a} cannot be added to a VPC that has ${e} (192.168.0.0/16): 10.0.0.0/8, 172.16.0.0/12 and 198.19.0.0/16 are blocked`
  if (contains(BENCH, existing) && isRfc1918(added))
    return `${a} (RFC 1918) cannot be added to a VPC that has ${e} (198.19.0.0/16)`
  if (!isRfc1918(existing) && !contains(BENCH, existing) && (isRfc1918(added) || contains(BENCH, added)))
    return `${a} cannot be added to a VPC whose existing CIDR ${e} is outside RFC 1918 (associate the RFC 1918 block first, when creating the VPC)`
  return null
}

/** Findings for a single VPC CIDR block considered on its own. */
export function validateVpcCidr(cidr: Cidr): AwsFinding[] {
  const out: AwsFinding[] = []
  if (cidr.prefix < AWS_MIN_PREFIX || cidr.prefix > AWS_MAX_PREFIX) {
    out.push({
      severity: 'error',
      message: `VPC CIDR ${cidrToString(cidr)} must be between /${AWS_MIN_PREFIX} and /${AWS_MAX_PREFIX} (AWS allowed block size)`,
    })
  }
  for (const f of FORBIDDEN) {
    if (overlaps(f.cidr, cidr)) out.push({ severity: 'error', message: `${cidrToString(cidr)} overlaps ${cidrToString(f.cidr)}, the ${f.why}, which AWS does not allow in a VPC` })
  }
  if (overlaps(DOCKER, cidr)) out.push({ severity: 'warning', message: `${cidrToString(cidr)} overlaps 172.17.0.0/16, which some AWS services use; AWS advises not to use it` })
  return out
}

/** Findings for the full set of associated CIDR blocks (primary first). */
export function validateAssociations(blocks: readonly { text: string; cidr: Cidr | null }[]): AwsFinding[] {
  const out: AwsFinding[] = []
  if (blocks.length > MAX_AWS_PARENTS) {
    out.push({ severity: 'error', message: `A VPC supports ${MAX_AWS_PARENTS} IPv4 CIDR blocks by default (1 primary + 4 secondary); ${blocks.length} are defined` })
  }
  blocks.forEach((b, i) => {
    if (!b.cidr) return
    const role = i === 0 ? 'Primary' : `Secondary #${i}`
    for (const f of validateVpcCidr(b.cidr)) out.push({ ...f, message: `${role}: ${f.message}` })
    for (let j = 0; j < i; j++) {
      const prev = blocks[j].cidr
      if (!prev) continue
      if (overlaps(prev, b.cidr)) {
        out.push({ severity: 'error', message: `${role} ${cidrToString(b.cidr)} overlaps ${j === 0 ? 'the primary' : `secondary #${j}`} CIDR ${cidrToString(prev)}; associated CIDR blocks must not overlap` })
        continue
      }
      const conflict = associationConflict(prev, b.cidr)
      if (conflict) out.push({ severity: 'error', message: `${role}: ${conflict}` })
    }
    // Documented 10.0.0.0/15 restriction. Applied conservatively as a warning.
    if (i > 0 && contains(TEN_ZERO_SLASH16, b.cidr)) {
      const other = blocks.slice(0, i).find((p) => p.cidr && contains(TEN_ONE_SLASH16, p.cidr))
      if (other?.cidr && contains(TEN_SLASH15, other.cidr)) {
        out.push({ severity: 'warning', message: `${role} ${cidrToString(b.cidr)} is in 10.0.0.0/16 while the VPC already has ${cidrToString(other.cidr)} from 10.0.0.0/15; AWS documents that a block from 10.0.0.0/16 cannot be added in this case. Verify in the AWS console` })
      }
    }
  })
  return out
}

/** The RFC range label for display ("RFC 1918 10.0.0.0/8", "100.64.0.0/10 (CGNAT)", "Public"). */
export function describeRange(x: Cidr): string {
  if (contains(RFC1918.a, x)) return 'RFC 1918 10.0.0.0/8'
  if (contains(RFC1918.b, x)) return 'RFC 1918 172.16.0.0/12'
  if (contains(RFC1918.c, x)) return 'RFC 1918 192.168.0.0/16'
  if (contains(CGN, x)) return '100.64.0.0/10 (shared address space)'
  if (contains(BENCH, x)) return '198.19.0.0/16 (benchmarking)'
  return 'Non-RFC 1918 (publicly routable) space'
}

