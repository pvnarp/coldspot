// "A", "A and B", "A, B and C". The caller passes the names already sorted and unique.
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  const head = names.slice(0, -1).join(', ');
  return `${head} and ${names[names.length - 1] ?? ''}`;
}

// Requirement 9.9 and 9.11 sentence. `viaName` is the defined name the formula uses (9.11), or
// null for a function the formula calls directly (9.9). The verb is "gives" for one function
// and "give" for two or more.
export function volatileMessage(functions: readonly string[], viaName: string | null): string {
  const verb = functions.length >= 2 ? 'give' : 'gives';
  const subject =
    viaName === null
      ? `This cell uses ${listNames(functions)}`
      : `This cell uses the name ${viaName}, whose definition uses ${listNames(functions)}`;
  return `${subject}, which ${verb} a different result each time, so it cannot be tested.`;
}
