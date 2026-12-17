import { useState } from "react";
import { Button, Menu, MenuItem, type ButtonProps } from "@mui/material";
import { api } from "../api/client";

async function downloadReport(scanId: string, format: "pdf" | "xlsx") {
  const res = await api.get(`/scans/${scanId}/export`, { params: { format }, responseType: "blob" });
  const url = window.URL.createObjectURL(new Blob([res.data]));
  const a = document.createElement("a");
  a.href = url;
  a.download = `org-intelligence-report.${format}`;
  a.click();
  window.URL.revokeObjectURL(url);
}

// Downloads the current assessment as a PDF or an Excel file. The report is built on the server from the same
// stored findings the screens show, so the file always agrees with them.
export function ExportReportButton({ scanId, label = "Export Report", ...button }: { scanId: string | null; label?: string } & Omit<ButtonProps, "onClick" | "disabled" | "children">) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const pick = (format: "pdf" | "xlsx") => {
    setAnchorEl(null);
    if (scanId) void downloadReport(scanId, format);
  };
  return (
    <>
      <Button variant="outlined" size="small" {...button} disabled={!scanId} onClick={(e) => setAnchorEl(e.currentTarget)}>
        {label}
      </Button>
      <Menu anchorEl={anchorEl} open={Boolean(anchorEl)} onClose={() => setAnchorEl(null)}>
        <MenuItem onClick={() => pick("pdf")}>Download as PDF</MenuItem>
        <MenuItem onClick={() => pick("xlsx")}>Download as Excel</MenuItem>
      </Menu>
    </>
  );
}
