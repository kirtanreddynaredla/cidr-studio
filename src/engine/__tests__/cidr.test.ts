import { describe, expect, it } from 'vitest'
import { areSiblings, cidrEnd, cidrSize, cidrToString, commonAncestor, contains, halves, overlaps, parentOf, parseCidr, siblingOf, splitCidr } from '../cidr'
import { formatIPv4, maskString, parseIPv4, wildcardString } from '../ipv4'
import { c } from './helpers'

const strs = (list: ReturnType<typeof splitCidr>) => list.map(cidrToString)

describe('IPv4 parsing (invalid input)', () => {
  it.each(['', '1.2.3', '1.2.3.4.5', '256.1.1.1', 'a.b.c.d', '01.2.3.4', '1.2.3.-4', ' ', '1..2.3', '1.2.3.4/24'])('rejects %j', (t) => {
    expect(parseIPv4(t).ok).toBe(false)
  })
  it('parses boundary addresses exactly', () => {
    expect(parseIPv4('0.0.0.0')).toEqual({ ok: true, value: 0 })
    expect(parseIPv4('255.255.255.255')).toEqual({ ok: true, value: 4294967295 })
    expect(parseIPv4(' 10.0.0.1 ')).toEqual({ ok: true, value: 167772161 })
    expect(formatIPv4(4294967295)).toBe('255.255.255.255')
  })
  it('masks', () => {
    expect(maskString(0)).toBe('0.0.0.0')
    expect(maskString(24)).toBe('255.255.255.0')
    expect(maskString(32)).toBe('255.255.255.255')
    expect(wildcardString(20)).toBe('0.0.15.255')
  })
})

describe('CIDR parsing', () => {
  it('rejects bad prefixes and formats', () => {
    for (const t of ['10.0.0.0', '10.0.0.0/33', '10.0.0.0/', '10.0.0.0/-1', '10.0.0.0/2x', '10.0.0.0/024', '/24', 'banana']) {
      expect(parseCidr(t).ok, t).toBe(false)
    }
  })
  it('rejects misaligned CIDR with a correct suggestion', () => {
    const r = parseCidr('10.0.0.5/24')
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.code).toBe('misaligned')
      expect(cidrToString(r.suggestion!)).toBe('10.0.0.0/24')
    }
    const r2 = parseCidr('192.168.1.128/24')
    expect(!r2.ok && cidrToString(r2.suggestion!)).toBe('192.168.1.0/24')
    expect(parseCidr('10.0.0.1/0').ok).toBe(false)
    expect(parseCidr('10.0.0.1/31').ok).toBe(false)
  })
  it('accepts /0../32 boundaries', () => {
    expect(parseCidr('0.0.0.0/0').ok).toBe(true)
    expect(parseCidr('255.255.255.255/32').ok).toBe(true)
    expect(parseCidr('255.255.255.254/31').ok).toBe(true)
    expect(parseCidr('8.8.8.8', { allowBareHost: true }).ok).toBe(true)
  })
  it('computes boundaries', () => {
    expect(cidrSize(c('0.0.0.0/0'))).toBe(4294967296)
    expect(formatIPv4(cidrEnd(c('0.0.0.0/0')))).toBe('255.255.255.255')
    expect(formatIPv4(cidrEnd(c('10.0.0.0/8')))).toBe('10.255.255.255')
    expect(formatIPv4(cidrEnd(c('172.16.0.0/12')))).toBe('172.31.255.255')
    expect(cidrSize(c('10.0.0.0/32'))).toBe(1)
  })
})

describe('splitting', () => {
  it('/16 → two /17', () => expect(strs(splitCidr(c('10.0.0.0/16'), 17))).toEqual(['10.0.0.0/17', '10.0.128.0/17']))
  it('/16 → four /18', () => expect(strs(splitCidr(c('10.0.0.0/16'), 18))).toEqual(['10.0.0.0/18', '10.0.64.0/18', '10.0.128.0/18', '10.0.192.0/18']))
  it('/24 → two /25', () => expect(strs(splitCidr(c('192.168.1.0/24'), 25))).toEqual(['192.168.1.0/25', '192.168.1.128/25']))
  it('/24 → four /26', () => expect(strs(splitCidr(c('192.168.1.0/24'), 26))).toEqual(['192.168.1.0/26', '192.168.1.64/26', '192.168.1.128/26', '192.168.1.192/26']))
  it('/24 → eight /27 and custom /30', () => {
    expect(splitCidr(c('10.0.0.0/24'), 27)).toHaveLength(8)
    expect(splitCidr(c('10.0.0.0/24'), 30)).toHaveLength(64)
  })
  it('children tile the parent exactly', () => {
    const parent = c('10.20.0.0/16')
    for (const p of [17, 20, 24, 28]) {
      const kids = splitCidr(parent, p)
      expect(kids[0].start).toBe(parent.start)
      expect(cidrEnd(kids[kids.length - 1])).toBe(cidrEnd(parent))
      kids.slice(1).forEach((k, i) => expect(k.start).toBe(cidrEnd(kids[i]) + 1))
      expect(kids.reduce((s, k) => s + cidrSize(k), 0)).toBe(cidrSize(parent))
    }
  })
  it('rejects invalid splits', () => {
    expect(() => splitCidr(c('10.0.0.0/24'), 24)).toThrow()
    expect(() => splitCidr(c('10.0.0.0/24'), 33)).toThrow()
    expect(() => splitCidr(c('10.0.0.0/8'), 32)).toThrow(/limit/)
  })
  it('/32 cannot be halved', () => expect(halves(c('1.1.1.1/32'))).toBeNull())
})

describe('relationships', () => {
  it('parent, sibling and merging', () => {
    expect(cidrToString(parentOf(c('10.0.1.0/24'))!)).toBe('10.0.0.0/23')
    expect(cidrToString(siblingOf(c('10.0.1.0/24'))!)).toBe('10.0.0.0/24')
    expect(cidrToString(siblingOf(c('10.0.0.0/24'))!)).toBe('10.0.1.0/24')
    expect(parentOf(c('0.0.0.0/0'))).toBeNull()
    expect(siblingOf(c('0.0.0.0/0'))).toBeNull()
    expect(areSiblings(c('10.0.0.0/24'), c('10.0.1.0/24'))).toBe(true)
    // adjacent but not siblings (different parents)
    expect(areSiblings(c('10.0.1.0/24'), c('10.0.2.0/24'))).toBe(false)
  })
  it('contains / overlaps at boundaries', () => {
    expect(contains(c('10.0.0.0/16'), c('10.0.255.0/24'))).toBe(true)
    expect(contains(c('10.0.0.0/16'), c('10.1.0.0/24'))).toBe(false)
    expect(overlaps(c('10.0.0.0/24'), c('10.0.1.0/24'))).toBe(false)
    expect(overlaps(c('10.0.0.0/23'), c('10.0.1.0/24'))).toBe(true)
    expect(contains(c('10.0.0.0/24'), c('10.0.0.0/16'))).toBe(false)
  })
  it('common ancestor', () => {
    expect(cidrToString(commonAncestor(c('10.0.0.0/24'), c('10.0.3.0/24')))).toBe('10.0.0.0/22')
    expect(cidrToString(commonAncestor(c('10.0.0.0/24'), c('11.0.0.0/24')))).toBe('10.0.0.0/7')
  })
})
