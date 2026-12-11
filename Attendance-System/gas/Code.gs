/**
 * Siddhant High School — Attendance System (Google Apps Script Backend)
 * Architecture:
 *   - Fully spreadsheet-driven: Google Sheets is the single source of truth for student rosters
 *   - 1 Google Spreadsheet per Standard (mapped via Script Properties SPREADSHEET_ID_<STD> or CONFIG)
 *   - 12 Monthly Tabs per Standard Spreadsheet (January .. December)
 *   - Monthly Attendance Columns: Roll Number | Student Name | Date | Attendance Status
 *   - Year-aware date handling (YYYY-MM-DD stored as plain text) + per-student/full-class Update support
 */

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

const CONFIG = {
  // Server-side Class-to-Spreadsheet mapping.
  // Recommended: Store IDs in Apps Script -> Project Settings -> Script Properties
  // using keys SPREADSHEET_ID_5TH, SPREADSHEET_ID_6TH, ..., SPREADSHEET_ID_10TH
  // (or JSON in STANDARD_SPREADSHEETS_JSON).
  // Alternatively, paste IDs in STANDARD_SPREADSHEETS below (never exposed to frontend).
  STANDARD_SPREADSHEETS: {
    '5th': '',
    '6th': '',
    '7th': '',
    '8th': '',
    '9th': '',
    '10th': ''
  },
  SPREADSHEET_PROP_KEYS: {
    '5th': 'SPREADSHEET_ID_5TH',
    '6th': 'SPREADSHEET_ID_6TH',
    '7th': 'SPREADSHEET_ID_7TH',
    '8th': 'SPREADSHEET_ID_8TH',
    '9th': 'SPREADSHEET_ID_9TH',
    '10th': 'SPREADSHEET_ID_10TH'
  },
  // Only 5th Standard may fall back to the container-bound active spreadsheet.
  // Other standards require an explicit Spreadsheet ID so class records never mix.
  BOUND_DEFAULT_STANDARD: '5th',
  TIMEZONE: 'Asia/Kolkata',
  STUDENTS_SHEET: 'Students',
  STUDENTS_SHEET_ALIASES: ['students', 'student', 'student master', 'student_master', 'roster'],
  USERS_SHEET: 'Users',
  SUMMARY_SHEET: 'Daily_Summary',
  USERS_SPREADSHEET_PROP: 'SPREADSHEET_ID_USERS',
  USERS_SPREADSHEET_TITLE: 'Siddhant High School - Staff Access',
  INITIAL_PRINCIPAL_EMAIL_PROP: 'INITIAL_PRINCIPAL_EMAIL',
  SPREADSHEET_EDITOR_EMAILS_PROP: 'SPREADSHEET_EDITOR_EMAILS',
  USERS_CACHE_KEY: 'SHS_USERS_V2',
  CACHE_TTL_SECONDS: 600,
  DEFAULT_PRINCIPAL_PIN: '2026' // Change via Script Properties (PRINCIPAL_PIN)
};

const HEADERS = {
  STUDENTS: ['Roll Number', 'Student Name'],
  ATTENDANCE: ['Roll Number', 'Student Name', 'Date', 'Attendance Status'],
  USERS: ['Email', 'Name', 'Role'],
  SUMMARY: [
    'Date',
    'Total',
    'Present',
    'Absent',
    'Pct',
    'AbsentNames',
    'MarkedBy',
    'UpdatedAt'
  ]
};

/* =========================================================
   WEB APP ENTRY, TEMPLATE INCLUDE & OPTIONAL JSON API
   ========================================================= */

function doGet(e) {
  const action = e && e.parameter ? normalizeText_(e.parameter.action) : '';
  if (action) {
    try {
      if (action === 'init') {
        return jsonResponse_(getInitData());
      }
      if (action === 'getClassAttendance') {
        return jsonResponse_(
          getClassAttendance(e.parameter.className, e.parameter.dateStr)
        );
      }
      if (action === 'getPrincipalSummary') {
        return jsonResponse_(
          getPrincipalSummary(e.parameter.dateStr, e.parameter.pin)
        );
      }
      return jsonResponse_({ ok: false, error: 'Unknown action: ' + action });
    } catch (err) {
      return jsonResponse_({ ok: false, error: err.message || String(err) });
    }
  }

  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('Siddhant High School | Attendance')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = normalizeText_(body.action);

    if (action === 'submitAttendance') {
      return jsonResponse_(submitAttendance(body.payload || body));
    }
    if (action === 'updateStudentAttendance') {
      return jsonResponse_(updateStudentAttendance(body.payload || body));
    }
    if (action === 'getClassAttendance') {
      return jsonResponse_(getClassAttendance(body.className, body.dateStr));
    }
    if (action === 'verifyPrincipalPin') {
      return jsonResponse_(verifyPrincipalPin(body.pin));
    }
    if (action === 'getPrincipalSummary') {
      return jsonResponse_(getPrincipalSummary(body.dateStr, body.pin));
    }
    return jsonResponse_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  }
}

function jsonResponse_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/* =========================================================
   DATABASE SETUP & CLASS-TO-SPREADSHEET CONFIGURATION
   ========================================================= */

/**
 * Helper runnable from the Apps Script editor to store a standard's
 * Google Spreadsheet ID in Script Properties (server-side only).
 * Example: setStandardSpreadsheetId('5th', 'YOUR_SPREADSHEET_ID_HERE')
 */
function setStandardSpreadsheetId(standard, spreadsheetId) {
  const std = normalizeStandard_(standard);
  if (!std) {
    throw new Error('Invalid standard. Example: 5th, 6th, 7th, 8th, 9th, 10th');
  }
  const cleanId = extractSpreadsheetId_(spreadsheetId);
  if (!cleanId) {
    throw new Error('Spreadsheet ID or URL cannot be empty.');
  }
  const propKey = getPropKeyForStandard_(std);
  PropertiesService.getScriptProperties().setProperty(propKey, cleanId);
  refreshCache();
  Logger.log('Saved ' + propKey + ' in Script Properties.');
  return { ok: true, standard: std, propertyKey: propKey, spreadsheetId: cleanId };
}

/**
 * Initializes structure (headers and tabs) for a standard's spreadsheet
 * without hardcoding or overwriting any student or attendance data.
 */
function setupSheets(standardOpt) {
  const std = normalizeStandard_(standardOpt || CONFIG.BOUND_DEFAULT_STANDARD);
  if (!std) {
    throw new Error('Invalid standard specified for setupSheets.');
  }

  const ss = getSpreadsheetForStandard_(std);
  const existingStudentsSheet = findStudentsSheet_(ss);
  if (!existingStudentsSheet) {
    ensureSheetWithHeaders_(ss, CONFIG.STUDENTS_SHEET, HEADERS.STUDENTS);
  }

  // Initialize all 12 monthly tabs with 4-column headers (without Class column)
  MONTH_NAMES.forEach(function (monthName) {
    ensureMonthlyTab_(ss, monthName);
  });

  if (!hasDedicatedUsersSpreadsheet_()) {
    seedUsersSheetIfEmpty_(ss);
  }

  const summarySheet = ensureSummarySheet_(ss);
  summarySheet.getRange('A:A').setNumberFormat('@');

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('PRINCIPAL_PIN')) {
    props.setProperty('PRINCIPAL_PIN', CONFIG.DEFAULT_PRINCIPAL_PIN);
  }

  shareSpreadsheetWithConfiguredEditors_(ss);
  refreshCache();
  if (!hasDedicatedUsersSpreadsheet_() && std === getPrimaryStandardName_()) {
    ensureUsersEditTrigger_();
  }
  Logger.log(
    'Setup complete for ' + std + ' Standard. Monthly tabs initialized: ' + MONTH_NAMES.join(', ')
  );
  return {
    ok: true,
    standard: std,
    spreadsheetId: typeof ss.getId === 'function' ? ss.getId() : '',
    monthlyTabs: MONTH_NAMES.slice(),
    message: std + ' Standard sheets initialized successfully.'
  };
}

