import { parseAuditCsv, type AuditSheet } from "../domain/ppc-audit";

export async function readAuditFile(file: File): Promise<AuditSheet[]> {
  if (!file.size || file.size > 50 * 1024 * 1024) throw new Error("Choose a non-empty report under 50 MB.");
  if (/\.csv$/i.test(file.name)) return [{ name: file.name, rows: parseAuditCsv(await file.text()) }];
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Choose an Amazon CSV or XLSX report.");
  const { Workbook } = await import("exceljs");
  const workbook = new Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer(), { ignoreNodes: ["dataValidations", "conditionalFormatting", "extLst", "drawing", "legacyDrawing", "sheetProtection"] });
  } catch (error) {
    if (error instanceof Error && /too many properties to enumerate/i.test(error.message)) {
      throw new Error("This XLSX is too complex for the browser to read. Re-export a fresh Amazon bulk file, or upload a CSV report containing performance metrics.");
    }
    throw error;
  }
  const sheets: AuditSheet[] = []; let cells = 0;
  workbook.eachSheet(sheet => {
    if (sheet.rowCount > 100001 || sheet.columnCount > 300) throw new Error("Report exceeds the supported sheet dimensions.");
    const rows: string[][] = [];
    sheet.eachRow(row => {
      const values: string[] = [];
      row.eachCell((cell, column) => {
        if (++cells > 5000000) throw new Error("Report exceeds the supported cell count.");
        if (cell.type === 6) throw new Error("Upload an Amazon export containing values, not spreadsheet formulas.");
        while (values.length < column - 1) values.push("");
        values.push(cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : cell.text);
      });
      rows.push(values);
    });
    sheets.push({ name: sheet.name, rows });
  });
  return sheets;
}

/**
 * When Amazon generated an .xlsx report, read from its zip directory: the earliest worksheet entry (Amazon writes these in UTC).
 * A bulk file is a snapshot. Amazon keeps adding ad sales to past days after it is made, so an import needs to know its age.
 * Null when the bytes are not a readable zip.
 */
export function xlsxGeneratedAt(buffer: ArrayBuffer): string | null {
  const view = new DataView(buffer);
  // The end-of-central-directory record sits at the end of the file, before an optional comment of up to 65,535 bytes.
  let end = -1;
  for (let at = view.byteLength - 22; at >= Math.max(0, view.byteLength - 22 - 65535); at--) if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
  if (end < 0) return null;
  const entries = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  let earliest = Infinity;
  for (let entry = 0; entry < entries && at + 46 <= view.byteLength && view.getUint32(at, true) === 0x02014b50; entry++) {
    const time = view.getUint16(at + 12, true), date = view.getUint16(at + 14, true), nameLength = view.getUint16(at + 28, true);
    if (at + 46 + nameLength > view.byteLength) break;
    const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength));
    // MS-DOS stamp: date = years since 1980 | month | day, time = hour | minute | seconds / 2.
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) earliest = Math.min(earliest, Date.UTC(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return Number.isFinite(earliest) ? new Date(earliest).toISOString() : null;
}
