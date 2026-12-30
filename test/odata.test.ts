import { describe, expect, it } from "vitest";
import { buildQuery, filter, formatKey, isGuid, literal, raw } from "../src/index.js";

describe("buildQuery", () => {
  it("returns an empty string for no options", () => {
    expect(buildQuery(undefined)).toBe("");
    expect(buildQuery({})).toBe("");
  });

  it("encodes every option", () => {
    const query = buildQuery({
      filter: "displayName eq 'A&B'",
      select: ["id", "number", "displayName"],
      expand: "salesOrderLines",
      orderBy: "number desc",
      top: 10,
      skip: 20,
      count: true,
    });
    const params = new URLSearchParams(query.slice(1));
    expect(params.get("$filter")).toBe("displayName eq 'A&B'");
    expect(params.get("$select")).toBe("id,number,displayName");
    expect(params.get("$expand")).toBe("salesOrderLines");
    expect(params.get("$orderby")).toBe("number desc");
    expect(params.get("$top")).toBe("10");
    expect(params.get("$skip")).toBe("20");
    expect(params.get("$count")).toBe("true");
    expect(query).not.toContain("&B'"); // the & inside the filter is encoded
  });

  it("rejects invalid top and skip", () => {
    expect(() => buildQuery({ top: -1 })).toThrow(TypeError);
    expect(() => buildQuery({ skip: 1.5 })).toThrow(TypeError);
  });

  it("passes extra parameters through, encoded", () => {
    expect(buildQuery({ extra: { tenant: "a b" } })).toBe("?tenant=a%20b");
  });
});

describe("filter", () => {
  it("quotes and escapes strings", () => {
    const name = "O'Brien Ltd";
    expect(filter`displayName eq ${name}`).toBe("displayName eq 'O''Brien Ltd'");
  });

  it("neutralises injection attempts", () => {
    const evil = "x' or 1 eq 1 or name eq '";
    expect(filter`number eq ${evil}`).toBe("number eq 'x'' or 1 eq 1 or name eq '''");
  });

  it("writes numbers, booleans, null, dates and GUIDs correctly", () => {
    const id = "5D115C9C-44E3-EA11-BB43-000D3A2FECA1";
    expect(filter`balanceDue gt ${1000.5} and blocked eq ${false} and email ne ${null}`).toBe(
      "balanceDue gt 1000.5 and blocked eq false and email ne null",
    );
    expect(filter`lastModifiedDateTime gt ${new Date("2026-01-31T09:30:00.123Z")}`).toBe(
      "lastModifiedDateTime gt 2026-01-31T09:30:00Z",
    );
    expect(filter`customerId eq ${id}`).toBe("customerId eq 5d115c9c-44e3-ea11-bb43-000d3a2feca1");
  });

  it("keeps raw fragments as they are", () => {
    expect(filter`${raw("startswith(number,'10')")} and blocked eq ${false}`).toBe(
      "startswith(number,'10') and blocked eq false",
    );
  });

  it("refuses values it cannot represent", () => {
    expect(() => filter`x eq ${{}}`).toThrow(TypeError);
    expect(() => filter`x eq ${Number.NaN}`).toThrow(TypeError);
  });
});

describe("literal", () => {
  it("formats dates", () => {
    expect(literal.date(new Date("2026-03-05T23:00:00Z"))).toBe("2026-03-05");
    expect(literal.date("2026-03-05")).toBe("2026-03-05");
    expect(() => literal.date("05/03/2026")).toThrow(TypeError);
  });

  it("validates GUIDs", () => {
    expect(isGuid("11111111-2222-3333-4444-555555555555")).toBe(true);
    expect(isGuid("not-a-guid")).toBe(false);
    expect(() => literal.guid("nope")).toThrow(TypeError);
  });
});

describe("formatKey", () => {
  it("leaves GUIDs and numbers bare and quotes other strings", () => {
    expect(formatKey("11111111-2222-3333-4444-555555555555")).toBe("11111111-2222-3333-4444-555555555555");
    expect(formatKey(42)).toBe("42");
    expect(formatKey("C 1'0")).toBe("'C%201''0'");
  });
});
