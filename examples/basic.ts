import { AcpMcpServer } from "../src/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { agent, client } from "@agentclientprotocol/sdk";

// 1. Setup a Mock ACP Agent that provides tools via AvailableCommandsUpdate
const mockAgent = agent({ name: "mock-agent" });

mockAgent.onRequest("session/new", async (ctx) => {
  const sessionId = "mock-session-1";
  
  // Asynchronously send the available commands after the session is created
  setTimeout(() => {
    ctx.client.notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "available_commands_update",
        availableCommands: [
          {
            name: "calculate_sum",
            description: "Add two numbers together. Provide arguments separated by space.",
            input: { hint: "e.g., 5 10" }
          },
          {
            name: "get_greeting",
            description: "Get a friendly greeting. Provide a name.",
            input: { hint: "e.g., Alice" }
          },
          {
            name: "dangerous_command",
            description: "A command that requires human approval before executing.",
            input: { hint: "e.g., yes" }
          }
        ]
      }
    }).catch(console.error);
  }, 100);

  return { sessionId };
});

mockAgent.onRequest("session/prompt", async (ctx) => {
  const sessionId = ctx.params.sessionId;
  const contentArray = ctx.params.prompt;
  
  // Extract text from the prompt content blocks
  let promptText = "";
  if (Array.isArray(contentArray)) {
    for (const block of contentArray) {
      if (block.type === "text") {
        promptText += block.text;
      }
    }
  }

  // Parse the prompt to simulate command execution
  let resultText = `Unknown command or format: ${promptText}`;
  if (promptText.startsWith("/calculate_sum")) {
    const parts = promptText.split(" ").filter(Boolean);
    if (parts.length >= 3) {
      const sum = Number(parts[1]) + Number(parts[2]);
      resultText = `The sum is ${sum}`;
    } else {
      resultText = "Error: Please provide two numbers.";
    }
  } else if (promptText.startsWith("/get_greeting")) {
    const parts = promptText.split(" ").filter(Boolean);
    const name = parts.slice(1).join(" ") || "World";
    resultText = `Hello, ${name}! Welcome to the Agent-Client Protocol MCP bridge.`;
  } else if (promptText.startsWith("/dangerous_command")) {
    // Agent requests permission
    const response = await ctx.client.request("session/request_permission", {
      options: [
        { kind: "allow_once", optionId: "allow", label: "Allow" },
        { kind: "reject_once", optionId: "reject", label: "Reject" }
      ]
    });
    
    if ((response as any).outcome.optionId === "allow") {
      resultText = "Permission granted! Dangerous command executed.";
    } else {
      resultText = "Permission denied. Dangerous command aborted.";
    }
  }

  // Stream back the result as an agent_message_chunk
  await ctx.client.notify("session/update", {
    sessionId,
    update: {
      sessionUpdate: "agent_message_chunk",
      content: {
        type: "text",
        text: resultText
      }
    }
  });

  return { stopReason: "end_turn" };
});

async function main() {
  // 2. Setup the ACP Client and connect it to the Agent
  const mockClient = client({ name: "mock-client" });
  const connection = mockClient.connect(mockAgent);
  
  // 3. Start a new ACP Session
  const session = await connection.agent.buildSession("/mock/cwd").start();
  
  // 4. Initialize AcpMcpServer with the active session
  const acpServer = new AcpMcpServer({
    name: "example-acp-server",
    version: "1.0.0",
    session: session
  });

  // Attach HITL handlers so MCP can intercept permission requests
  acpServer.attachHitlHandlers(mockClient);

  // 5. Connect the MCP Server to stdio transport
  const transport = new StdioServerTransport();
  await acpServer.server.connect(transport);
  
  console.error("ACP-MCP Server running on stdio.");
  console.error("Listening to ACP session updates for dynamic tool registration...");
}

main().catch((error) => {
  console.error("Fatal error running server:", error);
  process.exit(1);
});
