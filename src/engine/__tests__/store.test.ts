import { beforeEach, describe, expect, it } from 'vitest'
import { c } from './helpers'
import { addAllocation, splitBlock } from '../ops'
import { evaluate } from '../evaluate'
import { design } from './helpers'
import { emptyDesign } from '../model'
import { useStore } from '../../store/store'

const reset = () => {
  const standard = emptyDesign('standard')
  standard.parents = ['10.0.0.0/16']
  useStore.setState({
    mode: 'standard',
    designs: { standard, aws: emptyDesign('aws') },
    history: { standard: { past: [], future: [] }, aws: { past: [], future: [] } },
    selection: null,
    evaluation: evaluate(standard),
    toasts: [],
  })
}
const allocs = () => useStore.getState().designs.standard.allocations.map((a) => a.cidr).sort()

describe('undo / redo', () => {
  beforeEach(reset)

  it('undoes and redoes splits and keeps the evaluation in sync', () => {
    const st = useStore.getState()
    st.split(c('10.0.0.0/16'), 17)
    expect(allocs()).toEqual(['10.0.0.0/17', '10.0.128.0/17'])
    expect(useStore.getState().evaluation.summary.freeAddresses).toBe(0)
    useStore.getState().split(c('10.0.0.0/17'), 18)
    expect(allocs()).toHaveLength(3)

    useStore.getState().undo()
    expect(allocs()).toEqual(['10.0.0.0/17', '10.0.128.0/17'])
    useStore.getState().undo()
    expect(allocs()).toEqual([])
    expect(useStore.getState().evaluation.summary.freeAddresses).toBe(65536)
    useStore.getState().undo() // nothing left: no-op
    expect(allocs()).toEqual([])

    useStore.getState().redo()
    useStore.getState().redo()
    expect(allocs()).toHaveLength(3)
    useStore.getState().redo() // nothing left: no-op
    expect(allocs()).toHaveLength(3)
  })

  it('a new action clears the redo stack', () => {
    useStore.getState().split(c('10.0.0.0/16'), 17)
    useStore.getState().undo()
    expect(useStore.getState().history.standard.future).toHaveLength(1)
    useStore.getState().apply(addAllocation(useStore.getState().designs.standard, '10.0.5.0/24'))
    expect(useStore.getState().history.standard.future).toHaveLength(0)
    useStore.getState().redo()
    expect(allocs()).toEqual(['10.0.5.0/24'])
  })

  it('failed operations leave state and history untouched and report the error', () => {
    useStore.getState().apply(addAllocation(useStore.getState().designs.standard, '10.0.0.0/24'))
    const before = useStore.getState().history.standard.past.length
    const ok = useStore.getState().apply(addAllocation(useStore.getState().designs.standard, '10.0.0.0/25'))
    expect(ok).toBe(false)
    expect(useStore.getState().history.standard.past).toHaveLength(before)
    expect(useStore.getState().toasts.at(-1)?.kind).toBe('error')
    expect(allocs()).toEqual(['10.0.0.0/24'])
  })

  it('history is kept per design (Standard vs AWS)', () => {
    useStore.getState().split(c('10.0.0.0/16'), 17)
    useStore.getState().setMode('aws')
    expect(useStore.getState().history.aws.past).toHaveLength(0)
    useStore.getState().undo()
    useStore.getState().setMode('standard')
    expect(allocs()).toHaveLength(2) // AWS undo did not touch the standard design
  })

  it('history is bounded', () => {
    for (let i = 0; i < 130; i++) {
      useStore.getState().edit((d) => ({ ...d, name: `n${i}` }))
    }
    expect(useStore.getState().history.standard.past.length).toBe(100)
  })
})

describe('performance', () => {
  it('splitting a /16 into 4096 × /28 and re-evaluating is fast', () => {
    const t0 = performance.now()
    const r = splitBlock(design('10.0.0.0/16'), c('10.0.0.0/16'), 28)
    if (!r.ok) throw new Error(r.error)
    const ev = evaluate(r.design)
    const ms = performance.now() - t0
    expect(r.design.allocations).toHaveLength(4096)
    expect(new Set(r.design.allocations.map((a) => a.name)).size).toBe(4096)
    expect(ev.issues).toEqual([])
    expect(ev.summary.freeAddresses).toBe(0)
    expect(ms).toBeLessThan(1500)
  })
})
