import { describe, expect, it } from "vitest";
import type { DiskResources } from "./diskResources";
import { macBookResourcesView } from "./macBookResourceReading";
import {
  type ComputerResourcesView,
  type ProcessResources,
  panelComputerResources,
  taskResourceWords,
  validMemoryUsedBytes,
} from "./resources";

describe("panelComputerResources", () => {
  it("gives a panel installed memory, the figure and pressure, and no raw counts", () => {
    const projected = panelComputerResources(macBookResourcesView);
    const fresh = projected.computers[0]?.reading;
    expect(fresh).toEqual({
      status: "fresh",
      ageMs: 40,
      memoryUsedBytes: 16_436_215_808,
      observation: {
        status: "sampled",
        epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
        sequence: 1,
        sampleMs: 250,
        cpu: { logicalCpus: 10, idleFraction: 0.4 },
        memory: { totalBytes: 25_769_803_776, memoryPressure: "normal" },
      },
    });
    expect(projected.computers[1]?.reading).toEqual({ status: "unknown", reason: "stale" });
  });

  it("omits the figure when the reading has none, rather than reporting zero", () => {
    const first = macBookResourcesView.computers[0];
    if (first?.reading.status !== "fresh") throw new Error("fixture");
    const { memoryUsedBytes: _dropped, ...reading } = first.reading;
    const projected = panelComputerResources({
      computers: [{ ...first, reading }],
    });
    const fresh = projected.computers[0]?.reading;
    expect(fresh?.status).toBe("fresh");
    expect(fresh && "memoryUsedBytes" in fresh).toBe(false);
  });
});

/**
 * GitHub issue 490: a panel shows each computer's swap, disks and per-task use.
 * The figures are one reading of a 24-processor Linux computer with two work disks;
 * what fills the second disk is worded as `diskGrowthSchema` carries it.
 */
