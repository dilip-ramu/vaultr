// What will not fit on a phone.
//
// Not a linter and not a judgement of taste: four patterns that are nearly
// always a horizontal scrollbar or a squashed column on a 390px screen, and
// which can be found without rendering anything.
//
//   table-no-scroll   a <table> with no scroll container around it
//   fixed-width       a width in pixels that cannot shrink
//   hard-grid         three or more columns with no breakpoint
//   wide-modal        a dialog sized for a desktop with no phone size
//
// Run:  node scripts/responsive-audit.mjs
//       node scripts/responsive-audit.mjs --kind=hard-grid

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOTS = ['app', 'components']
const only = (process.argv.find(a => a.startsWith('--kind=')) ?? '').split('=')[1] || null

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === 'node_modules' || name.startsWith('.')) continue
    const s = statSync(p)
    if (s.isDirectory()) walk(p, out)
    else if (p.endsWith('.tsx')) out.push(p)
  }
  return out
}

const findings = []
const add = (file, line, kind, text) =>
  findings.push({ file, line, kind, text: text.trim().slice(0, 110) })

for (const root of ROOTS) {
  for (const file of walk(root)) {
    const src = readFileSync(file, 'utf8')
    const lines = src.split('\n')

    // A print view is meant for A4 and is never read on a phone.
    const isPrint = file.includes('/print/') || /Print\.tsx$/.test(file)

    lines.forEach((line, i) => {
      const n = i + 1

      if (!isPrint && /<table/.test(line)) {
        // Look just above it: the scroll container is normally the parent.
        const near = lines.slice(Math.max(0, i - 4), i + 1).join(' ')
        if (!/overflow-x-auto|overflow-auto|overflow-x-scroll/.test(near)) {
          add(file, n, 'table-no-scroll', line)
        }
      }

      if (!isPrint && /(min-w-\[|w-\[)\d{3,}px\]|minWidth:\s*'\d{3,}px'/.test(line)) {
        // A md: escape hatch means somebody already thought about it.
        if (!/\bmd:|sm:|lg:|max-w|hidden /.test(line)) add(file, n, 'fixed-width', line)
      }

      const grid = line.match(/className="[^"]*\bgrid-cols-([3-9]|1[0-2])\b[^"]*"/)
      if (grid && !/\b(sm|md|lg|xl):grid-cols-/.test(line)) {
        // A keypad or a colour swatch row is meant to stay in a grid.
        if (!/gap-1\b|gap-1\.5|swatch|keypad|colou?r/i.test(line)) {
          add(file, n, 'hard-grid', line)
        }
      }

      if (/w-\[(4|5|6|7|8|9)\d{2}px\]/.test(line) && !/w-full|md:w-|sm:w-/.test(line)) {
        add(file, n, 'wide-modal', line)
      }
    })
  }
}

const shown = only ? findings.filter(f => f.kind === only) : findings
const byFile = new Map()
for (const f of shown) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f])

const counts = {}
for (const f of findings) counts[f.kind] = (counts[f.kind] ?? 0) + 1

console.log(`\n${shown.length} things to look at in ${byFile.size} files\n`)
for (const [kind, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(3)}  ${kind}`)
}
console.log('')

for (const [file, list] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${file}  (${list.length})`)
  for (const f of list) console.log(`   ${String(f.line).padStart(5)}  ${f.kind.padEnd(16)} ${f.text}`)
  console.log('')
}