function parseEmailList_(rawEmails) {
  const result = [];
  const seen = {};
  String(rawEmails || '')
    .split(/[,\n;]/)
    .forEach(function (rawEmail) {
      const email = normalizeText_(rawEmail).toLowerCase();
      if (!email || seen[email]) return;
      seen[email] = true;
      result.push(email);
    });
  return result;
}

function resolveInitialPrincipalEmails_(ss) {
  const configuredRaw = PropertiesService.getScriptProperties().getProperty(
    CONFIG.INITIAL_PRINCIPAL_EMAIL_PROP
  );
  const configured = parseEmailList_(configuredRaw);
  if (configured.length > 0) {
    return configured;
  }

  try {
    const owner = ss && typeof ss.getOwner === 'function' ? ss.getOwner() : null;
    const ownerEmail =
      owner && typeof owner.getEmail === 'function'
        ? normalizeText_(owner.getEmail()).toLowerCase()
        : '';
    if (ownerEmail) {
      return [ownerEmail];
    }
  } catch (err) {
    Logger.log('Unable to read spreadsheet owner email: ' + (err.message || err));
  }

  const effectiveEmail = normalizeText_(Session.getEffectiveUser().getEmail()).toLowerCase();
  if (effectiveEmail) {
    return [effectiveEmail];
  }

  return ['principal@siddhanthighschool.edu.in'];
}

function seedUsersSheetIfEmpty_(ss) {
  const usersSheet = ensureSheetWithHeaders_(ss, CONFIG.USERS_SHEET, HEADERS.USERS);
  if (usersSheet.getLastRow() <= 1) {
    const principalEmails = resolveInitialPrincipalEmails_(ss);
    const userRows = principalEmails.map(function (email) {
      return [email, 'Principal', 'Principal'];
    });
    usersSheet
      .getRange(2, 1, userRows.length, HEADERS.USERS.length)
      .setValues(userRows);
  }
  return usersSheet;
}

/**
 * Creates or connects the dedicated central Staff Access spreadsheet
 * (stored in Script Property SPREADSHEET_ID_USERS) so teachers can be
 * managed in one single Users tab across all standard spreadsheets.
 */
function setupAccessSpreadsheet(createIfMissingOpt) {
  const shouldCreate = createIfMissingOpt !== false;
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  let action = 'connected';

  const existingId = getUsersSpreadsheetId_();
  if (existingId) {
    ss = SpreadsheetApp.openById(existingId);
  } else {
    if (!shouldCreate) {
      return {
        ok: true,
        action: 'skipped',
        message: 'SPREADSHEET_ID_USERS not configured yet; using primary standard Users tab.'
      };
    }
    ss = SpreadsheetApp.create(CONFIG.USERS_SPREADSHEET_TITLE);
    props.setProperty(CONFIG.USERS_SPREADSHEET_PROP, ss.getId());
    action = 'created';
    Logger.log(
      'Created Staff Access spreadsheet "' +
        CONFIG.USERS_SPREADSHEET_TITLE +
        '" and saved ' +
        CONFIG.USERS_SPREADSHEET_PROP
    );
  }

  seedUsersSheetIfEmpty_(ss);
  refreshCache();
  const triggerResult = ensureUsersEditTrigger_();
  const syncResult = syncTeacherAccess(false);

  return {
    ok: true,
    action: action,
    spreadsheetId: typeof ss.getId === 'function' ? ss.getId() : '',
    spreadsheetName: typeof ss.getName === 'function' ? ss.getName() : CONFIG.USERS_SPREADSHEET_TITLE,
    triggerInstalled: Boolean(triggerResult && triggerResult.installed),
    allowedCount: syncResult.allowedCount
  };
}

function shareSpreadsheetWithConfiguredEditors_(spreadsheet) {
  const targetEmails = getAllowedEmailsList_();
  shareEmailsWithSpreadsheet_(spreadsheet, targetEmails, false, 'editor');
}

function shareEmailsWithSpreadsheet_(spreadsheet, targetEmails, revokeRemoved, roleModeOpt) {
  if (!spreadsheet) return { added: [], removed: [] };
  const roleMode = roleModeOpt === 'viewer' ? 'viewer' : 'editor';

  const targetMap = {};
  (targetEmails || []).forEach(function (email) {
    const clean = normalizeText_(email).toLowerCase();
    if (clean) targetMap[clean] = true;
  });

  const existingAccess = {};
  let ownerEmail = '';
  const currentEditors = [];
  const currentViewers = [];
  try {
    const owner = typeof spreadsheet.getOwner === 'function' ? spreadsheet.getOwner() : null;
    ownerEmail =
      owner && typeof owner.getEmail === 'function'
        ? normalizeText_(owner.getEmail()).toLowerCase()
        : '';
    if (ownerEmail) {
      existingAccess[ownerEmail] = true;
    }
    if (typeof spreadsheet.getEditors === 'function') {
      (spreadsheet.getEditors() || []).forEach(function (editor) {
        const editorEmail =
          editor && typeof editor.getEmail === 'function'
            ? normalizeText_(editor.getEmail()).toLowerCase()
            : '';
        if (editorEmail) {
          existingAccess[editorEmail] = true;
          currentEditors.push(editorEmail);
        }
      });
    }
    if (roleMode === 'viewer' && typeof spreadsheet.getViewers === 'function') {
      (spreadsheet.getViewers() || []).forEach(function (viewer) {
        const viewerEmail =
          viewer && typeof viewer.getEmail === 'function'
            ? normalizeText_(viewer.getEmail()).toLowerCase()
            : '';
        if (viewerEmail) {
          existingAccess[viewerEmail] = true;
          currentViewers.push(viewerEmail);
        }
      });
    }
  } catch (err) {
    // Proceed even if existing collaborators cannot be listed
  }

  const added = [];
  Object.keys(targetMap).forEach(function (email) {
    if (existingAccess[email]) return;
    try {
      if (roleMode === 'viewer' && typeof spreadsheet.addViewer === 'function') {
        spreadsheet.addViewer(email);
      } else {
        spreadsheet.addEditor(email);
      }
      existingAccess[email] = true;
      added.push(email);
    } catch (err) {
      Logger.log(
        'Could not add ' +
          roleMode +
          ' "' +
          email +
          '" to "' +
          (typeof spreadsheet.getName === 'function' ? spreadsheet.getName() : 'spreadsheet') +
          '": ' +
          (err.message || err)
      );
    }
  });

  const removed = [];
  if (revokeRemoved) {
    const listToCheck = roleMode === 'viewer' ? currentViewers : currentEditors;
    const removeFn =
      roleMode === 'viewer' ? spreadsheet.removeViewer : spreadsheet.removeEditor;
    if (typeof removeFn === 'function') {
      listToCheck.forEach(function (email) {
        if (email === ownerEmail || targetMap[email]) return;
        try {
          removeFn.call(spreadsheet, email);
          removed.push(email);
        } catch (err) {
          Logger.log(
            'Could not remove ' +
              roleMode +
              ' "' +
              email +
              '" from "' +
              (typeof spreadsheet.getName === 'function' ? spreadsheet.getName() : 'spreadsheet') +
              '": ' +
              (err.message || err)
          );
        }
      });
    }
  }

  return { added: added, removed: removed };
}

