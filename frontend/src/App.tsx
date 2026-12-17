import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AppBar,
  Toolbar,
  Typography,
  Button,
  Box,
  CircularProgress,
  Menu,
  MenuItem,
  Paper,
  LinearProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Stack,
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Avatar,
  Divider,
  InputBase,
  Chip,
  Tooltip,
} from "@mui/material";
import type { ReactNode } from "react";
import AccountTreeRoundedIcon from "@mui/icons-material/AccountTreeRounded";
import BugReportRoundedIcon from "@mui/icons-material/BugReportRounded";
import DashboardRoundedIcon from "@mui/icons-material/DashboardRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import MenuOpenRoundedIcon from "@mui/icons-material/MenuOpenRounded";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import MonitorHeartRoundedIcon from "@mui/icons-material/MonitorHeartRounded";
import MoreVertRoundedIcon from "@mui/icons-material/MoreVertRounded";
import SettingsRoundedIcon from "@mui/icons-material/SettingsRounded";
import WidgetsRoundedIcon from "@mui/icons-material/WidgetsRounded";
import { api, ComponentUsage, OrgInfo, Scan, ScheduleFrequency, Session } from "./api/client";
import { ExportReportButton } from "./components/ExportReportButton";
import { ConnectPage } from "./pages/ConnectPage";
import { DashboardPage } from "./pages/DashboardPage";
import { FindingsPage, FindingsFilter } from "./pages/FindingsPage";
import { ComponentsPage } from "./pages/ComponentsPage";
import { ScanHistoryPage } from "./pages/ScanHistoryPage";
import { ExplorerPage } from "./explorer/ExplorerPage";
import { HealthPage, type HealthTab } from "./health/HealthPage";
import { healthApi } from "./health/healthApi";
import { DEFAULT_FILTERS, remediationParams } from "./health/healthFormat";
import { FindingBadge } from "./health/healthParts";
import { healthKeys } from "./health/healthQueries";
import { useToast } from "./toast";

const DRAWER_WIDTH = 240;
// Icon-only rail: leaves the Graph Explorer canvas the width the sidebar would have taken.
const RAIL_WIDTH = 68;
// Remembers an explicit expand/collapse choice; without one the rail auto-collapses on the Graph Explorer.
const NAV_PREF_KEY = "sfTechDebt.navCollapsed";

function readNavPref(): boolean | null {
  try {
    const v = localStorage.getItem(NAV_PREF_KEY);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}

function writeNavPref(collapsed: boolean) {
  try {
    localStorage.setItem(NAV_PREF_KEY, collapsed ? "1" : "0");
  } catch {
    // Storage can be blocked; the preference just won't persist.
  }
}

function BrandMark() {
  return (
    <Box component="img" src="/logo.svg" alt="Org Intelligence" sx={{ width: 38, height: 32, flexShrink: 0, objectFit: "contain" }} />
  );
}

const SCAN_STAGES = [
  "Connecting to Salesforce…",
  "Reading objects & fields…",
  "Scanning Apex classes…",
  "Scanning triggers…",
  "Scanning flows…",
  "Scanning Lightning components…",
  "Checking profiles & permission sets…",
  "Analyzing technical debt…",
];

function ScanningScreen() {
  const [stageIndex, setStageIndex] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setStageIndex((i) => Math.min(i + 1, SCAN_STAGES.length - 1));
    }, 2500);
    return () => clearInterval(id);
  }, []);

  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "70vh", p: 4 }}>
      <Paper sx={{ p: 5, maxWidth: 420, width: "100%", textAlign: "center" }}>
        <CircularProgress size={48} sx={{ mb: 3 }} />
        <Typography variant="h6" gutterBottom>
          Scanning your Salesforce org
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3, minHeight: 24 }}>
          {SCAN_STAGES[stageIndex]}
        </Typography>
        <LinearProgress sx={{ borderRadius: 1 }} />
        <Typography variant="caption" color="text.secondary" sx={{ mt: 2, display: "block" }}>
          This can take a minute or two for larger orgs.
        </Typography>
      </Paper>
    </Box>
  );
}

