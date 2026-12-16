// 下游 gateway key 分组与元数据（group / tags / note）。
// 存在插件自己的 plugin-data/magpie-gateway-admin/groups.json，不改动 caller-keys.json。

import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";

import { NotFoundError } from "./errors.mjs";
import { withFileLock } from "./lock.mjs";
import { groupsPath } from "./paths.mjs";
import { ValidationError } from "./validate.mjs";

const MAX_GROUPS = 50;
const MAX_PREFIXES = 20;
const MAX_RULE_LEN = 160;
const MAX_TAGS = 10;
const VALID_REGEX_FLAGS = new Set(["i", "m", "s", "u"]);
const ALLOWED_COLORS = new Set([
  "blue",
  "cyan",
  "geekblue",
  "purple",
  "magenta",
  "red",
  "volcano",
  "orange",
  "gold",
  "lime",
  "green",
  "default",
]);

function emptyStore() {
  return { groups: [], assignments: {} };
}

async function readStore(dir) {
  let text;
  try {
    text = await fsp.readFile(groupsPath(dir), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return emptyStore();
    throw err;
  }
  if (!text.trim()) return emptyStore();
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${groupsPath(dir)} 不是有效的分组文件`);
  }
  return {
    groups: Array.isArray(parsed.groups) ? parsed.groups : [],
    assignments:
      parsed.assignments && typeof parsed.assignments === "object" && !Array.isArray(parsed.assignments)
        ? parsed.assignments
        : {},
  };
}

async function writeStore(dir, data) {
  const file = groupsPath(dir);
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}`);
  const fh = await fsp.open(tmp, "w", 0o600);
  try {
    await fh.writeFile(JSON.stringify(data, null, 2) + "\n", "utf8");
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fsp.chmod(tmp, 0o600);
  await fsp.rename(tmp, file);
}

// 拆分规则字符串：支持换行或逗号分隔，但不会把正则里的 {1,3} 或 /a,b/ 拆断。
export function splitRules(input) {
  if (Array.isArray(input)) return input.map((s) => String(s ?? "").trim()).filter(Boolean);
  if (typeof input !== "string") return [];
  const out = [];
  let cur = "";
  let inRegex = false;
  let braceDepth = 0;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "\n" || ch === "\r") {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      inRegex = false;
      braceDepth = 0;
      escaped = false;
      continue;
    }
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      cur += ch;
      escaped = true;
      continue;
    }
    if (ch === "/" && cur.trim() === "") {
      inRegex = true;
      cur += ch;
      continue;
    }
    if (ch === "/" && inRegex) {
      inRegex = false;
      cur += ch;
      continue;
    }
    if (ch === "{") braceDepth += 1;
    else if (ch === "}" && braceDepth > 0) braceDepth -= 1;

    if (ch === "," && !inRegex && braceDepth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// 解析单条匹配规则：
// - =text          ：完全等于（忽略大小写）
// - /pattern/flags ：标准正则（默认 flags 为 i）
// - re:pattern     ：正则简写（忽略大小写）
// - 含 * 或 ?      ：通配符匹配（忽略大小写，整串匹配；如 *claude* 表示包含，*-codex 表示结尾）
// - 其余文本       ：前缀匹配（忽略大小写）
export function compileRule(rawRule) {
  const rule = String(rawRule ?? "").trim();
  if (!rule) return null;

  if (rule.startsWith("=")) {
    const value = rule.slice(1).trim();
    if (!value) throw new ValidationError("= 后面需要填写要完全匹配的名称", "prefixes");
    return { kind: "exact", value: value.toLowerCase(), raw: rule };
  }

  if (rule.startsWith("re:")) {
    const pattern = rule.slice(3);
    if (!pattern) throw new ValidationError("re: 后面需要填写正则表达式", "prefixes");
    try {
      return { kind: "regex", regex: new RegExp(pattern, "i"), raw: rule };
    } catch (err) {
      throw new ValidationError(`正则表达式语法有误（${rule}）：${err?.message || err}`, "prefixes");
    }
  }

  if (rule.startsWith("/") && rule.length >= 2) {
    const lastSlash = rule.lastIndexOf("/");
    if (lastSlash > 0) {
      const pattern = rule.slice(1, lastSlash);
      const flagsRaw = rule.slice(lastSlash + 1);
      if (!pattern) throw new ValidationError(`正则表达式不能为空：${rule}`, "prefixes");
      const flags = [];
      for (const f of flagsRaw) {
        if (!VALID_REGEX_FLAGS.has(f)) {
          throw new ValidationError(`正则标志位不支持 "${f}"（仅支持 i、m、s、u）：${rule}`, "prefixes");
        }
        if (!flags.includes(f)) flags.push(f);
      }
      try {
        return { kind: "regex", regex: new RegExp(pattern, flags.join("")), raw: rule };
      } catch (err) {
        throw new ValidationError(`正则表达式语法有误（${rule}）：${err?.message || err}`, "prefixes");
      }
    }
  }

  if (rule.includes("*") || rule.includes("?")) {
    const escaped = rule.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return { kind: "glob", regex: new RegExp(`^${escaped}$`, "i"), raw: rule };
  }

  return { kind: "prefix", prefix: rule.toLowerCase(), raw: rule };
}

export function matchRule(name, rawRule) {
  const text = String(name ?? "");
  if (!text) return false;
  try {
    const compiled = compileRule(rawRule);
    if (!compiled) return false;
    if (compiled.kind === "exact") return text.toLowerCase() === compiled.value;
    if (compiled.kind === "prefix") return text.toLowerCase().startsWith(compiled.prefix);
    return compiled.regex.test(text);
  } catch {
    return false;
  }
}

function cleanPrefixes(input) {
  const raw = splitRules(input);
  const out = [];
  for (const item of raw) {
    const p = String(item ?? "").trim();
    if (!p) continue;
    if (p.length > MAX_RULE_LEN) throw new ValidationError(`单条匹配规则最多 ${MAX_RULE_LEN} 个字符`, "prefixes");
    // 校验正则语法是否合法
    compileRule(p);
    if (out.some((x) => x === p)) continue;
    out.push(p);
  }
  if (out.length > MAX_PREFIXES) throw new ValidationError(`每个分组最多 ${MAX_PREFIXES} 条自动匹配规则`, "prefixes");
  return out;
}

function cleanTags(input) {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\n,]/)
      : [];
  const out = [];
  for (const item of raw) {
    const t = String(item ?? "").trim();
    if (!t) continue;
    if (t.length > 32) throw new ValidationError("单个标签最多 32 个字符", "tags");
    if (out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    out.push(t);
  }
  if (out.length > MAX_TAGS) throw new ValidationError(`每把 key 最多 ${MAX_TAGS} 个标签`, "tags");
  return out;
}