/**
 * Grants Viewer access on the dedicated Staff Access spreadsheet (if configured)
 * and Editor access across all configured standard spreadsheets for every active
 * email in Users, SPREADSHEET_EDITOR_EMAILS, and INITIAL_PRINCIPAL_EMAIL.
 */
function syncTeacherAccess(revokeRemovedOpt) {
  refreshCache();
  const allowedEmails = getAllowedEmailsList_();
  const standards = getAvailableStandards_();
  const results = [];
  let accessSheetSync = null;

  if (hasDedicatedUsersSpreadsheet_()) {
    const usersSs = getUsersSpreadsheet_();
    if (usersSs) {
      accessSheetSync = shareEmailsWithSpreadsheet_(
        usersSs,
        allowedEmails,
        Boolean(revokeRemovedOpt),
        'viewer'
      );
    }
  }

  standards.forEach(function (std) {
    if (!isStandardConfigured_(std)) return;
    const ss = getSpreadsheetForStandard_(std);
    const syncRes = shareEmailsWithSpreadsheet_(
      ss,
      allowedEmails,
      Boolean(revokeRemovedOpt),
      'editor'
    );
    results.push({
      standard: std,
      added: syncRes.added,
      removed: syncRes.removed
    });
  });

  Logger.log('Synced teacher access for ' + allowedEmails.length + ' email(s).');
  return {
    ok: true,
    allowedCount: allowedEmails.length,
    accessSheet: accessSheetSync,
    standards: results
  };
}

/**
 * Installable onEdit trigger handler attached to the Staff Access (or primary)
 * spreadsheet. Automatically shares all configured standard spreadsheets whenever
 * the Principal adds/updates a teacher email in the Users sheet.
 */
function onUsersEditTrigger(e) {
  if (e && e.range && typeof e.range.getSheet === 'function') {
    const sheetName = e.range.getSheet().getName();
    if (sheetName !== CONFIG.USERS_SHEET) return;
  }
  return syncTeacherAccess(false);
}

function ensureUsersEditTrigger_() {
  if (typeof ScriptApp === 'undefined' || !ScriptApp) {
    return { installed: false, reason: 'ScriptApp unavailable' };
  }
  const targetSs = getUsersSpreadsheet_();
  if (!targetSs) {
    return { installed: false, reason: 'Users spreadsheet not configured' };
  }
  const targetId = typeof targetSs.getId === 'function' ? targetSs.getId() : '';

  try {
    const triggers = ScriptApp.getProjectTriggers() || [];
    let alreadyInstalledForTarget = false;
    triggers.forEach(function (trigger) {
      if (
        typeof trigger.getHandlerFunction === 'function' &&
        trigger.getHandlerFunction() === 'onUsersEditTrigger'
      ) {
        const sourceId =
          typeof trigger.getTriggerSourceId === 'function' ? trigger.getTriggerSourceId() : '';
        if (!targetId || !sourceId || sourceId === targetId) {
          alreadyInstalledForTarget = true;
        } else if (typeof ScriptApp.deleteTrigger === 'function') {
          ScriptApp.deleteTrigger(trigger);
        }
      }
    });
    if (alreadyInstalledForTarget) {
      return { installed: true, existing: true, spreadsheetId: targetId };
    }

    ScriptApp.newTrigger('onUsersEditTrigger')
      .forSpreadsheet(targetSs)
      .onEdit()
      .create();
    Logger.log('Installed onUsersEditTrigger on ' + targetSs.getName());
    return { installed: true, existing: false, spreadsheetId: targetId };
  } catch (err) {
    Logger.log('Unable to install onUsersEditTrigger: ' + (err.message || err));
    return { installed: false, error: err.message || String(err) };
  }
}

/**
 * Editor-runnable entrypoint for Option B: connects and initializes only
 * pre-configured spreadsheets (never creates new spreadsheets in Drive).
 */
function connectExistingStandards() {
  return setupAllStandards(false);
}

/**
 * Connects existing spreadsheets for all configured standards and optionally creates
 * missing ones (createIfMissing !== false) under the user's Google Drive.
 * Never overwrites existing Students or monthly attendance records.
 */
function setupAllStandards(createIfMissing) {
  const shouldCreate = createIfMissing !== false;
  const props = PropertiesService.getScriptProperties();
  const accessSheetReport = setupAccessSpreadsheet(shouldCreate);
  const standards = getAvailableStandards_();
  const report = [];

  standards.forEach(function (std) {
    let action = 'connected';

    if (!isStandardConfigured_(std)) {
      if (!shouldCreate) {
        report.push({
          standard: std,
          action: 'skipped',
          message: 'Spreadsheet ID not configured yet.'
        });
        return;
      }

      const newTitle = std + ' Standard';
      const newSs = SpreadsheetApp.create(newTitle);
      const propKey = getPropKeyForStandard_(std);
      props.setProperty(propKey, newSs.getId());
      action = 'created';
      Logger.log('Created spreadsheet "' + newTitle + '" and saved key ' + propKey);
    }

    const setupResult = setupSheets(std);
    report.push({
      standard: std,
      action: action,
      spreadsheetId: setupResult.spreadsheetId,
      monthlyTabs: setupResult.monthlyTabs
    });
  });

  refreshCache();
  const syncResult = syncTeacherAccess(false);
  const triggerResult = ensureUsersEditTrigger_();
  return {
    ok: true,
    accessSheet: accessSheetReport,
    standards: report,
    allowedCount: syncResult.allowedCount,
    triggerInstalled: Boolean(triggerResult && triggerResult.installed)
  };
}

function onEdit(e) {
  if (!e || !e.range) return;
  const sheetName = e.range.getSheet().getName();
  if (sheetName === CONFIG.USERS_SHEET) {
    refreshCache();
  }
}

function refreshCache() {
  CacheService.getScriptCache().removeAll([CONFIG.USERS_CACHE_KEY]);
  return { ok: true };
}

/* =========================================================
   PUBLIC CLIENT ENDPOINTS (google.script.run & JSON API)
   ========================================================= */

/**
 * Bootstrap call on page load:
 * returns today's date, dynamically resolved class list, user role,
 * and live student roster + saved attendance for the default class.
 */
function getInitData() {
  const todayStr = getTodayIso_();
  const todayDisplay = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'd MMMM yyyy');
  const user = resolveCurrentUser_();
  const classes = getAvailableStandards_();

  let defaultClass = classes[0] || CONFIG.BOUND_DEFAULT_STANDARD;
  for (let i = 0; i < classes.length; i++) {
    if (isStandardConfigured_(classes[i])) {
      defaultClass = classes[i];
      break;
    }
  }

  const initialAttendance = getClassAttendance(defaultClass, todayStr);

  return {
    todayStr: todayStr,
    todayDisplay: todayDisplay,
    classes: classes,
    defaultClass: defaultClass,
    user: user,
    initialAttendance: initialAttendance
  };
}

/**
 * Dynamically fetches the latest student roster from the target standard's
 * Google Spreadsheet (Students master tab) and merges any saved attendance
 * from the corresponding monthly tab for dateStr.
 */
