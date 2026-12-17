import { PrismaGraphReadRepository } from "../graph/graphReadRepository";
import { prisma } from "../prisma";
import { getConnection } from "../services/salesforce";
import { AssessmentService } from "./assessmentService";
import { PrismaFindingRepository } from "./findings/prismaFindingRepository";
import { JsforceOrgSource } from "./orgSource";
import { PrismaPostureStore } from "./postureStore";
import { loadScanEvidence } from "./scanEvidence";

// Production wiring for the assessment. One shared instance, so the one-assessment-at-a-time guard holds across
// the routes, the scan and the scheduler. Tests build their own service.
const graph = new PrismaGraphReadRepository(prisma);

export const assessmentService = new AssessmentService({
  findings: new PrismaFindingRepository(prisma),
  store: new PrismaPostureStore(prisma),
  loadScan: (connectionId) => loadScanEvidence(prisma, connectionId),
  sourceFor: async (connectionId) => new JsforceOrgSource(await getConnection(connectionId)),
  findNodes: (connectionId, keys) => graph.getNodes(connectionId, keys),
});
