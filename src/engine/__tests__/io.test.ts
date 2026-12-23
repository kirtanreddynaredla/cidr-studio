import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { evaluate } from '../evaluate'
import { applyCsvImport, decodeShare, designToCsv, designToJson, encodeShare, parseCsv, parseDesignJson, previewCsvImport, sanitizeDesign } from '../io'
import { SHEET_NAMES, buildXlsx, exportFileName } from '../xlsx'
import { design } from './helpers'
import { addAllocation, splitBlock } from '../ops'
import { c } from './helpers'

const sample = () => {
  const d = design('10.0.0.0/16', ['10.0.0.0/24', '10.0.1.0/24', '10.0.4.0/22'])
  d.allocations[0] = { ...d.allocations[0], name: 'Web, "public"', purpose: 'Public', az: 'AZ-A', tags: ['a', 'b'], notes: 'line1\nline2', owner: 'net-team', hostsInUse: 40, environment: 'Production' }
  d.allocations[1] = { ...d.allocations[1], name: '=cmd|calc', description: '@sum' }
  return d
}

describe('JSON', () => {
  it('round-trips a design exactly', () => {
    const d = sample()
    const r = parseDesignJson(designToJson(d))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.design).toEqual(d)
  })
  it('rejects malformed and hostile input', () => {
    expect(parseDesignJson('not json').ok).toBe(false)
    expect(parseDesignJson('{}').ok).toBe(false)
    expect(parseDesignJson(JSON.stringify({ mode: 'standard', parents: [], allocations: [] })).ok).toBe(false)
    expect(parseDesignJson(JSON.stringify({ mode: 'standard', parents: ['10.0.0.0/8', '11.0.0.0/8'], allocations: [] })).ok).toBe(false)
    const r = sanitizeDesign({ mode: 'standard', parents: ['10.0.0.0/8'], allocations: [{ cidr: '10.0.0.0/24', name: { x: 1 }, tags: 'nope', environment: 'Mars', color: 'javascript:1', hostsInUse: -4, __proto__: { polluted: true } }, 5, null] })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.design.allocations).toHaveLength(1)
      expect(r.design.allocations[0]).toMatchObject({ name: '', tags: [], environment: 'Other', color: '', hostsInUse: null })
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    }
  })
})

