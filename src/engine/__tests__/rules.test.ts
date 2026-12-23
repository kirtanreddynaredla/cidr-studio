import { describe, expect, it } from 'vitest'
import { associationConflict, validateAssociations, validateVpcCidr } from '../aws'
import { cidrToString, parseCidr } from '../cidr'
import { evaluate } from '../evaluate'
import { awsAssignable, awsReservedAddresses, conventionalUsable, prefixForHosts, subnetInfo } from '../rules'
import { c, design } from './helpers'

describe('standard rules', () => {
  it('conventional subnet', () => {
    const i = subnetInfo(c('192.168.1.0/24'))
    expect(i).toMatchObject({ network: '192.168.1.0', broadcast: '192.168.1.255', mask: '255.255.255.0', wildcard: '0.0.0.255', total: 256, usable: 254, firstUsable: '192.168.1.1', lastUsable: '192.168.1.254' })
  })
  it('/31 point-to-point (RFC 3021)', () => {
    const i = subnetInfo(c('10.0.0.0/31'))
    expect(i.total).toBe(2)
    expect(i.usable).toBe(2)
    expect(i.broadcast).toBeNull()
    expect(i.firstUsable).toBe('10.0.0.0')
    expect(i.lastUsable).toBe('10.0.0.1')
    expect(i.note).toMatch(/RFC 3021/)
    const legacy = subnetInfo(c('10.0.0.0/31'), 'legacy')
    expect(legacy.usable).toBe(0)
  })
  it('/32 single host', () => {
    const i = subnetInfo(c('10.0.0.7/32'))
    expect(i).toMatchObject({ total: 1, usable: 1, broadcast: null, firstUsable: '10.0.0.7', lastUsable: '10.0.0.7', mask: '255.255.255.255' })
    expect(subnetInfo(c('10.0.0.7/32'), 'legacy').usable).toBe(0)
  })
  it('/30 and /0', () => {
    expect(conventionalUsable(30)).toBe(2)
    expect(conventionalUsable(0)).toBe(2 ** 32 - 2)
  })
  it('host count → prefix (standard)', () => {
    const p = (n: number) => { const r = prefixForHosts(n, 'standard'); return r.ok ? r.value : r.error }
    expect(p(254)).toBe(24)
    expect(p(255)).toBe(23)
    expect(p(2)).toBe(31) // RFC 3021 point-to-point
    expect(p(3)).toBe(29)
    const legacy = prefixForHosts(2, 'standard', 'legacy')
    expect(legacy.ok && legacy.value).toBe(30)
    expect(p(1)).toBe(32)
    expect(p(500)).toBe(23)
    expect(prefixForHosts(2 ** 32, 'standard').ok).toBe(false)
    expect(prefixForHosts(0, 'standard').ok).toBe(false)
  })
})

describe('AWS reserved addresses', () => {
  it('/24 example from the spec', () => {
    const r = awsReservedAddresses(c('10.0.1.0/24'))
    expect(r.map((x) => [x.ip, x.label])).toEqual([
      ['10.0.1.0', 'Network address'],
      ['10.0.1.1', 'AWS VPC router'],
      ['10.0.1.2', 'AWS DNS reservation'],
      ['10.0.1.3', 'AWS future use'],
      ['10.0.1.255', 'AWS reserved final address'],
    ])
    const i = subnetInfo(c('10.0.1.0/24'))
    expect(i.total).toBe(256)
    expect(i.awsAssignable).toBe(251)
    expect(i.awsReserved).toBe(5)
    expect(i.usable).toBe(254) // conventional reported separately
  })
  it.each([
    [16, 65536 - 5],
    [20, 4096 - 5],
    [24, 251],
    [26, 59],
    [27, 27],
    [28, 11],
    [29, 3],
  ])('/%i has %i assignable', (p, n) => {
    expect(awsAssignable({ start: 0, prefix: p })).toBe(n)
  })
  it('reserved addresses are always the first four and the last', () => {
    for (const p of [16, 17, 22, 25, 28]) {
      const cd = { start: 3 * 2 ** (32 - p), prefix: p }
      const r = awsReservedAddresses(cd).map((x) => x.address)
      expect(r).toEqual([cd.start, cd.start + 1, cd.start + 2, cd.start + 3, cd.start + 2 ** (32 - p) - 1])
    }
  })
  it('host count → prefix includes the five reserved', () => {
    const p = (n: number) => { const r = prefixForHosts(n, 'aws'); return r.ok ? r.value : -1 }
    expect(p(251)).toBe(24)
    expect(p(252)).toBe(23)
    expect(p(11)).toBe(28)
    expect(p(12)).toBe(27)
    expect(p(1)).toBe(28) // clamped to the smallest AWS subnet
    expect(p(65531)).toBe(16)
    expect(p(65532)).toBe(-1)
  })
})

