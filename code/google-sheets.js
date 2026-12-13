// In-browser stand-in for appendRow() in shared/google.js.
// Same function name and arguments, so flow.js runs unchanged. The page shows the rows in a
// table, and the log shows the Sheets API request the server makes in production.

export const rows = [];
const listeners = [];
export const onAppend = (fn) => listeners.push(fn);

export async function appendRow(spreadsheetId, range, values) {
  rows.push(values);
  const request = {
    method: "POST",
    url: `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    body: { values: [values] }
  };
  listeners.forEach((fn) => fn(request, values));
  return { updates: { updatedRange: `Leads!A${rows.length + 1}:I${rows.length + 1}`, updatedRows: 1 } };
}
