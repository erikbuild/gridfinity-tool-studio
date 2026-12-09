// ABOUTME: A tool's name: the one suggested from a photo's file name and the one kept from what was typed.
// ABOUTME: Also the name as part of a file name, and the name a tool's exported files take.

/** The longest name a traced tool is given. */
export const MAX_TOOL_NAME = 40;

/** `typed` as a tool's name: without the spaces around it and no longer than a name can be. Empty when there
 * is none. */
export function toolName(typed: string): string {
  return typed.trim().slice(0, MAX_TOOL_NAME);
}

/** The name to offer for a tool traced from the photo `fileName`: the file name without its extension. */
export function suggestedName(fileName: string): string {
  return toolName(fileName.replace(/\.[^.]+$/, ''));
}

/** `name` as part of a file name: what a file name cannot hold becomes a dash. Empty when nothing is left. */
export function fileSafe(name: string): string {
  return name.replace(/[/\\:*?"<>|\x00-\x1f]/g, '-').trim();
}

/** What `tool`'s exported files are named after: an uploaded tool's name, a built-in tool's id. */
export function exportName(tool: { id: string; label: string }, uploaded: boolean): string {
  return (uploaded && fileSafe(tool.label)) || tool.id;
}
