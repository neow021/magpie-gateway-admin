import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  bulkAssignGroup,
  deleteGroup,
  matchRule,
  readGroups,
  resolveKeyMeta,
  saveGroup,
  setKeyMeta,
  splitRules,
} from "../lib/groups.mjs";
import { cleanLimit } from "../lib/validate.mjs";

let dir;

beforeAll(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "mpa-groups-"));
});

afterAll(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
});

describe("groups & metadata", () => {
  test("creates, updates, auto-matches by prefix, allows manual override, and deletes cleanly", async () => {
    const g1 = await saveGroup(dir, {
      name: "Team A",
      color: "blue",
      prefixes: ["team-a-us-", "team-a-eu-"],
      note: "Team A 节点",
    });
    const g2 = await saveGroup(dir, {
      name: "Team B",
      color: "cyan",
      prefixes: "team-b-, tb-",
    });

    const store1 = await readGroups(dir);
    expect(store1.groups.length).toBe(2);

    // 前缀自动归组
    const autoMeta = resolveKeyMeta({ id: "k1", name: "team-a-us-app" }, store1);
    expect(autoMeta.groupId).toBe(g1.id);
    expect(autoMeta.groupName).toBe("Team A");
    expect(autoMeta.autoGrouped).toBe(true);

    // 手动归组覆盖自动匹配
    await setKeyMeta(dir, "k1", { groupId: g2.id, tags: ["prod", "app"], note: "测试覆盖" });
    const store2 = await readGroups(dir);
    const manualMeta = resolveKeyMeta({ id: "k1", name: "team-a-us-app" }, store2);
    expect(manualMeta.groupId).toBe(g2.id);
    expect(manualMeta.autoGrouped).toBe(false);
    expect(manualMeta.tags).toEqual(["prod", "app"]);
    expect(manualMeta.note).toBe("测试覆盖");

    // 批量归组
    await bulkAssignGroup(dir, ["k2", "k3"], g1.id);
    const store3 = await readGroups(dir);
    expect(resolveKeyMeta({ id: "k2", name: "misc" }, store3).groupId).toBe(g1.id);
    expect(resolveKeyMeta({ id: "k3", name: "misc" }, store3).groupId).toBe(g1.id);

    // 删除分组后清理引用但保留 tags/note
    await deleteGroup(dir, g2.id);
    const store4 = await readGroups(dir);
    expect(store4.groups.length).toBe(1);
    const afterDel = resolveKeyMeta({ id: "k1", name: "team-a-us-app" }, store4);
    expect(afterDel.groupId).toBe(g1.id);
    expect(afterDel.autoGrouped).toBe(true);
    expect(afterDel.tags).toEqual(["prod", "app"]);
  });

  test("cleanLimit preserves unknown fields and passthrough periods", () => {
    const acctLimit = { period: "account", account: "provider/me@example.com", window: "Weekly", stopAt: 80 };
    expect(cleanLimit(acctLimit)).toEqual(acctLimit);

    const modelScoped = { period: "day", cost: 50, tokens: 0, model: "openai/*" };
    const cleaned = cleanLimit(modelScoped);
    expect(cleaned.period).toBe("day");
    expect(cleaned.cost).toBe(50);
    expect(cleaned.model).toBe("openai/*");
  });

  test("supports prefix, glob, /regex/flags, re:pattern, and rejects invalid regex", async () => {
    // splitRules preserves commas inside {1,3} and /a,b/
    expect(splitRules("team-a-, /^srv\\d{1,2}-/i, re:-(cli|bot)$\n*-dev")).toEqual([
      "team-a-",
      "/^srv\\d{1,2}-/i",
      "re:-(cli|bot)$",
      "*-dev",
    ]);

    expect(matchRule("team-a-us-cli", "team-a-")).toBe(true);
    expect(matchRule("team-a-us-cli", "*cli*")).toBe(true);
    expect(matchRule("team-a-us-cli", "*-cli")).toBe(true);
    expect(matchRule("team-a-us-bot", "*-cli")).toBe(false);
    expect(matchRule("workstation-01", "=workstation-01")).toBe(true);
    expect(matchRule("workstation-01-cli", "=workstation-01")).toBe(false);
    expect(matchRule("srv2-worker", "/^srv\\d{1,2}-/i")).toBe(true);
    expect(matchRule("SRV12-box", "/^srv\\d{1,2}-/")).toBe(false); // case-sensitive without i
    expect(matchRule("region-b-cli", "re:-(cli|bot)$")).toBe(true);
    expect(matchRule("region-b-web", "re:-(cli|bot)$")).toBe(false);

    // saveGroup with regex rules resolves keys properly
    const gRegex = await saveGroup(dir, {
      name: "CLI Tools",
      color: "purple",
      prefixes: "/^srv\\d{1,2}-/i, re:-(cli|bot)$, *-dev",
    });
    const store = await readGroups(dir);
    expect(resolveKeyMeta({ id: "r1", name: "srv2-worker" }, store).groupId).toBe(gRegex.id);
    expect(resolveKeyMeta({ id: "r2", name: "local-bot" }, store).groupId).toBe(gRegex.id);
    expect(resolveKeyMeta({ id: "r3", name: "box-dev" }, store).groupId).toBe(gRegex.id);

    // invalid regex is rejected with ValidationError
    await expect(
      saveGroup(dir, { name: "BadRegex", color: "red", prefixes: "/[unclosed/i" }),
    ).rejects.toThrow("正则表达式语法有误");
    await expect(
      saveGroup(dir, { name: "BadFlags", color: "red", prefixes: "/abc/g" }),
    ).rejects.toThrow("正则标志位不支持");

    await deleteGroup(dir, gRegex.id);
  });
});
