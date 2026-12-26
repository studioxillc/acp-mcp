# acp-mcp

`acp-mcp` is a bridge library that allows you to expose any Agent-Client Protocol (ACP) agent as a Model Context Protocol (MCP) server. 

By wrapping an ACP session, `acp-mcp` dynamically translates ACP capabilities (like commands and permission requests) into standard MCP tools, making your ACP agents instantly compatible with any MCP-enabled client (e.g., Claude Desktop).

## Features

- **Dynamic Tool Registration**: Automatically syncs ACP `available_commands` to MCP tools.
- **Human-in-the-Loop (HITL)**: Intercepts ACP's `request_permission` events and exposes standard `acp_approve_permission` and `acp_reject_permission` MCP tools, pausing execution until the LLM or user approves/rejects the action.
- **Transparent Execution**: Maps MCP tool invocations to ACP agent prompts, seamlessly handling ACP session updates and message chunks.
- **Streaming Support**: Buffers agent response streams and returns the complete text output to the MCP client once the turn completes.

## Architecture

The bridge consists of a core `AcpMcpServer` class that holds an active ACP `ActiveSession` and an underlying MCP `Server`:

1. **Background Synchronization**: `AcpMcpServer` runs a continuous background loop to listen for `session_update` events from ACP.
2. **Command to Tool Mapping**: When the ACP agent advertises commands (via `available_commands_update`), the server dynamically re-registers them as MCP tools and notifies the client.
3. **Execution Flow**: Calling an MCP tool triggers a `/command` prompt to the ACP session. The server buffers incoming `agent_message_chunk` updates and resolves the tool response when the ACP `stop` event is received.
4. **Permissions (HITL)**: By attaching HITL handlers to the ACP client, the server can catch `session/request_permission` requests. It will immediately fail the in-progress MCP tool call with instructions for the LLM to ask the user for approval. The LLM can then invoke the `acp_approve_permission` tool to resume the flow.

## Installation

```bash
bun add @thestudioxi/acp-mcp
# or npm install @thestudioxi/acp-mcp
```

## How to Use

Here is a basic example showing how to connect an ACP agent to MCP over stdio:

```typescript
import { AcpMcpServer } from "@thestudioxi/acp-mcp";
import { client, agent } from "@agentclientprotocol/sdk";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

async function main() {
  // 1. Setup your ACP Agent (see @agentclientprotocol/sdk for details)
  const myAgent = agent({ name: "my-agent" });

  // 2. Setup an ACP Client and connect it to the Agent
  const myClient = client({ name: "my-client" });
  const connection = myClient.connect(myAgent);

  // 3. Start a new ACP Session
  const session = await connection.agent.buildSession("/cwd").start();

  // 4. Initialize AcpMcpServer with the active session
  const acpServer = new AcpMcpServer({
    name: "my-acp-mcp-server",
    version: "1.0.0",
    session: session
  });

  // 5. (Optional) Attach HITL handlers so MCP can intercept permission requests
  acpServer.attachHitlHandlers(myClient);

  // 6. Connect the MCP Server to stdio transport
  const transport = new StdioServerTransport();
  await acpServer.server.connect(transport);
}

main();
```

### Running the Example

The repository includes a functional Gemini-powered ACP agent exposed via MCP.

To run the example with the MCP inspector:

1. Install dependencies:
   ```bash
   bun install
   ```
2. Set your Gemini API key:
   ```bash
   export GEMINI_API_KEY="your-api-key"
   ```
3. Run the inspector:
   ```bash
   bun run inspector:gemini
   ```
