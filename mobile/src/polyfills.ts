// Hermes may lack structuredClone; the shared core uses it on plain JSON data.
const g = globalThis as { structuredClone?: <T>(v: T) => T };
if (typeof g.structuredClone !== 'function') g.structuredClone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
export {};
