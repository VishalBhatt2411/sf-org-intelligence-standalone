import { useEffect, useState } from "react";
import { Alert, Box, Button, Chip, CircularProgress, Divider, Drawer, IconButton, Link, MenuItem, Stack, TextField, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OpenInSalesforceButton } from "../components/OpenInSalesforceButton";
import { errorMessage } from "../explorer/nodeStyle";
import { useToast } from "../toast";
import { FINDING_STATUSES, type FindingDetail, type HealthApi } from "./healthApi";
import { SECTION_LABEL, STATUS_LABEL, TEXT_LIMITS, describeEvent, formFromFinding, formatDate, hasChanges, hasGraphNode, relativeTime, setupLinkType, triagePatch, type TriageForm } from "./healthFormat";
import { FindingBadge } from "./healthParts";

type Props = {
  api: HealthApi;
  findingId: string | null;
  onClose: () => void;
  onOpenFinding: (id: string) => void;
  onOpenInExplorer: (nodeKey: string) => void;
};

const Part = ({ label, children }: { label: string; children: React.ReactNode }) =>
  children ? (
    <Box>
      <Typography variant="overline" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
        {children}
      </Typography>
    </Box>
  ) : null;

export function FindingDrawer({ api, findingId, onClose, onOpenFinding, onOpenInExplorer }: Props) {
  const detail = useQuery({ queryKey: ["health", "finding", findingId], queryFn: () => api.finding(findingId!), enabled: Boolean(findingId) });
  return (
    <Drawer anchor="right" open={Boolean(findingId)} onClose={onClose} PaperProps={{ sx: { width: { xs: "100%", sm: 520 }, p: 2.5 } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="h6">Finding</Typography>
        <IconButton onClick={onClose} aria-label="Close">
          <CloseIcon />
        </IconButton>
      </Stack>
      {detail.isLoading && <CircularProgress size={24} />}
      {detail.isError && <Alert severity="error">{errorMessage(detail.error)}</Alert>}
      {detail.data && <DrawerBody key={detail.data.id} api={api} finding={detail.data} onOpenFinding={onOpenFinding} onOpenInExplorer={onOpenInExplorer} />}
    </Drawer>
  );
}

function DrawerBody({ api, finding, onOpenFinding, onOpenInExplorer }: { api: HealthApi; finding: FindingDetail; onOpenFinding: (id: string) => void; onOpenInExplorer: (nodeKey: string) => void }) {
  const notify = useToast();
  const client = useQueryClient();
  const [form, setForm] = useState<TriageForm>(() => formFromFinding(finding));
  useEffect(() => setForm(formFromFinding(finding)), [finding]);

  const check = triagePatch(finding, form);
  const related = useQuery({ queryKey: ["health", "related", finding.id], queryFn: () => api.related(finding.id) });
  const history = useQuery({ queryKey: ["health", "history", finding.id], queryFn: () => api.history(finding.id) });

  const save = useMutation({
    mutationFn: () => api.triage(finding.id, check.patch),
    onSuccess: (saved) => {
      client.setQueryData(["health", "finding", finding.id], saved);
      // The posture is recomputed from the findings as they stand, so accepting a risk or marking a false positive
      // moves the Dashboard at once.
      client.invalidateQueries({ queryKey: ["health", "history", finding.id] });
      client.invalidateQueries({ queryKey: ["health", "list"] });
      client.invalidateQueries({ queryKey: ["health", "overview"] });
      client.invalidateQueries({ queryKey: ["health", "trend"] });
      notify("Finding updated");
    },
    onError: (e) => notify(errorMessage(e), "error"),
  });

  const open = useMutation({
    mutationFn: () => api.navigate(finding.id),
    onSuccess: (target) => onOpenInExplorer(target.nodeKey),
    onError: (e) => notify(errorMessage(e), "error"),
  });

  const set = <K extends keyof TriageForm>(key: K, value: TriageForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const canSave = hasChanges(check.patch) && !check.error && !save.isPending;
  const setupType = setupLinkType(finding.componentType);

  return (
    <Stack gap={2}>
      <Box>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <FindingBadge kind={finding.kind} severity={finding.severity} />
          <Chip size="small" label={STATUS_LABEL[finding.status]} />
          <Chip size="small" variant="outlined" label={SECTION_LABEL[finding.section]} />
          <Chip size="small" variant="outlined" label={`${finding.confidence} confidence`} />
        </Stack>
        <Typography variant="h6" sx={{ mt: 1 }}>
          {finding.title}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {finding.componentType} · {finding.componentLabel}
        </Typography>
        <Typography variant="caption" color="text.secondary" display="block">
          First seen {formatDate(finding.firstDetectedAt)} · last seen {relativeTime(finding.lastDetectedAt)}
          {finding.resolvedAt ? ` · resolved ${formatDate(finding.resolvedAt)}` : ""}
        </Typography>
        <Stack direction="row" gap={1} alignItems="center" sx={{ mt: 1 }}>
          {hasGraphNode(finding.componentKey) && (
            <Button size="small" onClick={() => open.mutate()} disabled={open.isPending}>
              Open in Graph Explorer
            </Button>
          )}
          {setupType && finding.lastRunId && <OpenInSalesforceButton scanId={finding.lastRunId} type={setupType} name={finding.componentLabel} />}
        </Stack>
      </Box>

      {finding.factors.length > 0 && (
        <Box>
          <Typography variant="overline" color="text.secondary">
            {finding.kind === "improvement" ? "Why this is an improvement" : "Why this severity"}
          </Typography>
          {finding.factors.map((f, i) => (
            <Stack key={`${f.factor}-${i}`} direction="row" gap={1.5} sx={{ py: 0.25 }}>
              <Typography variant="body2" color="text.secondary" sx={{ minWidth: 112, flexShrink: 0 }}>
                {f.factor}
              </Typography>
              <Typography variant="body2">{f.value}</Typography>
            </Stack>
          ))}
        </Box>
      )}

      <Part label="Measured vs expected">{`${finding.measured} (expected ${finding.expected})`}</Part>
      <Part label="Evidence">{finding.evidence}</Part>
      <Part label="Why it matters">{finding.explanation}</Part>
      <Part label="Risk">{finding.risk}</Part>
      <Part label="Impact">{finding.impact}</Part>
      <Part label="How to fix it">{finding.remediation}</Part>
      <Part label="How to check the fix">{finding.validation}</Part>
      {finding.reference && (
        <Box>
          <Typography variant="overline" color="text.secondary">
            Salesforce guidance
          </Typography>
          <Typography variant="body2">
            <Link href={finding.reference} target="_blank" rel="noopener noreferrer">
              Read the Salesforce documentation
            </Link>
          </Typography>
        </Box>
      )}

      <Divider />
      <Typography variant="subtitle1" fontWeight={600}>
        Triage
      </Typography>
      <Stack gap={1.5}>
        <TextField select size="small" label="Status" value={form.status} onChange={(e) => set("status", e.target.value as TriageForm["status"])}>
          {FINDING_STATUSES.map((s) => (
            <MenuItem key={s} value={s}>
              {STATUS_LABEL[s]}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label="Owner" value={form.owner} onChange={(e) => set("owner", e.target.value)} inputProps={{ maxLength: TEXT_LIMITS.owner }} />
        <TextField size="small" type="date" label="Due date" value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} InputLabelProps={{ shrink: true }} />
        {form.status === "risk_accepted" && (
          <>
            <TextField size="small" type="date" label="Risk acceptance expires" value={form.riskAcceptanceExpiry} onChange={(e) => set("riskAcceptanceExpiry", e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField size="small" multiline minRows={2} label="Compensating control" value={form.compensatingControl} onChange={(e) => set("compensatingControl", e.target.value)} inputProps={{ maxLength: TEXT_LIMITS.compensatingControl }} />
          </>
        )}
        {form.status === "false_positive" && (
          <TextField size="small" multiline minRows={2} required label="Why is this a false positive?" value={form.falsePositiveReason} onChange={(e) => set("falsePositiveReason", e.target.value)} inputProps={{ maxLength: TEXT_LIMITS.falsePositiveReason }} />
        )}
        <TextField size="small" multiline minRows={2} label="Notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} inputProps={{ maxLength: TEXT_LIMITS.notes }} />
        {check.error && <Alert severity="warning">{check.error}</Alert>}
        <Box>
          <Button variant="contained" disabled={!canSave} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </Box>
      </Stack>

      {(related.data?.length ?? 0) > 0 && (
        <Box>
          <Typography variant="overline" color="text.secondary">
            Other findings on this component
          </Typography>
          {related.data!.map((r) => (
            <Box key={r.id} onClick={() => onOpenFinding(r.id)} sx={{ py: 0.5, cursor: "pointer", "&:hover": { color: "primary.main" } }}>
              <Typography variant="body2">
                {r.title} · {r.componentLabel}
              </Typography>
            </Box>
          ))}
        </Box>
      )}

      {(history.data?.length ?? 0) > 0 && (
        <Box>
          <Typography variant="overline" color="text.secondary">
            History
          </Typography>
          {history.data!.map((e) => (
            <Typography key={e.id} variant="caption" display="block" color="text.secondary">
              {formatDate(e.changedAt)} · {describeEvent(e)}
            </Typography>
          ))}
        </Box>
      )}
    </Stack>
  );
}
