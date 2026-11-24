// Import_Worker entry. The lockdown import comes first: ES module imports run in order, so the
// five Disabled_Network_APIs are disabled before the importer and SheetJS load.
import './lockdown';
import { attachImportHost } from './importHost';
import type { ImportPort } from './importHost';

// In a worker, the global scope is the port: it has onmessage and postMessage.
attachImportHost(globalThis as unknown as ImportPort);
