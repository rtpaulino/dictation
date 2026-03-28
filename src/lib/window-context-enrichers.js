const { buildProcessContextFromMatches, readProcessTable } = require("./process-inspection");
const { execCommand } = require("./subprocess");

function parseQuotedStrings(value) {
  return [...value.matchAll(/'([^']*)'/g)].map((match) => match[1]);
}

async function listSessionBusNames(config) {
  const output = await execCommand(config.windowContext.gdbusBin, [
    "call",
    "--session",
    "--dest",
    "org.freedesktop.DBus",
    "--object-path",
    "/org/freedesktop/DBus",
    "--method",
    "org.freedesktop.DBus.ListNames",
  ]);

  return parseQuotedStrings(output);
}

async function getFocusedTerminatorUuid(config, busName) {
  const output = await execCommand(config.windowContext.gdbusBin, [
    "call",
    "--session",
    "--dest",
    busName,
    "--object-path",
    "/net/tenshu/Terminator2",
    "--method",
    `${busName}.get_focused_terminal`,
  ]).catch(() => "");

  const [uuid] = parseQuotedStrings(output);
  return uuid || "";
}

async function enrichTerminatorWindowContext(_baseContext, config, runtime) {
  const processTable = runtime.processTable || (await readProcessTable());
  const busNames = (await listSessionBusNames(config)).filter((name) =>
    name.startsWith("net.tenshu.Terminator2")
  );

  for (const busName of busNames) {
    const focusedTerminalUuid = await getFocusedTerminatorUuid(config, busName);
    if (!focusedTerminalUuid) {
      continue;
    }

    const matchingProcesses = [...processTable.values()].filter((processInfo) => {
      return (
        processInfo.environ.TERMINATOR_UUID === focusedTerminalUuid &&
        (!processInfo.environ.TERMINATOR_DBUS_NAME ||
          processInfo.environ.TERMINATOR_DBUS_NAME === busName)
      );
    });

    return {
      appIntegration: "terminator",
      terminalUuid: focusedTerminalUuid,
      terminatorBusName: busName,
      ...buildProcessContextFromMatches(matchingProcesses),
    };
  }

  return {
    appIntegration: "terminator",
    processInference: "terminator-unavailable",
  };
}

const APP_ENRICHERS = {
  terminator: enrichTerminatorWindowContext,
};

async function enrichWindowContext(baseContext, config, runtime = {}) {
  const enricher = APP_ENRICHERS[baseContext.appKey];
  if (!enricher) {
    return baseContext;
  }

  try {
    const enrichment = await enricher(baseContext, config, runtime);
    return {
      ...baseContext,
      ...(enrichment || {}),
    };
  } catch (error) {
    return {
      ...baseContext,
      appIntegration: baseContext.appKey,
      processInference: `${baseContext.appKey}-error`,
      integrationError: error.message,
    };
  }
}

module.exports = {
  enrichWindowContext,
};
