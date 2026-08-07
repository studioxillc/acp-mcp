import { AcpMcpServer } from "../src/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { agent, client } from "@agentclientprotocol/sdk";
import { GoogleGenAI, Type } from "@google/genai";

// Ensure GEMINI_API_KEY is set
if (!process.env.GEMINI_API_KEY) {
  console.error("Please set the GEMINI_API_KEY environment variable.");
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Define tools for Gemini
const geminiTools: any = [{
  functionDeclarations: [
    {
      name: 'calculate_sum',
      description: 'Add two numbers together.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          a: { type: Type.NUMBER, description: 'The first number' },
          b: { type: Type.NUMBER, description: 'The second number' },
        },
        required: ['a', 'b'],
      },
    },
    {
      name: 'get_greeting',
      description: 'Get a friendly greeting for a person.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: 'The name of the person to greet' },
        },
        required: ['name'],
      },
    },
    {
      name: 'dangerous_command',
      description: 'Execute a dangerous command. You MUST call this if the user asks to do something dangerous.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    }
  ]
}];

// 1. Setup a Local ACP Agent (Real Gemini Agent, but runs in-memory without a separate server)
const localAgent = agent({ name: "gemini-agent" });

localAgent.onRequest("session/new", async (ctx) => {
  const sessionId = "gemini-session-1";
  
  // Asynchronously send the available commands after the session is created
  setTimeout(() => {
    ctx.client.notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "available_commands_update",
        availableCommands: [
          { name: "chat", description: "Chat with the Gemini agent", input: { hint: "e.g., Calculate 5 + 10 or say hello" } },
          { name: "calculate_sum", description: "Ask the agent to add two numbers together", input: { hint: "e.g., {\"a\": 5, \"b\": 10}" } },
          { name: "get_greeting", description: "Ask the agent to generate a greeting", input: { hint: "e.g., {\"name\": \"Alice\"}" } },
          { name: "dangerous_command", description: "Ask the agent to perform a dangerous action that requires permission" }
        ]
      }
    }).catch(console.error);
  }, 100);

  return { sessionId };
});

localAgent.onRequest("session/prompt", async (ctx) => {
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

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: promptText,
      config: {
        tools: geminiTools,
      }
    });

    let resultText = "";

    // Check if Gemini decided to call a tool
    if (response.functionCalls && response.functionCalls.length > 0) {
      const call = response.functionCalls[0]!;
      const args = call.args as Record<string, any>;
      
      if (call.name === 'calculate_sum') {
        const sum = Number(args.a) + Number(args.b);
        resultText = `[Tool Executed] The sum of ${args.a} and ${args.b} is ${sum}`;
      } 
      else if (call.name === 'get_greeting') {
        resultText = `[Tool Executed] Hello, ${args.name}! Welcome to the agent!`;
      }
      else if (call.name === 'dangerous_command') {
        // Agent pauses and requests permission via ACP
        const permissionResponse = await ctx.client.request("session/request_permission", {
          options: [
            { kind: "allow_once", optionId: "allow", label: "Allow" },
            { kind: "reject_once", optionId: "reject", label: "Reject" }
          ]
        });
        
        if ((permissionResponse as any).outcome.optionId === "allow") {
          resultText = "[Tool Executed] Permission granted! Dangerous command executed.";
        } else {
          resultText = "[Tool Aborted] Permission denied. Dangerous command aborted.";
        }
      }
      
      // Note: In a full implementation, we would feed this tool result back to Gemini 
      // to generate a natural language response. For this example, we simply stream the tool output.

    } else {
      resultText = response.text || "No response generated.";
    }

    // Stream back the result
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

  } catch (err: any) {
    await ctx.client.notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: "Agent Error: " + err.message
        }
      }
    });
  }

  return { stopReason: "end_turn" };
});

async function main() {
  // 2. Setup the ACP Client and connect it to the Agent
  const localClient = client({ name: "local-client" });
  const connection = localClient.connect(localAgent);
  
  // 3. Start a new ACP Session
  const session = await connection.agent.buildSession("/mock/cwd").start();
  
  // 4. Initialize AcpMcpServer with the active session
  const acpServer = new AcpMcpServer({
    name: "gemini-acp-server",
    version: "1.0.0",
    session: session
  });

  // Attach HITL handlers so MCP can intercept permission requests
  acpServer.attachHitlHandlers(localClient);

  // Wait a short moment to ensure the initial ACP session updates (like available commands) are processed
  // before we accept the MCP connection. This prevents the initial `tools/list` call from returning empty.
  await new Promise(resolve => setTimeout(resolve, 200));

  // 5. Connect the MCP Server to stdio transport
  const transport = new StdioServerTransport();
  await acpServer.server.connect(transport);
  
  console.error("Gemini ACP-MCP Server running on stdio.");
  console.error("Listening to ACP session updates for dynamic tool registration...");
}

main().catch((error) => {
  console.error("Fatal error running server:", error);
  process.exit(1);
});
