import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../model/results';
import { isPlainData } from '../model/isPlainData';
import { arbSheetFunction } from './arbRules';
import { FakeScenarioPort, evalSheetFunction } from './fakeScenarioPort';
import type { SheetFunction } from './fakeScenarioPort';

const num = (value: number): CellResult => ({ kind: 'value', value });

const fn: SheetFunction = {
  rows: [
    { when: [{ sheet: 'S', address: 'A1', value: 5 }], then: [num(50), { kind: 'error', code: '#N/A' }] },
  ],
  otherwise: [num(1)],
};

function request(value: number): ScenarioRequest {
  return {
    inputs: [{ sheet: 'S', address: 'A1', value }],
    outputs: [
      { sheet: 'S', address: 'B1' },
      { sheet: 'S', address: 'B2' },
    ],
  };
}

function values(result: Awaited<ReturnType<FakeScenarioPort['run']>>): CellResult[] {
  if (result.kind !== 'outcome') throw new Error('expected an outcome');
  return result.outcome.results;
}

describe('FakeScenarioPort', () => {
  it('gives the same answer for the same request', async () => {
    const port = new FakeScenarioPort({ fn });
    const a = values(await port.run(request(5)));
    const b = values(await port.run(request(5)));
    expect(a).toEqual([num(50), { kind: 'error', code: '#N/A' }]);
    expect(b).toEqual(a);
    expect(values(await port.run(request(6)))).toEqual([num(1), num(1)]);
  });

  it('logs every request in order', async () => {
    const port = new FakeScenarioPort({ fn });
    await port.run(request(1));
    await port.run(request(2));
    await port.run(request(3));
    expect(port.log.map((r) => r.inputs[0]?.value)).toEqual([1, 2, 3]);
  });

  it('rejects at the chosen run only', async () => {
    const port = new FakeScenarioPort({
      fn,
      rejectAt: { run: 2, rejection: { code: 'no_workbook' } },
    });
    const kinds = [];
    for (let i = 1; i <= 3; i += 1) kinds.push((await port.run(request(i))).kind);
    expect(kinds).toEqual(['outcome', 'rejected', 'outcome']);
  });

  it('fails the engine at the chosen run only', async () => {
    const port = new FakeScenarioPort({ fn, engineFailAt: 3 });
    const kinds = [];
    for (let i = 1; i <= 4; i += 1) kinds.push((await port.run(request(i))).kind);
    expect(kinds).toEqual(['outcome', 'outcome', 'engineFailed', 'outcome']);
  });

  it('returns cannot-test for every output at the chosen run only', async () => {
    const port = new FakeScenarioPort({ fn, cannotTestAt: 2 });
    await port.run(request(1));
    const second = values(await port.run(request(2)));
    const third = values(await port.run(request(3)));
    expect(second.map((r) => r.kind)).toEqual(['cannotTest', 'cannotTest']);
    expect(third.map((r) => r.kind)).toEqual(['value', 'value']);
  });

  it('answers late: holds the chosen run until released, and only that run', async () => {
    const port = new FakeScenarioPort({ fn, lateAt: 1 });
    let settled = false;
    const late = port.run(request(1)).then((r) => {
      settled = true;
      return r;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    port.release();
    expect((await late).kind).toBe('outcome');
    expect(settled).toBe(true);
    expect((await port.run(request(2))).kind).toBe('outcome');
  });

  it('keeps its log as copies of the requests', async () => {
    const port = new FakeScenarioPort({ fn });
    const req = request(1);
    await port.run(req);
    req.inputs[0] = { sheet: 'S', address: 'A1', value: 99 };
    expect(port.log[0]?.inputs[0]?.value).toBe(1);
  });
});

describe('arbSheetFunction', () => {
  it('makes plain data with non-empty answers that evaluate to one result per output', () => {
    fc.assert(
      fc.property(arbSheetFunction, (generated) => {
        expect(isPlainData(generated)).toBe(true);
        expect(generated.otherwise.length).toBeGreaterThan(0);
        expect(generated.rows.every((r) => r.then.length > 0)).toBe(true);
        expect(evalSheetFunction(generated, request(0))).toHaveLength(2);
      }),
      { numRuns: 100 },
    );
  });

  it('shrinks a table to fewer rows in a hand-made counterexample', () => {
    // Hand-made counterexample: any table with a text answer in a row fails this property.
    const hasTextRow = (f: SheetFunction): boolean =>
      f.rows.some((r) => r.then.some((a) => a.kind === 'value' && typeof a.value === 'string'));
    const outcome = fc.check(
      fc.property(arbSheetFunction, (f) => !hasTextRow(f)),
      { numRuns: 1000, seed: 42 },
    );
    expect(outcome.failed).toBe(true);
    const shrunk = outcome.counterexample?.[0];
    expect(shrunk).toBeDefined();
    if (shrunk === undefined) return;
    expect(shrunk.rows).toHaveLength(1);
    expect(shrunk.rows[0]?.when).toHaveLength(0);
    expect(shrunk.rows[0]?.then).toHaveLength(1);
  });
});