function getClassAttendance(className, dateStr) {
  resolveCurrentUser_();
  const cls = normalizeStandard_(className);
  const date = normalizeDateInput_(dateStr);

  if (!cls) {
    throw new Error('Please select a valid Class.');
  }
  if (!date) {
    throw new Error('Please select a valid attendance date (YYYY-MM-DD).');
  }

  const monthName = getMonthTabName_(date);

  if (!isStandardConfigured_(cls)) {
    return {
      className: cls,
      dateStr: date,
      monthName: monthName,
      configured: false,
      message:
        cls +
        ' Standard spreadsheet is not connected yet. Add ' +
        getPropKeyForStandard_(cls) +
        ' in Script Properties or run setupAllStandards().',
      isMarked: false,
      meta: null,
      students: []
    };
  }

  const ss = getSpreadsheetForStandard_(cls);
  const studentsSheet = findStudentsSheet_(ss);
  if (!studentsSheet) {
    return {
      className: cls,
      dateStr: date,
      monthName: monthName,
      configured: true,
      missingStudentsSheet: true,
      message:
        'No "' +
        CONFIG.STUDENTS_SHEET +
        '" tab found in the ' +
        cls +
        ' Standard spreadsheet. Create a "' +
        CONFIG.STUDENTS_SHEET +
        '" tab with Roll Number and Student Name columns.',
      isMarked: false,
      meta: null,
      students: []
    };
  }

  const classStudents = getStudentsList_(ss);
  const savedResult = getSavedMonthlyRecords_(ss, date);
  const savedByRoll = savedResult.byRoll;

  const students = classStudents.map(function (s) {
    const saved = savedByRoll[String(s.roll)];
    return {
      roll: s.roll,
      name: s.name,
      status: saved ? saved.status : 'Present',
      savedStatus: saved ? saved.status : null,
      hasSavedRecord: Boolean(saved)
    };
  });

  return {
    className: cls,
    dateStr: date,
    monthName: monthName,
    configured: true,
    isMarked: savedResult.isMarked,
    meta: savedResult.meta,
    students: students
  };
}

/**
 * Saves or updates attendance for one Class + Date in that class's spreadsheet
 * under the matching monthly tab (January..December) using LockService & (roll, date) upsert.
 */
