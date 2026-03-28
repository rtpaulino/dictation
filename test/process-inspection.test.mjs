import { describe, expect, it } from "vitest";

import { buildProcessContextFromMatches } from "../src/lib/process-inspection.js";

describe("process inspection", () => {
  it("builds a shell-to-foreground chain when there is a single shell", () => {
    const result = buildProcessContextFromMatches([
      {
        pid: 10,
        ppid: 1,
        name: "zsh",
        argv: ["/usr/bin/zsh"],
        environ: {},
      },
      {
        pid: 11,
        ppid: 10,
        name: "codex",
        argv: ["codex"],
        environ: {},
      },
    ]);

    expect(result).toMatchObject({
      processInference: "terminator-uuid",
      shellProcess: {
        pid: 10,
        name: "zsh",
        isIdle: false,
      },
      foregroundProcess: {
        pid: 11,
        name: "codex",
      },
    });
  });

  it("reports ambiguity when multiple shells share the same match set", () => {
    const result = buildProcessContextFromMatches([
      {
        pid: 20,
        ppid: 1,
        name: "zsh",
        argv: ["/usr/bin/zsh"],
        environ: {},
      },
      {
        pid: 21,
        ppid: 1,
        name: "bash",
        argv: ["/usr/bin/bash"],
        environ: {},
      },
    ]);

    expect(result).toMatchObject({
      processInference: "uuid-ambiguous-shells",
      shellCount: 2,
    });
    expect(result.foregroundProcess).toBeUndefined();
  });
});
