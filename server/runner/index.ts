import type { RunnerKind } from "../../shared/types.js";
import { dockerRunner } from "./docker.js";
import { e2bRunner } from "./e2b.js";
import { mockRunner } from "./mock.js";
import type { Runner } from "./types.js";

export function getRunner(kind: RunnerKind): Runner {
  return { docker: dockerRunner, e2b: e2bRunner, mock: mockRunner }[kind] ?? dockerRunner;
}
