const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE_GS_PATH = path.resolve(__dirname, '../gas/Code.gs');
const CODE_GS_SOURCE = fs.readFileSync(CODE_GS_PATH, 'utf8');

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => r.slice());

  function ensureSize(maxRow, maxCol) {
    while (rows.length < maxRow) rows.push([]);
    for (let r = 0; r < maxRow; r++) {
      while (rows[r].length < maxCol) rows[r].push('');
    }
  }

  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    setFrozenRows: () => {},
    getDataRange: () => ({
      getValues: () => rows.map((r) => r.slice())
    }),
    getRange: (rowOrA1, col, numRows = 1, numCols = 1) => {
      if (typeof rowOrA1 === 'string') {
        return {
          setNumberFormat: () => {},
          setFontWeight: () => {},
          getValues: () => [[]],
          setValues: () => {}
        };
      }
      const startRow = rowOrA1 - 1;
      const startCol = col - 1;
      return {
        setNumberFormat: () => {},
        setFontWeight: () => {},
        getValues: () => {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const row = rows[startRow + r] || [];
            const slice = [];
            for (let c = 0; c < numCols; c++) {
              slice.push(row[startCol + c] !== undefined ? row[startCol + c] : '');
            }
            out.push(slice);
          }
          return out;
        },
        setValues: (vals) => {
          ensureSize(startRow + vals.length, startCol + (vals[0] ? vals[0].length : 0));
          for (let r = 0; r < vals.length; r++) {
            for (let c = 0; c < vals[r].length; c++) {
              rows[startRow + r][startCol + c] = vals[r][c];
            }
          }
        }
      };
    },
    _rows: rows
  };
}

function createMockSpreadsheet({
  id,
  name,
  ownerEmail,
  editors = [],
  viewers = [],
  enforceAccess = false,
  initialSheets = {}
}) {
  const sheets = {};
  Object.entries(initialSheets).forEach(([sheetName, rows]) => {
    sheets[sheetName] = createMockSheet(sheetName, rows);
  });
  const editorList = editors.slice();
  const viewerList = viewers.slice();

  return {
    getId: () => id,
    getName: () => name,
    getOwner: () => (ownerEmail ? { getEmail: () => ownerEmail } : null),
    getEditors: () => editorList.map((email) => ({ getEmail: () => email })),
    getViewers: () => viewerList.map((email) => ({ getEmail: () => email })),
    addEditor: (email) => {
      if (!editorList.includes(email)) editorList.push(email);
    },
    removeEditor: (email) => {
      const idx = editorList.indexOf(email);
      if (idx !== -1) editorList.splice(idx, 1);
    },
    addViewer: (email) => {
      if (!viewerList.includes(email)) viewerList.push(email);
    },
    removeViewer: (email) => {
      const idx = viewerList.indexOf(email);
      if (idx !== -1) viewerList.splice(idx, 1);
    },
    getSheetByName: (sheetName) => sheets[sheetName] || null,
    insertSheet: (sheetName) => {
      const sheet = createMockSheet(sheetName);
      sheets[sheetName] = sheet;
      return sheet;
    },
    getSheets: () => Object.values(sheets),
    _canOpen: (email) =>
      !enforceAccess ||
      email === ownerEmail ||
      editorList.includes(email) ||
      viewerList.includes(email),
    _editors: editorList,
    _viewers: viewerList,
    _sheets: sheets
  };
}

function loadGasContext({
  scriptProps = {},
  spreadsheetsById = {},
  activeEmail = 'principal@school.org',
  effectiveEmail = 'principal@school.org'
} = {}) {
  const props = { ...scriptProps };
  const cacheStore = {};
  const installedTriggers = [];
  const state = { activeEmail, effectiveEmail };

  const sandbox = {
    console,
    Logger: { log: () => {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
        setProperty: (k, v) => {
          props[k] = String(v);
        },
        getProperties: () => ({ ...props })
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (Object.prototype.hasOwnProperty.call(cacheStore, k) ? cacheStore[k] : null),
        put: (k, v) => {
          cacheStore[k] = String(v);
        },
        removeAll: (keys) => {
          keys.forEach((k) => delete cacheStore[k]);
        }
      })
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => state.activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => state.effectiveEmail })
    },
    Utilities: {
      formatDate: () => '2026-12-11'
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => null,
      openById: (id) => {
        const ss = spreadsheetsById[id];
        if (!ss) throw new Error('Unknown ID: ' + id);
        if (!ss._canOpen(state.activeEmail)) {
          throw new Error('You do not have permission to access the requested document.');
        }
        return ss;
      },
      create: (title) => {
        const id = 'created_' + Object.keys(spreadsheetsById).length + '_' + title;
        const ss = createMockSpreadsheet({ id, name: title, ownerEmail: state.effectiveEmail });
        spreadsheetsById[id] = ss;
        return ss;
      },
      flush: () => {}
    },
    ScriptApp: {
      getProjectTriggers: () => installedTriggers.slice(),
      deleteTrigger: (trigger) => {
        const idx = installedTriggers.indexOf(trigger);
        if (idx !== -1) installedTriggers.splice(idx, 1);
      },
      newTrigger: (handlerName) => ({
        forSpreadsheet: (ssOrId) => ({
          onEdit: () => ({
            create: () => {
              const targetId = typeof ssOrId === 'string' ? ssOrId : ssOrId.getId();
              const trigger = {
                getHandlerFunction: () => handlerName,
                getTriggerSourceId: () => targetId
              };
              installedTriggers.push(trigger);
              return trigger;
            }
          })
        })
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {}
      })
    },
    HtmlService: {},
    ContentService: {}
  };

  vm.createContext(sandbox);
  vm.runInContext(CODE_GS_SOURCE, sandbox);

  return { sandbox, props, state, installedTriggers, spreadsheetsById };
}

