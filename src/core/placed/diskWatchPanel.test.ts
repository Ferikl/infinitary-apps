import { macBookResourcesView } from "@shared/macBookResourceReading";
import { panelComputerResources } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { DiskWatch } from "./diskWatch";

/**
 * GitHub issue 490: a panel shows the free space a disk has now, never the
 * figure an unheard warning began at. Driven through the real watch, whose
 * listing of a disk it can no longer read is what could reach a panel as current.
 */
describe("a disk watch's readings on a panel", () => {
  const LOW = 14_485_634_048;
  const FREED = 53_687_091_200;
  const TOTAL = 771_255_406_592;
  const WORK = {
    device: 66_306n,
    mountIdentity: "mount-1",
    volumeIdentity: "9c1185a5c5e9fc54612808977ee8f548b2258d31a5b2f7c1e6d0a4938b7c2f10",
    location: { kind: "app-data" as const },
    totalBytes: TOTAL,
  };
  const OTHER = {
    ...WORK,
    device: 66_310n,
    mountIdentity: "mount-2",
    volumeIdentity: "41d0a7be2c9f5836e1b07a94dc52f3886b1e0c7d95a2f4b3087e6d1c5a9f2b64",
    freeBytes: 532_282_843_136,
  };

  function watched() {
    const watch = new DiskWatch({ roots: [], tasks: () => [] });
    let sequence = 0;
    /** The panel's disks after one more sample, two seconds on. */
    return (...volumes: (typeof OTHER)[]) => {
      const disk = watch.observe({ incomplete: false, volumes }, [], sequence * 2_000, ++sequence, {
        processes: [],
        owners: new Map(),
      });
      const [home] = macBookResourcesView.computers;
      if (home?.reading.status !== "fresh") throw new Error("The shared reading is not fresh");
      const observation = { ...home.reading.observation, disk };
      const { computers } = panelComputerResources({
        computers: [{ ...home, reading: { ...home.reading, observation } }],
      });
      const reading = computers[0]?.reading;
      if (reading?.status !== "fresh") throw new Error("The panel's reading is not fresh");
      return reading.observation.disk;
    };
  }

  it("lists a disk with the space just read, also once space is freed under an unheard warning", () => {
    const next = watched();
    expect(next({ ...WORK, freeBytes: LOW })).toStrictEqual({
      incomplete: false,
      volumes: [{ id: 1, freeBytes: LOW, totalBytes: TOTAL, state: "low" }],
    });
    expect(next({ ...WORK, freeBytes: FREED })).toStrictEqual({
      incomplete: false,
      volumes: [{ id: 1, freeBytes: FREED, totalBytes: TOTAL, state: "unknown" }],
    });
  });

  it("leaves out a disk that is gone while its warning is unheard, and says one may be missing", () => {
    const next = watched();
    next({ ...WORK, freeBytes: LOW }, OTHER);
    expect(next(OTHER)).toStrictEqual({
      incomplete: true,
      volumes: [{ id: 2, freeBytes: 532_282_843_136, totalBytes: TOTAL, state: "unknown" }],
    });
    expect(next()).toBeUndefined();
  });
});
