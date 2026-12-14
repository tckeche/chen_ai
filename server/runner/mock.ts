import type { Environment, Runner, Sandbox } from "./types.js";

// Demo runner. Nothing is executed: commands are echoed back and the reward comes from the
// scripted agent's own verdict (see agents/mock.ts). It exists so the site can be shown before
// Docker or an E2B key is available. It is refused for real models.

export class SimulatedSandbox implements Sandbox {
  /** The scripted agent sets this to say how its pretend attempt went. */
  outcome: { reward: number; failed: string[] } = { reward: 0, failed: ["test_output_exists"] };
  async exec(command: string) {
    return { exitCode: 0, output: `(simulated) $ ${command.split("\n")[0].slice(0, 120)}`, timedOut: false };
  }
  async upload() {}
  async readFile() {
    return null;
  }
  async exportTar() {
    return null;
  }
  async importTar() {}
  async destroy() {}
}

export const mockRunner: Runner = {
  kind: "mock",
  async selfTest() {
    return "The demo runner needs nothing. It simulates attempts and runs no containers.";
  },
  async build(_pkg, _id, log): Promise<Environment> {
    log("Demo runner: no image is built and nothing is executed.");
    return { createSandbox: async () => new SimulatedSandbox(), dispose: async () => undefined };
  },
};