export async function readGroups(dir) {
  return readStore(dir);
}

async function withGroupLock(dir, fn) {
  const file = groupsPath(dir);
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  return withFileLock(file + ".lock", fn);
}

export async function saveGroup(dir, input = {}) {
  return withGroupLock(dir, async () => {
    const store = await readStore(dir);
    const name = String(input.name ?? "").trim();
    if (!name || [...name].length > 40) {
      throw new ValidationError("分组名称需要 1 到 40 个字符", "name");
    }
    const color = ALLOWED_COLORS.has(String(input.color || "blue")) ? String(input.color || "blue") : "blue";
    const prefixes = cleanPrefixes(input.prefixes);
    const note = String(input.note ?? "").trim().slice(0, 200);
    const id = String(input.id ?? "").trim();
    const existing = id ? store.groups.find((g) => g.id === id) : null;
    if (id && !existing) throw new NotFoundError("没有这个分组", { field: "id" });
    if (store.groups.some((g) => g.name.toLowerCase() === name.toLowerCase() && g.id !== existing?.id)) {
      throw new ValidationError(`已经有同名分组：${name}`, "name");
    }
    const entry = {
      id: existing?.id || `grp_${crypto.randomBytes(5).toString("hex")}`,
      name,
      color,
      prefixes,
      ...(note ? { note } : {}),
      updatedAt: new Date().toISOString(),
    };
    const nextGroups = existing
      ? store.groups.map((g) => (g.id === entry.id ? entry : g))
      : [...store.groups, entry];
    if (nextGroups.length > MAX_GROUPS) {
      throw new ValidationError(`最多创建 ${MAX_GROUPS} 个分组`, "groups");
    }
    await writeStore(dir, { groups: nextGroups, assignments: store.assignments });
    return entry;
  });
}

