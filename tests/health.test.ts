import { beforeEach, expect, test } from "bun:test";
import { watchAudienceSource } from "../src/index";
import { clearAudienceHealthLog, createAudienceHealthChecks } from "../src/health";
import { audienceHealthEvents } from "../src/healthLog";

const events = () => audienceHealthEvents("providers").map(({ key, kind }) => [key, kind]);
const failing = (error: unknown) =>
  watchAudienceSource({
    provider: "acme",
    getAudience: async () => {
      throw error;
    },
    extra: "kept",
  });
const status = (code: number) => Object.assign(new Error(`acme PRIVATE failed: ${code}`), { status: code });

beforeEach(clearAudienceHealthLog);

test("each provider method is recorded, a failure in the provider's terms", async () => {
  const cases: [unknown, string][] = [
    [status(401), "credentials"],
    [status(403), "permission"],
    [status(429), "busy"],
    [status(503), "down"],
    [new DOMException("The operation timed out.", "TimeoutError"), "timeout"],
    [new TypeError("fetch failed"), "down"],
  ];
  for (const [error, kind] of cases) {
    clearAudienceHealthLog();
    await expect(failing(error).getAudience("r1")).rejects.toBe(error);
    expect(events()).toEqual([["acme:getAudience", kind]]);
  }
  clearAudienceHealthLog();
  const ok = watchAudienceSource({ provider: "acme", listAudiences: async () => [], extra: "kept" });
  expect(ok.extra).toBe("kept");
  await watchAudienceSource(ok).listAudiences();
  expect(events()).toEqual([["acme:listAudiences", "success"]]);
});

test("refused access fails at once, naming nothing private", async () => {
  await failing(status(403)).getAudience("r1").catch(() => {});
  const [found] = createAudienceHealthChecks({ graceMs: 0 });
  const result = await found!.check();
  expect(result.status).toBe("fail");
  expect(result.message).toBe("Audience provider requests failed: it refuses the app's access (check the plan)");
  expect(result.observed?.failing).toEqual(["acme:getAudience"]);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|r1/);
});
