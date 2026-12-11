# Siddhant High School Attendance System (Google Apps Script)

## Files Included
- `Code.gs` — Google Apps Script backend (per-standard spreadsheets, 12 monthly tabs `January`–`December`, 4-column attendance schema without `Class`, year-aware date handling, historical attendance updates via `(Roll Number, Date)`, `LockService`, and `Daily_Summary`)
- `index.html` — Teacher Attendance Portal (dynamic Class dropdown, `Record / Update` column, historical update support) + Principal Overview UI
- `style.html` — Stylesheet partial included by `index.html`
- `script.html` — Frontend logic wired to `google.script.run`
- `appsscript.json` — GAS manifest (`Asia/Kolkata`, V8 runtime, signed-in visitors execute as themselves)

## Database & Spreadsheet Structure
- **One Dedicated Staff Access Spreadsheet** (`Siddhant High School - Staff Access`, mapped via Script Property `SPREADSHEET_ID_USERS`) containing a single **`Users`** tab (`Email | Name | Role`) so all teachers and principals can be managed in one place. *(If `SPREADSHEET_ID_USERS` is not set, falls back to the `Users` tab in the first configured standard spreadsheet.)*
- **One Google Spreadsheet per Standard** (`5th`, `6th`, `7th`, `8th`, `9th`, `10th`), owned by the app owner or shared with each app user who needs access.
- **Tabs inside each Standard Spreadsheet:**
  - `Students`: `Roll Number | Student Name`
  - `January` through `December` (12 monthly tabs): `Roll Number | Student Name | Date | Attendance Status`
  - `Daily_Summary` (for Principal Overview), plus `Users` only if `SPREADSHEET_ID_USERS` is not configured.

## Setup & Google Account Integration
1. Sign in to the Google account that will own and deploy the Apps Script project. External users may see an unverified-app warning until the OAuth client is verified by Google.
2. Create a Google Sheet named **`5th Standard`** in the owner's Google Drive (or let `setupAllStandards()` create any missing `6th`–`10th` spreadsheets there).
3. Open **Extensions → Apps Script** (or create a standalone Apps Script project under the owner's Google account) and add `Code.gs`, `index.html`, `style.html`, `script.html`, and `appsscript.json`.
4. To connect existing spreadsheets, add `SPREADSHEET_ID_5TH` … `SPREADSHEET_ID_10TH` (and optionally `SPREADSHEET_ID_USERS` for a separate Staff Access spreadsheet) in **Project Settings → Script Properties** (spreadsheet IDs or full Google Sheets URLs), or call `setStandardSpreadsheetId('6th', '<ID or URL>')`. Add any initial teacher emails to `SPREADSHEET_EDITOR_EMAILS` and optionally set `INITIAL_PRINCIPAL_EMAIL` to seed the `Users` tab Principal row.
5. In `Code.gs`, select **`setupAccessSpreadsheet`** (to create/connect only the central Staff Access sheet), **`connectExistingStandards`** (Option B: connect only pre-configured spreadsheets), or **`setupAllStandards`** (connect existing spreadsheets and create any missing `Siddhant High School - Staff Access` + `5th`–`10th Standard` spreadsheets in the current user's Drive), and click **Run** once (authorize permissions when prompted).
   - `setupAllStandards()` creates `Siddhant High School - Staff Access` (`SPREADSHEET_ID_USERS`) and any missing `5th Standard`–`10th Standard` spreadsheets in the runner's Google Drive.
   - `connectExistingStandards()` connects only pre-configured spreadsheets (`action: "connected"`) and skips unconfigured ones (`action: "skipped"`) without creating files in Drive.
   - Initializes the `Students` header (`Roll Number | Student Name`), all 12 monthly tabs (`January`–`December`), `Users` (seeded from `INITIAL_PRINCIPAL_EMAIL`, the spreadsheet's Drive owner, or the effective user), and `Daily_Summary` without overwriting existing data.
   - Add or edit students directly in each standard spreadsheet's **`Students`** tab — changes appear immediately in the app.
   - Sets default `PRINCIPAL_PIN` (`2026`) in Script Properties — change it before sharing.
6. **Option B (Spreadsheets owned by a separate Principal/School Google account):**
   - Sign in to the spreadsheet-owner Google account (e.g., the Principal account), create `5th Standard` … `10th Standard` spreadsheets there, and share each as **Editor** with the Apps Script account (and with teachers, or enable *"Editors can change permissions and share"* if using `SPREADSHEET_EDITOR_EMAILS`).
   - In the Apps Script project's **Project Settings → Script Properties**, set `SPREADSHEET_ID_5TH` … `SPREADSHEET_ID_10TH` (ID or URL) and set `INITIAL_PRINCIPAL_EMAIL` to the Principal's email.
   - Run **`connectExistingStandards`** once from the Apps Script editor.
7. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `User accessing the web app`
   - **Who has access:** `Anyone` (Google-account users; do not select anonymous access)
   - Run `setupAllStandards()` (or `connectExistingStandards()` for Option B, or `setupAccessSpreadsheet()` to add the dedicated Staff Access sheet) from the Apps Script editor as the spreadsheet owner. It initializes the sheets, installs `onUsersEditTrigger` on the Staff Access spreadsheet (or `5th Standard` if no `SPREADSHEET_ID_USERS` is set), grants **Viewer** access on Staff Access, and grants **Editor** access on `5th`–`10th Standard` to all active emails in `Users`, `SPREADSHEET_EDITOR_EMAILS`, and `INITIAL_PRINCIPAL_EMAIL`.
   - **Strict Allowlist & Auto-Sharing:** Only active emails present in the `Users` tab (not marked `Disabled`/`Inactive`), `SPREADSHEET_EDITOR_EMAILS`, `INITIAL_PRINCIPAL_EMAIL`, or the Staff Access spreadsheet owner can access the Web App — all other Google accounts are blocked with `Access denied`. When the Principal adds a teacher email to that **one** `Users` tab, `onUsersEditTrigger` automatically shares `Staff Access` (Viewer) and all configured standard spreadsheets (`5th`–`10th`, Editor) with that email (you can also run `syncTeacherAccess()` manually, or `syncTeacherAccess(true)` to prune removed Drive collaborators). Do not make student spreadsheets editable by anyone with a link.
   - Attendance summaries record the signed-in user's email in `MarkedBy`. If Apps Script cannot read the account email, the app reports an error instead of recording an anonymous teacher.
   - Users outside the owner's Workspace domain may see Google's unverified-app warning until the OAuth client is verified. For general use, configure a standard Google Cloud project, provide Google's required app/privacy details, and submit the OAuth client for verification. A Workspace administrator may also need to allow the app/scopes.
