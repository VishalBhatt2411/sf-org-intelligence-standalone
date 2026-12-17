import { describe, expect, it } from "vitest";
import { deleteRiskFor, filterFields, groupAccess, groupRefs, typeLabel } from "./usageFormat";

describe("usageFormat", () => {
  it("groups references by type, de-duplicated, biggest group first", () => {
    const groups = groupRefs([
      { type: "Flow", name: "B" },
      { type: "Flow", name: "A" },
      { type: "Flow", name: "A" },
      { type: "ApexClass", name: "X" },
    ]);
    expect(groups).toEqual([
      { type: "Flow", label: "Flows", names: ["A", "B"] },
      { type: "ApexClass", label: "Apex Class", names: ["X"] },
    ]);
  });

  it("falls back to the raw type for an unknown component type", () => {
    expect(typeLabel("Thing", 1)).toBe("Thing");
    expect(typeLabel("Thing", 2)).toBe("Things");
  });

  it("groups access by level", () => {
    expect(groupAccess([
      { name: "Admin", type: "Profile", level: "Edit" },
      { name: "Sales", type: "PermissionSet", level: "Read" },
      { name: "Support", type: "PermissionSet", level: "Read" },
    ])).toEqual([
      { level: "Read", names: ["Sales", "Support"] },
      { level: "Edit", names: ["Admin"] },
    ]);
  });

  it("rates the risk of removing by how much uses it", () => {
    expect(deleteRiskFor([]).level).toBe("low");
    expect(deleteRiskFor([{ type: "Flow", name: "a" }]).level).toBe("medium");
    expect(deleteRiskFor([{ type: "Flow", name: "a" }, { type: "Flow", name: "b" }, { type: "Flow", name: "c" }]).level).toBe("high");
  });

  it("filters fields by search and usage", () => {
    const fields = [
      { apiName: "Name", usedIn: [{ type: "Flow", name: "f" }] },
      { apiName: "Phone", usedIn: [] },
    ];
    expect(filterFields(fields, "", "all")).toHaveLength(2);
    expect(filterFields(fields, "", "used").map((f) => f.apiName)).toEqual(["Name"]);
    expect(filterFields(fields, "", "unused").map((f) => f.apiName)).toEqual(["Phone"]);
    expect(filterFields(fields, "pho", "all").map((f) => f.apiName)).toEqual(["Phone"]);
  });
});