function submitAttendance(payload) {
  if (!payload || !Array.isArray(payload.records)) {
    throw new Error('Invalid attendance payload.');
  }

  const cls = normalizeStandard_(payload.className);
  const date = normalizeDateInput_(payload.dateStr);

  if (!cls || !date) {
    throw new Error('A valid Class and Date (YYYY-MM-DD) are required.');
  }

  if (!isStandardConfigured_(cls)) {
    throw new Error(
      cls +
        ' Standard spreadsheet is not configured yet. Please connect its Google Spreadsheet first.'
    );
  }

  if (payload.records.length === 0) {
    throw new Error('No student attendance records to submit.');
  }

  const seenRolls = {};
  const cleanRecords = payload.records.map(function (rec) {
    const roll = Number(rec.roll);
    const name = normalizeText_(rec.name);
    const rawStatus = normalizeText_(rec.status);
    if (!roll || roll <= 0 || !Number.isFinite(roll) || !name) {
      throw new Error('Invalid student record encountered (missing Roll Number or Name).');
    }
    if (rawStatus !== 'Present' && rawStatus !== 'Absent') {
      throw new Error('Invalid attendance status for Roll No. ' + roll + '.');
    }
    const rollKey = String(roll);
    if (seenRolls[rollKey]) {
      throw new Error('Duplicate Roll Number ' + roll + ' detected in submission.');
    }
    seenRolls[rollKey] = true;
    return { roll: roll, name: name, status: rawStatus };
  });

  const user = resolveCurrentUser_();
  const actorLabel =
    user.email || normalizeText_(payload.teacherName) || 'Class Teacher';
  const nowStr = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
  const monthName = getMonthTabName_(date);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getSpreadsheetForStandard_(cls);
    const monthSheet = ensureMonthlyTab_(ss, monthName);

    const upsertRes = upsertMonthlyRows_(monthSheet, date, cleanRecords);
    const summaryData = syncDailySummaryFromMonthly_(ss, monthSheet, date, actorLabel, nowStr);

    SpreadsheetApp.flush();

    return {
      ok: true,
      isUpdate: upsertRes.updatedCount > 0,
      updatedCount: upsertRes.updatedCount,
      addedCount: upsertRes.addedCount,
      dateStr: date,
      monthName: monthName,
      className: cls,
      total: summaryData.total,
      present: summaryData.present,
      absent: summaryData.absent,
      pct: summaryData.pct,
      absentStudents: summaryData.absentStudents,
      markedBy: actorLabel,
      updatedAt: nowStr
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Updates an existing attendance record or adds a missing record for a single
 * student on a selected date (by Roll Number + Date) without creating duplicates.
 */
function updateStudentAttendance(payload) {
  if (!payload) {
    throw new Error('Invalid student attendance update payload.');
  }

  const cls = normalizeStandard_(payload.className);
  const date = normalizeDateInput_(payload.dateStr);
  const roll = Number(payload.roll);
  const name = normalizeText_(payload.name);
  const rawStatus = normalizeText_(payload.status);

  if (!cls || !date) {
    throw new Error('A valid Class and Date (YYYY-MM-DD) are required.');
  }
  if (!isStandardConfigured_(cls)) {
    throw new Error(
      cls + ' Standard spreadsheet is not configured yet. Please connect its Google Spreadsheet first.'
    );
  }
  if (!roll || roll <= 0 || !Number.isFinite(roll) || !name) {
    throw new Error('Valid Roll Number and Student Name are required.');
  }
  if (rawStatus !== 'Present' && rawStatus !== 'Absent') {
    throw new Error('Attendance status must be Present or Absent.');
  }

  const user = resolveCurrentUser_();
  const actorLabel =
    user.email || normalizeText_(payload.teacherName) || 'Class Teacher';
  const nowStr = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
  const monthName = getMonthTabName_(date);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getSpreadsheetForStandard_(cls);
    const monthSheet = ensureMonthlyTab_(ss, monthName);

    const upsertRes = upsertMonthlyRows_(monthSheet, date, [
      { roll: roll, name: name, status: rawStatus }
    ]);
    const summaryData = syncDailySummaryFromMonthly_(ss, monthSheet, date, actorLabel, nowStr);

    SpreadsheetApp.flush();

    return {
      ok: true,
      action: upsertRes.updatedCount > 0 ? 'updated' : 'added',
      roll: roll,
      name: name,
      status: rawStatus,
      dateStr: date,
      monthName: monthName,
      className: cls,
      markedBy: actorLabel,
      updatedAt: nowStr,
      summary: summaryData
    };
  } finally {
    lock.releaseLock();
  }
}

function verifyPrincipalPin(pin) {
  resolveCurrentUser_();
  const expected =
    PropertiesService.getScriptProperties().getProperty('PRINCIPAL_PIN') ||
    CONFIG.DEFAULT_PRINCIPAL_PIN;
  if (String(pin || '').trim() === String(expected).trim()) {
    return { ok: true };
  }
  return { ok: false, message: 'Incorrect Principal passcode.' };
}

/**
 * Principal Dashboard read: aggregates live roster & daily summary across
 * all configured standards for dateStr.
 */
function getPrincipalSummary(dateStr, pin) {
  const date = normalizeDateInput_(dateStr) || getTodayIso_();
  const user = resolveCurrentUser_();

  if (!user.isPrincipal) {
    const pinCheck = verifyPrincipalPin(pin);
    if (!pinCheck.ok) {
      throw new Error('Principal access required. Please enter a valid Principal passcode.');
    }
  }

  let submittedClasses = 0;
  let totalStudents = 0;
  let presentStudents = 0;
  let absentStudents = 0;
  const classes = [];
  const standards = getAvailableStandards_();

  standards.forEach(function (std) {
    if (!isStandardConfigured_(std)) {
      return;
    }

    const ss = getSpreadsheetForStandard_(std);
    const roster = getStudentsList_(ss);
    const rosterCount = roster.length;
    const saved = getSummaryEntryForDate_(ss, date);

    if (saved) {
      submittedClasses++;
      totalStudents += saved.total;
      presentStudents += saved.present;
      absentStudents += saved.absent;

      classes.push({
        className: std,
        status: 'Submitted',
        total: saved.total,
        present: saved.present,
        absent: saved.absent,
        pct: saved.pct,
        absentNames: saved.absentNames,
        markedBy: saved.markedBy,
        updatedAt: saved.updatedAt
      });
    } else {
      totalStudents += rosterCount;
      classes.push({
        className: std,
        status: 'Pending',
        total: rosterCount,
        present: 0,
        absent: 0,
        pct: 0,
        absentNames: '-',
        markedBy: '-',
        updatedAt: '-'
      });
    }
  });

  const overallPct =
    presentStudents + absentStudents > 0
      ? Math.round((presentStudents / (presentStudents + absentStudents)) * 100)
      : 0;

  return {
    dateStr: date,
    totals: {
      totalClasses: classes.length,
      submittedClasses: submittedClasses,
      pendingClasses: classes.length - submittedClasses,
      totalStudents: totalStudents,
      presentStudents: presentStudents,
      absentStudents: absentStudents,
      overallPct: overallPct
    },
    classes: classes
  };
}

/* =========================================================
   INTERNAL SPREADSHEET, ROSTER & MONTHLY TAB HELPERS
   ========================================================= */

function getPropKeyForStandard_(standard) {
  const std = normalizeStandard_(standard);
  if (CONFIG.SPREADSHEET_PROP_KEYS[std]) {
    return CONFIG.SPREADSHEET_PROP_KEYS[std];
  }
  return 'SPREADSHEET_ID_' + std.toUpperCase();
}

function extractSpreadsheetId_(val) {
  const clean = normalizeText_(val);
  if (!clean) return '';
  const match = clean.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : clean;
}

function getConfiguredStandardsMap_() {
  const map = {};

  Object.keys(CONFIG.STANDARD_SPREADSHEETS).forEach(function (k) {
    const std = normalizeStandard_(k);
    if (std) {
      map[std] = extractSpreadsheetId_(CONFIG.STANDARD_SPREADSHEETS[k]);
    }
  });

  const props = PropertiesService.getScriptProperties().getProperties() || {};

  if (props.STANDARD_SPREADSHEETS_JSON) {
    try {
      const jsonMap = JSON.parse(props.STANDARD_SPREADSHEETS_JSON);
      Object.keys(jsonMap || {}).forEach(function (k) {
        const std = normalizeStandard_(k);
        const val = extractSpreadsheetId_(jsonMap[k]);
        if (std && val) {
          map[std] = val;
        }
      });
    } catch (err) {
      // Ignore malformed JSON property
    }
  }

  Object.keys(props).forEach(function (propKey) {
    if (propKey === CONFIG.USERS_SPREADSHEET_PROP) return;
    if (propKey.indexOf('SPREADSHEET_ID_') === 0) {
      const suffix = propKey.slice('SPREADSHEET_ID_'.length);
      const std = normalizeStandard_(suffix);
      const val = extractSpreadsheetId_(props[propKey]);
      if (std && val) {
        map[std] = val;
      }
    }
  });

  return map;
}

function getAvailableStandards_() {
  const map = getConfiguredStandardsMap_();
  return Object.keys(map).sort(function (a, b) {
    const na = parseInt(a, 10) || 0;
    const nb = parseInt(b, 10) || 0;
    if (na !== nb) return na - nb;
    return a.localeCompare(b);
  });
}

function getSpreadsheetIdForStandard_(standard) {
  const std = normalizeStandard_(standard);
  if (!std) return '';

  const propKey = getPropKeyForStandard_(std);
  const propVal = extractSpreadsheetId_(
    PropertiesService.getScriptProperties().getProperty(propKey)
  );
  if (propVal) return propVal;

  const map = getConfiguredStandardsMap_();
  return extractSpreadsheetId_(map[std]);
}

function isStandardConfigured_(standard) {
  const std = normalizeStandard_(standard);
  if (!std) return false;
  if (getSpreadsheetIdForStandard_(std)) return true;

  if (std === CONFIG.BOUND_DEFAULT_STANDARD) {
    try {
      return Boolean(SpreadsheetApp.getActiveSpreadsheet());
    } catch (err) {
      return false;
    }
  }
  return false;
}

function getSpreadsheetForStandard_(standard) {
  const std = normalizeStandard_(standard);
  if (!std) {
    throw new Error('Invalid standard: ' + standard);
  }

  const id = getSpreadsheetIdForStandard_(std);
  if (id) {
    return SpreadsheetApp.openById(id);
  }

  if (std === CONFIG.BOUND_DEFAULT_STANDARD) {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  }

  const propKey = getPropKeyForStandard_(std);
  throw new Error(
    std +
      ' Standard spreadsheet is not configured. Set Script Property "' +
      propKey +
      '" or CONFIG.STANDARD_SPREADSHEETS["' +
      std +
      '"].'
  );
}

function getPrimaryStandardName_() {
  const standards = getAvailableStandards_();
  for (let i = 0; i < standards.length; i++) {
    if (isStandardConfigured_(standards[i])) {
      return standards[i];
    }
  }
  return '';
}

function getPrimarySpreadsheet_() {
  const primaryStd = getPrimaryStandardName_();
  return primaryStd ? getSpreadsheetForStandard_(primaryStd) : null;
}

function ensureSheetWithHeaders_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * Ensures a monthly tab exists with the 4-column structure:
 * Roll Number | Student Name | Date | Attendance Status
 * If an older 5-column tab still has a "Class" column at col 3, removes col 3 safely
 * without disturbing existing Roll Number, Student Name, Date, or Status data.
 */
function ensureMonthlyTab_(ss, monthName) {
  let sheet = ss.getSheetByName(monthName);
  const createdOrEmpty = !sheet || sheet.getLastRow() === 0;
  sheet = ensureSheetWithHeaders_(ss, monthName, HEADERS.ATTENDANCE);

  if (sheet.getLastRow() >= 1) {
    const hdr = sheet.getRange(1, 1, 1, 5).getValues()[0].map(function (h) {
      return normalizeText_(h).toLowerCase();
    });
    if (hdr[2] === 'class' && hdr[3] === 'date' && typeof sheet.deleteColumn === 'function') {
      sheet.deleteColumn(3);
      sheet.getRange(1, 1, 1, HEADERS.ATTENDANCE.length).setValues([HEADERS.ATTENDANCE]);
      sheet.getRange(1, 1, 1, HEADERS.ATTENDANCE.length).setFontWeight('bold');
      sheet.getRange('C:C').setNumberFormat('@');
    }
  }

  if (createdOrEmpty) {
    sheet.getRange('C:C').setNumberFormat('@');
  }
  return sheet;
}

function ensureSummarySheet_(ss) {
  const sheet = ensureSheetWithHeaders_(ss, CONFIG.SUMMARY_SHEET, HEADERS.SUMMARY);
  if (sheet.getLastRow() >= 1) {
    const hdr = sheet.getRange(1, 1, 1, 9).getValues()[0].map(function (h) {
      return normalizeText_(h).toLowerCase();
    });
    if (hdr[1] === 'class' && hdr[2] === 'total' && typeof sheet.deleteColumn === 'function') {
      sheet.deleteColumn(2);
      sheet.getRange(1, 1, 1, HEADERS.SUMMARY.length).setValues([HEADERS.SUMMARY]);
      sheet.getRange(1, 1, 1, HEADERS.SUMMARY.length).setFontWeight('bold');
    }
  }
  return sheet;
}

/**
 * Finds the permanent student master sheet inside a standard's spreadsheet.
 * Never treats monthly attendance tabs, Users, or Daily_Summary as the master list.
 */
function findStudentsSheet_(ss) {
  const direct = ss.getSheetByName(CONFIG.STUDENTS_SHEET);
  if (direct) return direct;

  if (typeof ss.getSheets !== 'function') return null;
  const allSheets = ss.getSheets();
  const excluded = {};
  MONTH_NAMES.forEach(function (m) {
    excluded[m.toLowerCase()] = true;
  });
  excluded[CONFIG.USERS_SHEET.toLowerCase()] = true;
  excluded[CONFIG.SUMMARY_SHEET.toLowerCase()] = true;

  for (let i = 0; i < allSheets.length; i++) {
    const nameLower = normalizeText_(allSheets[i].getName()).toLowerCase();
    if (excluded[nameLower]) continue;
    if (CONFIG.STUDENTS_SHEET_ALIASES.indexOf(nameLower) !== -1) {
      return allSheets[i];
    }
  }
  return null;
}

/**
 * Reads the live student roster directly from the standard's Students sheet (no stale cache).
 * Does not expect or require a Class column since each standard has its own spreadsheet.
 */
function getStudentsList_(ss) {
  const sheet = findStudentsSheet_(ss);
  if (!sheet || sheet.getLastRow() <= 1) {
    return [];
  }

  const allRows = sheet.getDataRange().getValues();
  const headerRow = allRows[0].map(function (h) {
    return normalizeText_(h).toLowerCase().replace(/[^a-z0-9]/g, '');
  });

  const idx = {
    roll: findHeaderIndex_(headerRow, ['rollnumber', 'rollno', 'roll']),
    name: findHeaderIndex_(headerRow, [
      'studentname',
      'studentsname',
      'nameofthestudents',
      'fullname',
      'name'
    ]),
    status: findHeaderIndex_(headerRow, ['status'])
  };

  const useHeaderMap = idx.roll !== -1 && idx.name !== -1;
  const students = [];

  for (let i = 1; i < allRows.length; i++) {
    const row = allRows[i];
    let roll, name;

    if (useHeaderMap) {
      if (idx.status !== -1) {
        const rowStatus = normalizeText_(row[idx.status]).toLowerCase();
        if (rowStatus && rowStatus !== 'active') continue;
      }
      roll = Number(row[idx.roll]);
      name = normalizeText_(row[idx.name]);
    } else {
      roll = Number(row[0]);
      name = normalizeText_(row[1]);
    }

    if (!roll || roll <= 0 || !Number.isFinite(roll) || !name) continue;

    students.push({
      roll: roll,
      name: name
    });
  }

  students.sort(function (a, b) {
    return a.roll - b.roll;
  });

  return students;
}

function findHeaderIndex_(headerRow, candidates) {
  for (let i = 0; i < candidates.length; i++) {
    const idx = headerRow.indexOf(candidates[i]);
    if (idx !== -1) return idx;
  }
  return -1;
}

function getUsersSpreadsheetId_() {
  return extractSpreadsheetId_(
    PropertiesService.getScriptProperties().getProperty(CONFIG.USERS_SPREADSHEET_PROP)
  );
}

function hasDedicatedUsersSpreadsheet_() {
  return Boolean(getUsersSpreadsheetId_());
}

function getUsersSpreadsheet_() {
  const usersId = getUsersSpreadsheetId_();
  if (usersId) {
    return SpreadsheetApp.openById(usersId);
  }
  return getPrimarySpreadsheet_();
}

function resolveCurrentUser_() {
  const email = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email) {
    throw new Error(
      'Unable to read your Google account email. Sign in to an authorized Google account and reopen the attendance app.'
    );
  }

  let users = {};
  let allowedMap = {};
  try {
    users = getUsersMap_();
    allowedMap = getAllowedEmailsMap_(users);
  } catch (err) {
    // If the visitor cannot open the dedicated Staff Access spreadsheet, fall back to Script Properties
    allowedMap = getScriptPropertyAllowedEmailsMap_();
  }

  if (!allowedMap[email]) {
    throw new Error(
      'Access denied for "' +
        email +
        '". Ask the Principal to add your email to the Staff Access (Users) sheet or SPREADSHEET_EDITOR_EMAILS.'
    );
  }

  const matched = users[email];
  if (matched && matched.active !== false) {
    const isPrincipal = matched.role.toLowerCase() === 'principal';
    return {
      email: email,
      name: matched.name || email,
      role: isPrincipal ? 'Principal' : 'Teacher',
      isPrincipal: isPrincipal,
      emailAvailable: true
    };
  }

  return {
    email: email,
    name: email.split('@')[0],
    role: 'Teacher',
    isPrincipal: false,
    emailAvailable: true
  };
}

