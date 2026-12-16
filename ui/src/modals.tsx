import React from "react";
import {
  Alert,
  Button,
  Checkbox,
  Col,
  DatePicker,
  Input,
  InputNumber,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import type { TableProps } from "antd";
import dayjs from "dayjs";

import LimitEditor from "./components/LimitEditor";
import ModelField from "./components/ModelField";
import { blankLimits, budgetWindow, fmtCost, fmtDate, fmtNum, readLimits, toLimitRows } from "./format";
import type {
  BatchPayload,
  CatalogModel,
  IssuedKey,
  KeyGroup,
  KeyPayload,
  KeyRow,
  Limit,
  LimitRow,
  Template,
  TemplateItem,
} from "./types";

const { Text } = Typography;

function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div style={{ marginBottom: 6 }}>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {children}
      </Text>
      {hint ? (
        <Text type="secondary" style={{ fontSize: 12, opacity: 0.75 }}>
          {" "}
          {hint}
        </Text>
      ) : null}
    </div>
  );
}

function Err({ text }: { text: string }) {
  if (!text) return null;
  return <Alert type="error" showIcon message={text} style={{ marginTop: 12 }} />;
}

const expiresBody = (value: string): string | null =>
  value ? `${value}T23:59:59` : null;

function templateOptions(templates: TemplateItem[]) {
  return [
    { value: "", label: "不用模板" },
    ...templates.map((t) => ({ value: t.id, label: t.name })),
  ];
}

interface CommonProps {
  providers: string[];
  groups: CatalogModel[];
}

// ---------- 新建单个 key ----------

interface KeyModalProps extends CommonProps {
  open: boolean;
  templates: TemplateItem[];
  onClose(): void;
  onSubmit(body: KeyPayload): Promise<void>;
}

interface KeyForm {
  name: string;
  expires: string;
  models: string;
  accounts: string;
  limits: LimitRow[];
  readOnly: boolean;
  quotas: boolean;
  issues: boolean;
  off: boolean;
  templateId: string;
}

const blankKey = (): KeyForm => ({
  name: "",
  expires: "",
  models: "",
  accounts: "",
  limits: blankLimits(),
  readOnly: false,
  quotas: false,
  issues: false,
  off: false,
  templateId: "",
});

export function KeyModal({ open, onClose, onSubmit, templates, providers, groups }: KeyModalProps) {
  const [form, setForm] = React.useState<KeyForm>(blankKey);
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setForm(blankKey());
      setErr("");
      setBusy(false);
    }
  }, [open]);

  const set = (patch: Partial<KeyForm>) => setForm((f) => ({ ...f, ...patch }));

  const pickTemplate = (id: string) => {
    const tpl = templates.find((x) => x.id === id)?.template;
    set({
      templateId: id,
      ...(tpl
        ? {
            models: (tpl.models || []).join(", "),
            accounts: (tpl.accounts || []).join(", "),
            limits: toLimitRows(tpl.limits),
            readOnly: !!tpl.readOnly,
            quotas: !!tpl.quotas,
            issues: !!tpl.issues,
            expires: tpl.expiresInDays
              ? dayjs().add(tpl.expiresInDays, "day").format("YYYY-MM-DD")
              : "",
          }
        : {}),
    });
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await onSubmit({
        name: form.name,
        expires: expiresBody(form.expires),
        models: form.models,
        accounts: form.accounts,
        limits: readLimits(form.limits),
        readOnly: form.readOnly,
        quotas: form.quotas,
        issues: form.issues,
        off: form.off,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="新建 key"
      width={640}
      onCancel={onClose}
      maskClosable={false}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} onClick={submit}>
            创建
          </Button>
        </Space>
      }
    >
      <Row gutter={12}>
        <Col span={12}>
          <Label>名称</Label>
          <Input
            value={form.name}
            maxLength={120}
            placeholder="team-a-01"
            onChange={(e) => set({ name: e.target.value })}
            onPressEnter={submit}
          />
        </Col>
        <Col span={6}>
          <Label>到期</Label>
          <DatePicker
            style={{ width: "100%" }}
            value={form.expires ? dayjs(form.expires) : null}
            onChange={(d) => set({ expires: d ? d.format("YYYY-MM-DD") : "" })}
          />
        </Col>
        <Col span={6}>
          <Label>模板</Label>
          <Select
            style={{ width: "100%" }}
            value={form.templateId}
            options={templateOptions(templates)}
            onChange={pickTemplate}
          />
        </Col>
      </Row>

      <div style={{ marginTop: 14 }}>
        <Text strong>权限配置</Text>
      </div>

      <div style={{ marginTop: 12 }}>
        <Label hint="（provider/* 表示整个厂商）">能用模型</Label>
        <ModelField
          value={form.models}
          onChange={(models) => set({ models })}
          providers={providers}
          groups={groups}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label hint="（逗号分隔；留空 = 不限）">上游账号</Label>
        <Input
          value={form.accounts}
          placeholder="openai/acct_xxx, anthropic/…"
          onChange={(e) => set({ accounts: e.target.value })}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label hint="（tokens 和美元都填 0 表示这条不限）">限额</Label>
        <LimitEditor rows={form.limits} onChange={(limits) => set({ limits })} />
      </div>

      <Space size={16} wrap style={{ marginTop: 14 }}>
        <Tooltip title="只读 key 只能查用量和余额，不能调用任何模型或写接口。">
          <Checkbox checked={form.readOnly} onChange={(e) => set({ readOnly: e.target.checked })}>
            只读
          </Checkbox>
        </Tooltip>
        <Checkbox checked={form.quotas} onChange={(e) => set({ quotas: e.target.checked })}>
          允许查看上游账号余额
        </Checkbox>
        <Checkbox checked={form.issues} onChange={(e) => set({ issues: e.target.checked })}>
          允许签发子 key
        </Checkbox>
        <Checkbox checked={form.off} onChange={(e) => set({ off: e.target.checked })}>
          先停用
        </Checkbox>
      </Space>

      <Err text={err} />
    </Modal>
  );
}

// ---------- 批量 ----------

interface BatchModalProps extends CommonProps {
  open: boolean;
  templates: TemplateItem[];
  initialTemplateId?: string | null;
  onClose(): void;
  onSubmit(body: BatchPayload): Promise<void>;
}

interface BatchForm {
  count: number;
  prefix: string;
  start: number;
  models: string;
  accounts: string;
  limits: LimitRow[];
  days: number;
  readOnly: boolean;
  quotas: boolean;
  issues: boolean;
  off: boolean;
  templateId: string;
}

