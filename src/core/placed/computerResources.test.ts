import { PROTOCOL_VERSION } from "@shared/ipc";
import type { FseventsdReading, ResourceMemory, ResourceObservation } from "@shared/resources";
import { RESOURCE_ORDER } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { ComputerResources } from "./computerResources";
import type { WorkDevices } from "./workDevices";

/**
 * The captain's ruling on the automatic file change service restart: while the
 * Computer cleanup runbook is off, Infinitary does not check fseventsd at all,
 * on this Mac or any computer that runs work. The reading is the 75 GB one the
 * restart card was built from.
 */
const daemon: FseventsdReading = {
  pid: 4487,
  started: Date.parse("2026-11-23T20:00:00Z"),
  footprintBytes: 75 * 1024 ** 3,
  compressedBytes: 63 * 1024 ** 3,
  cpuPercent: 51,
};

let sequence = 0;
function sampled(fseventsd?: FseventsdReading): ResourceObservation {
  return {
    epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
    sequence: ++sequence,
    status: "sampled",
    sampleMs: 250,
    cpu: { logicalCpus: 10, idleFraction: 0.4 },
    memory: { totalBytes: 25_769_803_776, freeBytes: 2 * 1024 ** 3 },
    ...(fseventsd ? { fseventsd } : {}),
  };
}

function resourcesFor(watched: boolean, changes: string[]) {
  const localAsks: unknown[] = [];
  const workAsks: unknown[][] = [];
  const resources = new ComputerResources({
    local: {
      read: async (_receipt, only) => {
        localAsks.push(only);
        return sampled(only?.fseventsd === false ? undefined : daemon);
      },
    },
    work: {
      ask: async (_id: string, channel: string, args: unknown[]) => {
        expect(channel).toBe(RESOURCE_ORDER);
        workAsks.push(args);
        // A computer built before the skip reads the service whatever it is asked.
        return sampled(args[1] === undefined || !changes.length ? daemon : undefined);
      },
      inReach: () => true,
      version: () => ({ contract: PROTOCOL_VERSION, changes }),
      onWorkDevice: () => () => {},
    } as unknown as WorkDevices,
    now: () => 1_000,
    fseventsd: () => watched,
  });
  return { resources, localAsks, workAsks };
}

function daemonOf(reading: Awaited<ReturnType<ComputerResources["refresh"]>>) {
  return reading.status === "fresh" ? reading.observation.fseventsd : "not fresh";
}

describe("the file change service reading follows Computer cleanup", () => {
  it("reads it on every computer while the watch is offered", async () => {
    const { resources, localAsks, workAsks } = resourcesFor(true, [
      "resource-read-without-fseventsd",
    ]);
    expect(daemonOf(await resources.refresh(null))).toEqual(daemon);
    expect(daemonOf(await resources.refresh("work-mac"))).toEqual(daemon);
    expect(localAsks).toEqual([undefined]);
    expect(workAsks).toEqual([[]]);
    resources.dispose();
  });

  it("asks no computer to read it while the watch is off", async () => {
    const { resources, localAsks, workAsks } = resourcesFor(false, [
      "resource-read-without-fseventsd",
    ]);
    expect(daemonOf(await resources.refresh(null))).toBeUndefined();
    expect(daemonOf(await resources.refresh("work-mac"))).toBeUndefined();
    expect(localAsks).toEqual([{ fseventsd: false }]);
    expect(workAsks).toEqual([[null, { fseventsd: false }]]);
    resources.dispose();
  });

  it("drops an older computer's reading while the watch is off", async () => {
    const { resources, workAsks } = resourcesFor(false, []);
    expect(daemonOf(await resources.refresh("older-mac"))).toBeUndefined();
    expect(workAsks).toEqual([[]]);
    resources.dispose();
  });
});

/**
 * GitHub issue 490: a panel never shows more swap in use than there is. The
 * figures are one Linux computer's, its total read as the smaller of the two.
 */
describe("a computer's swap figures", () => {
  const computer = { totalBytes: 50_279_706_624, freeBytes: 15_032_385_536 };

  async function received(swap: Partial<ResourceMemory>) {
    const reading = { ...sampled(), memory: { ...computer, ...swap } };
    const work = {
      ask: async () => reading,
      inReach: () => true,
      version: () => ({ contract: PROTOCOL_VERSION, changes: [] }),
      onWorkDevice: () => () => {},
    };
    const resources = new ComputerResources({
      local: { read: async () => reading as ResourceObservation },
      work: work as unknown as WorkDevices,
      now: () => 1_000,
    });
    const answers = [await resources.refresh(null), await resources.refresh("work-linux")];
    resources.dispose();
    return answers.map((answer) =>
      answer.status === "fresh" ? answer.observation.memory : answer.reason,
    );
  }

  it("drops a total under the swap in use, and keeps the rest of the reading", async () => {
    const kept = { ...computer, swapUsedBytes: 5_779_742_720 };
    expect(await received({ ...kept, swapTotalBytes: 3_093_450_752 })).toStrictEqual([kept, kept]);
  });

  it("keeps a pair that fits, full swap included, and an older computer's use alone", async () => {
    for (const swap of [
      { swapUsedBytes: 3_093_450_752, swapTotalBytes: 5_779_742_720 },
      { swapUsedBytes: 5_779_742_720, swapTotalBytes: 5_779_742_720 },
      { swapUsedBytes: 5_779_742_720 },
    ]) {
      const kept = { ...computer, ...swap };
      expect(await received(swap)).toStrictEqual([kept, kept]);
    }
  });
});