function getScriptPropertyAllowedEmailsMap_() {
  const allowed = {};
  const props = PropertiesService.getScriptProperties();
  parseEmailList_(props.getProperty(CONFIG.SPREADSHEET_EDITOR_EMAILS_PROP)).forEach(function (email) {
    allowed[email] = true;
  });
  parseEmailList_(props.getProperty(CONFIG.INITIAL_PRINCIPAL_EMAIL_PROP)).forEach(function (email) {
    allowed[email] = true;
  });
  return allowed;
}

function getAllowedEmailsMap_(usersMapOpt) {
  const allowed = getScriptPropertyAllowedEmailsMap_();
  const users = usersMapOpt || getUsersMap_();

  Object.keys(users).forEach(function (email) {
    if (users[email] && users[email].active !== false) {
      allowed[email] = true;
    }
  });

  try {
    const usersSs = getUsersSpreadsheet_();
    const owner = usersSs && typeof usersSs.getOwner === 'function' ? usersSs.getOwner() : null;
    const ownerEmail =
      owner && typeof owner.getEmail === 'function'
        ? normalizeText_(owner.getEmail()).toLowerCase()
        : '';
    if (ownerEmail) {
      allowed[ownerEmail] = true;
    }
  } catch (err) {
    // Ignore if spreadsheet owner cannot be read
  }

  return allowed;
}

function getAllowedEmailsList_(usersMapOpt) {
  return Object.keys(getAllowedEmailsMap_(usersMapOpt));
}

function getUsersMap_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CONFIG.USERS_CACHE_KEY);
  if (cached) {
    return JSON.parse(cached);
  }

  const ss = getUsersSpreadsheet_();
  const map = {};
  if (!ss) return map;

  const sheet = ss.getSheetByName(CONFIG.USERS_SHEET);
  if (!sheet || sheet.getLastRow() <= 1) {
    return map;
  }

  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues();
  rows.forEach(function (r) {
    const email = normalizeText_(r[0]).toLowerCase();
    if (!email) return;
    const role = normalizeText_(r[2]) || 'Teacher';
    const roleLower = role.toLowerCase();
    map[email] = {
      name: normalizeText_(r[1]),
      role: role,
      active: roleLower !== 'disabled' && roleLower !== 'inactive'
    };
  });

  cache.put(CONFIG.USERS_CACHE_KEY, JSON.stringify(map), CONFIG.CACHE_TTL_SECONDS);
  return map;
}

