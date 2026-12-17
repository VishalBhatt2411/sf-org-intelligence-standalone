import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Autocomplete, Box, ButtonBase, Chip, Divider, Paper, Popover, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { api, AccessGrant, ComponentUsage, UsageRef } from "../api/client";
import { OpenInSalesforceButton } from "./OpenInSalesforceButton";
import { deleteRiskFor, filterFields, groupAccess, groupRefs, type FieldFilter } from "./usageFormat";

type ObjectUsage = ComponentUsage["objects"][number];
type FieldUsage = ObjectUsage["fields"][number];

export const USED_COLOR = "#14854F";
const RISK_COLOR = { low: "#14854F", medium: "#EE9A12", high: "#D93A3F" } as const;
const MONO = "'JetBrains Mono', monospace";

export function ExplainWithAi({ scanId, linkType, linkName }: { scanId: string; linkType: string; linkName: string }) {
  const explain = useMutation({
    mutationFn: () => api.post<{ explanation: string }>(`/scans/${scanId}/explain-component`, { type: linkType, name: linkName }).then((r) => r.data),
  });
  if (explain.data) return <Typography variant="caption" sx={{ display: "block", mt: 1, fontStyle: "italic" }}>{explain.data.explanation}</Typography>;
  return (
    <Box sx={{ mt: 1 }}>
      <ButtonBase onClick={() => explain.mutate()} disabled={explain.isPending} sx={{ fontSize: 12, fontWeight: 700, color: "primary.main" }}>
        {explain.isPending ? "Asking AI…" : "Explain with AI"}
      </ButtonBase>
      {explain.isError && <Typography variant="caption" color="error" sx={{ display: "block" }}>Couldn't get an explanation — try again.</Typography>}
    </Box>
  );
}

const CHIP_LIMIT = 8;

// A long list stays short until asked for: the first few names, then "+N more".
function NameChips({ names }: { names: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? names : names.slice(0, CHIP_LIMIT);
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
      {shown.map((n) => (
        <Chip key={n} size="small" variant="outlined" label={n} sx={{ fontFamily: MONO, fontSize: 11.5, maxWidth: "100%" }} />
      ))}
      {names.length > CHIP_LIMIT && (
        <Chip size="small" clickable color="primary" variant="outlined" onClick={() => setAll((v) => !v)} label={all ? "Show fewer" : `+${names.length - CHIP_LIMIT} more`} />
      )}
    </Box>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box sx={{ mb: 1.75 }}>
      <Typography variant="caption" sx={{ display: "block", fontWeight: 700, color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.4, mb: 0.75 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function RefGroups({ refs }: { refs: UsageRef[] }) {
  return (
    <>
      {groupRefs(refs).map((g) => (
        <Box key={g.type} sx={{ mb: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
            {g.names.length} {g.label}
          </Typography>
          <NameChips names={g.names} />
        </Box>
      ))}
    </>
  );
}

function AccessGroups({ access }: { access: AccessGrant[] }) {
  return (
    <>
      {groupAccess(access).map((g) => (
        <Box key={g.level} sx={{ mb: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
            {g.level} · {g.names.length}
          </Typography>
          <NameChips names={g.names} />
        </Box>
      ))}
    </>
  );
}

// The panel that opens from a usage capsule: where the field is used, in words, grouped by kind of component.
function UsagePanel({ scanId, objectName, field }: { scanId: string; objectName: string; field: FieldUsage }) {
  const risk = deleteRiskFor(field.usedIn);
  return (
    <Box sx={{ width: 420, maxWidth: "90vw", maxHeight: 460, overflowY: "auto", p: 2 }}>
      <Typography variant="subtitle2" sx={{ fontFamily: MONO, wordBreak: "break-all" }}>{objectName}.{field.apiName}</Typography>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ my: 1 }}>
        <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: RISK_COLOR[risk.level] }} />
        <Typography variant="caption" sx={{ fontWeight: 700 }}>{risk.label}</Typography>
      </Stack>
      <Divider sx={{ mb: 1.5 }} />
      {field.usedIn.length > 0 && (
        <Section title={`Used by ${field.usedIn.length} ${field.usedIn.length === 1 ? "component" : "components"}`}>
          <RefGroups refs={field.usedIn} />
        </Section>
      )}
      {field.references.length > 0 && (
        <Section title="This field points to">
          <RefGroups refs={field.references} />
        </Section>
      )}
      {field.access.length > 0 && (
        <Section title="Who can access it">
          <AccessGroups access={field.access} />
        </Section>
      )}
      {field.usedIn.length === 0 && <Typography variant="body2" color="text.secondary">Nothing in the scanned Apex, triggers, flows or Lightning components refers to this field.</Typography>}
      <ExplainWithAi scanId={scanId} linkType="SfField" linkName={`${objectName}.${field.apiName}`} />
    </Box>
  );
}

function UsageCapsule({ field, onOpen }: { field: FieldUsage; onOpen: (el: HTMLElement) => void }) {
  if (field.usedIn.length === 0) return <Chip size="small" variant="outlined" label="Unused" sx={{ color: "text.secondary", borderColor: "divider" }} />;
  return (
    <Chip
      size="small"
      clickable
      onClick={(e) => onOpen(e.currentTarget)}
      label={`Used (${field.usedIn.length}) ▾`}
      sx={{ bgcolor: "#E8F7EF", color: USED_COLOR, fontWeight: 700, "&:hover": { bgcolor: "#D5F0E1" } }}
    />
  );
}

const FILTERS: Array<[FieldFilter, string]> = [["all", "All"], ["used", "Used"], ["unused", "Unused"]];

// Pick an object from a searchable dropdown, see its fields with how much each is used, and open a capsule to read where.
export function ObjectFieldsExplorer({ scanId, objects, initialSearch }: { scanId: string; objects: ObjectUsage[]; initialSearch?: string }) {
  const [selected, setSelected] = useState<ObjectUsage | null>(() => {
    const q = initialSearch?.trim().toLowerCase();
    return (q ? objects.find((o) => o.apiName.toLowerCase().includes(q)) : null) ?? null;
  });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FieldFilter>("all");
  const [open, setOpen] = useState<{ anchor: HTMLElement; field: FieldUsage } | null>(null);

  const fields = useMemo(() => (selected ? filterFields(selected.fields, search, filter) : []), [selected, search, filter]);
  const usedCount = selected ? selected.fields.filter((f) => f.usedIn.length > 0).length : 0;

  return (
    <Paper sx={{ mb: 3 }}>
      <Box sx={{ p: 2.5 }}>
        <Typography variant="subtitle1" sx={{ mb: 0.5 }}>Objects and fields</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Choose an object to see its fields. Click a green “Used” capsule to see where a field is used.
        </Typography>
        <Autocomplete
          size="small"
          options={objects}
          value={selected}
          onChange={(_, v) => { setSelected(v); setSearch(""); setFilter("all"); setOpen(null); }}
          getOptionLabel={(o) => o.apiName}
          isOptionEqualToValue={(a, b) => a.apiName === b.apiName}
          renderOption={(props, o) => (
            <li {...props} key={o.apiName}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%", minWidth: 0 }}>
                <Typography variant="body2" noWrap sx={{ flexGrow: 1, fontFamily: MONO, fontSize: 12.5 }}>{o.apiName}</Typography>
                <Typography variant="caption" color="text.secondary">{o.fields.length} fields</Typography>
              </Box>
            </li>
          )}
          renderInput={(params) => <TextField {...params} placeholder={`Search ${objects.length} objects…`} label="Object" />}
          sx={{ maxWidth: 520 }}
        />
      </Box>

      {selected && (
        <>
          <Divider />
          <Box sx={{ px: 2.5, py: 1.5, display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
            <Box sx={{ flexGrow: 1, minWidth: 200 }}>
              <Typography variant="subtitle2" sx={{ fontFamily: MONO }}>{selected.apiName}</Typography>
              <Typography variant="caption" color="text.secondary">
                {selected.fields.length} fields · {usedCount} used · {selected.fields.length - usedCount} unused
              </Typography>
            </Box>
            <TextField size="small" placeholder="Filter fields…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <ToggleButtonGroup size="small" exclusive value={filter} onChange={(_, v: FieldFilter | null) => v && setFilter(v)}>
              {FILTERS.map(([value, label]) => <ToggleButton key={value} value={value} sx={{ px: 1.5, textTransform: "none" }}>{label}</ToggleButton>)}
            </ToggleButtonGroup>
            <OpenInSalesforceButton scanId={scanId} type="SfObject" name={selected.apiName} />
          </Box>
          <Divider />
          <Box sx={{ maxHeight: 440, overflowY: "auto" }}>
            {fields.map((f) => (
              <Box key={f.apiName} sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2.5, py: 1, borderBottom: "1px solid", borderColor: "divider", "&:hover": { bgcolor: "action.hover" } }}>
                <Typography variant="body2" noWrap sx={{ flexGrow: 1, minWidth: 0, fontFamily: MONO, fontSize: 12.5 }}>{f.apiName}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ width: 72, flexShrink: 0 }}>{f.type}</Typography>
                <UsageCapsule field={f} onOpen={(anchor) => setOpen({ anchor, field: f })} />
                <OpenInSalesforceButton scanId={scanId} type="SfField" name={`${selected.apiName}.${f.apiName}`} />
              </Box>
            ))}
            {fields.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ p: 2.5 }}>No fields match.</Typography>}
          </Box>
          <Popover
            open={Boolean(open)}
            anchorEl={open?.anchor}
            onClose={() => setOpen(null)}
            anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
          >
            {open && <UsagePanel scanId={scanId} objectName={selected.apiName} field={open.field} />}
          </Popover>
        </>
      )}
      {!selected && (
        <>
          <Divider />
          <Typography variant="body2" color="text.secondary" sx={{ p: 2.5 }}>No object selected.</Typography>
        </>
      )}
    </Paper>
  );
}
