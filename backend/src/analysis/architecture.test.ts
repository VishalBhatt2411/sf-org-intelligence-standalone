import { describe, expect, it } from "vitest";
import type { SfField, SfObject } from "@prisma/client";
import { analyzeArchitecture } from "./architecture";

const object = (id: string, apiName: string) => ({ id, apiName, fieldCount: 5 }) as unknown as SfObject;
const lookup = (objectId: string, to: string) => ({ objectId, referenceTo: [to] }) as unknown as SfField;

function circularFindings(objects: SfObject[], fields: SfField[]) {
  return analyzeArchitecture(objects, [], [], fields, []).filter((f) => f.ruleKey === "circular_object_reference");
}

describe("analyzeArchitecture: circular object references", () => {
  const feedItem = object("1", "FeedItem");
  const feedComment = object("2", "FeedComment");

  it("reports a mutual lookup once, with the pair named alphabetically", () => {
    const found = circularFindings([feedItem, feedComment], [lookup("1", "FeedComment"), lookup("2", "FeedItem")]);

    expect(found).toHaveLength(1);
    expect(found[0].componentName).toBe("FeedComment / FeedItem");
    expect(found[0].title).toBe("FeedComment and FeedItem reference each other");
  });

  it("names the pair the same way whichever object the field query returns first", () => {
    const forward = circularFindings([feedItem, feedComment], [lookup("1", "FeedComment"), lookup("2", "FeedItem")]);
    const reversed = circularFindings([feedComment, feedItem], [lookup("2", "FeedItem"), lookup("1", "FeedComment")]);

    expect(reversed.map((f) => f.componentName)).toEqual(forward.map((f) => f.componentName));
    expect(reversed.map((f) => f.title)).toEqual(forward.map((f) => f.title));
  });

  it("does not report a one-way lookup or a self reference", () => {
    const found = circularFindings([feedItem, feedComment], [lookup("1", "FeedComment"), lookup("2", "FeedComment")]);

    expect(found).toEqual([]);
  });
});
