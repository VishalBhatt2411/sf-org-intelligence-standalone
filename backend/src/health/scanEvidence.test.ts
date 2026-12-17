import { describe, expect, it } from "vitest";
import { typeKeyOf } from "../graph/keys";
import { inactiveApexNames } from "./scanEvidence";

const node = (kind: "ApexClass" | "ApexTrigger", label: string, status: unknown, namespace: string | null = null) => ({ typeKey: typeKeyOf(kind), label, namespace, attributes: { status } });

describe("inactiveApexNames", () => {
  it("lists the unmanaged classes and triggers that Salesforce reports as not Active", () => {
    const out = inactiveApexNames([node("ApexClass", "Old", "Inactive"), node("ApexClass", "Live", "Active"), node("ApexTrigger", "Off", "Inactive"), node("ApexTrigger", "Gone", "Deleted"), node("ApexTrigger", "On", "Active")]);
    expect([...out.classes]).toEqual(["Old"]);
    expect([...out.triggers].sort()).toEqual(["Gone", "Off"]);
  });

  it("assumes a component is active unless it is told otherwise", () => {
    const out = inactiveApexNames([node("ApexClass", "NoStatus", null), node("ApexClass", "Odd", 42), node("ApexClass", "Blank", ""), { typeKey: typeKeyOf("ApexClass"), label: "NoAttributes", namespace: null, attributes: null }]);
    expect(out.classes.size).toBe(0);
  });

  it("compares the status without regard to case", () => {
    expect([...inactiveApexNames([node("ApexClass", "A", "ACTIVE"), node("ApexClass", "B", "inactive")]).classes]).toEqual(["B"]);
  });

  it("leaves packaged code out: it is not judged either way", () => {
    expect(inactiveApexNames([node("ApexClass", "Vendor", "Inactive", "pkg")]).classes.size).toBe(0);
  });

  it("ignores nodes that are not Apex", () => {
    expect(inactiveApexNames([{ typeKey: typeKeyOf("Flow"), label: "F", namespace: null, attributes: { status: "Inactive" } }]).classes.size).toBe(0);
  });
});
