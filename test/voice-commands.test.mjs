import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  maybeExecuteVoiceCommand,
  parseVoiceCommand,
} from "../src/lib/voice-commands.js";

describe("voice commands", () => {
  const config = {
    commands: {
      playerctlBin: "playerctl",
    },
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("parses known media commands with punctuation cleanup", () => {
    expect(parseVoiceCommand("command, pause.")).toMatchObject({
      id: "media-toggle",
      phrase: "pause",
      recognized: true,
    });

    expect(parseVoiceCommand("command: stop")).toMatchObject({
      id: "media-stop",
      phrase: "stop",
      recognized: true,
    });

    expect(parseVoiceCommand("command next")).toMatchObject({
      id: "media-next",
      phrase: "next",
      recognized: true,
    });
  });

  it("marks unknown command phrases without throwing", async () => {
    expect(parseVoiceCommand("command do something")).toMatchObject({
      id: "",
      phrase: "do something",
      recognized: false,
    });

    await expect(
      maybeExecuteVoiceCommand({
        text: "command do something",
        config,
      })
    ).resolves.toMatchObject({
      handled: false,
      recognized: false,
    });
  });

  it("executes mapped media commands", async () => {
    const runCommand = vi.fn().mockResolvedValue(undefined);

    await expect(
      maybeExecuteVoiceCommand({
        text: "command play",
        config,
        runCommand,
      })
    ).resolves.toMatchObject({
      id: "media-toggle",
      handled: true,
    });

    await expect(
      maybeExecuteVoiceCommand({
        text: "command next",
        config,
        runCommand,
      })
    ).resolves.toMatchObject({
      id: "media-next",
      handled: true,
    });

    expect(runCommand).toHaveBeenNthCalledWith(1, "playerctl", ["play-pause"]);
    expect(runCommand).toHaveBeenNthCalledWith(2, "playerctl", ["next"]);
  });
});
