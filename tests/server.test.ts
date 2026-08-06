import { expect, test, describe } from "bun:test";
import { AcpMcpServer } from "../src/server.js";
import type { AcpTool } from "../src/types.js";


describe("AcpMcpServer", () => {
  test("should instantiate and register tools", () => {
    const mockTool: AcpTool = {
      name: "test-tool",
      description: "A test tool",
      parameters: {
        type: "object",
        properties: {
          input: { type: "string" },
        },
      },
      handler: async (args) => {
        return { success: true, input: args.input };
      },
    };

    const adapter = new AcpMcpServer({
      name: "test-server",
      version: "1.0.0",
      tools: [mockTool],
    });

    expect(adapter.server).toBeDefined();
    
    // Test duplicate registration
    expect(() => {
      adapter.registerTool(mockTool);
    }).toThrow("Tool with name 'test-tool' is already registered.");
  });
});
