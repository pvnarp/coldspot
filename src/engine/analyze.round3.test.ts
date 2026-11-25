import { describe, expect, it } from 'vitest';
import { pivotTableFinding } from '../model/findings';
import type { Finding } from '../model/findings';
import { f, model, num, sheet } from '../testing/analysisFixtures';
import { analyze } from './analyze';
import { loadWorkbook } from './loadWorkbook';

describe('PR #29 review round 3, blocking 5: sheet-specific out-of-scope notices', () => {
  it('sort by the tab index of their sheet, within their kind', () => {
    // Tabs: Ops, Data. The importer lists the pivot parts as Data, Ops.
    const m = model([sheet('Ops', [num('A1', 1)]), sheet('Data', [num('A1', 2)])]);
    const loaded = loadWorkbook(m);
    try {
      const notices: Finding[] = [pivotTableFinding('Data'), pivotTableFinding('Ops')];
      const { findings } = analyze({ ...loaded, findings: [...loaded.findings, ...notices] }, m);
      expect(findings.flatMap((x) => (x.kind === 'outOfScope' && x.feature === 'pivotTable' ? [x.sheet] : []))).toEqual([
        'Ops',
        'Data',
      ]);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('keep a notice without a sheet before the notices of sheets, and stay after the other kinds', () => {
    const m = model([sheet('Ops', [f('A1', 'NOW()')]), sheet('Data', [num('A1', 2)])]);
    const loaded = loadWorkbook(m);
    try {
      const notices: Finding[] = [pivotTableFinding('Data'), pivotTableFinding(), pivotTableFinding('Ops')];
      const { findings } = analyze({ ...loaded, findings: [...loaded.findings, ...notices] }, m);
      const kinds = findings.map((x) => x.kind);
      expect(kinds[0]).toBe('cannotTest');
      expect(findings.slice(1).map((x) => (x.kind === 'outOfScope' && 'sheet' in x ? x.sheet : '-'))).toEqual([
        '-',
        'Ops',
        'Data',
      ]);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('match the sheet name without regard to letter case', () => {
    const m = model([sheet('Ops', [num('A1', 1)]), sheet('Data', [num('A1', 2)])]);
    const loaded = loadWorkbook(m);
    try {
      const notices: Finding[] = [pivotTableFinding('data'), pivotTableFinding('ops')];
      const { findings } = analyze({ ...loaded, findings: [...loaded.findings, ...notices] }, m);
      expect(findings.flatMap((x) => (x.kind === 'outOfScope' && x.feature === 'pivotTable' ? [x.sheet] : []))).toEqual([
        'ops',
        'data',
      ]);
    } finally {
      loaded.engine.destroy();
    }
  });
});
