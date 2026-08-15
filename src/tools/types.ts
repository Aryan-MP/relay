export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict?: boolean;
  /** Read-only tools bypass the permission prompt entirely. */
  readOnly?: boolean;
  execute(args: any): string | Promise<string>;
}
