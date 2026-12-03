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

const files = readdirSync(WORKFLOW_DIR).filter((f) => f.endsWith('.workflow.json'));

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

    it('uses only repo agents or bundled wf- agents', () => {
      const known = agentNames();
      for (const s of steps) {
        const agent = String(s.agent);
        expect(known.includes(agent) || agent.startsWith('wf-')).toBe(true);
      }
    });

    it('has unique step ids', () => {
      const ids = steps.map((s) => String(s.id));
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('contains no em or en dash', () => {
      expect(readFileSync(join(WORKFLOW_DIR, file), 'utf8')).not.toMatch(/[\u2013\u2014]/);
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

    it('runs the gate, the two property files and the demo tests', () => {
      expect(prompt(0)).toContain('bash local-ci/gate.sh quick');
      expect(prompt(1)).toContain('src/app/screens/honestText.property.test.tsx');
      expect(prompt(1)).toContain('src/security/guidedDataStaysInBrowser.property.test.tsx');
      expect(prompt(2)).toContain('npm run test:demo');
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
