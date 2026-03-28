const { readProcessTable } = require("./process-inspection");
const { getBaseWindowContext } = require("./window-context-detectors");
const { enrichWindowContext } = require("./window-context-enrichers");

async function getFocusedWindowContext(config) {
  if (!config.windowContext.enabled) {
    return null;
  }

  const baseContext = await getBaseWindowContext(config);
  if (!baseContext) {
    return null;
  }

  const runtime = {
    processTable: baseContext.appKey ? await readProcessTable().catch(() => null) : null,
  };

  return enrichWindowContext(baseContext, config, runtime);
}

module.exports = {
  getFocusedWindowContext,
};
