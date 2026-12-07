// Validates commands against the catalog, groups song changes for undo,
// and forwards them to the active engine.

import { checkCommand, isMutating, type CommandEnvelope, type Origin } from '@daw/contracts';
import type { Engine } from './engine/types.js';

export interface UndoGroup {
  id: string;
  label: string;
  origin: Origin;
  commands: string[];
  at: string;
}

export class CommandRouter {
  private groups: UndoGroup[] = [];
  private seq = 0;

  constructor(private engine: Engine) {}

  /** Start a group so several commands (e.g. one AI answer) undo as one step. */
  beginGroup(label: string, origin: Origin): string {
    this.seq += 1;
    const id = `g-${this.seq}`;
    this.groups.push({ id, label, origin, commands: [], at: new Date().toISOString() });
    return id;
  }

  history(): readonly UndoGroup[] {
    return this.groups;
  }

  async run(cmd: CommandEnvelope): Promise<unknown> {
    const errors = checkCommand(cmd.name, cmd.params);
    if (errors.length) throw new Error(`Invalid ${cmd.name}: ${errors.slice(0, 3).join('; ')}`);

    // a mutating command without a group (e.g. a single click) gets its own group
    let groupId = cmd.undoGroup;
    if (isMutating(cmd.name) && !groupId) groupId = this.beginGroup(cmd.name, cmd.origin);
    const group = this.groups.find((g) => g.id === groupId);
    if (isMutating(cmd.name) && !group) throw new Error(`Unknown undo group ${groupId}`);

    const result = await this.engine.call(cmd.name, cmd.params, groupId);
    group?.commands.push(cmd.name);
    return result;
  }
}
