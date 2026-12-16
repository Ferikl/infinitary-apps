import { type DiskResources, diskResourcesSchema } from "@shared/diskResources";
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

  type Space = typeof OTHER;

  /** A watch's answers, one sample every two seconds. */
  function watching() {
    const watch = new DiskWatch({ roots: [], tasks: () => [] });
    let sequence = 0;
    let at = 0;
    return {
      pause: (ms: number) => {
        at += ms;
      },
      read: (...volumes: Space[]) => {
        at += 2_000;
        return watch.observe({ incomplete: false, volumes }, [], at, ++sequence, {
          processes: [],
          owners: new Map(),
        });
      },
    };
  }

  function onPanel(disk: DiskResources) {
    const [home] = macBookResourcesView.computers;
    if (home?.reading.status !== "fresh") throw new Error("The shared reading is not fresh");
    const observation = { ...home.reading.observation, disk: diskResourcesSchema.parse(disk) };
    const { computers } = panelComputerResources({
      computers: [{ ...home, reading: { ...home.reading, observation } }],
    });
    const reading = computers[0]?.reading;
    if (reading?.status !== "fresh") throw new Error("The panel's reading is not fresh");
    return reading.observation.disk;
  }

  /** As an older computer sends it, which does not say which disk it read. */
  const older = (disk: DiskResources): DiskResources => ({
    ...disk,
    volumes: disk.volumes.map(({ present: _unsaid, ...volume }) => volume),
  });

  it("lists a disk with the space just read, also once space is freed under an unheard warning", () => {
    const { read } = watching();
    expect(onPanel(read({ ...WORK, freeBytes: LOW }))).toStrictEqual({
      incomplete: false,
      volumes: [{ id: 1, freeBytes: LOW, totalBytes: TOTAL, state: "low" }],
    });
    const freed = read({ ...WORK, freeBytes: FREED });
    const listed = {
      incomplete: false,
      volumes: [{ id: 1, freeBytes: FREED, totalBytes: TOTAL, state: "unknown" }],
    };
    expect(onPanel(freed)).toStrictEqual(listed);
    expect(onPanel(older(freed))).toStrictEqual(listed);
  });

  it("leaves out a disk that is gone while its warning is unheard, and says one may be missing", () => {
    const { read } = watching();
    read({ ...WORK, freeBytes: LOW }, OTHER);
    const gone = read(OTHER);
    const other = {
      incomplete: true,
      volumes: [{ id: 2, freeBytes: 532_282_843_136, totalBytes: TOTAL, state: "unknown" }],
    };
    expect(onPanel(gone)).toStrictEqual(other);
    expect(onPanel(older(gone))).toStrictEqual(other);
    expect(onPanel(read())).toBeUndefined();
  });

  it("tells a disk read after a pause from a gone one, though both show the space its warning began at", () => {
    const { read, pause } = watching();
    // Ten gibibytes a minute from 100 GiB: a filling disk with more than 20 GiB left.
    let freeBytes = 100 * 1024 ** 3;
    let last = read({ ...WORK, freeBytes });
    while (last.volumes[0]?.state !== "filling") {
      freeBytes -= 1024 ** 3 / 3;
      freeBytes = Math.round(freeBytes);
      if (freeBytes < 20 * 1024 ** 3) throw new Error("The disk ran low before it read as filling");
      last = read({ ...WORK, freeBytes });
    }
    // Past the fifteen seconds its history lasts, so its state is not known again yet.
    pause(20_000);
    const back = read({ ...WORK, freeBytes });
    const gone = read();
    expect(back.volumes).toMatchObject([
      { state: "unknown", freeBytes, qualifying: { freeBytes } },
    ]);
    expect(gone.volumes).toMatchObject([
      { state: "unknown", freeBytes, qualifying: { freeBytes } },
    ]);
    expect(onPanel(back)).toStrictEqual({
      incomplete: false,
      volumes: [{ id: 1, freeBytes, totalBytes: TOTAL, state: "unknown" }],
    });
    expect(onPanel(gone)).toBeUndefined();
    // An older computer sends both alike, so neither is drawn as current.
    expect(onPanel(older(back))).toBeUndefined();
  });
});
