# Siddhant High School Attendance System (Google Apps Script)

## Files Included
- `Code.gs` — Google Apps Script backend (per-standard spreadsheets, 12 monthly tabs `January`–`December`, 4-column attendance schema without `Class`, year-aware date handling, historical attendance updates via `(Roll Number, Date)`, `LockService`, and `Daily_Summary`)
- `index.html` — Teacher Attendance Portal (dynamic Class dropdown, `Record / Update` column, historical update support) + Principal Overview UI
- `style.html` — Stylesheet partial included by `index.html`
- `script.html` — Frontend logic wired to `google.script.run`
- `appsscript.json` — GAS manifest (`Asia/Kolkata`, V8 runtime, `USER_DEPLOYING`)

## Database & Spreadsheet Structure
- **One Google Spreadsheet per Standard** (`5th`, `6th`, `7th`, `8th`, `9th`, `10th`), owned by your personal Google account.
- **Tabs inside each Standard Spreadsheet:**
  - `Students`: `Roll Number | Student Name`
  - `January` through `December` (12 monthly tabs): `Roll Number | Student Name | Date | Attendance Status`
  - `Users` (for role lookup) and `Daily_Summary` (for Principal Overview)

## Setup & Personal Account Integration Steps
1. Sign in to **your personal Google account**.
2. Create a Google Sheet named **`5th Standard`** in your Google Drive (or let `setupAllStandards()` create any missing `6th`–`10th` spreadsheets in your Google Drive automatically).
3. Open **Extensions → Apps Script** (or create a standalone Apps Script project under your personal Google account) and add `Code.gs`, `index.html`, `style.html`, `script.html`, and `appsscript.json`.
4. To connect existing spreadsheets, add `SPREADSHEET_ID_5TH` … `SPREADSHEET_ID_10TH` in **Project Settings → Script Properties** (or call `setStandardSpreadsheetId('6th', '<ID>')`).
5. In `Code.gs`, select **`setupAllStandards`** (or **`setupSheets`** for a single standard) and click **Run** once (authorize permissions when prompted).
   - Connects existing configured spreadsheets and creates any missing `6th Standard`–`10th Standard` spreadsheets in your Google Drive (storing their IDs in Script Properties).
   - Initializes the `Students` header (`Roll Number | Student Name | Class`), all 12 monthly tabs (`January`–`December`), `Users`, and `Daily_Summary` without overwriting existing data.
   - Add or edit students directly in each standard spreadsheet's **`Students`** tab — changes appear immediately in the app.
   - Sets default `PRINCIPAL_PIN` (`2026`) in Script Properties — change it before sharing.
6. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `Me` (your personal Google account)
   - **Who has access:** `Anyone` (or your school domain)