/**
 * Reads saved attendance rows from the target monthly tab (4 columns:
 * Roll Number | Student Name | Date | Attendance Status) for exact dateStr.
 */
function getSavedMonthlyRecords_(ss, dateStr) {
  const monthName = getMonthTabName_(dateStr);
  const sheet = ss.getSheetByName(monthName);

  const result = {
    isMarked: false,
    meta: null,
    byRoll: {}
  };

  if (!sheet || sheet.getLastRow() <= 1) {
    return result;
  }

  const hdr = sheet.getRange(1, 1, 1, Math.min(sheet.getLastColumn ? sheet.getLastColumn() : 5, 5)).getValues()[0];
  const hasLegacyClassCol =
    normalizeText_(hdr[2]).toLowerCase() === 'class' &&
    normalizeText_(hdr[3]).toLowerCase() === 'date';

  const colCount = hasLegacyClassCol ? 5 : HEADERS.ATTENDANCE.length;
  const dateColIdx = hasLegacyClassCol ? 3 : 2;
  const statusColIdx = hasLegacyClassCol ? 4 : 3;

  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, colCount).getValues();

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const rowDate = formatDateCell_(row[dateColIdx]);

    // Year-aware exact date match (YYYY-MM-DD)
    if (rowDate !== dateStr) continue;

    const rollNum = Number(row[0]);
    if (!rollNum || rollNum <= 0) continue;

    result.isMarked = true;
    const status = normalizeText_(row[statusColIdx]) === 'Absent' ? 'Absent' : 'Present';
    result.byRoll[String(rollNum)] = {
      roll: rollNum,
      name: normalizeText_(row[1]),
      status: status
    };
  }

  if (result.isMarked) {
    const summaryMeta = getSummaryMetaForDate_(ss, dateStr);
    result.meta = summaryMeta || {
      markedBy: 'Class Teacher',
      updatedAt: dateStr
    };
  }

  return result;
}

function getSummaryMetaForDate_(ss, dateStr) {
  const summarySheet = ss.getSheetByName(CONFIG.SUMMARY_SHEET);
  if (!summarySheet || summarySheet.getLastRow() <= 1) return null;

  const hdr = summarySheet.getRange(1, 1, 1, 9).getValues()[0];
  const hasLegacyClassCol =
    normalizeText_(hdr[1]).toLowerCase() === 'class' &&
    normalizeText_(hdr[2]).toLowerCase() === 'total';
  const offset = hasLegacyClassCol ? 1 : 0;

  const rows = summarySheet
    .getRange(2, 1, summarySheet.getLastRow() - 1, HEADERS.SUMMARY.length + offset)
    .getValues();
  for (let i = 0; i < rows.length; i++) {
    const rDate = formatDateCell_(rows[i][0]);
    if (rDate === dateStr) {
      return {
        markedBy: normalizeText_(rows[i][6 + offset]) || 'Class Teacher',
        updatedAt: normalizeText_(rows[i][7 + offset]) || dateStr
      };
    }
  }
  return null;
}

function getSummaryEntryForDate_(ss, dateStr) {
  const summarySheet = ss.getSheetByName(CONFIG.SUMMARY_SHEET);
  if (summarySheet && summarySheet.getLastRow() > 1) {
    const hdr = summarySheet.getRange(1, 1, 1, 9).getValues()[0];
    const hasLegacyClassCol =
      normalizeText_(hdr[1]).toLowerCase() === 'class' &&
      normalizeText_(hdr[2]).toLowerCase() === 'total';
    const offset = hasLegacyClassCol ? 1 : 0;

    const values = summarySheet
      .getRange(2, 1, summarySheet.getLastRow() - 1, HEADERS.SUMMARY.length + offset)
      .getValues();

    for (let i = 0; i < values.length; i++) {
      const row = values[i];
      const rowDate = formatDateCell_(row[0]);
      if (rowDate === dateStr) {
        return {
          total: Number(row[1 + offset]) || 0,
          present: Number(row[2 + offset]) || 0,
          absent: Number(row[3 + offset]) || 0,
          pct: Number(row[4 + offset]) || 0,
          absentNames: normalizeText_(row[5 + offset]) || 'None',
          markedBy: normalizeText_(row[6 + offset]) || '',
          updatedAt: normalizeText_(row[7 + offset]) || ''
        };
      }
    }
  }

  const saved = getSavedMonthlyRecords_(ss, dateStr);
  if (!saved.isMarked) return null;

  const rolls = Object.keys(saved.byRoll);
  const total = rolls.length;
  let present = 0;
  let absent = 0;
  const absentNamesArr = [];

  rolls.forEach(function (r) {
    const rec = saved.byRoll[r];
    if (rec.status === 'Absent') {
      absent++;
      absentNamesArr.push((rec.name || 'Roll ' + r) + ' (' + r + ')');
    } else {
      present++;
    }
  });

  const pct = total > 0 ? Math.round((present / total) * 100) : 0;
  return {
    total: total,
    present: present,
    absent: absent,
    pct: pct,
    absentNames: absentNamesArr.length > 0 ? absentNamesArr.join(', ') : 'None',
    markedBy: saved.meta ? saved.meta.markedBy : 'Class Teacher',
    updatedAt: saved.meta ? saved.meta.updatedAt : dateStr
  };
}

/**
 * Year-aware upsert into a monthly tab (4 columns: Roll Number, Student Name, Date, Attendance Status).
 * Matches existing records by (Roll Number + Date):
 *   - Updates existing matching rows in-place without creating duplicates
 *   - Appends records for students who had no entry on dateStr
 *   - Preserves all historical rows from other dates, other years, and unedited students
 */