export async function deleteGroup(dir, id) {
  return withGroupLock(dir, async () => {
    const store = await readStore(dir);
    const nextGroups = store.groups.filter((g) => g.id !== id);
    if (nextGroups.length === store.groups.length) {
      throw new NotFoundError("没有这个分组", { field: "id" });
    }
    const nextAssignments = {};
    for (const [keyId, meta] of Object.entries(store.assignments)) {
      if (!meta || typeof meta !== "object") continue;
      const copy = { ...meta };
      if (copy.groupId === id) delete copy.groupId;
      if (copy.groupId || copy.tags?.length || copy.note) {
        nextAssignments[keyId] = copy;
      }
    }
    await writeStore(dir, { groups: nextGroups, assignments: nextAssignments });
  });
}

export async function setKeyMeta(dir, keyId, input = {}) {
  return withGroupLock(dir, async () => {
    const store = await readStore(dir);
    const prev = store.assignments[keyId] || {};
    const next = { ...prev };
    if (input.groupId !== undefined) {
      const gid = String(input.groupId ?? "").trim();
      if (gid && !store.groups.some((g) => g.id === gid)) {
        throw new ValidationError("所选分组不存在", "groupId");
      }
      if (gid) next.groupId = gid;
      else delete next.groupId;
    }
    if (input.tags !== undefined) {
      const tags = cleanTags(input.tags);
      if (tags.length) next.tags = tags;
      else delete next.tags;
    }
    if (input.note !== undefined) {
      const note = String(input.note ?? "").trim().slice(0, 200);
      if (note) next.note = note;
      else delete next.note;
    }
    if (next.groupId || next.tags?.length || next.note) {
      store.assignments[keyId] = next;
    } else {
      delete store.assignments[keyId];
    }
    await writeStore(dir, store);
    return next;
  });
}

export async function bulkAssignGroup(dir, keyIds, groupId) {
  return withGroupLock(dir, async () => {
    const store = await readStore(dir);
    const gid = String(groupId ?? "").trim();
    if (gid && !store.groups.some((g) => g.id === gid)) {
      throw new ValidationError("所选分组不存在", "groupId");
    }
    for (const keyId of keyIds) {
      const prev = store.assignments[keyId] || {};
      const next = { ...prev };
      if (gid) next.groupId = gid;
      else delete next.groupId;
      if (next.groupId || next.tags?.length || next.note) {
        store.assignments[keyId] = next;
      } else {
        delete store.assignments[keyId];
      }
    }
    await writeStore(dir, store);
  });
}

// 解析一把 key 的有效分组：手动指定优先，否则按分组的 prefixes（支持前缀 / 通配符 / 正则）自动匹配。
export function resolveKeyMeta(key, store) {
  const groups = store?.groups || [];
  const raw = store?.assignments?.[key.id] || {};
  const byId = new Map(groups.map((g) => [g.id, g]));

  let group = raw.groupId ? byId.get(raw.groupId) || null : null;
  let autoGrouped = false;
  if (!group && key.name) {
    const keyName = String(key.name);
    for (const g of groups) {
      if ((g.prefixes || []).some((p) => matchRule(keyName, p))) {
        group = g;
        autoGrouped = true;
        break;
      }
    }
  }
  return {
    groupId: group?.id || "",
    groupName: group?.name || "",
    groupColor: group?.color || "",
    manualGroupId: raw.groupId || "",
    autoGrouped,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    note: raw.note || "",
  };
}
