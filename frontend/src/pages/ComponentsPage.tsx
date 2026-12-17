import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Box,
  Typography,
  Paper,
  Chip,
  Collapse,
  ButtonBase,
  Divider,
  Stack,
  Grid,
} from "@mui/material";
import { api, AccessGrant, ComponentUsage, UsageRef } from "../api/client";
import { OpenInSalesforceButton } from "../components/OpenInSalesforceButton";
import { ExplainWithAi, ObjectFieldsExplorer } from "../components/ObjectFieldsExplorer";
import { deleteRiskFor, groupRefs } from "../components/usageFormat";

const LIST_HEIGHT = 420;
const USED_COLOR = "#14854F";
const UNUSED_COLOR = "#D8DEE7";

const LIST_HEIGHT_PX = `${LIST_HEIGHT}px`;

function UsageChip({ usedIn }: { usedIn: UsageRef[] }) {
  return usedIn.length > 0 ? (
    <Chip size="small" label={`Used (${usedIn.length})`} sx={{ bgcolor: "#E8F7EF", color: USED_COLOR, fontWeight: 700 }} />
  ) : (
    <Chip size="small" variant="outlined" label="Unused" sx={{ color: "text.secondary", borderColor: "divider" }} />
  );
}

const RISK_COLOR = { low: "#14854F", medium: "#EE9A12", high: "#D93A3F" } as const;

function RefList({ label, refs }: { label: string; refs: UsageRef[] }) {
  if (refs.length === 0) return null;
  return (
    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
      {label}: {groupRefs(refs).map((g) => `${g.names.length} ${g.label}`).join(", ")} —{" "}
      {refs.map((r) => `${r.name} (${r.type})`).join(", ")}
    </Typography>
  );
}

function AccessList({ access }: { access: AccessGrant[] }) {
  if (access.length === 0) return null;
  return (
    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
      Access: {access.map((a) => `${a.name} (${a.type} — ${a.level})`).join(", ")}
    </Typography>
  );
}

