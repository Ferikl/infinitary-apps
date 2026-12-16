import type { PanelComputerResources, PanelProps } from "@infinitary/contracts";
import { Empty, MicroLabel, Row } from "@infinitary/ui";
import { useEffect, useState } from "react";

/**
 * The computer-use fixture (tests/e2e/panel-computer-resources.spec.ts):
 * each computer's swap, disks and tasks as a person's own panel draws them.
 * `data-use-reading` holds the reading as this page was handed it, which is
 * where a fact a panel must never get would show.
 */
const gib = (bytes: number | undefined) =>
  bytes === undefined ? "unavailable" : `${(bytes / 1024 ** 3).toFixed(1)} GiB`;

type Computer = PanelComputerResources["computers"][number];

function Use({ reading }: Pick<Computer, "reading">) {
  if (reading.status !== "fresh") return <Empty>No fresh reading</Empty>;
  const { memory, disk, tasks } = reading.observation;
  const { swapUsedBytes, swapTotalBytes } = memory;
  return (
    <>
      <div data-use-swap="">
        <Row title="Swap used" tone="idle" trailing={gib(swapUsedBytes)} />
        <Row title="Swap total" tone="idle" trailing={gib(swapTotalBytes)} />
      </div>
      {disk?.volumes.map(({ id, freeBytes, totalBytes, state }) => (
        <div key={id} data-use-disk={id}>
          <Row
            title={`Disk ${id} free`}
            tone={state === "low" || state === "filling" ? "warn" : "idle"}
            trailing={gib(freeBytes)}
          />
          <Row title="Size" tone="idle" depth={1} trailing={gib(totalBytes)} />
          <Row title="State" tone="idle" depth={1} trailing={state} />
        </div>
      )) ?? <Row title="Disks" tone="idle" trailing="unavailable" />}
      {tasks?.map(({ taskId, processCount, residentBytes, cpuCores }) => (
        <div key={taskId} data-use-task={taskId}>
          <Row
            title={taskId}
            tone="ok"
            trailing={`${(residentBytes / 1024 ** 2).toFixed(0)} MiB`}
          />
          <Row
            title={`Processes: ${processCount}`}
            tone="idle"
            depth={1}
            trailing={cpuCores === undefined ? "unavailable" : `${cpuCores.toFixed(2)} CPU`}
          />
        </div>
      )) ?? <Row title="Tasks" tone="idle" trailing="unavailable" />}
    </>
  );
}

export default function Panel({ reads }: PanelProps) {
  const [view, setView] = useState<PanelComputerResources | null>(null);
  useEffect(() => reads.subscribe("computers.resources", setView), [reads]);
  if (!view) return <Empty>Reading</Empty>;
  return (
    <div>
      {view.computers.map(({ computerId, label, reading }) => (
        <section
          key={computerId ?? "home"}
          data-use-computer={computerId ?? "home"}
          data-use-reading={JSON.stringify(reading)}
        >
          <MicroLabel>{label}</MicroLabel>
          <Use reading={reading} />
        </section>
      ))}
    </div>
  );
}
