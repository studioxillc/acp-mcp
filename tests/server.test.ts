import { expect, test, describe } from "bun:test";
import { AcpMcpServer } from "../src/server.js";
import { agent, client } from "@agentclientprotocol/sdk";

describe("AcpMcpServer", () => {
  test("should instantiate with an active session", async () => {
    // 1. Setup mock Agent
    const mockAgent = agent({ name: "mock-agent" });
    mockAgent.onRequest("session/new", async () => {
      return { sessionId: "test-session" };
    });

    // 2. Setup mock Client
    const mockClient = client({ name: "mock-client" });
    const connection = mockClient.connect(mockAgent);
    
    // 3. Start a new ACP Session
    const session = await connection.agent.buildSession("/test/cwd").start();

    // 4. Instantiate AcpMcpServer
    const adapter = new AcpMcpServer({
      name: "test-server",
      version: "1.0.0",
      session: session,
    });

    expect(adapter.server).toBeDefined();

    // Cleanup
    session.dispose();
    connection.close();
  });
});