function OrgInfoDialog({ connectionId, open, onClose }: { connectionId: string; open: boolean; onClose: () => void }) {
  const orgInfo = useQuery({
    queryKey: ["orgInfo", connectionId],
    queryFn: () => api.get<OrgInfo>(`/connections/${connectionId}/org-info`).then((r) => r.data),
    enabled: open,
  });

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        Org Info
        <IconButton size="small" onClick={onClose}>
          ✕
        </IconButton>
      </DialogTitle>
      <DialogContent>
        {orgInfo.isLoading ? (
          <CircularProgress size={24} />
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Box>
              <Typography variant="overline" color="text.secondary">
                Organization Name
              </Typography>
              <Typography variant="body1">{orgInfo.data?.name || "—"}</Typography>
            </Box>
            <Box>
              <Typography variant="overline" color="text.secondary">
                Organization Edition
              </Typography>
              <Typography variant="body1">{orgInfo.data?.edition || "—"}</Typography>
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button
          disabled={!orgInfo.data?.advancedDetailsUrl}
          onClick={() => window.open(orgInfo.data!.advancedDetailsUrl, "_blank")}
        >
          Advanced Details
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const FREQUENCY_LABEL: Record<ScheduleFrequency, string> = {
  off: "Off",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
};

function ScheduleDialog({ connectionId, open, onClose }: { connectionId: string; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const notify = useToast();

  const connection = useQuery({
    queryKey: ["connection", connectionId],
    queryFn: () =>
      api
        .get<{ scheduleFrequency: ScheduleFrequency; nextScanAt: string | null }>(`/connections/${connectionId}`)
        .then((r) => r.data),
    enabled: open,
  });

  const updateSchedule = useMutation({
    mutationFn: (frequency: ScheduleFrequency) => api.patch(`/connections/${connectionId}/schedule`, { frequency }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["connection", connectionId] });
      notify("Schedule updated");
    },
    onError: () => notify("Couldn't update schedule", "error"),
  });

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        Scan Schedule
        <IconButton size="small" onClick={onClose}>
          ✕
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Automatically re-scan this org on a recurring interval.
        </Typography>
        {connection.isLoading ? (
          <CircularProgress size={24} />
        ) : (
          <>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {(Object.keys(FREQUENCY_LABEL) as ScheduleFrequency[]).map((freq) => (
                <Button
                  key={freq}
                  variant={connection.data?.scheduleFrequency === freq ? "contained" : "outlined"}
                  size="small"
                  disabled={updateSchedule.isPending}
                  onClick={() => updateSchedule.mutate(freq)}
                >
                  {FREQUENCY_LABEL[freq]}
                </Button>
              ))}
            </Stack>
            {connection.data?.nextScanAt && connection.data.scheduleFrequency !== "off" && (
              <Typography variant="caption" color="text.secondary" sx={{ mt: 2, display: "block" }}>
                Next scan: {new Date(connection.data.nextScanAt).toLocaleString()}
              </Typography>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// Bottom-of-sidebar account row: avatar + username + an options menu (Org Info /
// Scan Schedule / Logout), mirroring the reference template's SideMenu account row.
function OrgMenu({ connectionId, onLoggedOut, collapsed = false }: { connectionId: string; onLoggedOut: () => void; collapsed?: boolean }) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [orgInfoOpen, setOrgInfoOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const queryClient = useQueryClient();

  const connection = useQuery({
    queryKey: ["connection", connectionId],
    queryFn: () => api.get<{ username: string }>(`/connections/${connectionId}`).then((r) => r.data),
  });

  const logout = useMutation({
    mutationFn: () => api.post(`/connections/${connectionId}/logout`),
    onSuccess: () => {
      queryClient.clear();
      onLoggedOut();
    },
  });

  const username = connection.data?.username || "Connected";

  return (
    <>
      {collapsed ? (
        <Stack alignItems="center" sx={{ py: 1.5, borderTop: "1px solid", borderColor: "rgba(255,255,255,0.08)" }}>
          <Tooltip title={`${username} — account menu`} placement="right">
            <IconButton aria-label="Account menu" onClick={(e) => setAnchorEl(e.currentTarget)} sx={{ p: 0.5 }}>
              <Avatar sx={{ width: 34, height: 34, bgcolor: "primary.dark", fontSize: 14, fontWeight: 500 }}>
                {username.slice(0, 1).toUpperCase()}
              </Avatar>
            </IconButton>
          </Tooltip>
        </Stack>
      ) : (
        <Stack
          direction="row"
          spacing={1.25}
          alignItems="center"
          sx={{ p: 2, borderTop: "1px solid", borderColor: "rgba(255,255,255,0.08)" }}
        >
          <Avatar sx={{ width: 34, height: 34, bgcolor: "primary.dark", fontSize: 14, fontWeight: 500 }}>
            {username.slice(0, 1).toUpperCase()}
          </Avatar>
          <Box sx={{ minWidth: 0, flexGrow: 1 }}>
            <Typography variant="body2" noWrap sx={{ color: "#fff" }}>
              {username}
            </Typography>
            <Typography variant="caption" noWrap sx={{ display: "block", color: "#57C389" }}>
              Connected org
            </Typography>
          </Box>
          <IconButton size="small" aria-label="Account menu" onClick={(e) => setAnchorEl(e.currentTarget)} sx={{ color: "#8C97A8" }}>
            <MoreVertRoundedIcon fontSize="small" />
          </IconButton>
        </Stack>
      )}
      <Menu anchorEl={anchorEl} open={Boolean(anchorEl)} onClose={() => setAnchorEl(null)}>
        <MenuItem
          onClick={() => {
            setAnchorEl(null);
            setOrgInfoOpen(true);
          }}
        >
          Org Info
        </MenuItem>
        <MenuItem
          onClick={() => {
            setAnchorEl(null);
            setScheduleOpen(true);
          }}
        >
          Scan Schedule
        </MenuItem>
        <MenuItem
          onClick={() => {
            setAnchorEl(null);
            logout.mutate();
          }}
        >
          Logout
        </MenuItem>
      </Menu>
      <OrgInfoDialog connectionId={connectionId} open={orgInfoOpen} onClose={() => setOrgInfoOpen(false)} />
      <ScheduleDialog connectionId={connectionId} open={scheduleOpen} onClose={() => setScheduleOpen(false)} />
    </>
  );
}

// Searches findings on the server (debounced, active ones, five at most) and the component list the Components
// page already fetches under ["components", scanId].
function GlobalSearch({
  connectionId,
  scanId,
  onOpenFinding,
  onOpenObject,
}: {
  connectionId?: string;
  scanId?: string;
  onOpenFinding: (findingId: string) => void;
  onOpenObject: (apiName: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  // Both risks and improvements, most severe first.
  const findings = useQuery({
    queryKey: ["health", "search", connectionId, debounced],
    queryFn: () => healthApi(connectionId!).findings(remediationParams({ ...DEFAULT_FILTERS, kind: undefined, search: debounced, limit: 5 })),
    enabled: !!connectionId && debounced.length > 0,
  });
  const components = useQuery({
    queryKey: ["components", scanId],
    queryFn: () => api.get<ComponentUsage>(`/scans/${scanId}/components`).then((r) => r.data),
    enabled: !!scanId,
  });

  const q = query.trim().toLowerCase();
  const findingMatches = q ? findings.data?.rows ?? [] : [];
  const objectMatches = q
    ? (components.data?.objects || []).filter(
        (o) => o.apiName.toLowerCase().includes(q) || o.label.toLowerCase().includes(q)
      ).slice(0, 5)
    : [];
  const hasResults = findingMatches.length > 0 || objectMatches.length > 0;

  function close() {
    setOpen(false);
    setQuery("");
  }

  return (
    <Box sx={{ position: "relative", display: { xs: "none", lg: "block" }, width: 240 }}>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
          width: 240,
          px: 1.5,
          py: 0.9,
          borderRadius: 2,
          bgcolor: "background.default",
          border: "1px solid",
          borderColor: "divider",
          color: "text.disabled",
          fontSize: 13,
        }}
      >
        <InputBase
          inputRef={inputRef}
          placeholder="Search findings, objects…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => e.key === "Escape" && close()}
          sx={{ flexGrow: 1, fontSize: 13 }}
        />
        <Typography variant="caption" color="text.disabled" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
          ⌘K
        </Typography>
      </Box>
      {open && q && (
        <Paper
          sx={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 20,
            maxHeight: 360,
            overflowY: "auto",
            py: 0.5,
          }}
        >
          {!hasResults ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
              No results for "{query}"
            </Typography>
          ) : (
            <>
              {findingMatches.length > 0 && (
                <>
                  <Typography variant="caption" sx={{ px: 2, pt: 1, pb: 0.5, display: "block", color: "text.secondary" }}>
                    FINDINGS
                  </Typography>
                  {findingMatches.map((f) => (
                    <MenuItem
                      key={f.id}
                      onMouseDown={() => {
                        onOpenFinding(f.id);
                        close();
                      }}
                      sx={{ gap: 1 }}
                    >
                      <FindingBadge kind={f.kind} severity={f.severity} />
                      <Typography variant="body2" noWrap>
                        {f.title}
                      </Typography>
                    </MenuItem>
                  ))}
                </>
              )}
              {objectMatches.length > 0 && (
                <>
                  <Typography variant="caption" sx={{ px: 2, pt: 1, pb: 0.5, display: "block", color: "text.secondary" }}>
                    OBJECTS
                  </Typography>
                  {objectMatches.map((o) => (
                    <MenuItem
                      key={o.apiName}
                      onMouseDown={() => {
                        onOpenObject(o.apiName);
                        close();
                      }}
                      sx={{ gap: 1 }}
                    >
                      <Typography variant="body2" noWrap>
                        {o.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap>
                        {o.apiName}
                      </Typography>
                    </MenuItem>
                  ))}
                </>
              )}
            </>
          )}
        </Paper>
      )}
    </Box>
  );
}

type Tab = "dashboard" | "findings" | "components" | "explorer" | "health" | "history";

const NAV_ITEMS: { value: Tab; label: string; icon: ReactNode }[] = [
  { value: "dashboard", label: "Dashboard", icon: <DashboardRoundedIcon fontSize="small" /> },
  { value: "findings", label: "Findings", icon: <BugReportRoundedIcon fontSize="small" /> },
  { value: "components", label: "Components", icon: <WidgetsRoundedIcon fontSize="small" /> },
  { value: "explorer", label: "Graph Explorer", icon: <AccountTreeRoundedIcon fontSize="small" /> },
  { value: "health", label: "Org Health", icon: <MonitorHeartRoundedIcon fontSize="small" /> },
];

function totalComponentCount(u: ComponentUsage) {
  return (
    u.objects.length +
    u.objects.reduce((n, o) => n + o.fields.length, 0) +
    u.classes.length +
    u.triggers.length +
    u.flows.length +
    u.lwc.length +
    u.visualforcePages.length +
    u.visualforceComponents.length +
    u.workflowRules.length +
    u.emailTemplates.length +
    u.installedPackages.length
  );
}

function abbreviateCount(n: number) {
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n);
}

// One sidebar row. Expanded: dot + label + optional count. Collapsed: icon only, with the label as a tooltip.
function NavRow({
  label,
  icon,
  selected,
  collapsed,
  count,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  selected: boolean;
  collapsed: boolean;
  count?: string;
  onClick: () => void;
}) {
  const button = (
    <ListItemButton
      selected={selected}
      onClick={onClick}
      aria-label={collapsed ? label : undefined}
      sx={{
        color: selected ? "#fff" : "#BCC5D1",
        justifyContent: collapsed ? "center" : "space-between",
        px: collapsed ? 0 : undefined,
        "&.Mui-selected": { bgcolor: "rgba(255,255,255,0.09)" },
        "&.Mui-selected:hover": { bgcolor: "rgba(255,255,255,0.09)" },
        "&:hover": { bgcolor: "rgba(255,255,255,0.05)" },
      }}
    >
      {collapsed ? (
        <Box sx={{ display: "flex", color: selected ? "primary.light" : "inherit" }}>{icon}</Box>
      ) : (
        <>
          <Stack direction="row" alignItems="center" spacing={1.25}>
            <Box sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: selected ? "primary.light" : "#454E5C", flexShrink: 0 }} />
            <ListItemText primary={label} />
          </Stack>
          {count && (
            <Typography variant="caption" sx={{ color: "#8C97A8", fontVariantNumeric: "tabular-nums" }}>
              {count}
            </Typography>
          )}
        </>
      )}
    </ListItemButton>
  );
  return (
    <ListItem disablePadding sx={{ mb: 0.5 }}>
      {collapsed ? (
        <Tooltip title={count ? `${label} (${count})` : label} placement="right">
          {button}
        </Tooltip>
      ) : (
        button
      )}
    </ListItem>
  );
}

function SideNavContent({
  tab,
  onSelect,
  connectionId,
  onLoggedOut,
  findingsCount,
  componentsCount,
  collapsed = false,
  onToggleCollapsed,
}: {
  tab: Tab;
  onSelect: (t: Tab) => void;
  connectionId: string;
  onLoggedOut: () => void;
  findingsCount?: number;
  componentsCount?: number;
  // Icon-rail mode; only the desktop drawer ever passes it.
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const notify = useToast();
  const navCount: Partial<Record<Tab, string>> = {
    findings: findingsCount != null ? String(findingsCount) : undefined,
    components: componentsCount != null ? abbreviateCount(componentsCount) : undefined,
  };
  const sectionLabel = (text: string) =>
    collapsed ? (
      <Divider sx={{ borderColor: "rgba(255,255,255,0.08)", mx: 2, my: 1 }} />
    ) : (
      <Typography variant="caption" sx={{ display: "block", px: 2.25, pt: 1, pb: 1, letterSpacing: 1, fontSize: 10.5, color: "#5E6878" }}>
        {text}
      </Typography>
    );
  return (
    <Box sx={{ height: "100%", display: "flex", flexDirection: "column" }}>
      {collapsed ? (
        <Stack alignItems="center" spacing={1} sx={{ py: 1.5 }}>
          <BrandMark />
          {onToggleCollapsed && (
            <Tooltip title="Expand sidebar" placement="right">
              <IconButton size="small" aria-label="Expand sidebar" onClick={onToggleCollapsed} sx={{ color: "#8C97A8", transform: "scaleX(-1)" }}>
                <MenuOpenRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Stack>
      ) : (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, p: 2 }}>
          <BrandMark />
          <Box sx={{ minWidth: 0, flexGrow: 1 }}>
            <Typography variant="subtitle1" sx={{ lineHeight: 1.2, color: "#fff" }} noWrap>
              Org Intelligence
            </Typography>
            <Typography variant="caption" noWrap sx={{ display: "block", color: "#8C97A8" }}>
              Salesforce org health
            </Typography>
          </Box>
          {onToggleCollapsed && (
            <Tooltip title="Collapse sidebar">
              <IconButton size="small" aria-label="Collapse sidebar" onClick={onToggleCollapsed} sx={{ color: "#8C97A8" }}>
                <MenuOpenRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      )}
      <Divider sx={{ borderColor: "rgba(255,255,255,0.08)" }} />
      <Box sx={{ flexGrow: 1, overflowY: "auto", overflowX: "hidden", py: 1 }}>
        {sectionLabel("MONITOR")}
        <List sx={{ px: 1 }}>
          {NAV_ITEMS.map((item) => (
            <NavRow
              key={item.value}
              label={item.label}
              icon={item.icon}
              selected={tab === item.value}
              collapsed={collapsed}
              count={navCount[item.value]}
              onClick={() => onSelect(item.value)}
            />
          ))}
        </List>
        {sectionLabel("WORKSPACE")}
        <List sx={{ px: 1 }}>
          <NavRow label="Scan history" icon={<HistoryRoundedIcon fontSize="small" />} selected={tab === "history"} collapsed={collapsed} onClick={() => onSelect("history")} />
          <NavRow label="Settings" icon={<SettingsRoundedIcon fontSize="small" />} selected={false} collapsed={collapsed} onClick={() => notify("Settings isn't built yet")} />
        </List>
      </Box>
      <OrgMenu connectionId={connectionId} onLoggedOut={onLoggedOut} collapsed={collapsed} />
    </Box>
  );
}

function SideNav({
  tab,
  onSelect,
  connectionId,
  onLoggedOut,
  mobileOpen,
  onMobileClose,
  findingsCount,
  componentsCount,
  collapsed,
  onToggleCollapsed,
}: {
  tab: Tab;
  onSelect: (t: Tab) => void;
  connectionId: string;
  onLoggedOut: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
  findingsCount?: number;
  componentsCount?: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const width = collapsed ? RAIL_WIDTH : DRAWER_WIDTH;
  const paperSx = {
    boxSizing: "border-box" as const,
    bgcolor: "#11151B",
    color: "#D8DEE7",
    borderRight: "none",
    overflowX: "hidden" as const,
  };

  return (
    <>
      <Drawer
        variant="permanent"
        sx={{
          width,
          flexShrink: 0,
          display: { xs: "none", md: "block" },
          transition: (theme) => theme.transitions.create("width", { duration: theme.transitions.duration.shorter }),
          "& .MuiDrawer-paper": { ...paperSx, width, transition: (theme) => theme.transitions.create("width", { duration: theme.transitions.duration.shorter }) },
        }}
      >
        <SideNavContent
          tab={tab}
          onSelect={onSelect}
          connectionId={connectionId}
          onLoggedOut={onLoggedOut}
          findingsCount={findingsCount}
          componentsCount={componentsCount}
          collapsed={collapsed}
          onToggleCollapsed={onToggleCollapsed}
        />
      </Drawer>
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={onMobileClose}
        ModalProps={{ keepMounted: true }}
        sx={{ display: { xs: "block", md: "none" }, "& .MuiDrawer-paper": { ...paperSx, width: DRAWER_WIDTH } }}
      >
        <SideNavContent
          tab={tab}
          onSelect={(t) => {
            onSelect(t);
            onMobileClose();
          }}
          connectionId={connectionId}
          onLoggedOut={onLoggedOut}
          findingsCount={findingsCount}
          componentsCount={componentsCount}
        />
      </Drawer>
    </>
  );
}

function MobileTopBar({ onMenuClick }: { onMenuClick: () => void }) {
  return (
    <AppBar position="fixed" sx={{ display: { xs: "flex", md: "none" } }}>
      <Toolbar sx={{ gap: 1.25 }}>
        <IconButton edge="start" color="inherit" onClick={onMenuClick}>
          <MenuRoundedIcon />
        </IconButton>
        <BrandMark />
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          Org Intelligence
        </Typography>
      </Toolbar>
    </AppBar>
  );
}

const PAGE_TITLE: Record<Tab, string> = {
  dashboard: "Dashboard",
  findings: "Findings",
  components: "Components",
  explorer: "Graph Explorer",
  health: "Org Health",
  history: "Scan History",
};

const CONNECTION_ID_KEY = "sfTechDebt.connectionId";

function readInitialConnectionId(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get("connectionId");
  if (fromUrl) {
    localStorage.setItem(CONNECTION_ID_KEY, fromUrl);
    return fromUrl;
  }
  return localStorage.getItem(CONNECTION_ID_KEY);
}

function AuthedApp() {
  const [connectionId, setConnectionId] = useState(readInitialConnectionId);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [findingsFilter, setFindingsFilter] = useState<FindingsFilter | undefined>(undefined);
  const [healthTab, setHealthTab] = useState<HealthTab>("overview");
  const [componentsSearch, setComponentsSearch] = useState<string | undefined>(undefined);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // null = no explicit choice yet: the rail is collapsed on the Graph Explorer (the canvas needs the width)
  // and expanded elsewhere. Once the user toggles it, their choice wins everywhere.
  const [navPref, setNavPref] = useState<boolean | null>(readNavPref);
  const [viewedScanId, setViewedScanId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const notify = useToast();

  const scans = useQuery({
    queryKey: ["scans", connectionId],
    queryFn: () => api.get<Scan[]>("/scans", { params: connectionId ? { connectionId } : undefined }).then((r) => r.data),
  });

  const latestScan = scans.data?.[0];
  // Scan history lets you drill into an older scan; it stays the active one across
  // Dashboard/Findings/Components until you go back to latest or a new scan finishes.
  const activeScan = (viewedScanId && scans.data?.find((s) => s.id === viewedScanId)) || latestScan;

  // Cache-only read: reuse whatever ComponentsPage has already fetched for the sidebar nav badge, without
  // triggering a fetch of our own.
  const componentsCache = useQuery({
    queryKey: ["components", latestScan?.id],
    queryFn: () => Promise.resolve<ComponentUsage | undefined>(undefined),
    enabled: false,
  });
  // The URL param / localStorage can go stale (fresh tab, cleared storage) while a
  // connection still exists server-side — the scan we already fetched knows its
  // connectionId, so fall back to that instead of showing "not connected" incorrectly.
  const effectiveConnectionId = connectionId || latestScan?.connectionId || null;

  // The Findings badge is the number of open risks: the same count the Dashboard and the Findings list show,
  // read from the same cached overview they use.
  const overview = useQuery({
    queryKey: healthKeys.overview(effectiveConnectionId ?? ""),
    queryFn: () => healthApi(effectiveConnectionId!).overview(),
    enabled: !!effectiveConnectionId,
  });
  const openRisks = overview.data?.assessed ? overview.data.findings.activeByKind.risk : undefined;

  useEffect(() => {
    if (effectiveConnectionId) localStorage.setItem(CONNECTION_ID_KEY, effectiveConnectionId);
  }, [effectiveConnectionId]);

  const runScan = useMutation({
    mutationFn: () => api.post("/scans", { connectionId: effectiveConnectionId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["scans"] });
      // A scan ends with a fresh assessment, so everything built from the findings is out of date.
      queryClient.invalidateQueries({ queryKey: ["health"] });
      setViewedScanId(null);
      notify("Scan complete");
    },
    onError: () => notify("Scan failed", "error"),
  });

  function goToFindings(filter: FindingsFilter) {
    setFindingsFilter(filter);
    setTab("findings");
  }

  function goToHealth(next: HealthTab) {
    setHealthTab(next);
    setTab("health");
  }

  function goToComponent(apiName: string) {
    setComponentsSearch(apiName);
    setTab("components");
  }

  // A node picked in Org Health opens in the Graph Explorer, focused on it.
  const [explorerFocus, setExplorerFocus] = useState<string | null>(null);

  function selectTab(next: Tab) {
    if (next === "findings" && tab !== "findings") setFindingsFilter(undefined);
    if (next === "components" && tab !== "components") setComponentsSearch(undefined);
    setTab(next);
  }

  if (!effectiveConnectionId && (!scans.data || scans.data.length === 0)) {
    return <ConnectPage />;
  }

  const navCollapsed = navPref ?? tab === "explorer";
  const toggleNav = () => {
    setNavPref(!navCollapsed);
    writeNavPref(!navCollapsed);
  };
  // The explorer is a full-height workspace: it fills the viewport under a slim top bar and scrolls internally,
  // instead of sitting in a scrolling page under a tall header.
  const fullBleed = tab === "explorer" && !runScan.isPending;

  return (
    <Box sx={{ display: "flex", minHeight: "100vh", bgcolor: "background.default" }}>
      {effectiveConnectionId && (
        <>
          <MobileTopBar onMenuClick={() => setMobileNavOpen(true)} />
          <SideNav
            tab={tab}
            onSelect={selectTab}
            connectionId={effectiveConnectionId}
            onLoggedOut={() => {
              localStorage.removeItem(CONNECTION_ID_KEY);
              setConnectionId(null);
              setViewedScanId(null);
              window.history.replaceState({}, "", window.location.pathname);
            }}
            mobileOpen={mobileNavOpen}
            onMobileClose={() => setMobileNavOpen(false)}
            collapsed={navCollapsed}
            onToggleCollapsed={toggleNav}
            findingsCount={openRisks}
            componentsCount={componentsCache.data && totalComponentCount(componentsCache.data)}
          />
        </>
      )}

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          minWidth: 0,
          mt: { xs: 7, md: 0 },
          ...(fullBleed && { display: "flex", flexDirection: "column", height: { xs: "calc(100vh - 56px)", md: "100vh" }, overflow: "hidden" }),
        }}
      >
        {effectiveConnectionId && (
          <Stack
            direction="row"
            sx={{
              alignItems: "center",
              justifyContent: "space-between",
              flexShrink: 0,
              px: { xs: fullBleed ? 2 : 3, md: fullBleed ? 3 : 4 },
              py: fullBleed ? 1 : 2.5,
              position: "sticky",
              top: 0,
              zIndex: 5,
              borderBottom: "1px solid",
              borderColor: "divider",
              bgcolor: "rgba(255,255,255,0.92)",
              backdropFilter: "blur(12px)",
            }}
          >
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <Typography variant="body2" color="text.secondary">
                Monitor
              </Typography>
              <Typography variant="body2" color="text.disabled">
                /
              </Typography>
              <Typography variant="body2" sx={{ color: "text.primary" }}>
                {PAGE_TITLE[tab]}
              </Typography>
              <Box
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 0.75,
                  ml: 1,
                  px: 1.25,
                  py: 0.5,
                  borderRadius: 999,
                  bgcolor: "background.default",
                  border: "1px solid",
                  borderColor: "divider",
                }}
              >
                <Box sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "success.main" }} />
                <Typography variant="caption">Production org</Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1.25} alignItems="center">
              <GlobalSearch
                connectionId={effectiveConnectionId ?? undefined}
                scanId={activeScan?.id}
                onOpenFinding={(findingId) => goToFindings({ findingId })}
                onOpenObject={goToComponent}
              />
              {/* The Dashboard carries its own export button. */}
              {tab !== "dashboard" && <ExportReportButton scanId={latestScan?.id ?? null} size="medium" label="Export report" sx={{ display: { xs: "none", sm: "inline-flex" } }} />}
              <Button variant="contained" disabled={runScan.isPending} onClick={() => runScan.mutate()}>
                {runScan.isPending ? <CircularProgress size={18} color="inherit" /> : "Run Scan"}
              </Button>
            </Stack>
          </Stack>
        )}

        {runScan.isPending ? (
          <ScanningScreen />
        ) : tab === "history" ? (
          effectiveConnectionId && (
            <ScanHistoryPage
              connectionId={effectiveConnectionId}
              activeScanId={activeScan?.id ?? null}
              onViewScan={(scanId) => {
                setViewedScanId(scanId);
                setTab("components");
              }}
            />
          )
        ) : tab === "explorer" ? (
          effectiveConnectionId && <ExplorerPage connectionId={effectiveConnectionId} initialNodeKey={explorerFocus} onInitialNodeHandled={() => setExplorerFocus(null)} />
        ) : tab === "health" ? (
          effectiveConnectionId && (
            <HealthPage
              connectionId={effectiveConnectionId}
              tab={healthTab}
              onTabChange={setHealthTab}
              onOpenFindings={goToFindings}
              onOpenInExplorer={(nodeKey) => {
                setExplorerFocus(nodeKey);
                setTab("explorer");
              }}
            />
          )
        ) : !activeScan ? (
          <Box sx={{ display: "flex", justifyContent: "center", pt: 10 }}>
            <Paper sx={{ p: 5, maxWidth: 420, textAlign: "center" }}>
              <Typography variant="h6" gutterBottom>
                No scans yet
              </Typography>
              <Typography color="text.secondary">
                Click <strong>Run Scan</strong> above to analyze the connected org and generate your first health
                report.
              </Typography>
            </Paper>
          </Box>
        ) : (
          <>
            {tab === "components" && latestScan && activeScan.id !== latestScan.id && (
              <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                sx={{ px: { xs: 3, md: 4 }, py: 1.5, bgcolor: "#FFF7E6", borderBottom: "1px solid", borderColor: "divider" }}
              >
                <Typography variant="body2" sx={{ color: "#9E5E0A" }}>
                  Viewing the components of the scan from {new Date(activeScan.startedAt).toLocaleString()}, not the latest.
                </Typography>
                <Button size="small" onClick={() => setViewedScanId(null)}>
                  Back to latest
                </Button>
              </Stack>
            )}
            {tab === "dashboard" ? (
              <DashboardPage
                connectionId={activeScan.connectionId}
                scanId={latestScan?.id ?? null}
                onOpenFindings={goToFindings}
                onOpenFinding={(findingId) => goToFindings({ findingId })}
                onOpenArea={goToHealth}
                onOpenMethodology={() => goToHealth("methodology")}
              />
            ) : tab === "findings" ? (
              <FindingsPage
                connectionId={activeScan.connectionId}
                initialFilter={findingsFilter}
                onOpenInExplorer={(nodeKey) => {
                  setExplorerFocus(nodeKey);
                  setTab("explorer");
                }}
              />
            ) : (
              <ComponentsPage scanId={activeScan.id} initialSearch={componentsSearch} />
            )}
          </>
        )}
      </Box>
    </Box>
  );
}

// Being connected to Salesforce *is* being logged in — there's no separate app
// password. This just checks whether the session cookie from the OAuth callback
// (see backend/src/routes/auth.ts) is still valid before rendering anything else.
export default function App() {
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Session>("/auth/me").then((r) => r.data),
    retry: false,
  });

  if (me.isLoading) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh" }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!me.data) {
    return <ConnectPage />;
  }

  return <AuthedApp />;
}