const blankBatch = (): BatchForm => ({
  count: 5,
  prefix: "",
  start: 1,
  models: "",
  accounts: "",
  limits: blankLimits(),
  days: 0,
  readOnly: false,
  quotas: false,
  issues: false,
  off: false,
  templateId: "",
});

export function BatchModal({
  open,
  onClose,
  onSubmit,
  templates,
  providers,
  groups,
  initialTemplateId,
}: BatchModalProps) {
  const [form, setForm] = React.useState<BatchForm>(blankBatch);
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    // 从模板页点「用这个模板发 key」进来时，直接把模板填好。
    const picked = initialTemplateId
      ? templates.find((t) => t.id === initialTemplateId)?.template
      : null;
    if (!picked) {
      setForm(blankBatch());
    } else {
      setForm({
        ...blankBatch(),
        templateId: initialTemplateId || "",
        models: (picked.models || []).join(", "),
        accounts: (picked.accounts || []).join(", "),
        limits: toLimitRows(picked.limits),
        days: picked.expiresInDays || 0,
        readOnly: !!picked.readOnly,
        quotas: !!picked.quotas,
        issues: !!picked.issues,
      });
    }
    setErr("");
    setBusy(false);
  }, [open, initialTemplateId, templates]);

  const set = (patch: Partial<BatchForm>) => setForm((f) => ({ ...f, ...patch }));

  const pickTemplate = (id: string) => {
    if (!id) {
      // 选回「不用模板」要把模板带进来的权限配置清掉，否则会以为没套模板、
      // 实际仍按上一份模板发。
      setForm((f) => ({ ...blankBatch(), count: f.count, prefix: f.prefix, start: f.start }));
      return;
    }
    const tpl = templates.find((x) => x.id === id)?.template;
    set({
      templateId: id,
      ...(tpl
        ? {
            models: (tpl.models || []).join(", "),
            accounts: (tpl.accounts || []).join(", "),
            limits: toLimitRows(tpl.limits),
            days: tpl.expiresInDays || 0,
            readOnly: !!tpl.readOnly,
            quotas: !!tpl.quotas,
            issues: !!tpl.issues,
          }
        : {}),
    });
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await onSubmit({
        count: Number(form.count || 1),
        namePrefix: form.prefix,
        startAt: Number(form.start || 1),
        off: form.off,
        template: {
          models: form.models,
          accounts: form.accounts,
          limits: readLimits(form.limits),
          expiresInDays: form.days ? Number(form.days) : undefined,
          readOnly: form.readOnly,
          quotas: form.quotas,
          issues: form.issues,
        },
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="批量发 key"
      width={660}
      onCancel={onClose}
      maskClosable={false}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} onClick={submit}>
            开始生成
          </Button>
        </Space>
      }
    >
      <Row gutter={12}>
        <Col span={6}>
          <Label>数量</Label>
          <InputNumber
            style={{ width: "100%" }}
            min={1}
            max={100}
            controls={false}
            value={form.count}
            onChange={(count) => set({ count: Number(count ?? 1) })}
          />
        </Col>
        <Col span={9}>
          <Label>名称前缀</Label>
          <Input
            value={form.prefix}
            placeholder="team-a"
            onChange={(e) => set({ prefix: e.target.value })}
            onPressEnter={submit}
          />
        </Col>
        <Col span={4}>
          <Label>起始编号</Label>
          <InputNumber
            style={{ width: "100%" }}
            min={1}
            controls={false}
            value={form.start}
            onChange={(start) => set({ start: Number(start ?? 1) })}
          />
        </Col>
        <Col span={5}>
          <Label>模板</Label>
          <Select
            style={{ width: "100%" }}
            value={form.templateId}
            options={templateOptions(templates)}
            onChange={pickTemplate}
          />
        </Col>
      </Row>

      <div style={{ marginTop: 14 }}>
        <Text strong>权限配置</Text>
      </div>

      <div style={{ marginTop: 12 }}>
        <Label>能用模型</Label>
        <ModelField
          value={form.models}
          onChange={(models) => set({ models })}
          providers={providers}
          groups={groups}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label hint="（逗号分隔；留空 = 不限）">上游账号</Label>
        <Input
          value={form.accounts}
          placeholder="openai/acct_xxx, anthropic/…"
          onChange={(e) => set({ accounts: e.target.value })}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label hint="（tokens 和美元都填 0 表示这条不限）">限额</Label>
        <LimitEditor rows={form.limits} onChange={(limits) => set({ limits })} />
      </div>

      <Row gutter={12} style={{ marginTop: 14 }}>
        <Col span={8}>
          <Label>有效期（天）</Label>
          <InputNumber
            style={{ width: "100%" }}
            min={1}
            max={3650}
            controls={false}
            placeholder="留空 = 不过期"
            value={form.days || null}
            onChange={(days) => set({ days: Number(days ?? 0) })}
          />
        </Col>
        <Col span={16} style={{ display: "flex", alignItems: "flex-end", paddingBottom: 4 }}>
          <Space size={16} wrap>
            <Tooltip title="只读 key 只能查用量和余额，不能调用任何模型或写接口。">
              <Checkbox checked={form.readOnly} onChange={(e) => set({ readOnly: e.target.checked })}>
                只读
              </Checkbox>
            </Tooltip>
            <Checkbox checked={form.quotas} onChange={(e) => set({ quotas: e.target.checked })}>
              允许查看上游账号余额
            </Checkbox>
            <Checkbox checked={form.issues} onChange={(e) => set({ issues: e.target.checked })}>
              允许签发子 key
            </Checkbox>
            <Checkbox checked={form.off} onChange={(e) => set({ off: e.target.checked })}>
              先停用
            </Checkbox>
          </Space>
        </Col>
      </Row>
      <Err text={err} />
    </Modal>
  );
}

// ---------- 一次性密钥 ----------

interface IssuedProps {
  open: boolean;
  keys: IssuedKey[];
  onClose(): void;
  onCopy(text: string): void;
  onExport(): void;
}

