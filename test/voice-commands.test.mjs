import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  maybeExecuteCommandMode,
  maybeExecuteVoiceCommand,
  parseCommandPhraseDirect,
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
      id: "media-stop",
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
      id: "media-start",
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

    expect(runCommand).toHaveBeenNthCalledWith(1, "playerctl", ["play"]);
    expect(runCommand).toHaveBeenNthCalledWith(2, "playerctl", ["next"]);
  });
});

describe("command mode (direct phrase matching)", () => {
  const config = {
    commands: {
      playerctlBin: "playerctl",
    },
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("parses known command phrases without a prefix", () => {
    expect(parseCommandPhraseDirect("play")).toMatchObject({
      id: "media-start",
      phrase: "play",
      recognized: true,
    });

    expect(parseCommandPhraseDirect("pause")).toMatchObject({
      id: "media-stop",
      phrase: "pause",
      recognized: true,
    });

    expect(parseCommandPhraseDirect("next")).toMatchObject({
      id: "media-next",
      phrase: "next",
      recognized: true,
    });

    expect(parseCommandPhraseDirect("stop")).toMatchObject({
      id: "media-stop",
      phrase: "stop",
      recognized: true,
    });
  });

  it("marks unrecognized phrases without throwing", () => {
    expect(parseCommandPhraseDirect("do something weird")).toMatchObject({
      id: "",
      phrase: "do something weird",
      recognized: false,
    });
  });

  it("ignores punctuation when matching", () => {
    expect(parseCommandPhraseDirect("play!")).toMatchObject({
      id: "media-start",
      recognized: true,
    });

    expect(parseCommandPhraseDirect("Next.")).toMatchObject({
      id: "media-next",
      recognized: true,
    });
  });

  it("executes matched commands via maybeExecuteCommandMode", async () => {
    const runCommand = vi.fn().mockResolvedValue(undefined);

    await expect(
      maybeExecuteCommandMode({ text: "play", config, runCommand })
    ).resolves.toMatchObject({ id: "media-start", handled: true });

    await expect(
      maybeExecuteCommandMode({ text: "next", config, runCommand })
    ).resolves.toMatchObject({ id: "media-next", handled: true });

    expect(runCommand).toHaveBeenNthCalledWith(1, "playerctl", ["play"]);
    expect(runCommand).toHaveBeenNthCalledWith(2, "playerctl", ["next"]);
  });

  it("returns handled: false for unrecognized phrases", async () => {
    const runCommand = vi.fn();

    await expect(
      maybeExecuteCommandMode({ text: "do something", config, runCommand })
    ).resolves.toMatchObject({ handled: false, recognized: false });

    expect(runCommand).not.toHaveBeenCalled();
  });
});
