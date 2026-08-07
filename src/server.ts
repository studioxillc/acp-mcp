import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import type { AcpMcpServerOptions } from "./types.js";
import type { ActiveSession, AvailableCommand, ClientApp } from "@agentclientprotocol/sdk";

export class AcpMcpServer {
  public readonly server: Server;
  private session: ActiveSession;
  private commands: Map<string, AvailableCommand>;
  
  // To handle tool calls and wait for response
  private currentToolCallResolve: ((result: string) => void) | null = null;
  private currentToolCallReject: ((error: Error) => void) | null = null;
  private currentResponseBuffer: string = "";

  private pendingPermissions = new Map<string, { resolve: (outcome: unknown) => void, options: Record<string, unknown>[] }>();
  private permissionCounter = 0;

  public attachHitlHandlers(client: ClientApp) {
    client.onRequest("session/request_permission", async (ctx: unknown) => {
      const context = ctx as { params: { options: Record<string, unknown>[] } };
      this.permissionCounter++;
      const id = this.permissionCounter.toString();
      
      return new Promise((resolve) => {
        this.pendingPermissions.set(id, {
          resolve: resolve as (outcome: unknown) => void,
          options: context.params.options
        });

        // Interrupt the current MCP tool call with an error instructing the LLM
        if (this.currentToolCallReject) {
          const errorMessage = `ACTION BLOCKED: This requires human permission.\nAsk the user for approval.\nIf approved, call 'acp_approve_permission' tool with id: "${id}".\nIf rejected, call 'acp_reject_permission' tool with id: "${id}".\nPermission Details: ${JSON.stringify(context.params, null, 2)}`;
          this.currentToolCallReject(new Error(errorMessage));
          this.currentToolCallResolve = null;
          this.currentToolCallReject = null;
        }
      });
    });
  }

  constructor(options: AcpMcpServerOptions) {
    this.server = new Server(
      {
        name: options.name,
        version: options.version,
      },
      {
        capabilities: {
          tools: {
            listChanged: true
          },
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
            this.server.sendToolListChanged().catch(console.error);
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

      tools.push({
        name: "acp_approve_permission",
        description: "Approve a pending ACP permission request.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "The ID of the pending permission." },
            optionId: { type: "string", description: "(Optional) The specific optionId to choose. If omitted, the first 'allow' option is chosen." }
          },
          required: ["id"],
        },
      });

      tools.push({
        name: "acp_reject_permission",
        description: "Reject a pending ACP permission request.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "The ID of the pending permission." }
          },
          required: ["id"],
        },
      });

      return {
        tools,
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name;
      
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

        if (toolName === "acp_approve_permission" || toolName === "acp_reject_permission") {
          const args = (request.params.arguments || {}) as Record<string, unknown>;
          const id = args.id as string;
          const pending = this.pendingPermissions.get(id);
          
          if (!pending) {
            this.currentToolCallResolve = null;
            this.currentToolCallReject = null;
            throw new Error(`No pending permission with ID: ${id}`);
          }
          
          if (toolName === "acp_approve_permission") {
            let optionId = args.optionId as string | undefined;
            if (!optionId) {
              const allowOpt = pending.options.find(o => (o.kind as string | undefined)?.startsWith('allow'));
              optionId = (allowOpt ? allowOpt.optionId : pending.options[0]?.optionId) as string | undefined;
            }
            pending.resolve({ outcome: { optionId } });
          } else {
            const rejectOpt = pending.options.find(o => (o.kind as string | undefined)?.startsWith('reject'));
            const optionId = (rejectOpt ? rejectOpt.optionId : pending.options[0]?.optionId) as string | undefined;
            pending.resolve({ outcome: { optionId } });
          }
          this.pendingPermissions.delete(id);

        } else {
          let promptText = "";
          if (toolName === "mcp/message") {
            const args = (request.params.arguments || {}) as Record<string, unknown>;
            promptText = (args.prompt as string) || "";
          } else {
            const command = this.commands.get(toolName);
            if (!command) {
              this.currentToolCallResolve = null;
              this.currentToolCallReject = null;
              throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`);
            }
            const args = (request.params.arguments || {}) as Record<string, unknown>;
            promptText = `/${command.name}`;
            if (args.command_input) {
              promptText += ` ${args.command_input}`;
            }
          }

          // Send the prompt to the ACP agent
          await this.session.prompt(promptText);
        }

        // Wait for the background loop to receive the 'stop' message, with a 30s timeout
        const timeoutPromise = new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error("Timeout waiting for agent response")), 30000)
        );
        const finalResult = await Promise.race([responsePromise, timeoutPromise]);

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