describe('CSV', () => {
  it('parser handles quotes, commas, newlines, CRLF and BOM', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x,1","he said ""hi"""\r\n"multi\nline",z')).toEqual([['a', 'b'], ['x,1', 'he said "hi"'], ['multi\nline', 'z']])
  })
  it('export → import round trip, including formula-guarded cells', () => {
    const d = sample()
    const csv = designToCsv(d)
    expect(csv).toContain("'=cmd|calc")
    const p = previewCsvImport(csv, { ...d, allocations: [] }, 'append')
    expect(p.errorCount).toBe(0)
    const out = applyCsvImport({ ...d, allocations: [] }, p, 'append')
    expect(out.allocations.map(({ id: _id, ...rest }) => rest)).toEqual(d.allocations.map(({ id: _id, ...rest }) => rest))
  })
  it('preview flags every invalid row and never applies it', () => {
    const base = design('10.0.0.0/16', ['10.0.0.0/24'])
    const csv = 'Name,CIDR\nok,10.0.1.0/24\nmisaligned,10.0.1.5/24\noverlap,10.0.0.128/25\nbad,banana\nout,172.16.0.0/24\ndup-in-file,10.0.1.0/25\nbare,10.0.9.9\n'
    const p = previewCsvImport(csv, base, 'append')
    expect(p.rows.map((r) => r.errors.length > 0)).toEqual([false, true, true, true, true, true, false])
    expect(p.rows[1].errors[0]).toMatch(/10\.0\.1\.0\/24/)
    expect(p.rows[6].warnings[0]).toMatch(/\/32/)
    expect(p.validCount).toBe(2)
    const applied = applyCsvImport(base, p, 'append')
    expect(applied.allocations).toHaveLength(3)
    expect(evaluate(applied).issues.filter((i) => i.severity === 'error')).toEqual([])
    // replace mode starts from empty, so the old /24 no longer conflicts
    const rep = previewCsvImport('Name,CIDR\nx,10.0.0.0/24', base, 'replace')
    expect(rep.errorCount).toBe(0)
    expect(applyCsvImport(base, rep, 'replace').allocations).toHaveLength(1)
    expect(base.allocations).toHaveLength(1) // original untouched
  })
  it('requires a CIDR column', () => {
    expect(previewCsvImport('Name,Net\nx,1', design('10.0.0.0/8'), 'append').headerError).toMatch(/CIDR/)
    expect(previewCsvImport('', design('10.0.0.0/8'), 'append').headerError).toBeTruthy()
  })
})

describe('share URL', () => {
  it('round-trips and rejects corrupt payloads', async () => {
    const d = sample()
    const enc = await encodeShare(d)
    expect(enc).toMatch(/^z[A-Za-z0-9_-]+$/)
    const dec = await decodeShare(enc)
    expect(dec.ok).toBe(true)
    if (dec.ok) expect(dec.design.allocations.map(({ id: _i, ...r }) => r)).toEqual(d.allocations.map(({ id: _i, ...r }) => r))
    expect((await decodeShare(enc.slice(0, 12))).ok).toBe(false)
    expect((await decodeShare('garbage')).ok).toBe(false)
  })
})

async function load(buf: Uint8Array) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf as unknown as ArrayBuffer)
  return wb
}

describe('Excel export', () => {
  it('standard mode: all sheets, correct values, formatting', async () => {
    const d = sample()
    const ev = evaluate(d)
    const buf = await buildXlsx(d, { projectName: 'Acme core', now: new Date('2026-01-02T03:04:05Z') })
    expect(String.fromCharCode(buf[0], buf[1])).toBe('PK') // valid zip container
    const wb = await load(buf)
    expect(wb.worksheets.map((w) => w.name)).toEqual(Object.values(SHEET_NAMES))

    const sum = wb.getWorksheet(SHEET_NAMES.summary)!
    const kv = Object.fromEntries(Array.from({ length: sum.rowCount }, (_, i) => [sum.getCell(`A${i + 1}`).value, sum.getCell(`B${i + 1}`).value]))
    expect(kv['Project name']).toBe('Acme core')
    expect(kv['Network mode']).toBe('Standard IPv4')
    expect(kv['Parent CIDR']).toBe('10.0.0.0/16')
    expect(kv['Total address space']).toBe(65536)
    expect(kv['Allocated address space']).toBe(1536)
    expect(kv['Number of allocated subnets']).toBe(3)
    expect(kv['Number of free ranges']).toBe(ev.free.length)
    expect(kv['Largest available free CIDR']).toBe('10.0.128.0/17')
    expect(kv['Export timestamp']).toBe('2026-01-02T03:04:05.000Z')
    const util = kv['Utilization percentage'] as { formula: string; result: number }
    expect(util.formula).toMatch(/IFERROR\(B\d+\/B\d+,0\)/)
    expect(util.result).toBeCloseTo(1536 / 65536, 10)

    const al = wb.getWorksheet(SHEET_NAMES.allocation)!
    const header = (al.getRow(1).values as string[]).slice(1)
    expect(header.slice(0, 20)).toEqual(['Subnet Name', 'Custom Name', 'CIDR', 'Network Address', 'Subnet Mask', 'Wildcard Mask', 'Start IP', 'End IP', 'Broadcast Address', 'Total IP Addresses', 'Conventional Usable IPs', 'AWS Reserved IPs', 'AWS Assignable IPs', 'Purpose', 'Environment', 'Availability Zone', 'Description', 'Owner', 'Tags', 'Notes'])
    expect(al.rowCount).toBe(4)
    const r2 = al.getRow(2)
    expect(r2.getCell('C').value).toBe('10.0.0.0/24')
    expect(r2.getCell('E').value).toBe('255.255.255.0')
    expect(r2.getCell('F').value).toBe('0.0.0.255')
    expect(r2.getCell('I').value).toBe('10.0.0.255')
    expect(r2.getCell('J').value).toBe(256)
    expect(r2.getCell('K').value).toBe(254)
    expect(r2.getCell('M').value).toBe('N/A')
    expect(r2.getCell('S').value).toBe('a, b')
    expect(r2.getCell('A').value).toBe('Web, "public"')
    expect(al.getRow(3).getCell('A').value).toBe('=cmd|calc') // stored as text, never evaluated
    expect(al.getRow(3).getCell('A').type).toBe(ExcelJS.ValueType.String)
    expect(al.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(al.autoFilter).toBeTruthy()
    expect(al.getCell('J2').numFmt).toBe('#,##0')

    const fr = wb.getWorksheet(SHEET_NAMES.free)!
    expect(fr.rowCount).toBe(1 + ev.free.length)
    expect(fr.getRow(2).getCell('A').value).toBe(ev.free[0].text)
    expect(fr.getRow(2).getCell('E').value).toBe(ev.free[0].total)

    const val = wb.getWorksheet(SHEET_NAMES.validation)!
    expect(val.rowCount).toBeGreaterThan(1)
    const awsSheet = wb.getWorksheet(SHEET_NAMES.aws)!
    expect(String(awsSheet.getCell('A1').value)).toMatch(/Not applicable/)
  })

  it('AWS mode: reserved-address sheet and AWS columns', async () => {
    const d = design('10.0.0.0/16', ['10.0.1.0/24', '10.0.2.0/28'], 'aws')
    const wb = await load(await buildXlsx(d))
    const al = wb.getWorksheet(SHEET_NAMES.allocation)!
    expect(al.getRow(2).getCell('L').value).toBe(5)
    expect(al.getRow(2).getCell('M').value).toBe(251)
    expect(al.getRow(3).getCell('M').value).toBe(11)
    const res = wb.getWorksheet(SHEET_NAMES.aws)!
    expect(res.rowCount).toBe(1 + 10)
    const rows = Array.from({ length: 5 }, (_, i) => [res.getRow(i + 2).getCell('D').value, res.getRow(i + 2).getCell('E').value])
    expect(rows).toEqual([
      ['10.0.1.0', 'Network address'],
      ['10.0.1.1', 'AWS VPC router'],
      ['10.0.1.2', 'AWS DNS reservation'],
      ['10.0.1.3', 'AWS future use'],
      ['10.0.1.255', 'AWS reserved final address'],
    ])
    expect(res.getRow(2).getCell('E').value).toBeTruthy()
    const sum = wb.getWorksheet(SHEET_NAMES.summary)!
    expect(sum.getCell('B3').value).toBeTruthy()
  })

  it('custom names appear next to the generated name in Excel, CSV and survive JSON', async () => {
    const d = design('10.0.0.0/16', ['10.0.1.0/24', '10.0.2.0/24'], 'aws')
    d.allocations[0] = { ...d.allocations[0], name: 'subnet-1-1-1', customName: 'dev-web-01', az: 'us-east-1a' }
    const wb = await load(await buildXlsx(d))
    const al = wb.getWorksheet(SHEET_NAMES.allocation)!
    expect(al.getRow(2).getCell('A').value).toBe('subnet-1-1-1')
    expect(al.getRow(2).getCell('B').value).toBe('dev-web-01')
    expect(al.getRow(2).getCell('P').value).toBe('us-east-1a')
    expect(al.getRow(3).getCell('B').value).toBe('') // unset custom name stays empty, generated name is untouched
    expect(al.getRow(3).getCell('A').value).toBe('S1')
    const res = wb.getWorksheet(SHEET_NAMES.aws)!
    expect(res.getRow(2).getCell('A').value).toBe('subnet-1-1-1')
    expect(res.getRow(2).getCell('B').value).toBe('dev-web-01')
    // CSV round trip
    const prev = previewCsvImport(designToCsv(d), { ...d, allocations: [] }, 'append')
    expect(prev.errorCount).toBe(0)
    expect(prev.rows[0].alloc).toMatchObject({ name: 'subnet-1-1-1', customName: 'dev-web-01', az: 'us-east-1a' })
    // JSON round trip, and a formula-looking custom name is guarded in CSV
    const r = parseDesignJson(designToJson(d))
    expect(r.ok && r.design.allocations[0].customName).toBe('dev-web-01')
    d.allocations[1] = { ...d.allocations[1], customName: '=HYPERLINK("x")' }
    expect(designToCsv(d)).toContain("'=HYPERLINK")
  })

  it('exports invalid, overlapping and fully-allocated designs without throwing', async () => {
    const bad = design('10.0.0.0/24', ['10.0.0.0/25', '10.0.0.0/26', 'junk'])
    const wb = await load(await buildXlsx(bad))
    const al = wb.getWorksheet(SHEET_NAMES.allocation)!
    expect(Array.from({ length: 3 }, (_, i) => al.getRow(i + 2).getCell('U').value).sort()).toEqual(['Invalid', 'Overlap', 'Overlap'])
    const full = design('10.0.0.0/24', ['10.0.0.0/24'])
    const wb2 = await load(await buildXlsx(full))
    expect(String(wb2.getWorksheet(SHEET_NAMES.free)!.getCell('A2').value)).toMatch(/fully allocated/)
  })

  it('values match the engine after operations (single source of truth)', async () => {
    let d = design('192.168.0.0/24')
    const r1 = splitBlock(d, c('192.168.0.0/24'), 26)
    if (!r1.ok) throw new Error(r1.error)
    d = r1.design
    const r2 = addAllocation({ ...d, allocations: d.allocations.slice(0, 2) }, '192.168.0.128/25')
    if (!r2.ok) throw new Error(r2.error)
    const ev = evaluate(r2.design)
    const wb = await load(await buildXlsx(ev))
    const fr = wb.getWorksheet(SHEET_NAMES.free)!
    expect(Array.from({ length: ev.free.length }, (_, i) => fr.getRow(i + 2).getCell('A').value)).toEqual(ev.free.map((f) => f.text))
  })

  it('file names are safe', () => {
    expect(exportFileName('Acme/Core: "plan"', 'xlsx')).toBe('Acme-Core-plan.xlsx')
    expect(exportFileName('   ', 'csv')).toBe('subnet-plan.csv')
  })
})

describe('ids', () => {
  it('sanitised designs without ids (share links) get unique ids', () => {
    const r = sanitizeDesign({ mode: 'standard', parents: ['10.0.0.0/8'], allocations: [{ cidr: '10.0.0.0/24' }, { cidr: '10.0.1.0/24' }, { cidr: '10.0.2.0/24', id: 'x' }, { cidr: '10.0.3.0/24', id: 'x' }] })
    expect(r.ok).toBe(true)
    if (r.ok) {
      const ids = r.design.allocations.map((a) => a.id)
      expect(ids.every(Boolean)).toBe(true)
      expect(new Set(ids).size).toBe(4)
    }
  })
})
