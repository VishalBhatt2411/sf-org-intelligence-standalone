import { Router } from "express";
import { prisma } from "../prisma";
import { runScan } from "../services/scanEngine";
import { getComponentUsage } from "../analysis/usageIndex";
import { buildSetupUrl } from "../services/setupLinks";
import { explainComponent } from "../services/ai";
import { buildExcelReport, buildPdfReport } from "../services/reportExport";

export const scansRouter = Router();

scansRouter.post("/", async (req, res) => {
  const { connectionId } = req.body as { connectionId?: string };
  if (!connectionId) return res.status(400).json({ error: "connectionId is required" });

  try {
    // runScan assesses the org when the scan completes, so the findings are current when this returns.
    const scanId = await runScan(connectionId);
    res.status(201).json({ scanId });
  } catch (err) {
    console.error("Scan failed:", err);
    res.status(500).json({ error: "Scan failed" });
  }
});

scansRouter.get("/", async (req, res) => {
  const { connectionId } = req.query as { connectionId?: string };
  const scans = await prisma.scan.findMany({
    where: connectionId ? { connectionId } : undefined,
    orderBy: { startedAt: "desc" },
  });
  res.json(scans);
});

scansRouter.get("/:id/components", async (req, res) => {
  const usage = await getComponentUsage(req.params.id);
  res.json(usage);
});

scansRouter.post("/:id/explain-component", async (req, res) => {
  const { type, name } = req.body as { type?: string; name?: string };
  if (!type || !name) return res.status(400).json({ error: "type and name are required" });

  try {
    const result = await explainComponent(req.params.id, type, name);
    res.json(result);
  } catch (err) {
    console.error("Component explanation failed:", err);
    res.status(500).json({ error: "AI explanation failed" });
  }
});

scansRouter.get("/:id/setup-link", async (req, res) => {
  const { type, name } = req.query as { type?: string; name?: string };
  if (!type || !name) return res.status(400).json({ error: "type and name are required" });

  const scan = await prisma.scan.findUnique({ where: { id: req.params.id }, include: { connection: true } });
  if (!scan) return res.status(404).json({ error: "Scan not found" });

  const url = await buildSetupUrl(scan.connection.instanceUrl, scan.id, type, name);
  res.json({ url });
});

scansRouter.get("/:id/export", async (req, res) => {
  const format = req.query.format === "xlsx" ? "xlsx" : "pdf";
  try {
    if (format === "xlsx") {
      const buffer = await buildExcelReport(req.params.id);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", 'attachment; filename="org-intelligence-report.xlsx"');
      res.send(buffer);
    } else {
      const buffer = await buildPdfReport(req.params.id);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'attachment; filename="org-intelligence-report.pdf"');
      res.send(buffer);
    }
  } catch (err) {
    console.error("Report export failed:", err);
    res.status(500).json({ error: "Report export failed" });
  }
});