export function IssuedModal({ open, keys, onClose, onCopy, onExport }: IssuedProps) {
  const columns: TableProps<IssuedKey>["columns"] = [
    { title: "名称", dataIndex: "name", width: 180 },
    {
      title: "密钥",
      dataIndex: "secret",
      render: (value: string) => (
        <Text code style={{ wordBreak: "break-all" }}>
          {value}
        </Text>
      ),
    },
    {
      title: "",
      width: 80,
      align: "right",
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => onCopy(row.secret)}>
          复制
        </Button>
      ),
    },
  ];

  return (
    <Modal
      open={open}
      title="新 key 已生成"
      width={780}
      onCancel={onClose}
      maskClosable={false}
      destroyOnHidden
      footer={
        <div style={{ display: "flex", gap: 8 }}>
          <Button onClick={() => onCopy(keys.map((k) => `${k.name},${k.secret}`).join("\n"))}>
            复制全部
          </Button>
          <Button onClick={onExport}>导出 CSV</Button>
          <span style={{ flex: 1 }} />
          <Button type="primary" onClick={onClose}>
            我已保存
          </Button>
        </div>
      }
    >
      <Table<IssuedKey>
        size="small"
        rowKey="secret"
        dataSource={keys}
        columns={columns}
        pagination={false}
        scroll={{ y: 320 }}
      />
      <Alert
        type="warning"
        showIcon
        message="密钥只在这里显示一次，关掉之前先复制或导出。"
        style={{ marginTop: 12 }}
      />
    </Modal>
  );
}

// ---------- 详情 ----------

interface DetailProps extends CommonProps {
  open: boolean;
  record: KeyRow | null;
  keyGroups: KeyGroup[];
  allowSecretCopy: boolean;
  onClose(): void;
  onSave(body: KeyPayload): Promise<void>;
  onRotate(): void;
  onResetLimits(): void;
  onDelete(): void;
  onCopySecret(): void;
}

interface DetailForm {
  name: string;
  expires: string;
  models: string;
  accounts: string;
  limits: LimitRow[];
  off: boolean;
  readOnly: boolean;
  quotas: boolean;
  issues: boolean;
  groupId: string;
  tags: string;
  note: string;
}

function detailForm(key: KeyRow | null): DetailForm {
  return {
    name: key?.name || "",
    expires: key?.expires ? key.expires.slice(0, 10) : "",
    models: (key?.models || []).join(", "),
    accounts: (key?.accounts || []).join(", "),
    limits: toLimitRows(key?.limits),
    off: !!key?.off,
    readOnly: !!key?.readOnly,
    quotas: !!key?.quotas,
    issues: !!key?.issues,
    groupId: key?.manualGroupId || "",
    tags: (key?.tags || []).join(", "),
    note: key?.note || "",
  };
}