test('setupAccessSpreadsheet creates Staff Access sheet, saves SPREADSHEET_ID_USERS, and keeps class sheets clean', () => {
  const sheet5 = createMockSpreadsheet({
    id: 'id-5',
    name: '5th Standard',
    ownerEmail: 'principal@school.org'
  });

  const { sandbox, props, installedTriggers, spreadsheetsById } = loadGasContext({
    scriptProps: { SPREADSHEET_ID_5TH: 'id-5' },
    spreadsheetsById: { 'id-5': sheet5 }
  });

  const accessRes = sandbox.setupAccessSpreadsheet();
  assert.equal(accessRes.ok, true);
  assert.equal(accessRes.action, 'created');
  assert.equal(accessRes.spreadsheetName, 'Siddhant High School - Staff Access');
  assert.equal(props.SPREADSHEET_ID_USERS, accessRes.spreadsheetId);
  assert.equal(installedTriggers.length, 1);
  assert.equal(installedTriggers[0].getTriggerSourceId(), accessRes.spreadsheetId);

  // SPREADSHEET_ID_USERS must never appear as a class standard
  assert.equal(sandbox.getAvailableStandards_().includes('USERS'), false);

  // Class setup skips redundant Users tab when dedicated Staff Access sheet exists
  sandbox.setupSheets('5th');
  assert.equal(sheet5.getSheetByName('Users'), null);
  assert.deepEqual(
    spreadsheetsById[accessRes.spreadsheetId]._sheets.Users._rows[1],
    ['principal@school.org', 'Principal', 'Principal']
  );
});

test('editing central Users sheet grants Viewer on Staff Access and Editor across all standards', () => {
  const accessSheet = createMockSpreadsheet({
    id: 'id-users',
    name: 'Siddhant High School - Staff Access',
    ownerEmail: 'principal@school.org',
    enforceAccess: true,
    initialSheets: {
      Users: [
        ['Email', 'Name', 'Role'],
        ['principal@school.org', 'Principal', 'Principal']
      ]
    }
  });
  const sheet5 = createMockSpreadsheet({
    id: 'id-5',
    name: '5th Standard',
    ownerEmail: 'principal@school.org',
    enforceAccess: true,
    initialSheets: {
      Students: [
        ['Roll Number', 'Student Name'],
        [1, 'Riya']
      ]
    }
  });
  const sheet6 = createMockSpreadsheet({
    id: 'id-6',
    name: '6th Standard',
    ownerEmail: 'principal@school.org',
    enforceAccess: true,
    initialSheets: {
      Students: [
        ['Roll Number', 'Student Name'],
        [1, 'Kabir']
      ]
    }
  });

  const { sandbox, state } = loadGasContext({
    scriptProps: {
      SPREADSHEET_ID_USERS: 'id-users',
      SPREADSHEET_ID_5TH: 'id-5',
      SPREADSHEET_ID_6TH: 'id-6'
    },
    spreadsheetsById: {
      'id-users': accessSheet,
      'id-5': sheet5,
      'id-6': sheet6
    }
  });

  // Unlisted outsider cannot open Staff Access sheet and receives a clean Access denied message
  state.activeEmail = 'outsider@gmail.com';
  assert.throws(() => sandbox.getInitData(), /Access denied for "outsider@gmail\.com"/);

  // Principal adds teacher to the ONE Staff Access sheet
  state.activeEmail = 'principal@school.org';
  accessSheet._sheets.Users._rows.push(['drivegautam28@gmail.com', 'Gautam', 'Teacher']);
  sandbox.onUsersEditTrigger({
    range: { getSheet: () => ({ getName: () => 'Users' }) }
  });

  // Teacher gets Viewer (read-only) on Staff Access and Editor on 5th + 6th
  assert.equal(accessSheet._viewers.includes('drivegautam28@gmail.com'), true);
  assert.equal(accessSheet._editors.includes('drivegautam28@gmail.com'), false);
  assert.equal(sheet5._editors.includes('drivegautam28@gmail.com'), true);
  assert.equal(sheet6._editors.includes('drivegautam28@gmail.com'), true);

  // Teacher can now load the Web App cleanly
  state.activeEmail = 'drivegautam28@gmail.com';
  const init = sandbox.getInitData();
  assert.equal(init.user.email, 'drivegautam28@gmail.com');
  assert.equal(init.user.role, 'Teacher');
  assert.equal(init.initialAttendance.students.length, 1);

  // Removing teacher with syncTeacherAccess(true) revokes Viewer on Staff Access and Editor on 5th & 6th
  state.activeEmail = 'principal@school.org';
  accessSheet._sheets.Users._rows.pop();
  sandbox.syncTeacherAccess(true);
  assert.equal(accessSheet._viewers.includes('drivegautam28@gmail.com'), false);
  assert.equal(sheet5._editors.includes('drivegautam28@gmail.com'), false);
  assert.equal(sheet6._editors.includes('drivegautam28@gmail.com'), false);
});
