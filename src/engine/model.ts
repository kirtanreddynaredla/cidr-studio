import type { HostSemantics, Mode } from './rules'

export const ENVIRONMENTS = ['Production', 'Development', 'Test', 'DR', 'Management', 'Other'] as const
export type Environment = (typeof ENVIRONMENTS)[number]

/** AWS subnet categories. A category is a label only; it never implies public/private routing. */
export const AWS_SUBNET_TYPES = [
  'Public',
  'Private Application',
  'Private Database',
  'Management',
  'Shared Services',
  'Transit',
  'Other',
] as const

export const STANDARD_PURPOSES = ['User LAN', 'Servers', 'DMZ', 'Management', 'Voice', 'Guest', 'Point-to-point', 'Loopback', 'Other'] as const

export type Routing = 'unspecified' | 'public' | 'private'

export interface Allocation {
  id: string
  /** Generated identifier-style name (e.g. subnet-1-1-1). Kept as is; splitting appends -1, -2, … to it. */
  name: string
  /** Optional human-chosen name (e.g. dev-web-01). Shown alongside `name`, never replaces it. */
  customName: string
  /** Kept as text so imported invalid CIDRs can be shown, flagged and fixed rather than lost. */
  cidr: string
  purpose: string
  environment: Environment
  az: string
  description: string
  owner: string
  tags: string[]
  notes: string
  /** Hex colour override; auto-assigned from purpose when empty. */
  color: string
  /** AWS only. Declared by the user; never inferred from `purpose`. */
  routing: Routing
  /** Optional host utilisation data supplied by the user (addresses actually in use). */
  hostsInUse: number | null
}

export interface Design {
  version: 1
  name: string
  mode: Mode
  /** AWS only. */
  vpcName: string
  /** Parent CIDR text. Standard: exactly one. AWS: primary first, then up to four secondary. */
  parents: string[]
  allocations: Allocation[]
  hostSemantics: HostSemantics
  /** Availability Zone labels offered in AWS mode. */
  azs: string[]
  /** Pattern for generated subnet names. Tokens: {n} sequence number, {cidr}, {prefix}. */
  namingPattern: string
}

export const MAX_AWS_PARENTS = 5

export const DEFAULT_AZS = ['AZ-A', 'AZ-B', 'AZ-C']

/** Name to show first: the custom name when set, otherwise the generated name. */
export function displayName(a: Pick<Allocation, 'name' | 'customName' | 'cidr'>): string {
  return a.customName.trim() || a.name.trim() || a.cidr
}

export function newId(): string {
  return `a_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function blankAllocation(partial: Partial<Allocation> & { cidr: string }): Allocation {
  const alloc: Allocation = {
    id: newId(),
    name: '',
    customName: '',
    purpose: '',
    environment: 'Other',
    az: '',
    description: '',
    owner: '',
    tags: [],
    notes: '',
    color: '',
    routing: 'unspecified',
    hostsInUse: null,
    ...partial,
  }
  // `partial.id` may be present-but-undefined (e.g. spread from sanitised input); always end up with a real id.
  if (!alloc.id) alloc.id = newId()
  return alloc
}

export function emptyDesign(mode: Mode): Design {
  return {
    version: 1,
    name: mode === 'aws' ? 'AWS VPC plan' : 'Network plan',
    mode,
    vpcName: mode === 'aws' ? 'main-vpc' : '',
    parents: [mode === 'aws' ? '10.0.0.0/16' : '192.168.0.0/16'],
    allocations: [],
    hostSemantics: 'rfc3021',
    azs: [...DEFAULT_AZS],
    namingPattern: mode === 'aws' ? 'subnet-{n}' : 'Subnet-{n}',
  }
}
