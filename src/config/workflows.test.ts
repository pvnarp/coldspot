import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// IAC-730. Pins the shape of every Kiro workflow recipe in .kiro/workflows, from the Kiro
// workflow docs (root fields name and steps; step nodes need id, agent and prompt; at most 50
// step nodes). Limits: this checks the file shape only. Kiro's own validator and a real run were
// not used here.

const ROOT = process.cwd();
const AGENT_DIR = join(ROOT, '.kiro/agents');
const WORKFLOW_DIR = join(ROOT, '.kiro/workflows');

interface StepNode {
  type?: unknown;
  id?: unknown;
  agent?: unknown;
  prompt?: unknown;
}

interface Workflow {
  name?: unknown;
  steps?: unknown;
}

function agentNames(): string[] {
  return readdirSync(AGENT_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => (JSON.parse(readFileSync(join(AGENT_DIR, f), 'utf8')) as { name: string }).name);
}

// Bundled step agents listed in the Kiro workflow authoring docs (kiro.dev/docs/workflows/authoring).
const BUNDLED_AGENTS: readonly string[] = [
  'wf-planner',
  'wf-coder',
  'wf-design',
  'wf-design-reviewer',
  'wf-review-aggregator',
  'wf-pr-submitter',
  'wf-pr-responder',
  'wf-auto-researcher',
  'wf-workflow-creator',
  'semantic_reviewer',
];

const files = readdirSync(WORKFLOW_DIR).filter((f) => f.endsWith('.workflow.json'));

// Kiro rule: a {{<id>.output}} reference must name a step that runs earlier in the steps array.
// Returns one message per self or forward reference (or unknown id).
function badOutputRefs(steps: StepNode[]): string[] {
  const problems: string[] = [];
  const before = new Set<string>();
  for (const s of steps) {
    for (const m of String(s.prompt).matchAll(/\{\{\s*([^.}\s]+)\.output\s*\}\}/g)) {
      if (!before.has(m[1] ?? '')) problems.push(`${String(s.id)} references ${m[1] ?? ''}`);
    }
    before.add(String(s.id));
  }
  return problems;
}

function load(file: string): { workflow: Workflow; steps: StepNode[] } {
  const workflow = JSON.parse(readFileSync(join(WORKFLOW_DIR, file), 'utf8')) as Workflow;
  return { workflow, steps: Array.isArray(workflow.steps) ? (workflow.steps as StepNode[]) : [] };
}

describe('workflow recipes in .kiro/workflows', () => {
  it('has at least one recipe', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  describe.each(files)('%s', (file) => {
    const { workflow, steps } = load(file);

    it('has a name and a non-empty steps array of at most 50', () => {
      expect(typeof workflow.name).toBe('string');
      expect(steps.length).toBeGreaterThan(0);
      expect(steps.length).toBeLessThanOrEqual(50);
    });

    it('gives every step a type, id, agent and prompt', () => {
      for (const s of steps) {
        expect(s.type).toBe('step');
        expect(typeof s.id).toBe('string');
        expect(typeof s.agent).toBe('string');
        expect(typeof s.prompt).toBe('string');
      }
    });

    it('uses only repo agents or the bundled agents named in the Kiro docs', () => {
      const known = new Set([...agentNames(), ...BUNDLED_AGENTS]);
      for (const s of steps) {
        expect(known.has(String(s.agent))).toBe(true);
      }
    });

    it('rejects an agent that is neither a repo agent nor a documented bundled agent', () => {
      const known = new Set([...agentNames(), ...BUNDLED_AGENTS]);
      expect(known.has('wf-does-not-exist')).toBe(false);
    });

    it('has unique step ids', () => {
      const ids = steps.map((s) => String(s.id));
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('references only earlier steps in {{id.output}} templates', () => {
      expect(badOutputRefs(steps)).toEqual([]);
    });

    it('contains no em or en dash', () => {
      expect(readFileSync(join(WORKFLOW_DIR, file), 'utf8')).not.toMatch(/[\u2013\u2014]/);
    });
  });

  describe('output reference check', () => {
    it('rejects a self reference and a forward reference', () => {
      const self: StepNode[] = [{ id: 'a', prompt: 'x {{a.output}}' }];
      expect(badOutputRefs(self)).toEqual(['a references a']);
      const forward: StepNode[] = [
        { id: 'a', prompt: 'x {{b.output}}' },
        { id: 'b', prompt: 'y' },
      ];
      expect(badOutputRefs(forward)).toEqual(['a references b']);
    });

    it('accepts a reference to an earlier step', () => {
      const ok: StepNode[] = [
        { id: 'a', prompt: 'x' },
        { id: 'b', prompt: 'y {{a.output}}' },
      ];
      expect(badOutputRefs(ok)).toEqual([]);
    });
  });

  describe('verify-before-ship', () => {
    const { workflow, steps } = load('verify-before-ship.workflow.json');
    const prompt = (i: number): string => String(steps[i]?.prompt);

    it('has the four steps in order with the right agents', () => {
      expect(workflow.name).toBe('verify-before-ship');
      expect(steps.map((s) => [s.id, s.agent])).toEqual([
        ['gate', 'shipper'],
        ['properties', 'coldspot'],
        ['demo', 'coldspot'],
        ['review', 'reviewer'],
      ]);
    });

    it('runs the exact gate, property and demo commands and reviews the branch diff', () => {
      expect(prompt(0)).toContain('exactly bash local-ci/gate.sh quick');
      expect(prompt(1)).toContain(
        'exactly docker compose run --rm dev npx vitest run src/app/screens/honestText.property.test.tsx src/security/guidedDataStaysInBrowser.property.test.tsx',
      );
      expect(prompt(2)).toContain('exactly docker compose run --rm dev npm run test:demo');
      expect(prompt(3)).toContain('git diff main...HEAD');
    });

    it('passes the three earlier outputs to the review by step id', () => {
      expect(prompt(3)).toContain('{{gate.output}}');
      expect(prompt(3)).toContain('{{properties.output}}');
      expect(prompt(3)).toContain('{{demo.output}}');
      for (let i = 0; i < 3; i += 1) {
        expect(prompt(i)).not.toMatch(/\{\{[^}]*\.output\}\}/);
      }
    });

    it('uses the issue and task inputs in the review and is headless in every step', () => {
      expect(prompt(3)).toContain('{{issue}}');
      expect(prompt(3)).toContain('{{task}}');
      for (let i = 0; i < steps.length; i += 1) {
        expect(prompt(i)).toContain('headless');
        expect(prompt(i)).toContain('Never use warning severity');
      }
    });
  });
});
