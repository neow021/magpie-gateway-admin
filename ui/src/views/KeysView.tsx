import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Checkbox, Input, Segmented, Select, Space, Table, Tag, Tooltip, Typography, theme } from "antd";
import type { TableProps } from "antd";
import {
  AppstoreOutlined,
  CaretDownOutlined,
  CaretRightOutlined,
  CheckOutlined,
  CopyOutlined,
  FolderOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  TableOutlined,
  TeamOutlined,
} from "@ant-design/icons";

import { budgetDisplay, budgetRatio, fmtCost, fmtNum, limitWord, stateOf } from "../format";
import type { KeyGroup, KeyRow, Period } from "../types";

const { Text } = Typography;

interface ResizableHeaderProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  colKey?: string;
  onColResize?: (colKey: string, width: number) => void;
  onColReset?: (colKey: string) => void;
}

// 轻量可拖拽列宽表头：默认完全自适应宽度；拖动右缘微调，双击分隔线恢复自动宽度。
function ResizableHeaderCell({
  colKey,
  onColResize,
  onColReset,
  className,
  children,
  ...rest
}: ResizableHeaderProps) {
  if (!colKey || !onColResize) {
    return (
      <th className={className} {...rest}>
        {children}
      </th>
    );
  }
  const onMouseDown = (e: React.MouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const th = e.currentTarget.parentElement;
    if (!th) return;
    const startX = e.clientX;
    const startWidth = th.getBoundingClientRect().width;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      const next = Math.max(72, Math.round(startWidth + (ev.clientX - startX)));
      onColResize(colKey, next);
    };
    const onUp = () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <th className={`${className || ""} resizable-th`.trim()} {...rest}>
      {children}
      <span
        className="col-resize-handle"
        title="拖动调整列宽，双击恢复自动宽度"
        onMouseDown={onMouseDown}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onColReset?.(colKey);
        }}
      />
    </th>
  );
}

type ViewMode = "table" | "grouped";
type GroupByField = "group" | "status" | "limit" | "access" | "tag";

const GROUP_BY_OPTIONS: { value: GroupByField; label: string }[] = [
  { value: "group", label: "按自定义分组" },
  { value: "status", label: "按状态" },
  { value: "limit", label: "按限额规则" },
  { value: "access", label: "按权限类型" },
  { value: "tag", label: "按标签" },
];

interface GroupSection {
  id: string;
  label: string;
  color?: string;
  note?: string;
  rows: KeyRow[];
  calls: number;
  cost: number;
}

type GroupedTableRow =
  | { __rowType: "group"; __rowKey: string; section: GroupSection }
  | { __rowType: "key"; __rowKey: string; keyRow: KeyRow };

const PERIODS: { value: Period | "off"; label: string }[] = [
  { value: "today", label: "今天" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "all", label: "全部" },
  { value: "off", label: "不显示" },
];

type StatusFilter = "" | "enabled" | "off" | "expired" | "exhausted" | "near" | "expiring";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "", label: "全部状态" },
  { value: "enabled", label: "启用中" },
  { value: "off", label: "已停用" },
  { value: "expired", label: "已过期" },
  { value: "exhausted", label: "限额已用尽" },
  { value: "near", label: "限额 ≥80%" },
  { value: "expiring", label: "7 天内到期" },
];

const WEEK = 7 * 24 * 60 * 60 * 1000;

function expiringSoon(key: KeyRow): boolean {
  if (key.off || !key.expires) return false;
  const at = new Date(key.expires).getTime();
  return at > Date.now() && at <= Date.now() + WEEK;
}

interface Props {
  keys: KeyRow[];
  keyGroups: KeyGroup[];
  allowSecretCopy: boolean;
  period: Period | "off";
  loading: boolean;
  warning: string;
  error: string;
  usageOk: boolean;
  updatedAt: number;
  onPeriod(period: Period | "off"): void;
  onNew(): void;
  onBatch(): void;
  onManageGroups(): void;
  onExport(): void;
  onRefresh(): void;
  onCopy(key: KeyRow): void;
  onEdit(key: KeyRow): void;
  onToggle(key: KeyRow): void;
  onUsage(key: KeyRow): void;
  onBulk(action: "off" | "on" | "delete", ids: string[]): Promise<void>;
  onBulkLimits(ids: string[]): void;
  onBulkTemplate(ids: string[]): void;
  onBulkGroup(ids: string[]): void;
}

