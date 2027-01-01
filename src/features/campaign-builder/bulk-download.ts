/** Today's date where the browser is, as yyyy-mm-dd. */
export const localDate = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/** Downloads rows as an Amazon bulk file with one sheet. */
export async function downloadBulk(
  sheet: string,
  header: string[],
  rows: string[][],
  file = "amazon-new-campaigns-bulk.xlsx",
) {
  const { Workbook } = await import("exceljs");
  const workbook = new Workbook();
  // null leaves a cell truly empty, as in Amazon's template
  workbook
    .addWorksheet(sheet)
    .addRows([header, ...rows.map((row) => row.map((value) => value || null))]);
  const url = URL.createObjectURL(
    new Blob([await workbook.xlsx.writeBuffer()], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
