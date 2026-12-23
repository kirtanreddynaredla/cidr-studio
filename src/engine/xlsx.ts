/** Excel export. Every value comes from `evaluate()`; there are no screenshots and no hard-coded figures. */
import type { Workbook, Worksheet } from 'exceljs'
import { recommendations } from './analysis'
import { evaluate, type Evaluation } from './evaluate'
import { awsReservedAddresses } from './rules'

export const SHEET_NAMES = {
  summary: 'Network Summary',
  allocation: 'Subnet Allocation',
  free: 'Free CIDR Ranges',
  validation: 'Validation Report',
  aws: 'AWS Reserved Addresses',
} as const

const NAVY = 'FF1F3A5F'
const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 11 }
const NUM = '#,##0'
const PCT = '0.0%'

function styleHeader(ws: Worksheet, row = 1) {
  const r = ws.getRow(row)
  r.height = 22
  r.eachCell((cell) => {
    cell.font = HEADER_FONT
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true }
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF0F1F36' } } }
  })
}

function table(ws: Worksheet, columns: { header: string; key: string; width: number; numFmt?: string; align?: 'left' | 'right' | 'center' }[]) {
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width, style: { numFmt: c.numFmt, alignment: { horizontal: c.align, vertical: 'top' } } }))
  styleHeader(ws)
  ws.views = [{ state: 'frozen', ySplit: 1 }]
}