export function DetailModal({
  open,
  record,
  keyGroups,
  allowSecretCopy,
  onClose,
  onSave,
  onRotate,
  onResetLimits,
  onDelete,
  onCopySecret,
  providers,
  groups,
}: DetailProps) {
  const [form, setForm] = React.useState<DetailForm>(() => detailForm(record));
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [confirmClose, setConfirmClose] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setForm(detailForm(record));
      setErr("");
      setBusy(false);
      setConfirmClose(false);
    }
  }, [open, record]);

  if (!record) return null;
  const isDefault = !!record.default;
  const set = (patch: Partial<DetailForm>) => setForm((f) => ({ ...f, ...patch }));
  // 点关闭时如果表单改过，先确认一次：这个弹窗里的改动没有自动保存。
  const dirty = JSON.stringify(form) !== JSON.stringify(detailForm(record));
  const requestClose = () => {
    if (busy) return;
    if (!dirty) {
      onClose();
      return;
    }
    setConfirmClose(true);
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const body: KeyPayload = {
        limits: readLimits(form.limits),
        models: form.models,
        accounts: form.accounts,
        quotas: form.quotas,
        issues: form.issues,
        groupId: form.groupId,
        tags: form.tags,
        note: form.note,
        ...(isDefault ? {} : { name: form.name, off: form.off, readOnly: form.readOnly }),
      };
      // 没动到期时间就不发：已过期的 key 也能保存，日期不会被改写成过去。
      const before = record.expires ? record.expires.slice(0, 10) : "";
      if (form.expires !== before) body.expires = expiresBody(form.expires);
      await onSave(body);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        title={record.name || "(未命名)"}
        width={680}
        onCancel={requestClose}
        maskClosable={false}
        destroyOnHidden
        footer={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Tooltip title={isDefault ? "默认共享 key 请到 magpie 的 Gateway 页面删除" : undefined}>
              <Button danger onClick={onDelete} disabled={isDefault}>
                删除
              </Button>
            </Tooltip>
            <Button onClick={onResetLimits}>清零已用量</Button>
            <Tooltip title={isDefault ? "默认共享 key 请到 magpie 的 Gateway 页面轮换" : undefined}>
              <Button onClick={onRotate} disabled={isDefault}>
                轮换密钥
              </Button>
            </Tooltip>
            {allowSecretCopy ? <Button onClick={onCopySecret}>复制密钥</Button> : null}
            <span style={{ flex: 1 }} />
            <Button onClick={requestClose}>关闭</Button>
            <Button type="primary" loading={busy} onClick={save}>
              保存
            </Button>
          </div>
        }
      >
      <div style={{ marginBottom: 14 }}>
        <Text code>{record.masked}</Text>
        <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
          id {record.id}
          {isDefault ? " · 默认共享 key" : ""}
        </Text>
      </div>

      <Row gutter={12}>
        <Col span={12}>
          <Label>{isDefault ? "名称（默认共享 key 改名请去 magpie）" : "名称"}</Label>
          <Input
            value={form.name}
            disabled={isDefault}
            onChange={(e) => set({ name: e.target.value })}
            onPressEnter={save}
          />
        </Col>
        <Col span={6}>
          <Label hint={isDefault ? "（默认共享 key 的到期由 magpie 管理）" : undefined}>到期</Label>
          <DatePicker
            style={{ width: "100%" }}
            disabled={isDefault}
            value={form.expires ? dayjs(form.expires) : null}
            onChange={(d) => set({ expires: d ? d.format("YYYY-MM-DD") : "" })}
          />
        </Col>
        <Col span={6}>
          <Label>状态</Label>
          <Select
            style={{ width: "100%" }}
            disabled={isDefault}
            value={form.off ? "off" : "on"}
            options={[
              { value: "on", label: "启用" },
              { value: "off", label: "停用" },
            ]}
            onChange={(v: string) => set({ off: v === "off" })}
          />
        </Col>
      </Row>

      <Row gutter={12} style={{ marginTop: 12 }}>
        <Col span={8}>
          <Label hint={record.autoGrouped && !form.groupId ? `（当前自动归入：${record.groupName}）` : undefined}>
            分组
          </Label>
          <Select
            style={{ width: "100%" }}
            value={form.groupId}
            options={[
              { value: "", label: record.autoGrouped ? `自动匹配（${record.groupName}）` : "不手动指定（按规则自动）" },
              ...keyGroups.map((g) => ({ value: g.id, label: g.name })),
            ]}
            onChange={(v: string) => set({ groupId: v })}
          />
        </Col>
        <Col span={8}>
          <Label hint="（逗号分隔）">标签</Label>
          <Input
            value={form.tags}
            placeholder="prod, claude"
            onChange={(e) => set({ tags: e.target.value })}
          />
        </Col>
        <Col span={8}>
          <Label>备注</Label>
          <Input
            value={form.note}
            maxLength={200}
            placeholder="设备 / 用途说明"
            onChange={(e) => set({ note: e.target.value })}
          />
        </Col>
      </Row>

      {(record.concurrency != null ||
        record.sessions != null ||
        record.tier ||
        record.routing ||
        record.redact !== undefined ||
        record.admin ||
        record.mcp?.length) ? (
        <div style={{ marginTop: 12 }}>
          <Label hint="（由 magpie 原生管理，保存时原样保留）">高级网关属性</Label>
          <Space size={6} wrap>
            {record.concurrency != null ? <Tag>并发: {record.concurrency}</Tag> : null}
            {record.sessions != null ? <Tag>会话: {record.sessions}</Tag> : null}
            {record.tier ? <Tag>层级: {record.tier}</Tag> : null}
            {record.routing ? <Tag>路由: {record.routing}</Tag> : null}
            {record.redact !== undefined ? <Tag>脱敏: {String(record.redact)}</Tag> : null}
            {record.admin ? <Tag color="purple">Admin: {record.admin}</Tag> : null}
            {record.mcp?.length ? <Tag>MCP: {record.mcp.join(", ")}</Tag> : null}
          </Space>
        </div>
      ) : null}

      <div style={{ marginTop: 14 }}>
        <Label>限额</Label>
        <LimitEditor rows={form.limits} onChange={(limits) => set({ limits })} />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label>当前用量</Label>
        {record.off ? (
          <Text type="secondary">已停用，网关不统计用量。</Text>
        ) : record.budget?.limits?.length ? (
          <div
            style={{
              border: "1px solid rgba(128,128,128,.25)",
              borderRadius: 8,
              padding: "6px 10px",
            }}
          >
            {record.budget.limits.map((l, i) => (
              <div key={i} className="sub" style={{ lineHeight: 1.8 }}>
                {budgetWindow(l)} ·{" "}
                {l.costLimit
                  ? `${fmtCost(l.cost)} / ${fmtCost(l.costLimit)}`
                  : `${fmtNum(l.tokens)} / ${fmtNum(l.tokenLimit)} tok`}
                {l.reset ? ` · ${fmtDate(l.reset)} 重置` : ""}
                {l.spent ? " · 已用尽" : ""}
                {l.unpriced ? ` · ${fmtNum(l.unpriced)} 次未计价` : ""}
              </div>
            ))}
          </div>
        ) : record.limits?.length ? (
          <Text type="secondary">用量暂时取不到（网关连不上或还没认出这把 key）。</Text>
        ) : (
          <Text type="secondary">不限</Text>
        )}
      </div>

      <div style={{ marginTop: 14 }}>
        <Label>模型</Label>
        <ModelField
          value={form.models}
          onChange={(models) => set({ models })}
          providers={providers}
          groups={groups}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label hint="（逗号分隔；留空 = 不限）">上游账号</Label>
        <Input
          value={form.accounts}
          placeholder="openai/acct_xxx, anthropic/…"
          onChange={(e) => set({ accounts: e.target.value })}
        />
      </div>

      <Space size={16} wrap style={{ marginTop: 14 }}>
        <Tooltip title="只读 key 只能查用量和余额，不能调用任何模型或写接口。">
          <Checkbox
            checked={form.readOnly}
            disabled={isDefault}
            onChange={(e) => set({ readOnly: e.target.checked })}
          >
            只读
          </Checkbox>
        </Tooltip>
        <Checkbox checked={form.quotas} onChange={(e) => set({ quotas: e.target.checked })}>
          允许查看上游账号余额
        </Checkbox>
        <Checkbox
          checked={form.issues}
          disabled={isDefault}
          onChange={(e) => set({ issues: e.target.checked })}
        >
          允许签发子 key
        </Checkbox>
      </Space>
      <Err text={err} />
      </Modal>
      <Modal
        open={confirmClose}
        title="放弃未保存的修改？"
        onCancel={() => setConfirmClose(false)}
        maskClosable={false}
        destroyOnHidden
        footer={
          <Space>
            <Button onClick={() => setConfirmClose(false)}>继续编辑</Button>
            <Button
              danger
              type="primary"
              onClick={() => {
                setConfirmClose(false);
                onClose();
              }}
            >
              放弃修改
            </Button>
          </Space>
        }
      >
        <div>「{record.name || record.id}」的改动还没保存，关闭后会丢失。</div>
      </Modal>
    </>
  );
}

// ---------- 模板 ----------

interface TemplateModalProps extends CommonProps {
  open: boolean;
  template: TemplateItem | null;
  onClose(): void;
  onSubmit(name: string, template: Template, id?: string): Promise<void>;
}

interface TemplateForm {
  name: string;
  models: string;
  accounts: string;
  limits: LimitRow[];
  days: number;
  readOnly: boolean;
  quotas: boolean;
  issues: boolean;
}

const blankTemplate = (): TemplateForm => ({
  name: "",
  models: "",
  accounts: "",
  limits: blankLimits(),
  days: 0,
  readOnly: false,
  quotas: false,
  issues: false,
});

