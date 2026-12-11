import { expect, it } from "vitest";
import { Workbook } from "exceljs";
import { readAuditFile, xlsxGeneratedAt } from "./ppc-audit-files";
it("reads XLSX sheets including blank cells and rejects formulas", async () => {
  const workbook = new Workbook(); const sheet = workbook.addWorksheet("Report");
  sheet.addRow(["ASIN", "Blank", "Spend"]); sheet.addRow(["B012345678", null, 20]);
  const bytes = await workbook.xlsx.writeBuffer();
  const file = { name: "report.xlsx", size: bytes.byteLength, arrayBuffer: async () => bytes } as File;
  expect((await readAuditFile(file))[0].rows[1]).toEqual(["B012345678", "", "20"]);
  sheet.getCell("C2").value = { formula: "1+1", result: 2 };
  const formulas = await workbook.xlsx.writeBuffer();
  await expect(readAuditFile({ ...file, arrayBuffer: async () => formulas } as File)).rejects.toThrow("formulas");
});
it("rejects unsupported and oversized files", async () => {
  await expect(readAuditFile({ name: "report.xls", size: 1 } as File)).rejects.toThrow("CSV or XLSX");
  await expect(readAuditFile({ name: "report.csv", size: 60 * 1024 * 1024 } as File)).rejects.toThrow("50 MB");
});
it("reads when a workbook was generated from its earliest worksheet entry", () => {
  const entry = (name: string, date: number, time: number) => {
    const bytes = new Uint8Array(46 + name.length); const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x02014b50, true); view.setUint16(12, time, true); view.setUint16(14, date, true); view.setUint16(28, name.length, true);
    bytes.set(new TextEncoder().encode(name), 46);
    return bytes;
  };
  const stamp = (month: number, day: number, hour: number, minute: number) => [((2026 - 1980) << 9) | (month << 5) | day, (hour << 11) | (minute << 5)] as const;
  // Amazon wrote the Sponsored Products sheet two hours before the rest; the older time is the age of the ad numbers.
  const directory = [entry("xl/worksheets/sheet8.xml", ...stamp(12, 10, 16, 45)), entry("xl/worksheets/sheet1.xml", ...stamp(12, 10, 14, 37)), entry("docProps/core.xml", ...stamp(12, 1, 0, 0))];
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const zip = new Uint8Array(size + 22);
  directory.reduce((offset, part) => { zip.set(part, offset); return offset + part.length; }, 0);
  const end = new DataView(zip.buffer, size);
  end.setUint32(0, 0x06054b50, true); end.setUint16(10, directory.length, true); end.setUint32(12, size, true); end.setUint32(16, 0, true);
  expect(xlsxGeneratedAt(zip.buffer)).toBe("2026-12-10T14:37:00.000Z");
  expect(xlsxGeneratedAt(new TextEncoder().encode("not a zip, just some text").buffer as ArrayBuffer)).toBeNull();
  expect(xlsxGeneratedAt(new ArrayBuffer(4))).toBeNull();
});
