import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { prisma } from "../prisma";
import { computePosture } from "../health/posture";
import { PrismaPostureStore } from "../health/postureStore";
import { ACTIVE_STATUSES, severityRank, type Severity } from "../health/types";
import { areaLines, coverageNotes, emptyFindingsNote, postureLine, sectionLabel } from "./reportText";

// The downloadable report. It reads the same findings and the same posture calculation as the Dashboard and
// Org Health, so the file can never disagree with the screen.

async function loadReportData(scanId: string) {
  const scan = await prisma.scan.findUniqueOrThrow({ where: { id: scanId }, include: { connection: true } });
  const connectionId = scan.connectionId;
  const [all, snapshot] = await Promise.all([prisma.orgHealthFinding.findMany({ where: { connectionId } }), new PrismaPostureStore(prisma).latest(connectionId)]);
  const posture = computePosture(all);
  const active = all
    .filter((f) => (ACTIVE_STATUSES as readonly string[]).includes(f.status))
    // Risks before improvements, then most severe first.
    .sort((a, b) => Number(a.kind === "improvement") - Number(b.kind === "improvement") || severityRank(a.severity as Severity) - severityRank(b.severity as Severity) || a.title.localeCompare(b.title));
  const setAside = all.filter((f) => f.status === "risk_accepted" || f.status === "false_positive").length;
  return { scan, posture, snapshot, active, setAside };
}

const SEVERITY_LABEL: Record<string, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
const kindLabel = (kind: string): string => (kind === "improvement" ? "Improvement" : "Risk");

export async function buildExcelReport(scanId: string): Promise<Buffer> {
  const { scan, posture, snapshot, active, setAside } = await loadReportData(scanId);
  const workbook = new ExcelJS.Workbook();

  const summary = workbook.addWorksheet("Summary");
  summary.columns = [{ width: 36 }, { width: 70 }];
  summary.addRow(["Org", scan.connection.instanceUrl]);
  summary.addRow(["Last scan", scan.startedAt.toLocaleString()]);
  summary.addRow(["Last assessment", snapshot ? new Date(snapshot.at).toLocaleString() : "Not assessed yet"]);
  summary.addRow(["Posture", postureLine(posture, snapshot !== null)]);
  if (snapshot && posture.reason) summary.addRow(["Why this status", posture.reason]);
  summary.addRow(["Act now (critical and high risks)", posture.buckets.actNow]);
  summary.addRow(["Plan (medium and low risks)", posture.buckets.plan]);
  summary.addRow(["Improve (improvements, not scored)", posture.buckets.improve]);
  summary.addRow(["Accepted risks and false positives", setAside]);
  for (const note of coverageNotes(snapshot)) summary.addRow(["Coverage", note]);
  summary.addRow([]);
  summary.addRow(["Area", "Open risks"]).font = { bold: true };
  for (const line of areaLines(posture, snapshot !== null, snapshot?.skipped ?? [])) summary.addRow([line.label, line.text]);

  const sheet = workbook.addWorksheet("Findings");
  sheet.columns = [
    { header: "Severity", key: "severity", width: 11 },
    { header: "Type", key: "kind", width: 13 },
    { header: "Area", key: "area", width: 24 },
    { header: "Status", key: "status", width: 14 },
    { header: "Component type", key: "componentType", width: 20 },
    { header: "Component", key: "component", width: 30 },
    { header: "Finding", key: "title", width: 44 },
    { header: "Evidence", key: "evidence", width: 70 },
    { header: "Why it matters", key: "why", width: 50 },
    { header: "Recommended action", key: "action", width: 60 },
    { header: "Reference", key: "reference", width: 40 },
    { header: "Owner", key: "owner", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };
  for (const f of active) {
    sheet.addRow({
      severity: SEVERITY_LABEL[f.severity] ?? f.severity,
      kind: kindLabel(f.kind),
      area: sectionLabel(f.section),
      status: f.status.replace(/_/g, " "),
      componentType: f.componentType,
      component: f.componentLabel,
      title: f.title,
      evidence: f.evidence,
      why: f.explanation,
      action: f.remediation,
      reference: f.reference ?? "",
      owner: f.owner ?? "",
    });
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildPdfReport(scanId: string): Promise<Buffer> {
  const { scan, posture, snapshot, active, setAside } = await loadReportData(scanId);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(20).text("Org Intelligence: Assessment Report", { align: "left" });
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor("#555").text(`Org: ${scan.connection.instanceUrl}`);
    doc.text(`Last scan: ${scan.startedAt.toLocaleString()}`);
    doc.text(`Last assessment: ${snapshot ? new Date(snapshot.at).toLocaleString() : "not assessed yet"}`);
    doc.moveDown();

    doc.fillColor("#000").fontSize(14).text(`Posture: ${postureLine(posture, snapshot !== null)}`);
    if (snapshot && posture.reason) doc.fontSize(10).text(posture.reason);
    doc.fontSize(10).text(`Act now: ${posture.buckets.actNow}   Plan: ${posture.buckets.plan}   Improve: ${posture.buckets.improve}`);
    if (setAside > 0) doc.text(`${setAside} accepted risk(s) and false positive(s) are not counted.`);
    for (const note of coverageNotes(snapshot)) doc.fillColor("#8a5a00").text(note).fillColor("#000");
    doc.moveDown(0.5);
    for (const line of areaLines(posture, snapshot !== null, snapshot?.skipped ?? [])) doc.text(`${line.label}: ${line.text}`);
    doc.moveDown();

    doc.fontSize(14).text("Findings", { underline: true });
    doc.moveDown(0.5);
    if (active.length === 0) doc.fontSize(10).text(emptyFindingsNote(snapshot !== null));

    for (const f of active) {
      doc.fontSize(11).fillColor("#000").text(`[${(SEVERITY_LABEL[f.severity] ?? f.severity).toUpperCase()}${f.kind === "improvement" ? " · IMPROVEMENT" : ""}] ${f.title}`);
      doc.fontSize(9).fillColor("#555").text(`${sectionLabel(f.section)} · ${f.componentType} "${f.componentLabel}" · ${f.status.replace(/_/g, " ")}${f.owner ? ` · ${f.owner}` : ""}`);
      doc.fontSize(9).fillColor("#333").text(f.evidence);
      doc.fontSize(9).fillColor("#333").text(`Action: ${f.remediation}`);
      doc.moveDown(0.75);
      if (doc.y > 730) doc.addPage();
    }

    doc.end();
  });
}