export function TemplateModal({
  open,
  template,
  onClose,
  onSubmit,
  providers,
  groups,
}: TemplateModalProps) {
  const [form, setForm] = React.useState<TemplateForm>(blankTemplate);
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (!template) {
      setForm(blankTemplate());
    } else {
      const tpl = template.template;
      setForm({
        name: template.name,
        models: (tpl?.models || []).join(", "),
        accounts: (tpl?.accounts || []).join(", "),
        limits: toLimitRows(tpl?.limits),
        days: tpl?.expiresInDays || 0,
        readOnly: !!tpl?.readOnly,
        quotas: !!tpl?.quotas,
        issues: !!tpl?.issues,
      });
    }
    setErr("");
    setBusy(false);
  }, [open, template]);

  const set = (patch: Partial<TemplateForm>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await onSubmit(
        form.name,
        {
          models: form.models.split(/[\n,]/).map((s) => s.trim()).filter(Boolean),
          accounts: form.accounts.split(/[\n,]/).map((s) => s.trim()).filter(Boolean),
          limits: readLimits(form.limits),
          expiresInDays: form.days ? Number(form.days) : undefined,
          readOnly: form.readOnly,
          quotas: form.quotas,
          issues: form.issues,
        },
        template?.id,
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={template ? "编辑模板" : "新建模板"}
      width={620}
      onCancel={onClose}
      maskClosable={false}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} onClick={submit}>
            保存
          </Button>
        </Space>
      }
    >
      <Row gutter={12}>
        <Col span={14}>
          <Label>名称</Label>
          <Input
            value={form.name}
            maxLength={60}
            onChange={(e) => set({ name: e.target.value })}
            onPressEnter={submit}
          />
        </Col>
        <Col span={10}>
          <Label>有效期（天）</Label>
          <InputNumber
            style={{ width: "100%" }}
            min={1}
            max={3650}
            controls={false}
            value={form.days || null}
            onChange={(days) => set({ days: Number(days ?? 0) })}
          />
        </Col>
      </Row>

      <div style={{ marginTop: 14 }}>
        <Label>模型</Label>
        <ModelField
          value={form.models}
          onChange={(models) => set({ models })}
          providers={providers}
          groups={groups}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label hint="（逗号分隔；留空 = 不限）">上游账号</Label>
        <Input
          value={form.accounts}
          placeholder="openai/acct_xxx, anthropic/…"
          onChange={(e) => set({ accounts: e.target.value })}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <Label>限额</Label>
        <LimitEditor rows={form.limits} onChange={(limits) => set({ limits })} />
      </div>

      <Space size={16} style={{ marginTop: 14 }}>
        <Tooltip title="只读 key 只能查用量和余额，不能调用任何模型或写接口。">
          <Checkbox checked={form.readOnly} onChange={(e) => set({ readOnly: e.target.checked })}>
            只读
          </Checkbox>
        </Tooltip>
        <Checkbox checked={form.quotas} onChange={(e) => set({ quotas: e.target.checked })}>
          允许查看上游账号余额
        </Checkbox>
        <Checkbox checked={form.issues} onChange={(e) => set({ issues: e.target.checked })}>
          允许签发子 key
        </Checkbox>
      </Space>
      <Err text={err} />
    </Modal>
  );
}

// ---------- 确认 ----------

export interface ConfirmState {
  title: string;
  text: string;
  danger: boolean;
}

export function ConfirmModal({
  state,
  onDone,
}: {
  state: ConfirmState | null;
  onDone(ok: boolean): void;
}) {
  return (
    <Modal
      open={!!state}
      title={state?.title || "确认"}
      onCancel={() => onDone(false)}
      maskClosable={false}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={() => onDone(false)}>取消</Button>
          <Button danger={state?.danger !== false} type="primary" onClick={() => onDone(true)}>
            确定
          </Button>
        </Space>
      }
    >
      <div style={{ padding: "4px 0", whiteSpace: "pre-line" }}>{state?.text}</div>
    </Modal>
  );
}

// ---------- 手动复制 ----------

export function CopyModal({
  open,
  text,
  onClose,
}: {
  open: boolean;
  text: string;
  onClose(): void;
}) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const select = () => {
    ref.current?.focus();
    ref.current?.select();
  };
  React.useEffect(() => {
    if (open) setTimeout(select, 0);
  }, [open]);

  return (
    <Modal
      open={open}
      title="手动复制"
      width={520}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={select}>重新全选</Button>
          <Button type="primary" onClick={onClose}>
            关闭
          </Button>
        </Space>
      }
    >
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 12 }}
        message="这个页面跑在 magpie 的沙箱里，剪贴板被禁用。内容已经全选，按 ⌘C（Windows 上 Ctrl+C）复制。"
      />
      <textarea ref={ref} className="copybox" readOnly value={text} rows={5} />
    </Modal>
  );
}

// ---------- 导出结果 ----------

export function ExportModal({
  open,
  path,
  onClose,
  onCopy,
}: {
  open: boolean;
  path: string;
  onClose(): void;
  onCopy(text: string): void;
}) {
  return (
    <Modal
      open={open}
      title="已导出"
      width={560}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={() => onCopy(path)}>复制路径</Button>
          <Button type="primary" onClick={onClose}>
            好
          </Button>
        </Space>
      }
    >
      <Text type="secondary" style={{ fontSize: 12 }}>
        文件写在运行 magpie 的这台机器上：
      </Text>
      <div style={{ margin: "8px 0 12px" }}>
        <Text code style={{ wordBreak: "break-all" }}>
          {path}
        </Text>
      </div>
      <Alert
        type="info"
        showIcon
        message="沙箱页面不能直接下载文件。可以复制上面的路径，在 Finder 里按 ⌘⇧G 打开。"
      />
    </Modal>
  );
}

// ---------- 分组管理 ----------

const GROUP_COLORS = [
  { value: "blue", label: "蓝" },
  { value: "cyan", label: "青" },
  { value: "geekblue", label: "深蓝" },
  { value: "purple", label: "紫" },
  { value: "green", label: "绿" },
  { value: "gold", label: "金" },
  { value: "orange", label: "橙" },
  { value: "volcano", label: "红橙" },
  { value: "magenta", label: "品红" },
  { value: "default", label: "灰" },
];