function UsageRow({
  name,
  usedIn,
  references = [],
  access = [],
  scanId,
  linkType,
  linkName,
  badge,
}: {
  name: string;
  usedIn: UsageRef[];
  references?: UsageRef[];
  access?: AccessGrant[];
  scanId: string;
  linkType: string;
  linkName: string;
  badge?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const risk = deleteRiskFor(usedIn);
  return (
    <Box sx={{ borderBottom: "1px solid", borderColor: "divider", px: 2 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <ButtonBase
          sx={{ flexGrow: 1, minWidth: 0, display: "flex", justifyContent: "flex-start", py: 1.25 }}
          onClick={() => setOpen((v) => !v)}
        >
          <Typography
            variant="body2"
            noWrap
            sx={{ minWidth: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 12.5 }}
          >
            {name}
          </Typography>
        </ButtonBase>
        {badge}
        <UsageChip usedIn={usedIn} />
        <OpenInSalesforceButton scanId={scanId} type={linkType} name={linkName} />
      </Box>
      <Collapse in={open}>
        <Box sx={{ pb: 1.5, borderLeft: "3px solid", borderLeftColor: RISK_COLOR[risk.level], pl: 1.25 }}>
          <Typography variant="caption" sx={{ fontWeight: 700, display: "block" }}>
            {risk.label}
          </Typography>
          {usedIn.length === 0 && references.length === 0 && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              No references found in scanned Apex, triggers, flows, or LWC — safe to delete.
            </Typography>
          )}
          <RefList label="Used in" refs={usedIn} />
          <RefList label="References" refs={references} />
          <AccessList access={access} />
          {open && <ExplainWithAi scanId={scanId} linkType={linkType} linkName={linkName} />}
        </Box>
      </Collapse>
    </Box>
  );
}

function ScrollableSection({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <Paper sx={{ height: "100%" }}>
      <Box sx={{ px: 2, py: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
        <Typography variant="subtitle1">{title}</Typography>
        <Chip size="small" label={count} sx={{ bgcolor: "action.selected", fontWeight: 700 }} />
      </Box>
      <Divider />
      <Box sx={{ maxHeight: LIST_HEIGHT_PX, overflowY: "auto" }}>{children}</Box>
    </Paper>
  );
}

function countUsage<T extends { usedIn: UsageRef[] }>(items: T[]) {
  return { used: items.filter((i) => i.usedIn.length > 0).length, unused: items.filter((i) => i.usedIn.length === 0).length };
}

const FLOW_CATEGORY_ORDER = [
  "Screen Flow",
  "Record-Triggered Flow",
  "Scheduled-Triggered Flow",
  "Platform Event-Triggered Flow",
  "Autolaunched Flow",
];

const APEX_CATEGORY_ORDER = ["Batch Class", "Future Class", "Queueable Class", "Test Class", "Apex Class"];

function groupByCategory<T extends { category: string }>(items: T[], order: string[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.category, [...(groups.get(item.category) || []), item]);
  return order.map((category) => ({ category, items: groups.get(category) || [] })).filter((g) => g.items.length > 0);
}

function CategoryGroup<T extends { usedIn: UsageRef[]; references: UsageRef[] }>({
  category,
  items,
  scanId,
  linkType,
  rowKey,
  rowName,
  rowLinkName,
}: {
  category: string;
  items: T[];
  scanId: string;
  linkType: string;
  rowKey: (item: T) => string;
  rowName: (item: T) => string;
  rowLinkName: (item: T) => string;
}) {
  const [open, setOpen] = useState(true);
  return (
    <Box>
      <ButtonBase
        onClick={() => setOpen((v) => !v)}
        sx={{ width: "100%", justifyContent: "space-between", px: 2, py: 0.75, bgcolor: "action.hover" }}
      >
        <Typography variant="caption" sx={{ fontWeight: 700 }}>
          {category} ({items.length})
        </Typography>
        <Typography variant="caption">{open ? "▾" : "▸"}</Typography>
      </ButtonBase>
      <Collapse in={open}>
        {items.map((item) => (
          <UsageRow
            key={rowKey(item)}
            name={rowName(item)}
            usedIn={item.usedIn}
            references={item.references}
            scanId={scanId}
            linkType={linkType}
            linkName={rowLinkName(item)}
          />
        ))}
      </Collapse>
    </Box>
  );
}

export function ComponentsPage({ scanId, initialSearch }: { scanId: string; initialSearch?: string }) {
  const usage = useQuery({
    queryKey: ["components", scanId],
    queryFn: () => api.get<ComponentUsage>(`/scans/${scanId}/components`).then((r) => r.data),
  });

  if (usage.isLoading) return <Typography sx={{ p: 4 }}>Loading...</Typography>;
  if (!usage.data) return <Typography sx={{ p: 4 }}>No component data yet.</Typography>;

  const allFields = usage.data.objects.flatMap((o) => o.fields);
  const chartData = [
    { name: "Objects", ...countUsage(usage.data.objects) },
    { name: "Fields", ...countUsage(allFields) },
    { name: "Classes", ...countUsage(usage.data.classes) },
    { name: "Triggers", ...countUsage(usage.data.triggers) },
    { name: "Flows", ...countUsage(usage.data.flows) },
    { name: "LWC", ...countUsage(usage.data.lwc) },
    { name: "VF Pages", ...countUsage(usage.data.visualforcePages) },
    { name: "VF Components", ...countUsage(usage.data.visualforceComponents) },
  ].map((d) => {
    const total = d.used + d.unused;
    return { ...d, total, usedPct: total ? (d.used / total) * 100 : 0, unusedPct: total ? (d.unused / total) * 100 : 0 };
  });

  const processBuilderFlows = usage.data.flows.filter((f) => f.category === "Process Builder");

  return (
    <Box sx={{ p: 4 }}>
      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12}>
          <Paper sx={{ p: 3 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
              <Typography variant="subtitle1">Used vs unused by type</Typography>
              <Stack direction="row" spacing={2.5}>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <Box sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: USED_COLOR }} />
                  <Typography variant="caption" color="text.secondary">Used</Typography>
                </Stack>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <Box sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: UNUSED_COLOR }} />
                  <Typography variant="caption" color="text.secondary">Unused</Typography>
                </Stack>
              </Stack>
            </Stack>
            {chartData.map((d, i) => (
              <Box
                key={d.name}
                sx={{
                  display: "grid",
                  gridTemplateColumns: "minmax(90px, 130px) minmax(0, 1fr) 130px",
                  alignItems: "center",
                  gap: 2.25,
                  py: 1.25,
                  borderTop: i === 0 ? "none" : "1px solid",
                  borderColor: "divider",
                }}
              >
                <Typography variant="body2">{d.name}</Typography>
                <Box sx={{ height: 8, borderRadius: 999, bgcolor: "#E9EDF2", overflow: "hidden" }}>
                  <Box
                    sx={{
                      height: "100%",
                      borderRadius: 999,
                      width: `${Math.max(d.usedPct, d.used > 0 ? 1.5 : 0)}%`,
                      bgcolor: USED_COLOR,
                    }}
                  />
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ textAlign: "right" }}>
                  {d.used} of {d.total} used
                </Typography>
              </Box>
            ))}
          </Paper>
        </Grid>
      </Grid>

      <ObjectFieldsExplorer scanId={scanId} objects={usage.data.objects} initialSearch={initialSearch} />

      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} md={6}>
          <ScrollableSection title="Apex Classes" count={usage.data.classes.length}>
            {groupByCategory(usage.data.classes, APEX_CATEGORY_ORDER).map(({ category, items }) => (
              <CategoryGroup
                key={category}
                category={category}
                items={items}
                scanId={scanId}
                linkType="ApexClass"
                rowKey={(c) => c.name}
                rowName={(c) => c.name}
                rowLinkName={(c) => c.name}
              />
            ))}
          </ScrollableSection>
        </Grid>

        <Grid item xs={12} md={6}>
          <ScrollableSection title="Triggers" count={usage.data.triggers.length}>
            {usage.data.triggers.map((t) => (
              <UsageRow
                key={t.name}
                name={t.name}
                usedIn={t.usedIn}
                references={t.references}
                scanId={scanId}
                linkType="ApexTrigger"
                linkName={t.name}
              />
            ))}
          </ScrollableSection>
        </Grid>
      </Grid>

      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} md={6}>
          <ScrollableSection title="Flows" count={usage.data.flows.length}>
            {groupByCategory(usage.data.flows, FLOW_CATEGORY_ORDER).map(({ category, items }) => (
              <CategoryGroup
                key={category}
                category={category}
                items={items}
                scanId={scanId}
                linkType="Flow"
                rowKey={(f) => f.apiName}
                rowName={(f) => `${f.label} (${f.status})`}
                rowLinkName={(f) => f.apiName}
              />
            ))}
          </ScrollableSection>
        </Grid>

        <Grid item xs={12} md={6}>
          <ScrollableSection title="Lightning Web Components" count={usage.data.lwc.length}>
            {usage.data.lwc.map((l) => (
              <UsageRow
                key={l.apiName}
                name={l.apiName}
                usedIn={l.usedIn}
                references={l.references}
                scanId={scanId}
                linkType="LightningWebComponent"
                linkName={l.apiName}
              />
            ))}
          </ScrollableSection>
        </Grid>
      </Grid>

      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} md={6}>
          <ScrollableSection title="Workflow Rules" count={usage.data.workflowRules.length}>
            {usage.data.workflowRules.map((w) => (
              <UsageRow
                key={`${w.objectName}.${w.name}`}
                name={`${w.name} (${w.objectName})`}
                usedIn={w.usedIn}
                references={w.references}
                scanId={scanId}
                linkType="WorkflowRule"
                linkName={`${w.objectName}.${w.name}`}
                badge={
                  <Chip
                    size="small"
                    label={w.active ? "Active" : "Inactive"}
                    sx={w.active ? { bgcolor: "#E8F7EF", color: USED_COLOR, fontWeight: 700 } : { color: "text.secondary" }}
                    variant={w.active ? "filled" : "outlined"}
                  />
                }
              />
            ))}
          </ScrollableSection>
        </Grid>

        <Grid item xs={12} md={6}>
          <ScrollableSection title="Process Builder" count={processBuilderFlows.length}>
            {processBuilderFlows.map((f) => (
              <UsageRow
                key={f.apiName}
                name={`${f.label} (${f.status})`}
                usedIn={f.usedIn}
                references={f.references}
                scanId={scanId}
                linkType="Flow"
                linkName={f.apiName}
              />
            ))}
            {processBuilderFlows.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
                No Process Builder flows found.
              </Typography>
            )}
          </ScrollableSection>
        </Grid>
      </Grid>

      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} md={6}>
          <ScrollableSection title="Visualforce Pages" count={usage.data.visualforcePages.length}>
            {usage.data.visualforcePages.map((p) => (
              <UsageRow
                key={p.name}
                name={p.name}
                usedIn={p.usedIn}
                references={p.references}
                scanId={scanId}
                linkType="ApexPage"
                linkName={p.name}
              />
            ))}
          </ScrollableSection>
        </Grid>

        <Grid item xs={12} md={6}>
          <ScrollableSection title="Visualforce Components" count={usage.data.visualforceComponents.length}>
            {usage.data.visualforceComponents.map((c) => (
              <UsageRow
                key={c.name}
                name={c.name}
                usedIn={c.usedIn}
                references={c.references}
                scanId={scanId}
                linkType="ApexComponent"
                linkName={c.name}
              />
            ))}
          </ScrollableSection>
        </Grid>
      </Grid>

      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} md={6}>
          <ScrollableSection title="Email Templates" count={usage.data.emailTemplates.length}>
            {usage.data.emailTemplates.map((t) => (
              <Box
                key={t.developerName}
                sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}
              >
                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap>
                    {t.name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t.templateType}
                  </Typography>
                </Box>
                <Chip
                  size="small"
                  label={t.isActive ? "Active" : "Inactive"}
                  sx={t.isActive ? { bgcolor: "#E8F7EF", color: USED_COLOR, fontWeight: 700 } : { color: "text.secondary" }}
                  variant={t.isActive ? "filled" : "outlined"}
                />
              </Box>
            ))}
            {usage.data.emailTemplates.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
                No email templates found.
              </Typography>
            )}
          </ScrollableSection>
        </Grid>

        <Grid item xs={12} md={6}>
          <ScrollableSection title="Installed Packages" count={usage.data.installedPackages.length}>
            {usage.data.installedPackages.map((p) => (
              <Box
                key={`${p.namespacePrefix}-${p.name}`}
                sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}
              >
                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap>
                    {p.name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {p.namespacePrefix}
                  </Typography>
                </Box>
                {p.versionNumber && <Chip size="small" label={`v${p.versionNumber}`} sx={{ bgcolor: "action.selected" }} />}
              </Box>
            ))}
            {usage.data.installedPackages.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
                No managed/unlocked packages installed.
              </Typography>
            )}
          </ScrollableSection>
        </Grid>
      </Grid>
    </Box>
  );
}
