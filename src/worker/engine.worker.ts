// Engine_Worker entry. The lockdown import comes first: ES module imports run in order, so the
// five Disabled_Network_APIs are disabled before the engine and HyperFormula load.
import './lockdown';
import { attachEngineHost } from './host';
import type { EnginePort } from './host';

// In a worker, the global scope is the port: it has onmessage and postMessage.
attachEngineHost(globalThis as unknown as EnginePort);