describe("a panel's swap, disks and tasks", () => {
  const disk: DiskResources = {
    incomplete: false,
    volumes: [
      {
        id: 1,
        location: { kind: "app-data" },
        volumeIdentity: "9c1185a5c5e9fc54612808977ee8f548b2258d31a5b2f7c1e6d0a4938b7c2f10",
        freeBytes: 532_282_843_136,
        totalBytes: 771_255_406_592,
        state: "normal",
        diagnosing: false,
        growth: [],
      },
      {
        id: 2,
        location: { kind: "task-root", taskId: "479823ee", root: "temp" },
        freeBytes: 14_485_634_048,
        totalBytes: 25_139_851_264,
        state: "low",
        qualifying: { state: "low", freeBytes: 14_485_634_048 },
        diagnosing: false,
        growth: [
          {
            kind: "task-file",
            taskId: "479823ee",
            root: "temp",
            program: "ffmpeg",
            sizeBytes: 2_147_483_648,
            path: "renders/harbour.mov",
            growthBytesPerMinute: 73_400_320,
            readsItToo: false,
          },
          { kind: "other-program", program: "postgres", growthBytesPerMinute: 1_048_576 },
        ],
      },
    ],
  };
  const processes: ProcessResources = {
    status: "sampled",
    processCount: 681,
    tasks: [
      { taskId: "479823ee", processCount: 7, residentBytes: 1_180_938_240, cpuCores: 1.5 },
      { taskId: "0b6d1f42", processCount: 1, residentBytes: 116_523_008 },
    ],
    other: { processCount: 673, residentBytes: 21_474_836_480, cpuCores: 0.9 },
  };
  const observed = (added: {
    swap?: { swapUsedBytes?: number; swapTotalBytes?: number };
    disk?: DiskResources;
    processes?: ProcessResources;
  }) => {
    const [home] = macBookResourcesView.computers;
    if (home?.reading.status !== "fresh") throw new Error("The shared reading is not fresh");
    const { swap, ...rest } = added;
    const observation = {
      ...home.reading.observation,
      ...rest,
      memory: {
        totalBytes: 50_279_706_624,
        freeBytes: 15_032_385_536,
        availableBytes: 25_769_803_776,
        ...swap,
      },
    };
    const view: ComputerResourcesView = {
      computers: [{ ...home, reading: { ...home.reading, observation } }],
    };
    const reading = panelComputerResources(view).computers[0]?.reading;
    if (reading?.status !== "fresh") throw new Error("The panel's reading is not fresh");
    return reading.observation;
  };

  it("carries exactly the approved fields, and no path, program, growth, identity, raw count or other use", () => {
    const panel = observed({
      swap: { swapUsedBytes: 3_093_450_752, swapTotalBytes: 5_779_742_720 },
      disk,
      processes,
    });
    expect(panel).toStrictEqual({
      status: "sampled",
      epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
      sequence: 1,
      sampleMs: 250,
      cpu: { logicalCpus: 10, idleFraction: 0.4 },
      memory: {
        totalBytes: 50_279_706_624,
        swapUsedBytes: 3_093_450_752,
        swapTotalBytes: 5_779_742_720,
      },
      disk: {
        incomplete: false,
        volumes: [
          { id: 1, freeBytes: 532_282_843_136, totalBytes: 771_255_406_592, state: "normal" },
          { id: 2, freeBytes: 14_485_634_048, totalBytes: 25_139_851_264, state: "low" },
        ],
      },
      tasks: [
        { taskId: "479823ee", processCount: 7, residentBytes: 1_180_938_240, cpuCores: 1.5 },
        { taskId: "0b6d1f42", processCount: 1, residentBytes: 116_523_008 },
      ],
    });
  });

  it("leaves out what the reading did not get, and keeps a known zero and a known empty list", () => {
    const unread = observed({ processes: { status: "unknown" } });
    expect(unread).not.toHaveProperty("disk");
    expect(unread).not.toHaveProperty("tasks");
    expect(unread.memory).toStrictEqual({ totalBytes: 50_279_706_624 });
    // A computer from before configured swap was sent still shows its swap in use.
    expect(observed({ swap: { swapUsedBytes: 0 } }).memory).toStrictEqual({
      totalBytes: 50_279_706_624,
      swapUsedBytes: 0,
    });
    expect(observed({ processes: { ...processes, tasks: [] } }).tasks).toStrictEqual([]);
  });

  it("leaves out a disk listed only for a warning not heard yet, whose free space is old", () => {
    const [first, second] = disk.volumes;
    if (!first || !second) throw new Error("The reading has two disks");
    const gone = { ...second, state: "unknown" as const, growth: [] };
    expect(observed({ disk: { incomplete: false, volumes: [first, gone] } }).disk).toStrictEqual({
      incomplete: true,
      volumes: [
        { id: 1, freeBytes: 532_282_843_136, totalBytes: 771_255_406_592, state: "normal" },
      ],
    });
    expect(observed({ disk: { incomplete: true, volumes: [gone] } })).not.toHaveProperty("disk");
    expect(observed({ disk: { incomplete: true, volumes: [] } })).not.toHaveProperty("disk");
    // A disk in its first five minutes is `unknown` too, with the space just read.
    const early = { ...first, state: "unknown" as const };
    expect(observed({ disk: { incomplete: false, volumes: [early] } }).disk?.volumes).toStrictEqual(
      [{ id: 1, freeBytes: 532_282_843_136, totalBytes: 771_255_406_592, state: "unknown" }],
    );
  });
});

describe("validMemoryUsedBytes", () => {
  it("accepts a figure up to installed memory and refuses one past it", () => {
    expect(validMemoryUsedBytes(100, undefined)).toBe(true);
    expect(validMemoryUsedBytes(100, 100)).toBe(true);
    expect(validMemoryUsedBytes(100, 101)).toBe(false);
  });
});

// INF-1621: the real new Use row exposed "1 processes"; numeric readouts keep singular units singular.
describe("task resource words", () => {
  it("renders one process and processor distinctly from plural counts", () => {
    const residentBytes = 48_807_936;
    expect(taskResourceWords({ cpuCores: 1, residentBytes, processCount: 1 })).toMatch(
      /^1\.00 processor · .* · 1 process$/,
    );
    expect(taskResourceWords({ cpuCores: 0, residentBytes, processCount: 2 })).toMatch(
      /^0\.00 processors · .* · 2 processes$/,
    );
  });
});
