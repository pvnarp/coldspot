import fc from 'fast-check';

// Test hook for the coverage floors (task 18.3). When the environment variable FC_SEED is an
// integer, every fast-check run that does not pass its own seed uses it. A seed that a test
// passes explicitly still wins. With FC_SEED unset or not an integer, this file does nothing.
const raw: string | undefined = process.env['FC_SEED'];
if (raw !== undefined && /^-?\d+$/.test(raw.trim())) {
  fc.configureGlobal({ seed: Number.parseInt(raw.trim(), 10) });
}
