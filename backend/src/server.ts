import "dotenv/config";
import "express-async-errors";
import express, { ErrorRequestHandler } from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { authRouter } from "./routes/auth";
import { scansRouter } from "./routes/scans";
import { findingsRouter } from "./routes/findings";
import { connectionsRouter } from "./routes/connections";
import { graphRouter } from "./routes/graphDefault";
import { healthRouter } from "./routes/healthDefault";
import { requireAuth } from "./middleware/requireAuth";
import { startScheduler } from "./services/scheduler";
import { assertRuntimeConfig, trustProxyHops } from "./services/runtimeConfig";
import { prisma } from "./prisma";

// A production boot with missing configuration stops here with a list of what to set.
assertRuntimeConfig();

const app = express();
// Behind a reverse proxy (TRUST_PROXY=1) the rate limiter and secure cookies need the real client address.
const proxyHops = trustProxyHops();
if (proxyHops) app.set("trust proxy", proxyHops);
app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_URL, credentials: true }));
app.use(express.json());
app.use(cookieParser());

// The Graph Explorer fans out many small reads per interaction, so 300 per 15 minutes is too tight for a
// single user; the stricter figure stays for production, development is effectively unthrottled.
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: process.env.NODE_ENV === "production" ? 1500 : 20000, standardHeaders: true, legacyHeaders: false });
app.use(apiLimiter);

app.use("/auth", authRouter);
app.use("/scans", requireAuth, scansRouter);
app.use("/findings", requireAuth, findingsRouter);
app.use("/connections/:connectionId/graph", requireAuth, graphRouter);
app.use("/connections/:connectionId/health", requireAuth, healthRouter);
app.use("/connections", requireAuth, connectionsRouter);

app.get("/health", (_req, res) => res.json({ ok: true }));
// Readiness: also proves the database is reachable, for load balancers and container health checks.
app.get("/health/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  } catch (err) {
    console.error("Readiness check failed:", err);
    res.status(503).json({ ok: false });
  }
});

// Safety net for anything a route handler didn't already catch itself (express-async-errors
// forwards thrown/rejected errors from async handlers here instead of crashing the process).
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
};
app.use(errorHandler);

const port = process.env.PORT || 4000;
app.listen(port, () => console.log(`Backend listening on :${port}`));
startScheduler();
