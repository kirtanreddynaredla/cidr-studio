import { ClipboardCopy, Download, FileImage, FileJson, FileSpreadsheet, FileText, Printer, Save, Upload } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { ShareSection } from '@/components/dialogs/Dialogs'
import { Mono, SeverityIcon } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { applyCsvImport, parseDesignJson, previewCsvImport, type ImportPreview } from '@/engine/io'
import type { Design } from '@/engine/model'
import { designToTerraform } from '@/engine/terraform'
import { buildDiagram } from '@/lib/diagram'
import { downloadDiagram } from '@/lib/diagramExport'
import { downloadCsv, downloadExcel, downloadJson, downloadTerraform } from '@/lib/exporters'
import { copyText } from '@/lib/format'
import { cn } from '@/lib/utils'
import { saveProject, useStore } from '@/store/store'

function Card({ title, icon: Icon, children, testid }: { title: string; icon: typeof FileText; children: React.ReactNode; testid?: string }) {
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" data-testid={testid}>
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 text-primary" />{title}</h2>
      {children}
    </section>
  )
}

async function readFile(f: File): Promise<string> {
  return f.text()
}

export function ImportExportPage() {
  const design = useStore((s) => s.designs[s.mode])
  const ev = useStore((s) => s.evaluation)
  const { notify, replaceDesign, loadDesign, openDialog } = useStore.getState()

  const [csvText, setCsvText] = useState('')
  const [csvMode, setCsvMode] = useState<'append' | 'replace'>('append')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [jsonText, setJsonText] = useState('')
  const [jsonResult, setJsonResult] = useState<{ ok: true; design: Design } | { ok: false; error: string } | null>(null)
  const diagram = useMemo(() => buildDiagram(ev), [ev])
  const diagramUrl = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(diagram.svg)}`, [diagram])
  const csvFile = useRef<HTMLInputElement>(null)
  const jsonFile = useRef<HTMLInputElement>(null)

  const runPreview = (text: string, mode = csvMode) => { setCsvText(text); setPreview(previewCsvImport(text, design, mode)) }
  const applyCsv = () => {
    if (!preview) return
    const doApply = () => { replaceDesign(applyCsvImport(design, preview, csvMode), `Imported ${preview.validCount} subnets (${csvMode === 'replace' ? 'replaced existing' : 'appended'})`); setPreview(null); setCsvText('') }
    if (csvMode === 'replace' && design.allocations.length) {
      openDialog({ type: 'confirm', title: 'Replace all existing allocations?', body: `${design.allocations.length} current allocation(s) will be replaced by ${preview.validCount} imported row(s). You can undo this with Ctrl+Z.`, confirmLabel: 'Replace', destructive: true, onConfirm: doApply })
    } else doApply()
  }
  const checkJson = (text: string) => { setJsonText(text); setJsonResult(text.trim() ? parseDesignJson(text) : null) }
  const applyJson = () => {
    if (!jsonResult?.ok) return
    const d = jsonResult.design
    openDialog({ type: 'confirm', title: 'Replace the current design?', body: `The ${d.mode === 'aws' ? 'AWS' : 'Standard'} design will be replaced by “${d.name}” (${d.allocations.length} subnets). You can undo this with Ctrl+Z.`, confirmLabel: 'Replace design', destructive: true, onConfirm: () => { loadDesign(d, `Loaded “${d.name}”`); setJsonText(''); setJsonResult(null) } })
  }

  return (
    <div tabIndex={0} role="region" aria-label="Import and export" className="mx-auto grid w-full max-w-6xl gap-4 overflow-auto p-4 outline-none lg:grid-cols-2" data-testid="io-page">
      <div className="lg:col-span-2">
        <h1 className="text-xl font-semibold">Import / Export</h1>
        <p className="text-sm text-muted-foreground">Working on <b>{design.name}</b> ({design.mode === 'aws' ? 'AWS' : 'Standard'}). Everything happens in your browser; nothing is uploaded.</p>
      </div>

      <Card title="Excel workbook" icon={FileSpreadsheet} testid="card-excel">
        <p className="text-sm text-muted-foreground">Five formatted worksheets: Network Summary, Subnet Allocation, Free CIDR Ranges, Validation Report and AWS Reserved Addresses, generated from the live calculation engine.</p>
        <Button size="lg" onClick={downloadExcel} data-testid="io-download-excel"><Download /> DOWNLOAD EXCEL</Button>
      </Card>

      <Card title={design.mode === 'aws' ? 'Design diagram (SVG / PNG / PDF)' : 'Network diagram (SVG / PNG / PDF)'} icon={FileImage} testid="card-diagram">
        <p className="text-sm text-muted-foreground">
          {design.mode === 'aws' ? 'The finished VPC plan, with subnets grouped by Availability Zone.' : 'The finished plan, with subnets grouped by zone / site.'} Each subnet shows its custom name (if set), generated name, CIDR and capacity.
        </p>
        <div className="max-h-80 overflow-auto rounded-md border bg-white" tabIndex={0} role="region" aria-label="Diagram preview">
          <img src={diagramUrl} width={diagram.width} height={diagram.height} alt={`Diagram of ${design.name}: ${diagram.subnetCount} subnets`} className="h-auto w-full" data-testid="diagram-preview" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => downloadDiagram('svg')} data-testid="download-svg"><Download /> SVG (vector)</Button>
          <Button variant="outline" onClick={() => downloadDiagram('png')} data-testid="download-png"><Download /> PNG</Button>
          <Button variant="outline" onClick={() => downloadDiagram('pdf')} data-testid="download-pdf"><Download /> PDF</Button>
        </div>
        <p className="text-xs text-muted-foreground">SVG is true vector and stays sharp at any size. PNG and PDF are rendered locally at up to 2× resolution; PDF text is part of the image and cannot be selected.</p>
      </Card>

      <Card title="Export CSV / JSON" icon={FileJson}>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={downloadCsv} data-testid="download-csv"><FileText /> Download CSV</Button>
          <Button variant="outline" onClick={downloadJson} data-testid="download-json"><FileJson /> Download JSON backup</Button>
          <Button variant="outline" onClick={async () => notify((await copyText(ev.allocations.map((a) => a.alloc.cidr).join('\n'))) ? 'success' : 'error', `Copied ${ev.allocations.length} CIDRs`)}><ClipboardCopy /> Copy all CIDRs</Button>
          <Button variant="outline" onClick={() => window.print()}><Printer /> Print</Button>
        </div>
        <p className="text-xs text-muted-foreground">JSON is a complete backup of this design and can be restored below. CSV carries the allocation table only.</p>
      </Card>

      <Card title="Import CSV" icon={Upload} testid="card-csv">
        <p className="text-xs text-muted-foreground">Required column: <Mono>CIDR</Mono>. Optional: Name, CustomName, Purpose, Environment, AZ, Description, Owner, Tags, Notes, Color, Routing, HostsInUse. Every row is validated against the current parent before anything is applied.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={csvFile} type="file" accept=".csv,text/csv" className="hidden" aria-label="CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) runPreview(await readFile(f)); e.target.value = '' }} />
          <Button variant="outline" size="sm" onClick={() => csvFile.current?.click()}><Upload /> Choose CSV file</Button>
          <label className="flex items-center gap-1.5 text-xs">Mode
            <select aria-label="CSV import mode" value={csvMode} onChange={(e) => { const m = e.target.value as 'append' | 'replace'; setCsvMode(m); if (csvText) setPreview(previewCsvImport(csvText, design, m)) }} className="h-7 rounded-md border bg-transparent px-1.5 text-xs">
              <option value="append">Append to current design</option>
              <option value="replace">Replace current allocations</option>
            </select>
          </label>
        </div>
        <Textarea aria-label="CSV text" rows={4} className="font-mono text-xs" placeholder={'Name,CIDR,Purpose\nWeb,10.0.0.0/24,Public'} value={csvText} onChange={(e) => runPreview(e.target.value)} />
        {preview ? (
          <div data-testid="csv-preview" className="space-y-2">
            {preview.headerError ? <p className="text-sm text-destructive" role="alert">{preview.headerError}</p> : (
              <>
                <p className="text-sm"><b>{preview.validCount}</b> valid · <b className={preview.errorCount ? 'text-destructive' : ''}>{preview.errorCount}</b> with errors (errors are skipped)</p>
                <div className="max-h-56 overflow-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-muted"><tr><th className="p-1.5 text-left">Line</th><th className="p-1.5 text-left">Name</th><th className="p-1.5 text-left">CIDR</th><th className="p-1.5 text-left">Result</th></tr></thead>
                    <tbody>
                      {preview.rows.map((r) => (
                        <tr key={r.line} className={cn('border-t', r.errors.length && 'bg-destructive/5')}>
                          <td className="p-1.5">{r.line}</td><td className="p-1.5">{r.alloc?.name}</td><td className="p-1.5 font-mono">{r.alloc?.cidr}</td>
                          <td className="p-1.5">{r.errors.length ? <span className="text-destructive">{r.errors.join('; ')}</span> : r.warnings.length ? <span className="text-amber-700 dark:text-amber-400">{r.warnings.join('; ')}</span> : <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><SeverityIcon severity="success" className="size-3.5" />OK</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Button size="sm" disabled={!preview.validCount} onClick={applyCsv} data-testid="apply-csv">Apply {preview.validCount} valid row{preview.validCount === 1 ? '' : 's'}</Button>
              </>
            )}
          </div>
        ) : null}
      </Card>

      <Card title="Restore from JSON" icon={FileJson} testid="card-json">
        <div className="flex gap-2">
          <input ref={jsonFile} type="file" accept=".json,application/json" className="hidden" aria-label="JSON file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) checkJson(await readFile(f)); e.target.value = '' }} />
          <Button variant="outline" size="sm" onClick={() => jsonFile.current?.click()}><Upload /> Choose JSON file</Button>
        </div>
        <Textarea aria-label="JSON text" rows={4} className="font-mono text-xs" placeholder="Paste a JSON backup here" value={jsonText} onChange={(e) => checkJson(e.target.value)} />
        {jsonResult ? (jsonResult.ok ? (
          <div className="space-y-2 text-sm" data-testid="json-preview">
            <p className="flex items-center gap-1.5"><SeverityIcon severity="success" />Valid {jsonResult.design.mode === 'aws' ? 'AWS' : 'Standard'} design “{jsonResult.design.name}”: parent {jsonResult.design.parents.join(', ')}, {jsonResult.design.allocations.length} subnets.</p>
            <Button size="sm" onClick={applyJson} data-testid="apply-json">Review and replace current design…</Button>
          </div>
        ) : <p className="text-sm text-destructive" role="alert">{jsonResult.error}</p>) : null}
      </Card>

      {design.mode === 'aws' ? (
        <Card title="Terraform (AWS)" icon={FileText} testid="card-terraform">
          <p className="text-sm text-muted-foreground">Exports the VPC, secondary CIDR associations and every valid subnet as <Mono>aws_vpc</Mono>, <Mono>aws_vpc_ipv4_cidr_block_association</Mono> and <Mono>aws_subnet</Mono> resources. Route tables are not generated: public vs private is decided by routing.</p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={downloadTerraform} data-testid="download-terraform"><Download /> Download main.tf</Button>
            <Button variant="outline" onClick={async () => { const r = designToTerraform(ev); notify(r.ok && (await copyText(r.hcl)) ? 'success' : 'error', r.ok ? 'Terraform copied' : r.error) }}><ClipboardCopy /> Copy</Button>
          </div>
        </Card>
      ) : null}

      <Card title="Local projects" icon={Save}>
        <p className="text-sm text-muted-foreground">Projects are saved in this browser’s local storage under the design name. The working design also autosaves.</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => { saveProject(design.name, design); notify('success', `Saved “${design.name}” in this browser`) }}><Save /> Save “{design.name}”</Button>
          <Button variant="outline" size="sm" onClick={() => openDialog({ type: 'load' })}>Open saved…</Button>
        </div>
      </Card>

      <Card title="Share link" icon={ClipboardCopy}>
        <ShareSection />
      </Card>
    </div>
  )
}