describe('AWS validation', () => {
  it('/28 is the smallest valid subnet; /29 and /15 are rejected', () => {
    const ev = evaluate(design('10.0.0.0/16', ['10.0.0.0/28', '10.0.1.0/29', '10.2.0.0/15'], 'aws'))
    expect(ev.allocations.map((a) => a.status)).toEqual(['ok', 'invalid', 'out-of-range'])
    expect(ev.issues.some((i) => i.category === 'aws' && /\/16 and \/28/.test(i.message))).toBe(true)
  })
  it('/16 subnet in a /16 VPC is valid', () => {
    const ev = evaluate(design('10.0.0.0/16', ['10.0.0.0/16'], 'aws'))
    expect(ev.allocations[0].status).toBe('ok')
    expect(ev.free).toEqual([])
  })
  it('subnet outside the VPC CIDR', () => {
    const ev = evaluate(design('10.0.0.0/16', ['10.1.0.0/24'], 'aws'))
    expect(ev.allocations[0].status).toBe('out-of-range')
    expect(ev.issues.some((i) => i.category === 'range')).toBe(true)
  })
  it('VPC CIDR size limits', () => {
    expect(validateVpcCidr(c('10.0.0.0/15')).some((f) => f.severity === 'error')).toBe(true)
    expect(validateVpcCidr(c('10.0.0.0/29')).some((f) => f.severity === 'error')).toBe(true)
    expect(validateVpcCidr(c('10.0.0.0/16'))).toEqual([])
    expect(validateVpcCidr(c('10.0.0.0/28'))).toEqual([])
    expect(validateVpcCidr(c('127.0.0.0/16')).some((f) => f.severity === 'error')).toBe(true)
    expect(validateVpcCidr(c('169.254.0.0/16')).some((f) => f.severity === 'error')).toBe(true)
    expect(validateVpcCidr(c('172.17.0.0/16')).some((f) => f.severity === 'warning')).toBe(true)
  })
  it('multiple CIDR associations', () => {
    const blocks = (...t: string[]) => t.map((text) => ({ text, cidr: (() => { const r = parseCidr(text); return r.ok ? r.value : null })() }))
    const errs = (...t: string[]) => validateAssociations(blocks(...t)).filter((f) => f.severity === 'error')
    expect(errs('10.0.0.0/16', '10.1.0.0/16', '10.2.0.0/16', '10.3.0.0/16', '10.4.0.0/16')).toEqual([])
    expect(errs('10.0.0.0/16', '10.1.0.0/16', '10.2.0.0/16', '10.3.0.0/16', '10.4.0.0/16', '10.5.0.0/16').length).toBeGreaterThan(0) // 6 blocks
    expect(errs('10.0.0.0/16', '10.0.128.0/17').some((f) => /overlaps/.test(f.message))).toBe(true)
    expect(errs('10.0.0.0/16', '172.16.0.0/16').length).toBe(1) // different RFC 1918 block
    expect(errs('10.0.0.0/16', '192.168.0.0/24').length).toBe(1)
    expect(errs('172.16.0.0/16', '172.31.0.0/16').length).toBe(1)
    expect(errs('10.0.0.0/16', '100.64.0.0/16')).toEqual([]) // CGNAT secondary is allowed with RFC 1918 primary
    expect(errs('100.64.0.0/16', '10.0.0.0/16').length).toBe(1) // non-RFC 1918 primary blocks RFC 1918
    expect(errs('10.0.0.0/16', '198.19.0.0/16').length).toBe(1)
  })
  it('association conflict wording is directional', () => {
    expect(associationConflict(c('10.0.0.0/16'), c('10.1.0.0/16'))).toBeNull()
    expect(associationConflict(c('192.168.0.0/16'), c('10.0.0.0/16'))).toMatch(/cannot be added/)
  })
  it('AWS evaluation aggregates secondary CIDRs', () => {
    const d = design('10.0.0.0/16', ['10.0.0.0/24', '10.1.0.0/24'], 'aws')
    d.parents = ['10.0.0.0/16', '10.1.0.0/16']
    const ev = evaluate(d)
    expect(ev.allocations.map((a) => a.parentIndex)).toEqual([0, 1])
    expect(ev.issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(cidrToString(ev.free[0].cidr)).toBe('10.0.1.0/24')
  })
  it('subnet spanning two adjacent VPC CIDRs is out of range', () => {
    const d = design('10.0.0.0/16', [], 'aws')
    d.parents = ['10.0.0.0/16', '10.1.0.0/16']
    d.allocations = [{ ...design('10.0.0.0/16', ['10.0.0.0/15'], 'aws').allocations[0] }]
    const ev = evaluate(d)
    expect(ev.allocations[0].status).toBe('out-of-range')
  })
})