function upsertMonthlyRows_(sheet, dateStr, records) {
  const numCols = HEADERS.ATTENDANCE.length;
  const lastRow = sheet.getLastRow();

  const incomingByRoll = {};
  records.forEach(function (rec) {
    incomingByRoll[String(rec.roll)] = rec;
  });

  if (lastRow <= 1) {
    const newRows = records.map(function (r) {
      return [r.roll, r.name, dateStr, r.status];
    });
    if (newRows.length > 0) {
      sheet.getRange(2, 3, newRows.length, 1).setNumberFormat('@');
      sheet.getRange(2, 1, newRows.length, numCols).setValues(newRows);
    }
    return { updatedCount: 0, addedCount: newRows.length };
  }

  const allValues = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  const rowIndexByRoll = {};
  let hasDuplicatesForDate = false;
  let hasAnyRowsForDate = false;
  let hasOtherRows = false;

  for (let i = 0; i < allValues.length; i++) {
    const row = allValues[i];
    const rowRoll = Number(row[0]);
    const rowDate = formatDateCell_(row[2]);
    if (!rowRoll && !normalizeText_(row[1]) && !rowDate) continue;

    if (rowDate === dateStr) {
      hasAnyRowsForDate = true;
      const rollKey = String(rowRoll);
      if (rowIndexByRoll[rollKey] !== undefined) {
        hasDuplicatesForDate = true;
      } else {
        rowIndexByRoll[rollKey] = i + 2; // 1-based sheet row
      }
    } else {
      hasOtherRows = true;
    }
  }

  if (!hasDuplicatesForDate) {
    let updatedCount = 0;
    const toAppend = [];

    records.forEach(function (rec) {
      const existingRowIdx = rowIndexByRoll[String(rec.roll)];
      const rowVals = [rec.roll, rec.name, dateStr, rec.status];
      if (existingRowIdx !== undefined) {
        sheet.getRange(existingRowIdx, 3, 1, 1).setNumberFormat('@');
        sheet.getRange(existingRowIdx, 1, 1, numCols).setValues([rowVals]);
        updatedCount++;
      } else {
        toAppend.push(rowVals);
      }
    });

    if (toAppend.length > 0) {
      const startRow =
        hasOtherRows && !hasAnyRowsForDate ? lastRow + 2 : lastRow + 1;
      sheet.getRange(startRow, 3, toAppend.length, 1).setNumberFormat('@');
      sheet.getRange(startRow, 1, toAppend.length, numCols).setValues(toAppend);
    }

    return { updatedCount: updatedCount, addedCount: toAppend.length };
  }

  // Deduplication fallback: clean duplicate (roll, dateStr) rows while preserving all other dates/years
  const keptRows = [];
  const handledRolls = {};
  let updatedCount = 0;
  let lastKeptDate = '';

  for (let i = 0; i < allValues.length; i++) {
    const row = allValues[i];
    const rowRoll = Number(row[0]);
    const rowName = normalizeText_(row[1]);
    const rowDate = formatDateCell_(row[2]);
    const rowStatus = normalizeText_(row[3]);

    if (!rowRoll && !rowName && !rowDate) continue;

    if (rowDate === dateStr) {
      const rollKey = String(rowRoll);
      if (handledRolls[rollKey]) {
        continue; // Drop duplicate row for same (roll, dateStr)
      }
      handledRolls[rollKey] = true;
      if (lastKeptDate && lastKeptDate !== rowDate) {
        keptRows.push(['', '', '', '']);
      }
      if (incomingByRoll[rollKey]) {
        const inc = incomingByRoll[rollKey];
        keptRows.push([inc.roll, inc.name, dateStr, inc.status]);
        updatedCount++;
      } else {
        keptRows.push([row[0], row[1], rowDate, rowStatus]);
      }
      lastKeptDate = rowDate;
    } else {
      if (lastKeptDate && lastKeptDate !== rowDate) {
        keptRows.push(['', '', '', '']);
      }
      keptRows.push([row[0], row[1], rowDate, rowStatus]);
      lastKeptDate = rowDate;
    }
  }

  let addedCount = 0;
  records.forEach(function (rec) {
    const rollKey = String(rec.roll);
    if (!handledRolls[rollKey]) {
      if (lastKeptDate && lastKeptDate !== dateStr) {
        keptRows.push(['', '', '', '']);
      }
      keptRows.push([rec.roll, rec.name, dateStr, rec.status]);
      handledRolls[rollKey] = true;
      lastKeptDate = dateStr;
      addedCount++;
    }
  });

  sheet.getRange(2, 1, lastRow - 1, numCols).clearContent();
  if (keptRows.length > 0) {
    sheet.getRange(2, 3, keptRows.length, 1).setNumberFormat('@');
    sheet.getRange(2, 1, keptRows.length, numCols).setValues(keptRows);
  }

  return { updatedCount: updatedCount, addedCount: addedCount };
}

function syncDailySummaryFromMonthly_(ss, monthSheet, dateStr, actorLabel, nowStr) {
  const numCols = HEADERS.ATTENDANCE.length;
  const lastRow = monthSheet.getLastRow();
  const recordsForDate = [];

  if (lastRow > 1) {
    const values = monthSheet.getRange(2, 1, lastRow - 1, numCols).getValues();
    for (let i = 0; i < values.length; i++) {
      const rDate = formatDateCell_(values[i][2]);
      if (rDate !== dateStr) continue;
      const roll = Number(values[i][0]);
      const name = normalizeText_(values[i][1]);
      if (!roll || !name) continue;
      const status = normalizeText_(values[i][3]) === 'Absent' ? 'Absent' : 'Present';
      recordsForDate.push({ roll: roll, name: name, status: status });
    }
  }

  recordsForDate.sort(function (a, b) {
    return a.roll - b.roll;
  });

  const total = recordsForDate.length;
  const absentStudents = recordsForDate.filter(function (r) {
    return r.status === 'Absent';
  });
  const absent = absentStudents.length;
  const present = total - absent;
  const pct = total > 0 ? Math.round((present / total) * 100) : 0;
  const absentNames =
    absentStudents.length > 0
      ? absentStudents
          .map(function (s) {
            return s.name + ' (' + s.roll + ')';
          })
          .join(', ')
      : 'None';

  const summarySheet = ensureSummarySheet_(ss);
  summarySheet.getRange('A:A').setNumberFormat('@');
  const summaryRow = [
    dateStr,
    total,
    present,
    absent,
    pct,
    absentNames,
    actorLabel,
    nowStr
  ];
  upsertSummaryRow_(summarySheet, dateStr, summaryRow);

  return {
    total: total,
    present: present,
    absent: absent,
    pct: pct,
    absentStudents: absentStudents
  };
}

function upsertSummaryRow_(sheet, dateStr, summaryRow) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const existing = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < existing.length; i++) {
      const rDate = formatDateCell_(existing[i][0]);
      if (rDate === dateStr) {
        const targetRow = i + 2;
        sheet.getRange(targetRow, 1, 1, 1).setNumberFormat('@');
        sheet.getRange(targetRow, 1, 1, HEADERS.SUMMARY.length).setValues([summaryRow]);
        return;
      }
    }
  }

  const appendRow = lastRow + 1;
  sheet.getRange(appendRow, 1, 1, 1).setNumberFormat('@');
  sheet.getRange(appendRow, 1, 1, HEADERS.SUMMARY.length).setValues([summaryRow]);
}

function getMonthTabName_(dateStr) {
  const parts = String(dateStr || '').split('-');
  if (parts.length !== 3) {
    throw new Error('Invalid date format for month resolution: ' + dateStr);
  }
  const monthIdx = parseInt(parts[1], 10) - 1;
  if (monthIdx < 0 || monthIdx >= MONTH_NAMES.length) {
    throw new Error('Invalid month in date: ' + dateStr);
  }
  return MONTH_NAMES[monthIdx];
}

function normalizeStandard_(val) {
  const raw = normalizeText_(val)
    .toLowerCase()
    .replace(/^(?:class|standard|std|grade)\s*/i, '')
    .replace(/\s*(?:standard|std)\s*$/i, '')
    .trim();

  if (!raw) return '';
  const match = raw.match(/^(\d+)(?:st|nd|rd|th)?$/i);
  if (!match) return '';
  const num = parseInt(match[1], 10);
  if (!num || num < 1 || num > 12) return '';
  return formatOrdinal_(num);
}

function formatOrdinal_(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return n + 'th';
  switch (n % 10) {
    case 1:
      return n + 'st';
    case 2:
      return n + 'nd';
    case 3:
      return n + 'rd';
    default:
      return n + 'th';
  }
}

function getTodayIso_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function normalizeDateInput_(val) {
  const str = String(val || '').trim();
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const y = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const d = parseInt(match[3], 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  return str;
}

function formatDateCell_(cellVal) {
  if (cellVal instanceof Date) {
    return Utilities.formatDate(cellVal, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  return String(cellVal || '').trim();
}

function normalizeText_(val) {
  return String(val || '').trim();
}