export default function KeysView({
  keys,
  keyGroups,
  allowSecretCopy,
  period,
  loading,
  warning,
  error,
  usageOk,
  updatedAt,
  onPeriod,
  onNew,
  onBatch,
  onManageGroups,
  onExport,
  onRefresh,
  onCopy,
  onEdit,
  onToggle,
  onUsage,
  onBulk,
  onBulkLimits,
  onBulkTemplate,
  onBulkGroup,
}: Props) {
  const { token } = theme.useToken();
  // 用量取不到时整列隐藏：宁可没有这一列，也不要把「不知道」显示成 0。
  const showUsage = period !== "off" && usageOk;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("");
  const [groupFilter, setGroupFilter] = useState<string>("");
  const [viewMode, setViewMode] = useState<ViewMode>("table");
  const [groupBy, setGroupBy] = useState<GroupByField>("group");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [groupedSort, setGroupedSort] = useState<{ columnKey?: string; order?: "ascend" | "descend" | null }>({});
  const [colWidths, setColWidths] = useState<Record<string, number>>({});
  const [copiedId, setCopiedId] = useState<string>("");
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selected, setSelected] = useState<string[]>([]);

  const handleColResize = (key: string, width: number) => {
    setColWidths((prev) => (prev[key] === width ? prev : { ...prev, [key]: width }));
  };

  const handleColReset = (key: string) => {
    setColWidths((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const hasCustomWidths = Object.keys(colWidths).length > 0;
  const headerCellProps = (colKey: string) =>
    ({
      colKey,
      onColResize: handleColResize,
      onColReset: handleColReset,
    }) as React.HTMLAttributes<HTMLElement>;

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const handleQuickCopy = (row: KeyRow) => {
    if (!allowSecretCopy) return;
    onCopy(row);
    setCopiedId(row.id);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopiedId(""), 1500);
  };

  const ratioOf = (key: KeyRow) => budgetRatio(key.budget?.limits, key.budget?.binding);

  const groupStats = useMemo(() => {
    const map = new Map<string, { count: number; calls: number; cost: number }>();
    let ungrouped = { count: 0, calls: 0, cost: 0 };
    for (const key of keys) {
      const gid = key.groupId || "";
      const calls = key.usage?.calls || 0;
      const cost = key.usage?.cost || 0;
      if (!gid) {
        ungrouped.count += 1;
        ungrouped.calls += calls;
        ungrouped.cost += cost;
      } else {
        const cur = map.get(gid) || { count: 0, calls: 0, cost: 0 };
        cur.count += 1;
        cur.calls += calls;
        cur.cost += cost;
        map.set(gid, cur);
      }
    }
    return { map, ungrouped };
  }, [keys]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return keys.filter((key) => {
      if (groupFilter === "__ungrouped__" && key.groupId) return false;
      if (groupFilter && groupFilter !== "__ungrouped__" && key.groupId !== groupFilter) return false;
      if (needle) {
        const hay = [
          key.name,
          key.id,
          key.masked,
          key.issuer,
          key.groupName,
          key.note,
          ...(key.tags || []),
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle));
        if (!hay) return false;
      }
      if (status === "off") return key.off;
      if (status === "expired") return stateOf(key).label === "已过期";
      if (status === "enabled") return !key.off && stateOf(key).label !== "已过期";
      if (status === "expiring") return expiringSoon(key);
      if (status === "exhausted") return !!budgetDisplay(key.budget?.limits, key.budget?.binding)?.spent;
      if (status === "near") {
        const ratio = ratioOf(key);
        return ratio >= 0.8 && ratio < 1;
      }
      return true;
    });
  }, [keys, query, status, groupFilter]);

  // 「需要关注」直接回答管理员每天的两个问题：谁快用完了、谁要到期了。
  const attention = useMemo(() => {
    const out = { exhausted: 0, near: 0, expiring: 0, off: 0, expired: 0 };
    for (const key of keys) {
      if (key.off) out.off += 1;
      if (stateOf(key).label === "已过期") out.expired += 1;
      if (expiringSoon(key)) out.expiring += 1;
      const display = budgetDisplay(key.budget?.limits, key.budget?.binding);
      const ratio = ratioOf(key);
      if (display?.spent) out.exhausted += 1;
      else if (ratio >= 0.8) out.near += 1;
    }
    return out;
  }, [keys]);

  const runBulk = (action: "off" | "on" | "delete") => {
    const ids = selected.filter((id) => !keys.find((key) => key.id === id)?.default);
    if (!ids.length) return;
    void Promise.resolve(onBulk(action, ids)).finally(() => setSelected([]));
  };

  const columns: NonNullable<TableProps<KeyRow>["columns"]> = [
    {
      key: "name",
      title: "名称",
      dataIndex: "name",
      width: colWidths.name,
      onHeaderCell: () => headerCellProps("name"),
      sorter: (a, b) => (a.name || "").localeCompare(b.name || "", "zh-CN"),
      render: (_, row) => (
        <div style={{ minWidth: 140 }}>
          <div className="rowtitle">{row.name || "(未命名)"}</div>
          {row.default ? <div className="sub">默认共享 key</div> : null}
          {!row.default && row.issuer ? <div className="sub">由 {row.issuer} 签发</div> : null}
          {row.note ? <div className="sub">{row.note}</div> : null}
        </div>
      ),
    },
    {
      key: "group",
      title: "分组",
      dataIndex: "groupName",
      width: colWidths.group,
      onHeaderCell: () => headerCellProps("group"),
      sorter: (a, b) => {
        const ga = a.groupName || "";
        const gb = b.groupName || "";
        if (!ga && !gb) return 0;
        if (!ga) return 1;
        if (!gb) return -1;
        return ga.localeCompare(gb, "zh-CN");
      },
      render: (_, row) => {
        if (row.groupName) {
          return (
            <Tooltip title={`${row.autoGrouped ? "按规则自动归组" : "手动分组"} · 点击修改分组`}>
              <Tag
                color={row.groupColor || "blue"}
                style={{ margin: 0, cursor: "pointer", whiteSpace: "nowrap" }}
                onClick={(e) => {
                  e.stopPropagation();
                  onBulkGroup([row.id]);
                }}
              >
                {row.groupName}
              </Tag>
            </Tooltip>
          );
        }
        return (
          <Tooltip title="点击手动归入分组">
            <Text
              type="secondary"
              style={{ fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" }}
              onClick={(e) => {
                e.stopPropagation();
                onBulkGroup([row.id]);
              }}
            >
              未分组
            </Text>
          </Tooltip>
        );
      },
    },
    {
      key: "masked",
      title: "密钥",
      dataIndex: "masked",
      width: colWidths.masked,
      onHeaderCell: () => headerCellProps("masked"),
      render: (value: string, row: KeyRow) => {
        if (!allowSecretCopy) {
          return (
            <Text code style={{ fontSize: 12, whiteSpace: "nowrap" }}>
              {value || "…"}
            </Text>
          );
        }
        const copied = copiedId === row.id;
        return (
          <Tooltip title={copied ? "已复制完整密钥" : "点击快速复制完整密钥"}>
            <button
              type="button"
              className="key-copy-chip"
              style={{ whiteSpace: "nowrap" }}
              onClick={(e) => {
                e.stopPropagation();
                handleQuickCopy(row);
              }}
            >
              <span>{value || "…"}</span>
              {copied ? (
                <CheckOutlined style={{ color: token.colorSuccess, fontSize: 11 }} />
              ) : (
                <CopyOutlined className="copy-icon" />
              )}
            </button>
          </Tooltip>
        );
      },
    },
    {
      key: "status",
      title: "状态",
      width: colWidths.status,
      onHeaderCell: () => headerCellProps("status"),
      render: (_, row) => {
        const state = stateOf(row);
        return (
          <Space size={4} wrap style={{ whiteSpace: "nowrap" }}>
            <Tag color={state.color} style={{ margin: 0 }}>
              {state.label}
            </Tag>
            {row.readOnly ? (
              <Tooltip title="只读 key 只能查用量和余额，不能调用模型">
                <Tag style={{ margin: 0 }}>只读</Tag>
              </Tooltip>
            ) : null}
          </Space>
        );
      },
    },
    {
      key: "limits",
      title: "限额规则",
      width: colWidths.limits,
      onHeaderCell: () => headerCellProps("limits"),
      render: (_, row) => {
        const limits = row.limits || [];
        if (!limits.length) return <Text type="secondary">不限</Text>;
        return (
          <div style={{ whiteSpace: "nowrap" }}>
            {limits.slice(0, 2).map((l, i) => (
              <div key={i} className="sub">
                {limitWord(l)}
              </div>
            ))}
            {limits.length > 2 ? <div className="sub">+{limits.length - 2}</div> : null}
          </div>
        );
      },
    },
    {
      key: "budget",
      title: "限额进度",
      width: colWidths.budget,
      onHeaderCell: () => headerCellProps("budget"),
      sorter: (a, b) => ratioOf(a) - ratioOf(b),
      render: (_, row) => {
        if (row.off) return <Text type="secondary">已停用</Text>;
        const budget = budgetDisplay(row.budget?.limits, row.budget?.binding);
        if (!budget) {
          if (!row.limits?.length) return <Text type="secondary">不限</Text>;
          return (
            <Tooltip title="限额读取超时，或网关还没认出这把 key。点「刷新」再试。">
              <Text type="secondary">限额未知</Text>
            </Tooltip>
          );
        }
        const color = budget.spent
          ? token.colorErrorText
          : budget.warning
            ? token.colorWarningText
            : undefined;
        return (
          <span style={{ color, whiteSpace: "nowrap" }}>
            {budget.spent ? "已用尽 · " : ""}
            {budget.text}
          </span>
        );
      },
    },
    ...(showUsage
      ? [
          {
            key: "calls",
            title: "调用",
            width: colWidths.calls,
            onHeaderCell: () => headerCellProps("calls"),
            align: "right" as const,
            sorter: (a: KeyRow, b: KeyRow) => (a.usage?.calls || 0) - (b.usage?.calls || 0),
            render: (_: unknown, row: KeyRow) => (
              <span style={{ whiteSpace: "nowrap" }}>
                {row.usage ? fmtNum(row.usage.calls) : <Text type="secondary">—</Text>}
              </span>
            ),
          },
          {
            key: "cost",
            title: "花费（估算）",
            width: colWidths.cost,
            onHeaderCell: () => headerCellProps("cost"),
            align: "right" as const,
            sorter: (a: KeyRow, b: KeyRow) => (a.usage?.cost || 0) - (b.usage?.cost || 0),
            render: (_: unknown, row: KeyRow) => {
              if (!row.usage) return <Text type="secondary">—</Text>;
              const unpriced = row.usage.unpriced || 0;
              return (
                <span style={{ whiteSpace: "nowrap" }}>
                  {fmtCost(row.usage.cost)}
                  {unpriced ? (
                    <Tooltip title={`含 ${unpriced} 次未计价调用，按 $0 计，实际花费可能更高`}>
                      <span style={{ color: token.colorWarningText }}> *</span>
                    </Tooltip>
                  ) : null}
                </span>
              );
            },
          },
        ]
      : []),
    {
      key: "actions",
      title: "操作",
      width: colWidths.actions,
      onHeaderCell: () => headerCellProps("actions"),
      align: "right",
      render: (_, row) => (
        <Space size={2} style={{ whiteSpace: "nowrap" }}>
          {allowSecretCopy ? (
            <Button type="link" size="small" onClick={() => onCopy(row)}>
              复制
            </Button>
          ) : null}
          <Button type="link" size="small" onClick={() => onEdit(row)}>
            详情
          </Button>
          <Button type="link" size="small" onClick={() => onUsage(row)}>
            用量
          </Button>
          <Tooltip
            title={row.default ? "默认共享 key 请在 magpie 的 Gateway 页面停用" : undefined}
          >
            <Button
              type="link"
              size="small"
              disabled={row.default}
              onClick={() => onToggle(row)}
            >
              {row.off ? "启用" : "停用"}
            </Button>
          </Tooltip>
        </Space>
      ),
    },
  ];

  const groupedSections = useMemo<GroupSection[]>(() => {
    const map = new Map<string, GroupSection>();
    const ensure = (id: string, label: string, color?: string, note?: string): GroupSection => {
      let sec = map.get(id);
      if (!sec) {
        sec = { id, label, color, note, rows: [], calls: 0, cost: 0 };
        map.set(id, sec);
      }
      return sec;
    };

    if (groupBy === "group") {
      // 按用户定义的分组顺序预建，确保排序稳定
      for (const g of keyGroups) {
        ensure(g.id, g.name, g.color || "blue", g.note);
      }
      for (const row of filtered) {
        const sec = row.groupId
          ? ensure(row.groupId, row.groupName || row.groupId, row.groupColor || "blue")
          : ensure("__ungrouped__", "未分组", "default");
        sec.rows.push(row);
        sec.calls += row.usage?.calls || 0;
        sec.cost += row.usage?.cost || 0;
      }
      // 隐藏空组，仅保留有数据的分组
      return [...map.values()].filter((s) => s.rows.length > 0);
    }

    if (groupBy === "status") {
      for (const row of filtered) {
        const st = stateOf(row);
        const budget = budgetDisplay(row.budget?.limits, row.budget?.binding);
        const ratio = ratioOf(row);
        let id = st.label;
        let label = st.label;
        let color: string = st.color;
        if (!row.off && st.label !== "已过期") {
          if (budget?.spent) {
            id = "exhausted";
            label = "限额已用尽";
            color = "red";
          } else if (ratio >= 0.8) {
            id = "near";
            label = "接近上限 (≥80%)";
            color = "orange";
          } else if (expiringSoon(row)) {
            id = "expiring";
            label = "7 天内到期";
            color = "gold";
          } else {
            id = "enabled";
            label = "启用中";
            color = "green";
          }
        }
        const sec = ensure(id, label, color);
        sec.rows.push(row);
        sec.calls += row.usage?.calls || 0;
        sec.cost += row.usage?.cost || 0;
      }
      return [...map.values()];
    }

    if (groupBy === "limit") {
      for (const row of filtered) {
        const limits = row.limits || [];
        const label = limits.length ? limits.map(limitWord).join(" · ") : "不限";
        const sec = ensure(label, label, limits.length ? "cyan" : "default");
        sec.rows.push(row);
        sec.calls += row.usage?.calls || 0;
        sec.cost += row.usage?.cost || 0;
      }
      return [...map.values()].sort((a, b) => b.rows.length - a.rows.length);
    }

    if (groupBy === "access") {
      for (const row of filtered) {
        let id = "full";
        let label = "完整权限";
        let color = "blue";
        if (row.default) {
          id = "default";
          label = "默认共享 key";
          color = "geekblue";
        } else if (row.readOnly) {
          id = "readonly";
          label = "只读";
          color = "default";
        } else if (row.issues) {
          id = "issuer";
          label = "可签发子 key";
          color = "purple";
        }
        const sec = ensure(id, label, color);
        sec.rows.push(row);
        sec.calls += row.usage?.calls || 0;
        sec.cost += row.usage?.cost || 0;
      }
      return [...map.values()];
    }

    // groupBy === "tag"
    for (const row of filtered) {
      const tags = row.tags?.length ? row.tags : ["__no_tag__"];
      for (const t of tags) {
        const isEmpty = t === "__no_tag__";
        const sec = ensure(t, isEmpty ? "无标签" : `#${t}`, isEmpty ? "default" : "geekblue");
        sec.rows.push(row);
        sec.calls += row.usage?.calls || 0;
        sec.cost += row.usage?.cost || 0;
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.id === "__no_tag__") return 1;
      if (b.id === "__no_tag__") return -1;
      return b.rows.length - a.rows.length;
    });
  }, [filtered, groupBy, keyGroups]);

  const toggleSection = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setAllCollapsed = (next: boolean) => {
    const map: Record<string, boolean> = {};
    for (const sec of groupedSections) map[sec.id] = next;
    setCollapsed(map);
  };

  const toggleSelectSection = (sec: GroupSection) => {
    const selectable = sec.rows.filter((r) => !r.default).map((r) => r.id);
    if (!selectable.length) return;
    const allSelected = selectable.every((id) => selected.includes(id));
    if (allSelected) {
      const drop = new Set(selectable);
      setSelected((prev) => prev.filter((id) => !drop.has(id)));
    } else {
      setSelected((prev) => [...new Set([...prev, ...selectable])]);
    }
  };

  const toggleSingleRow = (id: string, checked: boolean) => {
    setSelected((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  };

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const allSelectableFiltered = useMemo(
    () => filtered.filter((r) => !r.default).map((r) => r.id),
    [filtered],
  );
  const allFilteredSelected =
    allSelectableFiltered.length > 0 && allSelectableFiltered.every((id) => selectedSet.has(id));
  const someFilteredSelected =
    !allFilteredSelected && allSelectableFiltered.some((id) => selectedSet.has(id));

  // 单表 Grouped Mode：所有分组共享同一张 <table> 和表头，保证跨分组列宽像素级对齐。
  const groupedRows = useMemo<GroupedTableRow[]>(() => {
    const sortKey = groupedSort.order ? groupedSort.columnKey : undefined;
    const dir = groupedSort.order === "descend" ? -1 : 1;
    const compare = (a: KeyRow, b: KeyRow): number => {
      switch (sortKey) {
        case "name":
          return (a.name || "").localeCompare(b.name || "", "zh-CN") * dir;
        case "group": {
          const ga = a.groupName || "";
          const gb = b.groupName || "";
          if (!ga && !gb) return 0;
          if (!ga) return 1;
          if (!gb) return -1;
          return ga.localeCompare(gb, "zh-CN") * dir;
        }
        case "budget":
          return (ratioOf(a) - ratioOf(b)) * dir;
        case "calls":
          return ((a.usage?.calls || 0) - (b.usage?.calls || 0)) * dir;
        case "cost":
          return ((a.usage?.cost || 0) - (b.usage?.cost || 0)) * dir;
        default:
          return 0;
      }
    };

    const out: GroupedTableRow[] = [];
    for (const sec of groupedSections) {
      out.push({ __rowType: "group", __rowKey: `__grp__:${sec.id}`, section: sec });
      if (!collapsed[sec.id]) {
        const rows = sortKey ? [...sec.rows].sort(compare) : sec.rows;
        for (const r of rows) {
          out.push({ __rowType: "key", __rowKey: `${sec.id}::${r.id}`, keyRow: r });
        }
      }
    }
    return out;
  }, [groupedSections, collapsed, groupedSort]);

  const groupedColumns: NonNullable<TableProps<GroupedTableRow>["columns"]> = columns.map((col, idx) => {
    const colKey = String(col.key || "");
    const hasSorter = !!col.sorter;
    const origRender = col.render;
    const dataIndex = "dataIndex" in col ? col.dataIndex : undefined;

    return {
      key: col.key,
      title: col.title as React.ReactNode,
      width: col.width,
      align: col.align,
      onHeaderCell: () => headerCellProps(colKey),
      sorter: hasSorter ? true : undefined,
      sortOrder: hasSorter && groupedSort.columnKey === colKey ? groupedSort.order ?? null : null,
      onCell: (record: GroupedTableRow) => {
        if (record.__rowType === "group") {
          return idx === 0 ? { colSpan: columns.length } : { colSpan: 0 };
        }
        return {};
      },
      render: (_: unknown, record: GroupedTableRow, rowIndex: number) => {
        if (record.__rowType === "group") {
          if (idx !== 0) return null;
          const sec = record.section;
          const isCollapsed = !!collapsed[sec.id];
          return (
            <div className="notion-group-row-inner" onClick={() => toggleSection(sec.id)}>
              {isCollapsed ? (
                <CaretRightOutlined style={{ fontSize: 12, opacity: 0.65 }} />
              ) : (
                <CaretDownOutlined style={{ fontSize: 12, opacity: 0.65 }} />
              )}
              <Tag color={sec.color || "blue"} style={{ margin: 0 }}>
                {sec.label}
              </Tag>
              <span className="notion-group-count">{sec.rows.length}</span>
              {sec.note ? (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {sec.note}
                </Text>
              ) : null}
              <span style={{ flex: 1 }} />
              {showUsage ? (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {fmtNum(sec.calls)} 次 · {fmtCost(sec.cost)}
                </Text>
              ) : null}
            </div>
          );
        }
        const row = record.keyRow;
        const val = typeof dataIndex === "string" ? (row as unknown as Record<string, unknown>)[dataIndex] : undefined;
        return (origRender ? origRender(val, row, rowIndex) : val) as React.ReactNode;
      },
    };
  });

  const nothingToShow = !keys.length && !error && !query && !status;
  const emptyText = error
    ? "读不到 key 列表，见上方提示。"
    : query || status
      ? "没有符合筛选条件的 key。"
      : "还没有 key。点「新建 key」或「批量发 key」开始。";

  return (
    <div style={{ paddingBottom: 72 }}>
      <div
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          flexWrap: "wrap",
          marginBottom: 12,
        }}
      >
        <Button type="primary" icon={<PlusOutlined />} onClick={onNew}>
          新建 key
        </Button>
        <Button icon={<TeamOutlined />} onClick={onBatch}>
          批量发 key
        </Button>
        <Button icon={<FolderOutlined />} onClick={onManageGroups}>
          管理分组
        </Button>
        <Button onClick={onExport}>导出 CSV</Button>
        <Input
          value={query}
          allowClear
          prefix={<SearchOutlined />}
          placeholder="搜名称 / 分组 / 备注 / 密钥"
          style={{ width: 230 }}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
        <Select
          value={status}
          options={STATUS_FILTERS}
          onChange={(value: StatusFilter) => {
            setStatus(value);
            setPage(1);
          }}
          style={{ width: 132 }}
          aria-label="状态筛选"
        />
        <span style={{ flex: 1 }} />
        <Select
          value={period}
          options={PERIODS}
          onChange={onPeriod}
          style={{ width: 120 }}
          aria-label="用量区间"
        />
        <Button icon={<ReloadOutlined />} onClick={onRefresh} loading={loading}>
          刷新
        </Button>
        {updatedAt ? (
          <Text type="secondary" style={{ fontSize: 12 }}>
            更新于 {new Date(updatedAt).toLocaleTimeString("zh-CN", { hour12: false })}
          </Text>
        ) : null}
      </div>

      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message="读不到 key 列表"
          description={
            <span>
              {error}
              {keys.length ? " 下面是上一次成功加载的数据。" : ""}
            </span>
          }
          action={
            <Button size="small" onClick={onRefresh}>
              重试
            </Button>
          }
        />
      ) : null}

      {warning ? (
        <Alert type="warning" showIcon message={warning} style={{ marginBottom: 12 }} />
      ) : null}

      {attention.exhausted + attention.near + attention.expiring > 0 ? (
        <Space wrap size={[6, 6]} style={{ marginBottom: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            需要关注
          </Text>
          {attention.exhausted ? (
            <Tag color="red" style={{ margin: 0, cursor: "pointer" }} onClick={() => setStatus("exhausted")}>
              限额用尽 {attention.exhausted}
            </Tag>
          ) : null}
          {attention.near ? (
            <Tag color="orange" style={{ margin: 0, cursor: "pointer" }} onClick={() => setStatus("near")}>
              接近上限 {attention.near}
            </Tag>
          ) : null}
          {attention.expiring ? (
            <Tag color="gold" style={{ margin: 0, cursor: "pointer" }} onClick={() => setStatus("expiring")}>
              7 天内到期 {attention.expiring}
            </Tag>
          ) : null}
        </Space>
      ) : null}

      {keyGroups.length > 0 ? (
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            marginBottom: 12,
          }}
        >
          <Tag
            color={groupFilter === "" ? "processing" : undefined}
            style={{ margin: 0, cursor: "pointer", padding: "2px 8px" }}
            onClick={() => {
              setGroupFilter("");
              setPage(1);
            }}
          >
            全部 ({keys.length})
          </Tag>
          {keyGroups.map((g) => {
            const st = groupStats.map.get(g.id) || { count: 0, calls: 0, cost: 0 };
            const active = groupFilter === g.id;
            return (
              <Tag
                key={g.id}
                color={active ? g.color || "blue" : undefined}
                style={{
                  margin: 0,
                  cursor: "pointer",
                  padding: "2px 8px",
                  borderStyle: active ? "solid" : "dashed",
                }}
                onClick={() => {
                  setGroupFilter(active ? "" : g.id);
                  setPage(1);
                }}
              >
                {g.name} ({st.count})
                {showUsage && (st.calls > 0 || st.cost > 0) ? ` · ${fmtCost(st.cost)}` : ""}
              </Tag>
            );
          })}
          {groupStats.ungrouped.count > 0 ? (
            <Tag
              color={groupFilter === "__ungrouped__" ? "default" : undefined}
              style={{
                margin: 0,
                cursor: "pointer",
                padding: "2px 8px",
                borderStyle: groupFilter === "__ungrouped__" ? "solid" : "dashed",
              }}
              onClick={() => {
                setGroupFilter(groupFilter === "__ungrouped__" ? "" : "__ungrouped__");
                setPage(1);
              }}
            >
              未分组 ({groupStats.ungrouped.count})
              {showUsage && (groupStats.ungrouped.calls > 0 || groupStats.ungrouped.cost > 0)
                ? ` · ${fmtCost(groupStats.ungrouped.cost)}`
                : ""}
            </Tag>
          ) : null}
        </div>
      ) : null}

      <div className="notion-view-bar">
        <Segmented
          size="small"
          value={viewMode}
          onChange={(v) => setViewMode(v as ViewMode)}
          options={[
            { value: "table", label: "Table", icon: <TableOutlined /> },
            { value: "grouped", label: "Grouped Mode", icon: <AppstoreOutlined /> },
          ]}
        />
        {viewMode === "grouped" ? (
          <>
            <Space size={6}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                分组依据
              </Text>
              <Select
                size="small"
                value={groupBy}
                options={GROUP_BY_OPTIONS}
                style={{ width: 136 }}
                onChange={(v: GroupByField) => {
                  setGroupBy(v);
                  setCollapsed({});
                }}
              />
            </Space>
            {groupedSections.length > 1 ? (
              <Space size={4}>
                <Button size="small" type="text" onClick={() => setAllCollapsed(false)}>
                  全部展开
                </Button>
                <Button size="small" type="text" onClick={() => setAllCollapsed(true)}>
                  全部折叠
                </Button>
              </Space>
            ) : null}
            {groupBy === "group" && keyGroups.length === 0 ? (
              <Button size="small" type="link" onClick={onManageGroups} style={{ paddingInline: 4 }}>
                去配置自定义分组规则 →
              </Button>
            ) : null}
          </>
        ) : null}
        <span style={{ flex: 1 }} />
        {hasCustomWidths ? (
          <Button size="small" type="link" style={{ paddingInline: 4 }} onClick={() => setColWidths({})}>
            恢复自动列宽
          </Button>
        ) : null}
        <Text type="secondary" style={{ fontSize: 12 }}>
          共 {filtered.length} 把 key
          {viewMode === "grouped" ? ` · ${groupedSections.length} 个分组` : ""}
        </Text>
      </div>

      {viewMode === "table" ? (
        <Card styles={{ body: { padding: 0 } }}>
          <Table<KeyRow>
            className="keys-auto-table"
            rowKey="id"
            size="small"
            tableLayout="auto"
            components={{ header: { cell: ResizableHeaderCell } }}
            loading={loading}
            dataSource={filtered}
            columns={columns}
            rowSelection={{
              selectedRowKeys: selected,
              onChange: (next) => setSelected(next.map(String)),
              getCheckboxProps: (row) => ({ disabled: row.default }),
            }}
            pagination={{
              current: page,
              pageSize,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100],
              showTotal: (total) => `共 ${total} 把 key`,
              // Card 的 body padding 是 0，表格要通栏；分页器得自己留出左右边距，
              // 否则「条/页」选择器会贴在卡片边框上。
              styles: { root: { paddingInline: 16 } },
              onChange: (next, size) => {
                setPage(next);
                setPageSize(size);
              },
            }}
            scroll={{ x: "max-content" }}
            locale={{ emptyText: nothingToShow ? "还没有 key。点「新建 key」或「批量发 key」开始。" : emptyText }}
          />
        </Card>
      ) : groupedSections.length === 0 ? (
        <Card>
          <div style={{ textAlign: "center", padding: "24px 0" }}>
            <Text type="secondary">{emptyText}</Text>
          </div>
        </Card>
      ) : (
        <Card styles={{ body: { padding: 0 } }}>
          <Table<GroupedTableRow>
            className="keys-auto-table"
            rowKey="__rowKey"
            size="small"
            tableLayout="auto"
            components={{ header: { cell: ResizableHeaderCell } }}
            loading={loading}
            dataSource={groupedRows}
            columns={groupedColumns}
            rowClassName={(record) => (record.__rowType === "group" ? "notion-group-row" : "")}
            onChange={(_pagination, _filters, sorter) => {
              const s = Array.isArray(sorter) ? sorter[0] : sorter;
              setGroupedSort({
                columnKey: s?.columnKey ? String(s.columnKey) : undefined,
                order: s?.order || null,
              });
            }}
            rowSelection={{
              columnTitle: (
                <Checkbox
                  checked={allFilteredSelected}
                  indeterminate={someFilteredSelected}
                  disabled={allSelectableFiltered.length === 0}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelected((prev) => [...new Set([...prev, ...allSelectableFiltered])]);
                    } else {
                      const drop = new Set(allSelectableFiltered);
                      setSelected((prev) => prev.filter((id) => !drop.has(id)));
                    }
                  }}
                />
              ),
              renderCell: (_checked, record) => {
                if (record.__rowType === "group") {
                  const sec = record.section;
                  const selectable = sec.rows.filter((r) => !r.default).map((r) => r.id);
                  const pickedCount = selectable.filter((id) => selectedSet.has(id)).length;
                  const allPicked = selectable.length > 0 && pickedCount === selectable.length;
                  const somePicked = pickedCount > 0 && pickedCount < selectable.length;
                  return (
                    <Tooltip title={allPicked ? "取消全选本组" : "全选本组"}>
                      <Checkbox
                        checked={allPicked}
                        indeterminate={somePicked}
                        disabled={selectable.length === 0}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelectSection(sec)}
                      />
                    </Tooltip>
                  );
                }
                const row = record.keyRow;
                return (
                  <Checkbox
                    checked={selectedSet.has(row.id)}
                    disabled={row.default}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => toggleSingleRow(row.id, e.target.checked)}
                  />
                );
              },
            }}
            pagination={false}
            scroll={{ x: "max-content" }}
          />
        </Card>
      )}

      {selected.length ? (
        <div
          className="floating-bulk-bar"
          style={{
            background: token.colorBgElevated,
            borderColor: token.colorBorderSecondary,
            boxShadow: token.boxShadowSecondary,
          }}
        >
          <Text strong style={{ marginRight: 4, whiteSpace: "nowrap" }}>
            已选 {selected.length} 把
          </Text>
          <Button size="small" onClick={() => runBulk("on")}>
            启用
          </Button>
          <Button size="small" onClick={() => runBulk("off")}>
            停用
          </Button>
          <Button
            size="small"
            onClick={() => {
              const ids = selected.filter((id) => !keys.find((key) => key.id === id)?.default);
              if (ids.length) onBulkLimits(ids);
            }}
          >
            设限额
          </Button>
          <Button
            size="small"
            onClick={() => {
              const ids = selected.filter((id) => !keys.find((key) => key.id === id)?.default);
              if (ids.length) onBulkTemplate(ids);
            }}
          >
            套模板
          </Button>
          <Button size="small" onClick={() => onBulkGroup(selected)}>
            归组
          </Button>
          <Button size="small" danger onClick={() => runBulk("delete")}>
            删除
          </Button>
          <Button size="small" type="link" onClick={() => setSelected([])}>
            取消选择
          </Button>
        </div>
      ) : null}
    </div>
  );
}
