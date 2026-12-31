import { describe, expect, it } from 'vitest'
import { basinArguments, heightmapBatchArguments } from '../../scripts/lib/cliArguments'

describe('terrain command selection', () => {
  it('keeps an explicit preview directory and body when launched via vite-node', () => {
    const args = ['--', '--only', 'procedural', '--out-dir', 'test data/outputs']
    expect(heightmapBatchArguments(args)).toEqual({ only: 'procedural', 'out-dir': 'test data/outputs' })
  })

  it('keeps path arguments with equals signs and accepts the Node form --name=value', () => {
    const args = ['--only=pluto', '--pluto-dem=file=1.tif.gz', '--out-dir=test']
    expect(heightmapBatchArguments(args)).toEqual({ only: 'pluto', 'pluto-dem': 'file=1.tif.gz', 'out-dir': 'test' })
  })

  it('retains the original all-bodies default for an unfiltered command', () => {
    expect(heightmapBatchArguments([])).toEqual({})
    expect(heightmapBatchArguments(['--'])).toEqual({})
  })

  it.each([
    ['--only'],
    ['--only', ''],
    ['--only='],
    ['--only', 'vesper', '--out-dir'],
    ['--out-dir', '  '],
    ['--out-dir', '--only', 'sable'],
    ['--out-dir', 'one', '--out-dir', 'two'],
    ['--only', 'sable', '--only', 'procedural'],
    ['--only', 'pluto', '--pluto-dem'],
    ['--out-dri', 'test'],
    ['--', 'sable']
  ].map(args => ({ args })))('does not silently widen a build for $args', ({ args }) => {
    expect(() => heightmapBatchArguments(args)).toThrow()
  })

  it('selects the same body in a trial and in the subsequent inspection', () => {
    expect(basinArguments(['--', '--only=sable', '--json', '--dir', 'test'])).toEqual({
      only: 'sable', json: true, dir: 'test'
    })
    expect(() => basinArguments(['--dir'])).toThrow()
    expect(() => basinArguments(['--dir', '--json'])).toThrow()
    expect(() => basinArguments(['--out-dir', 'test'])).toThrow()
    expect(() => heightmapBatchArguments(['--dir', 'test'])).toThrow()
  })
})
