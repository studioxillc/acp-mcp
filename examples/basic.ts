import { AcpMcpServer } from "../src/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const acpServer = new AcpMcpServer({
  name: "example-acp-server",
  version: "1.0.0",
  tools: [
    {
      name: "calculate_sum",
      description: "Add two numbers together",
      parameters: {
        type: "object",
        properties: {
          a: { type: "number" },
          b: { type: "number" },
        },
        required: ["a", "b"],
      },
      handler: async (args: any) => {
        return {
          sum: args.a + args.b,
        };
      },
    },
    {
      name: "get_greeting",
      description: "Get a friendly greeting",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
        },
        required: ["name"],
      },
      handler: async (args: any) => {
        return {
          message: `Hello, ${args.name}! Welcome to the Agent-Client Protocol MCP bridge.`,
        };
      },
    },
  ],
});

async function main() {
  const transport = new StdioServerTransport();
  await acpServer.server.connect(transport);
  
  // Stdio server transports use stderr for logging so it doesn't interfere with stdio JSON messages
  console.error("ACP-MCP Server running on stdio.");
  console.error("Tools registered:", acpServer.server.constructor.name);
}

main().catch((error) => {
  console.error("Fatal error running server:", error);
  process.exit(1);
});
