# Siddhant High School Attendance System (Google Apps Script)

## Files Included
- `Code.gs` — Google Apps Script backend (per-standard spreadsheets, 12 monthly tabs `January`–`December`, 4-column attendance schema without `Class`, year-aware date handling, historical attendance updates via `(Roll Number, Date)`, `LockService`, and `Daily_Summary`)
- `index.html` — Teacher Attendance Portal (dynamic Class dropdown, `Record / Update` column, historical update support) + Principal Overview UI
- `style.html` — Stylesheet partial included by `index.html`
- `script.html` — Frontend logic wired to `google.script.run`
- `appsscript.json` — GAS manifest (`Asia/Kolkata`, V8 runtime, signed-in visitors execute as themselves)

## Database & Spreadsheet Structure
- **One Google Spreadsheet per Standard** (`5th`, `6th`, `7th`, `8th`, `9th`, `10th`), owned by the app owner or shared with each app user who needs access.
- **Tabs inside each Standard Spreadsheet:**
  - `Students`: `Roll Number | Student Name`
  - `January` through `December` (12 monthly tabs): `Roll Number | Student Name | Date | Attendance Status`
  - `Users` (for role lookup) and `Daily_Summary` (for Principal Overview)

## Setup & Google Account Integration
1. Sign in to the Google account that will own and deploy the Apps Script project. External users may see an unverified-app warning until the OAuth client is verified by Google.
2. Create a Google Sheet named **`5th Standard`** in the owner's Google Drive (or let `setupAllStandards()` create any missing `6th`–`10th` spreadsheets there).
3. Open **Extensions → Apps Script** (or create a standalone Apps Script project under the owner's Google account) and add `Code.gs`, `index.html`, `style.html`, `script.html`, and `appsscript.json`.
4. To connect existing spreadsheets, add `SPREADSHEET_ID_5TH` … `SPREADSHEET_ID_10TH` in **Project Settings → Script Properties** (or call `setStandardSpreadsheetId('6th', '<ID>')`). Add the comma-separated email addresses that should receive Editor access to the `SPREADSHEET_EDITOR_EMAILS` Script Property.
5. In `Code.gs`, select **`setupAllStandards`** (or **`setupSheets`** for a single standard) and click **Run** once (authorize permissions when prompted).
   - Connects existing configured spreadsheets and creates any missing `6th Standard`–`10th Standard` spreadsheets in your Google Drive (storing their IDs in Script Properties).
   - Initializes the `Students` header (`Roll Number | Student Name | Class`), all 12 monthly tabs (`January`–`December`), `Users`, and `Daily_Summary` without overwriting existing data.
   - Add or edit students directly in each standard spreadsheet's **`Students`** tab — changes appear immediately in the app.
   - Sets default `PRINCIPAL_PIN` (`2026`) in Script Properties — change it before sharing.
6. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `User accessing the web app`
   - **Who has access:** `Anyone` (Google-account users; do not select anonymous access)
   - Run `setupAllStandards()` from the Apps Script editor as the spreadsheet owner. It creates/configures the standard spreadsheets and grants Editor access to the addresses in `SPREADSHEET_EDITOR_EMAILS`. Add new addresses to that property and run setup again to grant them access. Do not make student spreadsheets editable by anyone with a link.
   - Attendance summaries record the signed-in user's email in `MarkedBy`. If Apps Script cannot read the account email, the app reports an error instead of recording an anonymous teacher.
   - Users outside the owner's Workspace domain may see Google's unverified-app warning until the OAuth client is verified. For general use, configure a standard Google Cloud project, provide Google's required app/privacy details, and submit the OAuth client for verification. A Workspace administrator may also need to allow the app/scopes.