export async function buildWorkbook(input: Evaluation | import('./model').Design, opts: { projectName?: string; now?: Date } = {}): Promise<Workbook> {
  const ev: Evaluation = 'summary' in input ? input : evaluate(input)
  const { design, summary: s } = ev
  const aws = design.mode === 'aws'
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Visual Subnet Planner'
  wb.created = opts.now ?? new Date()
  wb.title = opts.projectName ?? design.name

  // ---- Sheet 1: Network Summary ----------------------------------------------------
  const ws1 = wb.addWorksheet(SHEET_NAMES.summary, { properties: { tabColor: { argb: NAVY } } })
  ws1.columns = [{ width: 34 }, { width: 44 }]
  ws1.mergeCells('A1:B1')
  const title = ws1.getCell('A1')
  title.value = 'Visual Subnet Planner: Network Summary'
  title.font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } }
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
  title.alignment = { vertical: 'middle' }
  ws1.getRow(1).height = 30
  const rows: [string, string | number, string?][] = [
    ['Project name', opts.projectName ?? design.name],
    ['Network mode', aws ? 'AWS VPC' : 'Standard IPv4'],
    ...(aws ? ([['VPC name', design.vpcName]] as [string, string][]) : []),
    ['Parent CIDR', design.parents.join(', ')],
    ['Total address space', s.totalAddresses, NUM],
    ['Allocated address space', s.allocatedAddresses, NUM],
    ['Free address space', s.freeAddresses, NUM],
    ['Number of allocated subnets', s.allocatedCount, NUM],
    ['Number of free ranges', s.freeBlockCount, NUM],
    ['Utilization percentage', 0, PCT],
    ['Free percentage', 0, PCT],
    ['Largest available free CIDR', s.largestFree ? s.largestFree.text : 'None'],
    ['Fragmentation (1 − largest free ÷ total free)', s.fragmentation.score, PCT],
    ['Export timestamp', (opts.now ?? new Date()).toISOString()],
  ]
  const rowOf: Record<string, number> = {}
  rows.forEach(([k, v, fmt], i) => {
    const r = ws1.getRow(i + 3)
    r.getCell(1).value = k
    r.getCell(1).font = { bold: true }
    r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF0F8' } }
    const cell = r.getCell(2)
    cell.value = v
    cell.alignment = { horizontal: 'left' }
    if (fmt) cell.numFmt = fmt
    rowOf[k] = i + 3
    for (const c of [r.getCell(1), cell]) c.border = { bottom: { style: 'hair', color: { argb: 'FFB0B8C4' } } }
  })
  const tot = `B${rowOf['Total address space']}`
  const alloc = `B${rowOf['Allocated address space']}`
  const free = `B${rowOf['Free address space']}`
  ws1.getCell(`B${rowOf['Utilization percentage']}`).value = { formula: `IFERROR(${alloc}/${tot},0)`, result: s.utilization }
  ws1.getCell(`B${rowOf['Free percentage']}`).value = { formula: `IFERROR(${free}/${tot},0)`, result: s.totalAddresses ? s.freeAddresses / s.totalAddresses : 0 }
  ws1.getCell(`B${rowOf['Free address space']}`).value = { formula: `${tot}-${alloc}`, result: s.freeAddresses }
  ws1.getCell(`B${rowOf['Free address space']}`).numFmt = NUM
  const noteRow = rows.length + 4
  ws1.mergeCells(`A${noteRow}:B${noteRow}`)
  ws1.getCell(`A${noteRow}`).value = 'Address counts are unallocated CIDR space, not unused hosts inside allocated subnets.'
  ws1.getCell(`A${noteRow}`).font = { italic: true, color: { argb: 'FF5B6577' } }
  ws1.pageSetup = { orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }

  // ---- Sheet 2: Subnet Allocation --------------------------------------------------
  const ws2 = wb.addWorksheet(SHEET_NAMES.allocation)
  table(ws2, [
    { header: 'Subnet Name', key: 'name', width: 24 },
    { header: 'Custom Name', key: 'customName', width: 24 },
    { header: 'CIDR', key: 'cidr', width: 18 },
    { header: 'Network Address', key: 'network', width: 16 },
    { header: 'Subnet Mask', key: 'mask', width: 16 },
    { header: 'Wildcard Mask', key: 'wildcard', width: 16 },
    { header: 'Start IP', key: 'first', width: 16 },
    { header: 'End IP', key: 'last', width: 16 },
    { header: 'Broadcast Address', key: 'broadcast', width: 18 },
    { header: 'Total IP Addresses', key: 'total', width: 14, numFmt: NUM, align: 'right' },
    { header: 'Conventional Usable IPs', key: 'usable', width: 16, numFmt: NUM, align: 'right' },
    { header: 'AWS Reserved IPs', key: 'awsRes', width: 14, numFmt: NUM, align: 'right' },
    { header: 'AWS Assignable IPs', key: 'awsAssign', width: 14, numFmt: NUM, align: 'right' },
    { header: 'Purpose', key: 'purpose', width: 20 },
    { header: 'Environment', key: 'environment', width: 14 },
    { header: 'Availability Zone', key: 'az', width: 14 },
    { header: 'Description', key: 'description', width: 36 },
    { header: 'Owner', key: 'owner', width: 16 },
    { header: 'Tags', key: 'tags', width: 22 },
    { header: 'Notes', key: 'notes', width: 36 },
    { header: 'Status', key: 'status', width: 14 },
  ])
  const sorted = [...ev.allocations].sort((a, b) => (a.cidr?.start ?? Infinity) - (b.cidr?.start ?? Infinity) || (a.cidr?.prefix ?? 0) - (b.cidr?.prefix ?? 0))
  const statusLabel = { ok: 'OK', invalid: 'Invalid', overlap: 'Overlap', 'out-of-range': 'Out of range' } as const
  for (const a of sorted) {
    const i = a.info
    ws2.addRow({
      name: a.alloc.name,
      customName: a.alloc.customName,
      cidr: a.alloc.cidr,
      network: i?.network ?? '',
      mask: i?.mask ?? '',
      wildcard: i?.wildcard ?? '',
      first: i?.first ?? '',
      last: i?.last ?? '',
      broadcast: i ? (i.broadcast ?? 'N/A (no broadcast)') : '',
      total: i?.total ?? null,
      usable: i?.usable ?? null,
      awsRes: aws ? (i?.awsReserved ?? null) : 'N/A',
      awsAssign: aws ? (i?.awsAssignable ?? null) : 'N/A',
      purpose: a.alloc.purpose,
      environment: a.alloc.environment,
      az: a.alloc.az,
      description: a.alloc.description,
      owner: a.alloc.owner,
      tags: a.alloc.tags.join(', '),
      notes: a.alloc.notes,
      status: statusLabel[a.status],
    })
  }
  const last2 = Math.max(2, ws2.rowCount)
  ws2.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 21 } }
  ws2.addConditionalFormatting({
    ref: `U2:U${last2}`,
    rules: [
      { type: 'expression', formulae: ['$U2<>"OK"'], priority: 1, style: { font: { bold: true, color: { argb: 'FF9C0006' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } } } },
      { type: 'cellIs', operator: 'equal', formulae: ['"OK"'], priority: 2, style: { font: { color: { argb: 'FF006100' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFC6EFCE' } } } },
    ],
  })
  ws2.addConditionalFormatting({
    ref: `J2:J${last2}`,
    rules: [{ type: 'colorScale', priority: 3, cfvo: [{ type: 'min' }, { type: 'max' }], color: [{ argb: 'FFFFFFFF' }, { argb: 'FF8FB4E3' }] }],
  })

  // ---- Sheet 3: Free CIDR Ranges ---------------------------------------------------
  const ws3 = wb.addWorksheet(SHEET_NAMES.free)
  table(ws3, [
    { header: 'Free CIDR', key: 'cidr', width: 20 },
    { header: 'Start IP', key: 'start', width: 16 },
    { header: 'End IP', key: 'end', width: 16 },
    { header: 'Prefix', key: 'prefix', width: 9, align: 'center' },
    { header: 'Total IP Addresses', key: 'total', width: 18, numFmt: NUM, align: 'right' },
    { header: '% of Total Address Space', key: 'pct', width: 18, numFmt: PCT, align: 'right' },
    { header: 'Suggested Usage', key: 'use', width: 70 },
  ])
  ev.free.forEach((f, i) => {
    const r = ws3.addRow({ cidr: f.text, start: f.start, end: f.end, prefix: `/${f.prefix}`, total: f.total, use: f.suggestion })
    r.getCell('pct').value = { formula: `IFERROR(E${i + 2}/'${SHEET_NAMES.summary}'!${tot},0)`, result: s.totalAddresses ? f.total / s.totalAddresses : 0 }
  })
  if (ev.free.length === 0) ws3.addRow({ cidr: 'No free ranges: the address space is fully allocated' })
  ws3.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 7 } }
  ws3.addConditionalFormatting({
    ref: `E2:E${Math.max(2, ws3.rowCount)}`,
    rules: [{ type: 'colorScale', priority: 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: [{ argb: 'FFFFFFFF' }, { argb: 'FF63BE7B' }] }],
  })

  // ---- Sheet 4: Validation Report --------------------------------------------------
  const ws4 = wb.addWorksheet(SHEET_NAMES.validation)
  table(ws4, [
    { header: 'Severity', key: 'severity', width: 14 },
    { header: 'Category', key: 'category', width: 22 },
    { header: 'Detail', key: 'message', width: 110 },
  ])
  const catLabel: Record<string, string> = { overlap: 'Overlapping CIDRs', invalid: 'Invalid CIDRs', range: 'Out-of-range CIDRs', aws: 'AWS validation', warning: 'Allocation warnings' }
  for (const issue of ev.issues) ws4.addRow({ severity: issue.severity === 'error' ? 'Error' : issue.severity === 'warning' ? 'Warning' : 'Info', category: catLabel[issue.category], message: issue.message })
  if (ev.issues.length === 0) ws4.addRow({ severity: 'OK', category: 'All checks', message: 'No overlapping, invalid, out-of-range or AWS rule violations were found.' })
  for (const rec of recommendations(ev)) ws4.addRow({ severity: rec.severity === 'success' ? 'OK' : rec.severity === 'error' ? 'Error' : rec.severity === 'warning' ? 'Warning' : 'Info', category: 'Recommendation', message: rec.text })
  ws4.getColumn('message').alignment = { wrapText: true, vertical: 'top' }
  ws4.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 3 } }
  ws4.addConditionalFormatting({
    ref: `A2:A${Math.max(2, ws4.rowCount)}`,
    rules: [
      { type: 'cellIs', operator: 'equal', formulae: ['"Error"'], priority: 1, style: { font: { bold: true, color: { argb: 'FF9C0006' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } } } },
      { type: 'cellIs', operator: 'equal', formulae: ['"Warning"'], priority: 2, style: { font: { color: { argb: 'FF9C5700' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFEB9C' } } } },
      { type: 'cellIs', operator: 'equal', formulae: ['"OK"'], priority: 3, style: { font: { color: { argb: 'FF006100' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFC6EFCE' } } } },
    ],
  })

  // ---- Sheet 5: AWS Reserved Addresses ----------------------------------------------
  const ws5 = wb.addWorksheet(SHEET_NAMES.aws)
  if (aws) {
    table(ws5, [
      { header: 'Subnet', key: 'subnet', width: 24 },
      { header: 'Custom Name', key: 'customName', width: 24 },
      { header: 'CIDR', key: 'cidr', width: 18 },
      { header: 'Reserved IP', key: 'ip', width: 16 },
      { header: 'Reservation Label', key: 'label', width: 28 },
      { header: 'Reservation Reason', key: 'reason', width: 90 },
    ])
    for (const a of sorted) {
      if (!a.cidr) continue
      for (const r of awsReservedAddresses(a.cidr)) ws5.addRow({ subnet: a.alloc.name, customName: a.alloc.customName, cidr: a.alloc.cidr, ip: r.ip, label: r.label, reason: r.reason })
    }
    if (ws5.rowCount === 1) ws5.addRow({ subnet: 'No valid subnets to list' })
    ws5.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 6 } }
  } else {
    ws5.columns = [{ width: 100 }]
    ws5.getCell('A1').value = 'Not applicable in Standard mode'
    ws5.getCell('A1').font = { bold: true, size: 14 }
    ws5.getCell('A2').value = 'AWS reserves the first four and the last IPv4 address of every VPC subnet. This design is in Standard mode, so no addresses are reserved beyond the conventional network and broadcast addresses.'
    ws5.getCell('A2').alignment = { wrapText: true, vertical: 'top' }
    ws5.getRow(2).height = 48
  }
  return wb
}

export async function buildXlsx(input: Evaluation | import('./model').Design, opts: { projectName?: string; now?: Date } = {}): Promise<Uint8Array> {
  const wb = await buildWorkbook(input, opts)
  return new Uint8Array(await wb.xlsx.writeBuffer())
}

export { exportFileName } from './io'
