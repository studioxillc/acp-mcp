export interface AcpTool {
  /**
   * The name of the tool.
   */
  name: string;
  
  /**
   * A human-readable description of what the tool does.
   */
  description?: string;
  
  /**
   * JSON Schema describing the tool's parameters.
   */
  parameters: Record<string, unknown>;
  
  /**
   * The function to execute when the tool is called.
   */
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface AcpMcpServerOptions {
  /**
   * The name of the MCP server.
   */
  name: string;
  
  /**
   * The version of the MCP server.
   */
  version: string;
  
  /**
   * The ACP tools to register.
   */
  tools?: AcpTool[];
}
