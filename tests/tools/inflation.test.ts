import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EcbClient } from "../../src/ecb-client.js";
import { handleGetInflation } from "../../src/tools/inflation.js";

const fixture = readFileSync(
  join(import.meta.dirname, "../fixtures/hicp-u2.csv"),
  "utf-8",
);

function mockClient(csv: string): EcbClient {
  return {
    fetchData: vi.fn().mockResolvedValue(csv),
    fetchMetadata: vi.fn(),
  } as unknown as EcbClient;
}

afterEach(() => vi.restoreAllMocks());

describe("handleGetInflation", () => {
  it("returns formatted output with context header", async () => {
    const client = mockClient(fixture);
    const result = await handleGetInflation(client, {});

    expect(result).toContain("HICP");
    expect(result).toContain("ECB");
    expect(result).toContain("Date");
    expect(result).toContain("Rate");
  });

  it("contains data values from fixture", async () => {
    const client = mockClient(fixture);
    const result = await handleGetInflation(client, {});

    expect(result).toContain("2026-04,3");
    expect(result).toContain("2026-05,3.2");
  });

  it("defaults to euro area and annual rate", async () => {
    const client = mockClient(fixture);
    await handleGetInflation(client, {});

    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      "M.U2.N.000000.4D0.ANR",
      expect.any(Object),
    );
  });

  it("accepts specific country", async () => {
    const client = mockClient(fixture);
    await handleGetInflation(client, { country: "DE" });

    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      "M.DE.N.000000.4D0.ANR",
      expect.any(Object),
    );
  });

  it("accepts index measure", async () => {
    const client = mockClient(fixture);
    await handleGetInflation(client, { measure: "index" });

    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      "M.U2.N.000000.4D0.INX",
      expect.any(Object),
    );
  });

  it("passes date range params", async () => {
    const client = mockClient(fixture);
    await handleGetInflation(client, {
      startPeriod: "2024-01",
      endPeriod: "2024-12",
    });

    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      expect.any(String),
      expect.objectContaining({
        startPeriod: "2024-01",
        endPeriod: "2024-12",
      }),
    );
  });

  it("uses the current HICP series for historical dates", async () => {
    const client = mockClient(
      "KEY,FREQ,TIME_PERIOD,OBS_VALUE\nHICP.M.U2.N.000000.4D0.ANR,M,2024-12,2.4\n",
    );
    const result = await handleGetInflation(client, {
      startPeriod: "2024-12",
      endPeriod: "2024-12",
    });

    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      "M.U2.N.000000.4D0.ANR",
      { startPeriod: "2024-12", endPeriod: "2024-12" },
    );
    expect(result).toContain("2024-12,2.4");
  });

  it("identifies the new index reference year without changing CSV columns", async () => {
    const client = mockClient(
      "KEY,FREQ,TIME_PERIOD,OBS_VALUE\nHICP.M.DE.N.000000.4D0.INX,M,2026-04,102.66\n",
    );
    const result = await handleGetInflation(client, {
      country: "DE",
      measure: "index",
      lastNObservations: 1,
    });

    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      "M.DE.N.000000.4D0.INX",
      { lastNObservations: "1" },
    );
    expect(result).toContain("Index (2025 = 100)");
    expect(result).toContain("Date,Index\n2026-04,102.66");
  });

  it("returns valid observations for issue #2's exact 2026 date range", async () => {
    const client = mockClient(fixture);
    const result = await handleGetInflation(client, {
      startPeriod: "2026-04",
      endPeriod: "2026-05",
    });

    expect(client.fetchData).toHaveBeenCalledTimes(1);
    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      "M.U2.N.000000.4D0.ANR",
      { startPeriod: "2026-04", endPeriod: "2026-05" },
    );
    expect(result).toContain("Date,Annual Rate (%)\n2026-04,3\n2026-05,3.2");
  });

  it("does not fall back to the retired dataset for an unavailable area", async () => {
    const client = mockClient("KEY,FREQ,TIME_PERIOD,OBS_VALUE\n");
    const result = await handleGetInflation(client, { country: "ZZ" });

    expect(client.fetchData).toHaveBeenCalledTimes(1);
    expect(client.fetchData).toHaveBeenCalledWith(
      "HICP",
      "M.ZZ.N.000000.4D0.ANR",
      {},
    );
    expect(result).toBe(
      "No data available for HICP inflation with the requested parameters.",
    );
  });

  it("rejects malformed area inputs before querying the ECB", async () => {
    const client = mockClient(fixture);

    await expect(
      handleGetInflation(client, { country: "DE/FR" }),
    ).rejects.toThrowError(/Invalid country/);
    expect(client.fetchData).not.toHaveBeenCalled();
  });

  it("handles empty CSV gracefully", async () => {
    const headerOnly = "KEY,FREQ,TIME_PERIOD,OBS_VALUE\n";
    const client = mockClient(headerOnly);
    const result = await handleGetInflation(client, {});

    expect(result).toContain("No data");
  });
});
