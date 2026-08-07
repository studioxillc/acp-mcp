import type { ActiveSession } from "@agentclientprotocol/sdk";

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
   * The active ACP session to bridge to MCP.
   */
  session: ActiveSession;
}
