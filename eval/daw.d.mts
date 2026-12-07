// Types for daw.mjs (the mock DAW), so TypeScript packages like the brain can import it.

export interface PluginInfo {
  id: string;
  name: string;
  type: 'instrument' | 'effect';
  roles: string[];
  presets: string[];
  params: Record<string, number>;
}

export const PLUGINS: PluginInfo[];
export const FIXTURES: Record<string, Record<string, unknown>>;

export class MockDaw {
  constructor(fixture?: Record<string, unknown>);
  /** the whole session state (tempo, key, tracks, clips, markers, history...) */
  s: any;
  /** run one catalog command; throws Error on bad input */
  call(name: string, args: unknown): unknown;
  /** summary returned by getSession */
  summary(): unknown;
}
