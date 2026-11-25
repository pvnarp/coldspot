import { describe, expect, it, vi } from 'vitest';
import { EngineFaultError } from '../engine/engineFault';
import { buildEngine } from '../engine/hyperformulaAdapter';
import { FormulaEngine } from '../engine/FormulaEngine';
import { ScenarioRejectedError } from '../engine/validateRequest';
import { pivotTableFinding } from '../model/findings';
import { isPlainData } from '../model/isPlainData';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import type { LoadOutcome } from '../model/summary';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { attachEngineHost, handleEngineRequest } from './host';
import type { EnginePort } from './host';
import { DISABLED_NETWORK_APIS, installLockdown } from './lockdown';
import type { EngineResponse } from './protocol';

const MARKER = 'MARKER-library-text-4412';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function formula(address: string, text: string): CellModel {
  return { address, kind: 'formula', formula: text };
}
function book(cells: CellModel[], sheetName = 'Sheet1', fileName = 'book.xlsx'): WorkbookModel {
  return {
    fileName,
    date1904: false,
    sheets: [{ name: sheetName, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}

function fakePort(): { port: EnginePort; sent: EngineResponse[] } {
  const sent: EngineResponse[] = [];
  const port: EnginePort = {
    onmessage: null,
    postMessage: (message): void => {
      sent.push(message);
    },
  };
  return { port, sent };
}

// A facade whose load or run throws what a test says.
class ThrowingEngine extends FormulaEngine {
  private readonly thrower: () => never;
  constructor(thrower: () => never) {
    super();
    this.thrower = thrower;
  }
  override load(): LoadOutcome {
    return this.thrower();
  }
  override run(): ScenarioOutcome {
    return this.thrower();
  }
}

const runRequest: ScenarioRequest = {
  inputs: [{ sheet: 'Sheet1', address: 'A1', value: 3 }],
  outputs: [{ sheet: 'Sheet1', address: 'B1' }],
};

describe('engine host: load and run through the real facade', () => {
  it('answers loaded with the summary and echoes the id', () => {
    const engine = new FormulaEngine();
    const response = handleEngineRequest(engine, {
      id: 5,
      type: 'load',
      model: book([num('A1', 1), formula('B1', 'A1+1')]),
      notices: [],
    });
    expect(response).toEqual({
      id: 5,
      type: 'loaded',
      summary: { fileName: 'book.xlsx', sheets: [{ name: 'Sheet1', visibility: 'visible', formulaCellCount: 1 }] },
      findings: [],
    });
    expect(isPlainData(response)).toBe(true);
  });

  it('answers partial, not a fault, when a sheet cannot load', () => {
    const response = handleEngineRequest(new FormulaEngine(), {
      id: 6,
      type: 'load',
      model: book([num('A1', 1), num('A1048577', 2)]),
      notices: [],
    });
    if (response.type !== 'partial') throw new Error(`expected partial, got ${response.type}`);
    expect(response.id).toBe(6);
    expect(response.partialLoad.failedSheets).toEqual([{ name: 'Sheet1', reason: 'out_of_range' }]);
    expect(isPlainData(response)).toBe(true);
  });

  it('answers ran with the result and the run duration after a load', () => {
    const engine = new FormulaEngine();
    handleEngineRequest(engine, {
      id: 1,
      type: 'load',
      model: book([num('A1', 1), formula('B1', 'A1*2')]),
      notices: [],
    });
    const response = handleEngineRequest(engine, { id: 2, type: 'run', request: runRequest });
    if (response.type !== 'ran') throw new Error(`expected ran, got ${response.type}`);
    expect(response.id).toBe(2);
    expect(response.outcome.results).toEqual([{ kind: 'value', value: 6 }]);
    expect(typeof response.outcome.runDurationMs).toBe('number');
  });

  it('answers rejected, not a fault, when no workbook is loaded', () => {
    const response = handleEngineRequest(new FormulaEngine(), { id: 3, type: 'run', request: runRequest });
    expect(response).toStrictEqual({ id: 3, type: 'rejected', rejection: { code: 'no_workbook' } });
  });

  it('answers rejected with every item for an invalid request, and the workbook stays usable', () => {
    const engine = new FormulaEngine();
    handleEngineRequest(engine, { id: 1, type: 'load', model: book([num('A1', 1)]), notices: [] });
    const bad = handleEngineRequest(engine, {
      id: 2,
      type: 'run',
      request: {
        inputs: [
          { sheet: 'Sheet1', address: 'A1', value: 2 },
          { sheet: 'Nope', address: 'A1', value: 1 },
        ],
        outputs: [
          { sheet: 'Sheet1', address: 'A1' },
          { sheet: 'Sheet1', address: 'A0' },
        ],
      },
    });
    // Every invalid item, inputs first, in request order (requirement 8; PR #32 review round 1,
    // should fix 3: a host that forwarded only the first item passed the old assertions).
    expect(bad).toStrictEqual({
      id: 2,
      type: 'rejected',
      rejection: {
        code: 'invalid_request',
        items: [
          { list: 'inputs', position: 2, requestPosition: 2, sheet: 'Nope', address: 'A1', reasons: ['unknown_sheet'] },
          {
            list: 'outputs',
            position: 2,
            requestPosition: 4,
            sheet: 'Sheet1',
            address: 'A0',
            reasons: ['invalid_address'],
          },
        ],
      },
    });
    const good = handleEngineRequest(engine, {
      id: 3,
      type: 'run',
      request: { inputs: [], outputs: [{ sheet: 'Sheet1', address: 'A1' }] },
    });
    if (good.type !== 'ran') throw new Error('expected ran');
    expect(good.outcome.results).toEqual([{ kind: 'value', value: 1 }]);
  });

  it('a load message that carries a pivot notice answers loaded with that notice among the Findings, in the Finding order', () => {
    const notice = pivotTableFinding('Sheet1');
    const response = handleEngineRequest(new FormulaEngine(), {
      id: 8,
      type: 'load',
      model: book([num('A1', 1), formula('B1', 'NOW()')]),
      notices: [notice],
    });
    if (response.type !== 'loaded') throw new Error(`expected loaded, got ${response.type}`);
    // The engine Finding (volatile cell) comes first, the out-of-scope notice after it.
    expect(response.findings.map((finding) => finding.kind)).toEqual(['cannotTest', 'outOfScope']);
    expect(response.findings[1]).toStrictEqual(notice);
  });

  it('a load with no engine Findings returns exactly the notice', () => {
    const notice = pivotTableFinding();
    const response = handleEngineRequest(new FormulaEngine(), {
      id: 9,
      type: 'load',
      model: book([num('A1', 1)]),
      notices: [notice],
    });
    if (response.type !== 'loaded') throw new Error('expected loaded');
    expect(response.findings).toStrictEqual([notice]);
  });
});

describe('engine host: faults', () => {
  it('a rejection thrown by the facade is a rejected answer', () => {
    const engine = new ThrowingEngine(() => {
      throw new ScenarioRejectedError({ code: 'no_workbook' });
    });
    expect(handleEngineRequest(engine, { id: 4, type: 'run', request: runRequest })).toStrictEqual({
      id: 4,
      type: 'rejected',
      rejection: { code: 'no_workbook' },
    });
  });

  it('an exception during load answers load_exception without the library text', () => {
    const engine = new ThrowingEngine(() => {
      throw new Error(`hyperformula says ${MARKER}`);
    });
    const response = handleEngineRequest(engine, {
      id: 10,
      type: 'load',
      model: book([num('A1', 1)], `Sheet ${MARKER}`, `${MARKER}.xlsx`),
      notices: [],
    });
    expect(response).toStrictEqual({ id: 10, type: 'fault', fault: { category: 'engine', code: 'load_exception' } });
    expect(JSON.stringify(response)).not.toContain(MARKER);
  });

  it('an exception during run answers run_exception without the library text', () => {
    const engine = new ThrowingEngine(() => {
      throw new Error(`hyperformula says ${MARKER}`);
    });
    const response = handleEngineRequest(engine, {
      id: 11,
      type: 'run',
      request: { inputs: [{ sheet: MARKER, address: 'A1', value: MARKER }], outputs: [] },
    });
    expect(response).toStrictEqual({ id: 11, type: 'fault', fault: { category: 'engine', code: 'run_exception' } });
    expect(JSON.stringify(response)).not.toContain(MARKER);
  });

  it('a thrown non-Error value is mapped by its request type without being read', () => {
    const engine = new ThrowingEngine(() => {
      throw { message: MARKER };
    });
    const response = handleEngineRequest(engine, { id: 12, type: 'run', request: runRequest });
    expect(response).toStrictEqual({ id: 12, type: 'fault', fault: { category: 'engine', code: 'run_exception' } });
  });

  it('a facade that raises restore_exception during a run answers that fault and no ran response', () => {
    const { port, sent } = fakePort();
    attachEngineHost(
      port,
      new ThrowingEngine(() => {
        throw new EngineFaultError('restore_exception');
      }),
    );
    port.onmessage?.({ data: { id: 13, type: 'run', request: runRequest } });
    expect(sent).toStrictEqual([{ id: 13, type: 'fault', fault: { category: 'engine', code: 'restore_exception' } }]);
    expect(sent.some((message) => message.type === 'ran')).toBe(false);
    expect('outcome' in (sent[0] ?? {})).toBe(false);
  });

  it.each(['license', 'run_exception', 'network_disabled', 'out_of_memory'] as const)(
    'an engine fault with code %s keeps its code',
    (code) => {
      const engine = new ThrowingEngine(() => {
        throw new EngineFaultError(code);
      });
      expect(handleEngineRequest(engine, { id: 14, type: 'run', request: runRequest })).toStrictEqual({
        id: 14,
        type: 'fault',
        fault: { category: 'engine', code },
      });
    },
  );

  it('a license fault during load keeps the license code', () => {
    const engine = new ThrowingEngine(() => {
      throw new EngineFaultError('license');
    });
    expect(handleEngineRequest(engine, { id: 15, type: 'load', model: book([]), notices: [] })).toStrictEqual({
      id: 15,
      type: 'fault',
      fault: { category: 'engine', code: 'license' },
    });
  });

  it('an allocation failure answers out_of_memory and the library text stays inside', () => {
    const engine = new ThrowingEngine(() => {
      throw new RangeError(`Invalid array length ${MARKER}`);
    });
    const response = handleEngineRequest(engine, { id: 16, type: 'load', model: book([]), notices: [] });
    expect(response).toStrictEqual({ id: 16, type: 'fault', fault: { category: 'engine', code: 'out_of_memory' } });
    expect(JSON.stringify(response)).not.toContain(MARKER);
  });

  // PR #31 review round 1, blocking 1: through the real facade, where the run wraps the throw.
  it('an allocation failure inside a real run answers out_of_memory', () => {
    const armed = { on: false };
    const engine = new FormulaEngine({
      build: (sheets, config, names) => {
        const real = buildEngine(sheets, config, names);
        return {
          ...real,
          cellValue: (address) => {
            if (armed.on) throw new RangeError(`Invalid array length ${MARKER}`);
            return real.cellValue(address);
          },
        };
      },
    });
    const loaded = handleEngineRequest(engine, {
      id: 20,
      type: 'load',
      model: book([num('A1', 1), formula('B1', 'A1*2')]),
      notices: [],
    });
    expect(loaded.type).toBe('loaded');
    armed.on = true;
    const ran = handleEngineRequest(engine, { id: 21, type: 'run', request: runRequest });
    expect(ran).toStrictEqual({ id: 21, type: 'fault', fault: { category: 'engine', code: 'out_of_memory' } });
    expect(JSON.stringify(ran)).not.toContain(MARKER);
  });

  // PR #31 review round 2, blocking 1: analysis caught the failure as an ordinary throw, so the
  // load answered loaded.
  it('an allocation failure while analysis reads a lookup range answers out_of_memory, not loaded', () => {
    const engine = new FormulaEngine({
      build: (sheets, config, names) => {
        const real = buildEngine(sheets, config, names);
        return {
          ...real,
          calculateFormula: (text, sheetId) => {
            if (text.includes('A1:A3')) throw new RangeError(`Invalid array length ${MARKER}`);
            return real.calculateFormula(text, sheetId);
          },
        };
      },
    });
    const model = book([num('A1', 3), num('A2', 1), num('A3', 2), formula('B1', 'MATCH(2,A1:A3,1)')]);
    const response = handleEngineRequest(engine, { id: 25, type: 'load', model, notices: [] });
    expect(response).toStrictEqual({ id: 25, type: 'fault', fault: { category: 'engine', code: 'out_of_memory' } });
    expect(JSON.stringify(response)).not.toContain(MARKER);
  });

  it('a RangeError that is not an allocation failure is not out_of_memory', () => {
    const engine = new ThrowingEngine(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    expect(handleEngineRequest(engine, { id: 17, type: 'run', request: runRequest })).toStrictEqual({
      id: 17,
      type: 'fault',
      fault: { category: 'engine', code: 'run_exception' },
    });
  });

  it.each(DISABLED_NETWORK_APIS)('a call to %s during load or run maps to network_disabled', (api) => {
    const scope: Record<string, unknown> = {};
    installLockdown(scope);
    const call = (): never => {
      (scope[api] as (...args: unknown[]) => unknown)(MARKER);
      throw new Error('unreachable');
    };
    const loaded = handleEngineRequest(new ThrowingEngine(call), {
      id: 18,
      type: 'load',
      model: book([num('A1', 1)], MARKER, `${MARKER}.xlsx`),
      notices: [],
    });
    const ran = handleEngineRequest(new ThrowingEngine(call), { id: 19, type: 'run', request: runRequest });
    expect(loaded).toStrictEqual({ id: 18, type: 'fault', fault: { category: 'engine', code: 'network_disabled' } });
    expect(ran).toStrictEqual({ id: 19, type: 'fault', fault: { category: 'engine', code: 'network_disabled' } });
    expect(JSON.stringify([loaded, ran])).not.toContain(MARKER);
  });

  it('writes nothing to the console', () => {
    const spies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const engine = new ThrowingEngine(() => {
      throw new Error(MARKER);
    });
    handleEngineRequest(engine, { id: 1, type: 'run', request: runRequest });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('engine host: the port', () => {
  it('answers each message once, in order, with the request id', () => {
    const { port, sent } = fakePort();
    attachEngineHost(port);
    port.onmessage?.({
      data: { id: 1, type: 'load', model: book([num('A1', 1), formula('B1', 'A1*2')]), notices: [] },
    });
    port.onmessage?.({ data: { id: 2, type: 'run', request: runRequest } });
    expect(sent.map((message) => [message.id, message.type])).toEqual([
      [1, 'loaded'],
      [2, 'ran'],
    ]);
  });

  // PR #31 review round 1, blocking 2: task 18.1 asks for partial and rejected through the port.
  it('posts partial for a sheet that cannot load, and the next load still answers', () => {
    const { port, sent } = fakePort();
    attachEngineHost(port);
    const tooFar = { id: 11, type: 'load', model: book([num('A1', 1), num('A1048577', 2)]), notices: [] };
    port.onmessage?.({ data: tooFar });
    port.onmessage?.({ data: { id: 12, type: 'load', model: book([num('A1', 1)]), notices: [] } });
    expect(sent).toHaveLength(2);
    const [partial, loaded] = sent;
    if (partial?.type !== 'partial') throw new Error(`expected partial, got ${partial?.type}`);
    expect(partial.id).toBe(11);
    expect(partial.partialLoad.failedSheets).toEqual([{ name: 'Sheet1', reason: 'out_of_range' }]);
    expect(partial).toStrictEqual(handleEngineRequest(new FormulaEngine(), tooFar));
    expect([loaded?.id, loaded?.type]).toEqual([12, 'loaded']);
  });

  it('posts rejected for a run with no workbook and for an invalid request', () => {
    const { port, sent } = fakePort();
    attachEngineHost(port);
    port.onmessage?.({ data: { id: 13, type: 'run', request: runRequest } });
    port.onmessage?.({ data: { id: 14, type: 'load', model: book([num('A1', 1)]), notices: [] } });
    port.onmessage?.({
      data: { id: 15, type: 'run', request: { inputs: [{ sheet: 'Nope', address: 'A1', value: 1 }], outputs: [] } },
    });
    expect(sent.map((m) => [m.id, m.type])).toEqual([
      [13, 'rejected'],
      [14, 'loaded'],
      [15, 'rejected'],
    ]);
    expect(sent[0]).toStrictEqual({ id: 13, type: 'rejected', rejection: { code: 'no_workbook' } });
    // PR #31 review round 2, should fix 1: the whole reply, so a no_workbook answer cannot pass.
    expect(sent[2]).toStrictEqual({
      id: 15,
      type: 'rejected',
      rejection: {
        code: 'invalid_request',
        items: [
          { list: 'inputs', position: 1, requestPosition: 1, sheet: 'Nope', address: 'A1', reasons: ['unknown_sheet'] },
        ],
      },
    });
  });

  // PR #31 review round 2, blocking 2: task 18.1 asks for the pivot notice in the posted reply.
  it('posts loaded with the pivot notice of the load message, in the Finding order', () => {
    const { port, sent } = fakePort();
    attachEngineHost(port);
    const notice = pivotTableFinding('Sheet1');
    port.onmessage?.({
      data: { id: 16, type: 'load', model: book([num('A1', 1), formula('B1', 'NOW()')]), notices: [notice] },
    });
    expect(sent).toHaveLength(1);
    const [reply] = sent;
    if (reply?.type !== 'loaded') throw new Error(`expected loaded, got ${reply?.type}`);
    expect(reply.id).toBe(16);
    // The engine Finding (volatile cell) comes first, the out-of-scope notice after it.
    expect(reply.findings.map((finding) => finding.kind)).toEqual(['cannotTest', 'outOfScope']);
    expect(reply.findings[1]).toStrictEqual(notice);
  });

  it.each([
    ['an unknown type', { id: 2, type: 'other' }, 2],
    ['a text message', 'text', 0],
    ['null', null, 0],
    ['a load with no notices', { id: 4, type: 'load', model: book([]) }, 4],
    ['a load with a non-array notices', { id: 5, type: 'load', model: book([]), notices: {} }, 5],
    ['a load with no model', { id: 6, type: 'load', notices: [] }, 6],
    ['a run with no request', { id: 7, type: 'run' }, 7],
    // PR #31 review round 1, should fix 2: a request without the two lists is malformed, not a
    // run that fails inside the facade.
    ['a run whose request has no inputs', { id: 21, type: 'run', request: { outputs: [] } }, 21],
    ['a run whose request has no outputs', { id: 22, type: 'run', request: { inputs: [] } }, 22],
    ['a run whose inputs is not a list', { id: 23, type: 'run', request: { inputs: {}, outputs: [] } }, 23],
    ['a run with the old assignments field', { id: 24, type: 'run', request: { assignments: [], outputs: [] } }, 24],
    // PR #31 review round 2, should fix 2: an item that is not an object is malformed too.
    ['a run with a null output', { id: 26, type: 'run', request: { inputs: [], outputs: [null] } }, 26],
    ['a run with a text input', { id: 27, type: 'run', request: { inputs: ['A1'], outputs: [] } }, 27],
    ['a run with a list as an output', { id: 28, type: 'run', request: { inputs: [], outputs: [['Sheet1', 'A1']] } }, 28],
    // PR #31 review round 3, should fix 1: a hole in a list is not an item.
    ['a run with a sparse input list', { id: 29, type: 'run', request: { inputs: new Array(1), outputs: [] } }, 29],
    ['a run with a sparse output list', { id: 30, type: 'run', request: { inputs: [], outputs: new Array(1) } }, 30],
    ['a message with a non-finite id', { id: Number.NaN, type: 'run', request: runRequest }, 0],
    ['a message with no id', { type: 'run', request: runRequest }, 0],
  ])('%s answers unexpected_message', (_name, data, id) => {
    const { port, sent } = fakePort();
    attachEngineHost(port);
    // A workbook is loaded first, so a malformed run would reach the facade if the host let it.
    port.onmessage?.({ data: { id: 100, type: 'load', model: book([num('A1', 1)]), notices: [] } });
    port.onmessage?.({ data });
    expect(sent[0]?.type).toBe('loaded');
    expect(sent.slice(1)).toStrictEqual([
      { id, type: 'fault', fault: { category: 'engine', code: 'unexpected_message' } },
    ]);
  });
});

// PR #31 review round 3, should fix 3: the host catches every exception per request (design,
// "The worker host catches every exception per request"), including one thrown while posting the
// reply. A port that refuses the first post and accepts the next gets a fault with the same id.
describe('engine host: a reply that cannot be posted', () => {
  function refusingPort(failures: unknown[]): { port: EnginePort; sent: EngineResponse[]; attempts: string[] } {
    const sent: EngineResponse[] = [];
    const attempts: string[] = [];
    const port: EnginePort = {
      onmessage: null,
      postMessage: (message): void => {
        attempts.push(message.type);
        const failure = failures.shift();
        if (failure !== undefined) throw failure;
        sent.push(message);
      },
    };
    return { port, sent, attempts };
  }

  it('a loaded reply that cannot be posted is answered with load_exception for the same id', () => {
    const { port, sent, attempts } = refusingPort([new Error(`could not be cloned ${MARKER}`)]);
    attachEngineHost(port);
    port.onmessage?.({ data: { id: 31, type: 'load', model: book([num('A1', 1)]), notices: [] } });
    expect(attempts).toEqual(['loaded', 'fault']);
    expect(sent).toStrictEqual([{ id: 31, type: 'fault', fault: { category: 'engine', code: 'load_exception' } }]);
    expect(JSON.stringify(sent)).not.toContain(MARKER);
  });

  it('a ran reply that fails to allocate is answered with out_of_memory for the same id', () => {
    const { port, sent, attempts } = refusingPort([undefined, new RangeError('Invalid string length')]);
    attachEngineHost(port);
    port.onmessage?.({ data: { id: 32, type: 'load', model: book([num('A1', 1)]), notices: [] } });
    port.onmessage?.({
      data: { id: 33, type: 'run', request: { inputs: [], outputs: [{ sheet: 'Sheet1', address: 'A1' }] } },
    });
    expect(attempts).toEqual(['loaded', 'ran', 'fault']);
    expect(sent[1]).toStrictEqual({ id: 33, type: 'fault', fault: { category: 'engine', code: 'out_of_memory' } });
  });

  it('a ran reply that cannot be posted for another reason is answered with run_exception', () => {
    const { port, sent } = refusingPort([undefined, new Error('could not be cloned')]);
    attachEngineHost(port);
    port.onmessage?.({ data: { id: 34, type: 'load', model: book([num('A1', 1)]), notices: [] } });
    port.onmessage?.({ data: { id: 35, type: 'run', request: { inputs: [], outputs: [] } } });
    expect(sent[1]).toStrictEqual({ id: 35, type: 'fault', fault: { category: 'engine', code: 'run_exception' } });
  });

  it('when the fault cannot be posted either, the error leaves the handler for the worker error event', () => {
    const second = new Error('port closed');
    const { port, sent, attempts } = refusingPort([new Error('could not be cloned'), second]);
    attachEngineHost(port);
    let escaped: unknown;
    try {
      port.onmessage?.({ data: { id: 36, type: 'load', model: book([num('A1', 1)]), notices: [] } });
    } catch (error) {
      escaped = error;
    }
    expect(escaped).toBe(second);
    expect(attempts).toEqual(['loaded', 'fault']);
    expect(sent).toEqual([]);
  });
});
