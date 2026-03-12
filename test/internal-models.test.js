import test from "node:test";
import assert from "node:assert/strict";

import { buildWorkflowInputModel } from "../src/lib/internal-models.js";
import { runVerifiedWorkflow } from "../src/lib/workflow-orchestrator.js";

test("buildWorkflowInputModel normalizes internal workflow fields", () => {
  const model = buildWorkflowInputModel({
    targetPackage: "com.demo.target",
    hookEntries: [
      {
        className: "com.demo.Target",
        methodName: "run",
        parameterSign: ["I", "Ljava/lang/String;"]
      }
    ],
    fridaScript: {
      scriptName: "probe.js"
    },
    launchTargetApp: true,
    trigger: {
      action: "demo.ACTION",
      extras: {
        userId: 42
      }
    },
    collectLogs: true,
    outputDir: ".tmp/internal-models"
  });

  assert.equal(model.hookEntries.length, 1);
  assert.equal(model.hookEntries[0].parameterSign, "I,Ljava/lang/String;");
  assert.equal(model.enabledScriptName, null);
  assert.equal(model.fridaScripts[0].scriptName, "probe.js");
  assert.equal(model.fridaScripts[0].scriptContent, null);
  assert.deepEqual(model.scopeTargets, ["com.demo.target", "android"]);
  assert.equal(model.launchPlan.shouldLaunchTarget, true);
  assert.equal(model.launchPlan.shouldTriggerIntent, true);
  assert.equal(model.launchPlan.forceStopPackages[0], "com.junge.algorithmAidePro");
  assert.equal(model.launchPlan.forceStopPackages[1], "com.demo.target");
  assert.equal(model.logCollectionPlan.enabled, true);
  assert.equal(model.logCollectionPlan.sources, null);
  assert.ok(model.logCollectionPlan.outputDir.endsWith("/.tmp/internal-models"));
});

test("runVerifiedWorkflow dryRun exposes explicit workflow model", () => {
  const out = runVerifiedWorkflow({
    targetPackage: "com.demo.target",
    hookSpec: {
      hookEntries: [
        {
          className: "com.demo.Target",
          methodName: "run",
          parameterSign: ""
        }
      ]
    },
    fridaScript: {
      scriptName: "probe.js",
      scriptContent: "__aaLogHit('com.demo.Target', 'run', 'ok');"
    },
    trigger: {
      action: "demo.ACTION"
    },
    launchTargetApp: true,
    collectLogs: true,
    outputDir: ".tmp/internal-models-workflow",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.workflowModel.hookEntries.length, 1);
  assert.equal(out.artifacts.workflowModel.fridaScripts[0].scriptName, "probe.js");
  assert.equal(out.artifacts.workflowModel.scopeTargets[0], "com.demo.target");
  assert.equal(out.artifacts.workflowModel.launchPlan.shouldLaunchTarget, true);
  assert.equal(out.artifacts.workflowModel.launchPlan.shouldTriggerIntent, true);
  assert.equal(out.artifacts.workflowModel.logCollectionPlan.enabled, true);
  assert.ok(out.artifacts.workflowModel.logCollectionPlan.outputDir.endsWith("/.tmp/internal-models-workflow"));
});