// 与后端 lib/groups.mjs 对齐的轻量规则预览解析器
function splitPreviewRules(input: string): string[] {
  const out: string[] = [];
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

type RuleOp = "startsWith" | "contains" | "endsWith" | "equals" | "regex";

interface RuleDraft {
  uid: number;
  op: RuleOp;
  value: string;
}

const RULE_OP_OPTIONS: { value: RuleOp; label: string; placeholder: string }[] = [
  { value: "startsWith", label: "名称开头是", placeholder: "如 team-a- 或 bot-" },
  { value: "contains", label: "名称包含", placeholder: "如 prod 或 staging" },
  { value: "endsWith", label: "名称结尾是", placeholder: "如 -cli 或 -dev" },
  { value: "equals", label: "名称完全等于", placeholder: "如 workstation-01" },
  { value: "regex", label: "正则 / 通配 (高级)", placeholder: "如 /^srv\\d+-/i 或 re:-(cli|bot)$" },
];

function parseRuleToDraft(raw: string, uid: number): RuleDraft {
  const s = raw.trim();
  if (s.startsWith("re:") || (s.startsWith("/") && s.length >= 2 && s.lastIndexOf("/") > 0)) {
    return { uid, op: "regex", value: s };
  }
  if (s.startsWith("=")) {
    return { uid, op: "equals", value: s.slice(1).trim() };
  }
  if (s.startsWith("*") && s.endsWith("*") && s.length >= 3 && !s.slice(1, -1).includes("*") && !s.includes("?")) {
    return { uid, op: "contains", value: s.slice(1, -1) };
  }
  if (s.startsWith("*") && s.length >= 2 && !s.slice(1).includes("*") && !s.includes("?")) {
    return { uid, op: "endsWith", value: s.slice(1) };
  }
  if (s.includes("*") || s.includes("?")) {
    return { uid, op: "regex", value: s };
  }
  return { uid, op: "startsWith", value: s };
}

function serializeRuleDraft(d: RuleDraft): string {
  const v = d.value.trim();
  if (!v) return "";
  switch (d.op) {
    case "startsWith":
      return v;
    case "contains":
      return `*${v.replace(/^\*+|\*+$/g, "")}*`;
    case "endsWith":
      return `*${v.replace(/^\*+/, "")}`;
    case "equals":
      return `=${v.replace(/^=/, "")}`;
    case "regex":
      return v;
  }
}

interface SuggestedRule {
  op: RuleOp;
  value: string;
  rule: string;
  label: string;
  count: number;
}

// 从现有 key 名称中自动发现高频前缀和后缀，供小白一键点选
function suggestRulesFromKeys(keys: KeyRow[]): SuggestedRule[] {
  const names = keys.map((k) => (k.name || "").trim()).filter(Boolean);
  if (names.length < 2) return [];
  const prefixCounts = new Map<string, number>();
  const suffixCounts = new Map<string, number>();

  for (const name of names) {
    const parts = name.split(/[-_]/).filter(Boolean);
    if (parts.length >= 2) {
      const p1 = `${parts[0]}-`;
      if (name.toLowerCase().startsWith(p1.toLowerCase())) {
        prefixCounts.set(p1, (prefixCounts.get(p1) || 0) + 1);
      }
      if (parts.length >= 3) {
        const p2 = `${parts[0]}-${parts[1]}-`;
        if (name.toLowerCase().startsWith(p2.toLowerCase())) {
          prefixCounts.set(p2, (prefixCounts.get(p2) || 0) + 1);
        }
      }
      const last = `-${parts[parts.length - 1]}`;
      if (parts[parts.length - 1].length >= 2 && name.toLowerCase().endsWith(last.toLowerCase())) {
        suffixCounts.set(last, (suffixCounts.get(last) || 0) + 1);
      }
    }
  }

  // 如果更具体的前缀（如 team-a-us-）和短前缀（team-a-）命中数相同，优先保留更具体的
  const prefixes = [...prefixCounts.entries()]
    .filter(([, c]) => c >= 2)
    .filter(([p, c]) => {
      for (const [other, oc] of prefixCounts.entries()) {
        if (other !== p && other.startsWith(p) && oc === c) return false;
      }
      return true;
    })
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map<SuggestedRule>(([v, count]) => ({
      op: "startsWith",
      value: v,
      rule: v,
      label: `开头是 ${v}`,
      count,
    }));

  const suffixes = [...suffixCounts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map<SuggestedRule>(([v, count]) => ({
      op: "endsWith",
      value: v,
      rule: `*${v}`,
      label: `结尾是 ${v}`,
      count,
    }));

  return [...prefixes, ...suffixes];
}

function previewMatchRules(
  input: string,
  keys: KeyRow[],
): { matched: KeyRow[]; error: string; count: number } {
  const rules = splitPreviewRules(input);
  if (!rules.length) return { matched: [], error: "", count: 0 };
  const matchers: ((name: string) => boolean)[] = [];
  const validFlags = new Set(["i", "m", "s", "u"]);
  for (const rule of rules) {
    if (rule.startsWith("=")) {
      const val = rule.slice(1).trim().toLowerCase();
      if (!val) return { matched: [], error: "= 后面需要填写要完全匹配的名称", count: rules.length };
      matchers.push((name) => name.toLowerCase() === val);
    } else if (rule.startsWith("re:")) {
      const pattern = rule.slice(3);
      if (!pattern) return { matched: [], error: "re: 后面需要填写正则表达式", count: rules.length };
      try {
        const re = new RegExp(pattern, "i");
        matchers.push((name) => re.test(name));
      } catch (e) {
        return { matched: [], error: `正则有误（${rule}）：${e instanceof Error ? e.message : String(e)}`, count: rules.length };
      }
    } else if (rule.startsWith("/") && rule.length >= 2 && rule.lastIndexOf("/") > 0) {
      const last = rule.lastIndexOf("/");
      const pattern = rule.slice(1, last);
      const flags = rule.slice(last + 1);
      if (!pattern) return { matched: [], error: `正则不能为空：${rule}`, count: rules.length };
      for (const f of flags) {
        if (!validFlags.has(f)) {
          return { matched: [], error: `不支持的正则标志 "${f}"（仅支持 i/m/s/u）`, count: rules.length };
        }
      }
      try {
        const re = new RegExp(pattern, flags);
        matchers.push((name) => re.test(name));
      } catch (e) {
        return { matched: [], error: `正则有误（${rule}）：${e instanceof Error ? e.message : String(e)}`, count: rules.length };
      }
    } else if (rule.includes("*") || rule.includes("?")) {
      const escaped = rule.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
      const re = new RegExp(`^${escaped}$`, "i");
      matchers.push((name) => re.test(name));
    } else {
      const lower = rule.toLowerCase();
      matchers.push((name) => name.toLowerCase().startsWith(lower));
    }
  }
  const matched = keys.filter((k) => k.name && matchers.some((fn) => fn(k.name)));
  return { matched, error: "", count: rules.length };
}

function formatRuleBadge(rule: string): { label: string; kind?: string } {
  const s = rule.trim();
  if (s.startsWith("re:") || (s.startsWith("/") && s.lastIndexOf("/") > 0)) {
    return { label: s, kind: "正则" };
  }
  if (s.startsWith("=")) {
    return { label: `等于 ${s.slice(1).trim()}` };
  }
  if (s.startsWith("*") && s.endsWith("*") && s.length >= 3 && !s.slice(1, -1).includes("*") && !s.includes("?")) {
    return { label: `包含 ${s.slice(1, -1)}` };
  }
  if (s.startsWith("*") && s.length >= 2 && !s.slice(1).includes("*") && !s.includes("?")) {
    return { label: `结尾是 ${s.slice(1)}` };
  }
  if (s.includes("*") || s.includes("?")) {
    return { label: s, kind: "通配" };
  }
  return { label: `开头是 ${s}` };
}

export function GroupsModal({
  open,
  groups,
  keys,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean;
  groups: KeyGroup[];
  keys: KeyRow[];
  onClose(): void;
  onSave(body: { id?: string; name: string; color: string; prefixes: string; note?: string }): Promise<void>;
  onDelete(group: KeyGroup): Promise<void>;
}) {
  const [editingId, setEditingId] = React.useState("");
  const [name, setName] = React.useState("");
  const [color, setColor] = React.useState("blue");
  const [ruleMode, setRuleMode] = React.useState<"simple" | "raw">("simple");
  const nextUid = React.useRef(1);
  const [drafts, setDrafts] = React.useState<RuleDraft[]>([{ uid: 0, op: "startsWith", value: "" }]);
  const [prefixes, setPrefixes] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  const syncFromDrafts = (next: RuleDraft[]) => {
    setDrafts(next);
    setPrefixes(next.map(serializeRuleDraft).filter(Boolean).join("\n"));
  };

  const syncFromRaw = (raw: string) => {
    setPrefixes(raw);
    const parsed = splitPreviewRules(raw).map((r) => parseRuleToDraft(r, nextUid.current++));
    setDrafts(parsed.length ? parsed : [{ uid: nextUid.current++, op: "startsWith", value: "" }]);
  };

  const resetForm = () => {
    setEditingId("");
    setName("");
    setColor("blue");
    setRuleMode("simple");
    setDrafts([{ uid: nextUid.current++, op: "startsWith", value: "" }]);
    setPrefixes("");
    setNote("");
    setErr("");
  };

  React.useEffect(() => {
    if (open) resetForm();
  }, [open]);

  const startEdit = (g: KeyGroup) => {
    setEditingId(g.id);
    setName(g.name);
    setColor(g.color || "blue");
    const raw = (g.prefixes || []).join("\n");
    syncFromRaw(raw);
    setNote(g.note || "");
    setErr("");
  };

  const suggestions = React.useMemo(() => suggestRulesFromKeys(keys), [keys]);
  const existingRulesSet = React.useMemo(() => new Set(splitPreviewRules(prefixes)), [prefixes]);
  const preview = React.useMemo(() => previewMatchRules(prefixes, keys), [prefixes, keys]);

  const addDraftRow = (op: RuleOp = "startsWith", value = "") => {
    const cleaned = drafts.filter((d) => d.value.trim() !== "");
    syncFromDrafts([...cleaned, { uid: nextUid.current++, op, value }]);
  };

  const applySuggestion = (s: SuggestedRule) => {
    if (existingRulesSet.has(s.rule)) return;
    addDraftRow(s.op, s.value);
    if (!name.trim()) {
      const cleanName = s.value.replace(/^[-_]+|[-_]+$/g, "");
      if (cleanName) setName(cleanName);
    }
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await onSave({ ...(editingId ? { id: editingId } : {}), name, color, prefixes, note });
      resetForm();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="管理 Key 分组"
      width={760}
      onCancel={onClose}
      destroyOnHidden
      footer={<Button onClick={onClose}>关闭</Button>}
    >
      <div style={{ marginBottom: 12 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          分组保存在插件自己的 groups.json 中，不改动 magpie 原生配置。直接选「开头是 / 包含 / 结尾是 / 完全等于」就能自动归组（满足任意一条即命中），也可以切到「高级文本」写正则。
        </Text>
      </div>

      <Row gutter={8} align="bottom">
        <Col span={8}>
          <Label>{editingId ? "编辑分组名称" : "新分组名称"}</Label>
          <Input value={name} maxLength={40} placeholder="如 Oracle VPS" onChange={(e) => setName(e.target.value)} />
        </Col>
        <Col span={5}>
          <Label>颜色</Label>
          <Select style={{ width: "100%" }} value={color} options={GROUP_COLORS} onChange={setColor} />
        </Col>
        <Col span={7}>
          <Label>分组备注（可选）</Label>
          <Input value={note} maxLength={200} placeholder="设备 / 用途说明" onChange={(e) => setNote(e.target.value)} />
        </Col>
        <Col span={4}>
          <Space size={4}>
            <Button type="primary" loading={busy} disabled={!!preview.error} onClick={submit}>
              {editingId ? "更新" : "添加"}
            </Button>
            {editingId ? <Button onClick={resetForm}>取消</Button> : null}
          </Space>
        </Col>
      </Row>

      <div style={{ marginTop: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
          <Label hint="（满足任意一条即自动归入本组，留空则仅手动归组）">自动匹配规则</Label>
          <Segmented
            size="small"
            value={ruleMode}
            onChange={(v) => setRuleMode(v as "simple" | "raw")}
            options={[
              { value: "simple", label: "可视化向导" },
              { value: "raw", label: "高级文本 / 正则" },
            ]}
          />
        </div>

        {ruleMode === "simple" ? (
          <div>
            {drafts.map((d, idx) => {
              const meta = RULE_OP_OPTIONS.find((o) => o.value === d.op) || RULE_OP_OPTIONS[0];
              return (
                <div key={d.uid} className="rule-builder-row">
                  <Select
                    style={{ width: 168, flexShrink: 0 }}
                    value={d.op}
                    options={RULE_OP_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                    onChange={(nextOp: RuleOp) => {
                      const next = drafts.map((item, i) => (i === idx ? { ...item, op: nextOp } : item));
                      syncFromDrafts(next);
                    }}
                  />
                  <Input
                    value={d.value}
                    placeholder={meta.placeholder}
                    onChange={(e) => {
                      const next = drafts.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item));
                      syncFromDrafts(next);
                    }}
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    disabled={drafts.length === 1 && !d.value}
                    onClick={() => {
                      const next = drafts.filter((_, i) => i !== idx);
                      syncFromDrafts(next.length ? next : [{ uid: nextUid.current++, op: "startsWith", value: "" }]);
                    }}
                  >
                    移除
                  </Button>
                </div>
              );
            })}
            <Space size={8} wrap style={{ marginTop: 2 }}>
              <Button size="small" type="dashed" onClick={() => setDrafts([...drafts, { uid: nextUid.current++, op: "contains", value: "" }])}>
                + 添加一条条件
              </Button>
              {suggestions.length > 0 ? (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  快捷推荐：
                </Text>
              ) : null}
              {suggestions.map((s) => {
                const used = existingRulesSet.has(s.rule);
                return (
                  <button
                    key={s.rule}
                    type="button"
                    className="rule-suggest-chip"
                    disabled={used}
                    style={used ? { opacity: 0.4, cursor: "default" } : undefined}
                    onClick={() => applySuggestion(s)}
                  >
                    <span>+ {s.label}</span>
                    <span style={{ opacity: 0.6 }}>({s.count})</span>
                  </button>
                );
              })}
            </Space>
          </div>
        ) : (
          <Input.TextArea
            rows={3}
            value={prefixes}
            placeholder={"team-a-\n*prod*\n*-cli\n=workstation-01\n/^srv\\d+-/i"}
            onChange={(e) => syncFromRaw(e.target.value)}
          />
        )}

        {preview.error ? (
          <div style={{ marginTop: 6 }}>
            <Text type="danger" style={{ fontSize: 12 }}>
              {preview.error}
            </Text>
          </div>
        ) : preview.count > 0 ? (
          <div style={{ marginTop: 6 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              实时预览：将命中 <Text strong>{preview.matched.length}</Text> 把 key
              {preview.matched.length > 0
                ? `（${preview.matched
                    .slice(0, 6)
                    .map((k) => k.name)
                    .join("、")}${preview.matched.length > 6 ? "…" : ""}）`
                : "（当前没有匹配到 key，可调整关键词）"}
            </Text>
          </div>
        ) : null}
      </div>
      <Err text={err} />

      <div style={{ marginTop: 16 }}>
        <Table<KeyGroup>
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={groups}
          locale={{ emptyText: "还没有分组。上方点一个「快捷推荐」或填一条条件即可创建。" }}
          columns={[
            {
              title: "分组",
              dataIndex: "name",
              render: (_, g) => (
                <Space size={6}>
                  <Tag color={g.color || "blue"} style={{ margin: 0 }}>
                    {g.name}
                  </Tag>
                  {g.note ? (
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {g.note}
                    </Text>
                  ) : null}
                </Space>
              ),
            },
            {
              title: "自动匹配规则",
              dataIndex: "prefixes",
              render: (list: string[]) =>
                list?.length ? (
                  <Space size={4} wrap>
                    {list.map((p) => {
                      const b = formatRuleBadge(p);
                      return (
                        <Text key={p} code style={{ fontSize: 11 }}>
                          {b.kind ? `[${b.kind}] ` : ""}
                          {b.label}
                        </Text>
                      );
                    })}
                  </Space>
                ) : (
                  <Text type="secondary">仅手动归组</Text>
                ),
            },
            {
              title: "操作",
              width: 110,
              align: "right",
              render: (_, g) => (
                <Space size={2}>
                  <Button type="link" size="small" onClick={() => startEdit(g)}>
                    编辑
                  </Button>
                  <Button type="link" size="small" danger onClick={() => void onDelete(g)}>
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </div>
    </Modal>
  );
}

// ---------- 批量设限额 ----------

export function BulkLimitsModal({
  open,
  count,
  onClose,
  onSubmit,
}: {
  open: boolean;
  count: number;
  onClose(): void;
  onSubmit(limits: Limit[]): Promise<void>;
}) {
  const [limits, setLimits] = React.useState<LimitRow[]>(blankLimits);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setLimits(blankLimits());
      setBusy(false);
      setErr("");
    }
  }, [open]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await onSubmit(readLimits(limits));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`批量设置限额（${count} 把 key）`}
      width={600}
      onCancel={onClose}
      maskClosable={false}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} onClick={submit}>
            应用限额
          </Button>
        </Space>
      }
    >
      <div style={{ marginBottom: 10 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          会覆盖选中 key 的限额规则（保留相同周期窗口的起点）；全部填 0 或删空表示取消限额。
        </Text>
      </div>
      <LimitEditor rows={limits} onChange={setLimits} />
      <Err text={err} />
    </Modal>
  );
}

// ---------- 批量套模板 ----------

export function BulkTemplateModal({
  open,
  count,
  templates,
  onClose,
  onSubmit,
}: {
  open: boolean;
  count: number;
  templates: TemplateItem[];
  onClose(): void;
  onSubmit(templateId: string): Promise<void>;
}) {
  const [templateId, setTemplateId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setTemplateId(templates[0]?.id || "");
      setBusy(false);
      setErr("");
    }
  }, [open, templates]);

  const submit = async () => {
    if (busy || !templateId) return;
    setBusy(true);
    setErr("");
    try {
      await onSubmit(templateId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`批量套用模板（${count} 把 key）`}
      width={460}
      onCancel={onClose}
      maskClosable={false}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} disabled={!templateId} onClick={submit}>
            应用模板
          </Button>
        </Space>
      }
    >
      <Label>选择模板</Label>
      <Select
        style={{ width: "100%" }}
        value={templateId}
        placeholder="先在「模板」页创建一个模板"
        options={templates.map((t) => ({ value: t.id, label: t.name }))}
        onChange={setTemplateId}
      />
      <div style={{ marginTop: 8 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          会按模板覆盖选中 key 的模型、限额、只读/余额/签发权限和上游账号。
        </Text>
      </div>
      <Err text={err} />
    </Modal>
  );
}

// ---------- 批量归组 ----------

export function BulkGroupModal({
  open,
  count,
  groups,
  onClose,
  onSubmit,
}: {
  open: boolean;
  count: number;
  groups: KeyGroup[];
  onClose(): void;
  onSubmit(groupId: string): Promise<void>;
}) {
  const [groupId, setGroupId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setGroupId(groups[0]?.id || "");
      setBusy(false);
      setErr("");
    }
  }, [open, groups]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await onSubmit(groupId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`批量设置分组（${count} 把 key）`}
      width={440}
      onCancel={onClose}
      maskClosable={false}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} onClick={submit}>
            保存分组
          </Button>
        </Space>
      }
    >
      <Label>目标分组</Label>
      <Select
        style={{ width: "100%" }}
        value={groupId}
        options={[
          { value: "", label: "清除手动分组（恢复按前缀自动匹配）" },
          ...groups.map((g) => ({ value: g.id, label: g.name })),
        ]}
        onChange={setGroupId}
      />
      <Err text={err} />
    </Modal>
  );
}
