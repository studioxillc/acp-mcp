import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import type { AcpMcpServerOptions } from "./types.js";
import type { ActiveSession, AvailableCommand } from "@agentclientprotocol/sdk";

export class AcpMcpServer {
  public readonly server: Server;
  private session: ActiveSession;
  private commands: Map<string, AvailableCommand>;
  
  // To handle tool calls and wait for response
  private currentToolCallResolve: ((result: string) => void) | null = null;
  private currentToolCallReject: ((error: Error) => void) | null = null;
  private currentResponseBuffer: string = "";

  constructor(options: AcpMcpServerOptions) {
    this.server = new Server(
      {
        name: options.name,
        version: options.version,
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.session = options.session;
    this.commands = new Map();

    this.setupHandlers();
    
    // Start listening for ACP session updates asynchronously
    this.listenForUpdates().catch((err) => {
      console.error("Error in ACP session update loop:", err);
    });
  }

  private async listenForUpdates() {
    while (true) {
      try {
        const message = await this.session.nextUpdate();

        if (message.kind === "stop") {
          // End of prompt turn
          if (this.currentToolCallResolve) {
            this.currentToolCallResolve(this.currentResponseBuffer);
            this.currentToolCallResolve = null;
            this.currentToolCallReject = null;
            this.currentResponseBuffer = "";
          }
          continue;
        }

        if (message.kind === "session_update") {
          const update = message.update;
          
          if (update.sessionUpdate === "available_commands_update") {
            this.commands.clear();
            for (const command of update.availableCommands) {
              this.commands.set(command.name, command);
            }
          }
          else if (update.sessionUpdate === "agent_message_chunk") {
            if (update.content.type === "text") {
              this.currentResponseBuffer += update.content.text;
            }
          }
        }
      } catch (error) {
        if (this.currentToolCallReject) {
          this.currentToolCallReject(error instanceof Error ? error : new Error(String(error)));
          this.currentToolCallResolve = null;
          this.currentToolCallReject = null;
          this.currentResponseBuffer = "";
        }
        // If the session was closed or disposed, break the loop
        break;
      }
    }
  }

  private setupHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools = Array.from(this.commands.values()).map((command) => {
        const inputSchema: Record<string, unknown> = {
          type: "object",
          properties: {},
        };

        if (command.input) {
          inputSchema.properties = {
            command_input: {
              type: "string",
              description: command.input.hint || "Command input",
            },
          };
          inputSchema.required = ["command_input"];
        }

        return {
          name: command.name,
          description: command.description,
          inputSchema,
        };
      });

      tools.push({
        name: "mcp/message",
        description: "Send a generic text prompt to the ACP agent.",
        inputSchema: {
          type: "object",
          properties: {
            prompt: {
              type: "string",
              description: "The text prompt or message to send to the agent.",
            },
          },
          required: ["prompt"],
        },
      });

      return {
        tools,
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name;
      let promptText = "";

      if (toolName === "mcp/message") {
        const args = (request.params.arguments || {}) as Record<string, unknown>;
        promptText = (args.prompt as string) || "";
      } else {
        const command = this.commands.get(toolName);
        if (!command) {
          throw new McpError(
            ErrorCode.MethodNotFound,
            `Unknown tool: ${toolName}`
          );
        }

        const args = (request.params.arguments || {}) as Record<string, unknown>;
        promptText = `/${command.name}`;
        if (args.command_input) {
          promptText += ` ${args.command_input}`;
        }
      }

      if (this.currentToolCallResolve) {
        throw new McpError(
          ErrorCode.InternalError,
          `Another tool call is currently in progress on the ACP session.`
        );
      }

      try {
        this.currentResponseBuffer = "";

        // Create a promise to wait for the stop message
        const responsePromise = new Promise<string>((resolve, reject) => {
          this.currentToolCallResolve = resolve;
          this.currentToolCallReject = reject;
        });

        // Send the prompt to the ACP agent
        await this.session.prompt(promptText);

        // Wait for the background loop to receive the 'stop' message
        const finalResult = await responsePromise;

        return {
          content: [
            {
              type: "text",
              text: finalResult || "Command executed successfully.",
            },
          ],
        };
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        
        this.currentToolCallResolve = null;
        this.currentToolCallReject = null;
        
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Error executing tool '${toolName}': ${errorMessage}`,
            },
          ],
        };
      }
    });
  }
}
