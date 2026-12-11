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

function createMockSpreadsheet({ id, name, ownerEmail, editors = [], initialSheets = {} }) {
  const sheets = {};
  Object.entries(initialSheets).forEach(([sheetName, rows]) => {
    sheets[sheetName] = createMockSheet(sheetName, rows);
  });
  const editorList = editors.slice();

  return {
    getId: () => id,
    getName: () => name,
    getOwner: () => (ownerEmail ? { getEmail: () => ownerEmail } : null),
    getEditors: () => editorList.map((email) => ({ getEmail: () => email })),
    addEditor: (email) => {
      if (!editorList.includes(email)) editorList.push(email);
    },
    removeEditor: (email) => {
      const idx = editorList.indexOf(email);
      if (idx !== -1) editorList.splice(idx, 1);
    },
    getSheetByName: (sheetName) => sheets[sheetName] || null,
    insertSheet: (sheetName) => {
      const sheet = createMockSheet(sheetName);
      sheets[sheetName] = sheet;
      return sheet;
    },
    getSheets: () => Object.values(sheets),
    _editors: editorList,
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
        if (!spreadsheetsById[id]) throw new Error('Unknown ID: ' + id);
        return spreadsheetsById[id];
      },
      create: (title) => {
        const id = 'created_' + title;
        const ss = createMockSpreadsheet({ id, name: title, ownerEmail: state.effectiveEmail });
        spreadsheetsById[id] = ss;
        return ss;
      },
      flush: () => {}
    },
    ScriptApp: {
      getProjectTriggers: () => installedTriggers.slice(),
      newTrigger: (handlerName) => ({
        forSpreadsheet: (ssOrId) => ({
          onEdit: () => ({
            create: () => {
              const trigger = {
                getHandlerFunction: () => handlerName,
                _target: typeof ssOrId === 'string' ? ssOrId : ssOrId.getId()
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

  return { sandbox, state, installedTriggers, cacheStore };
}

test('strict allowlist blocks unlisted or disabled users across all endpoints', () => {
  const sheet5 = createMockSpreadsheet({
    id: 'id-5',
    name: '5th Standard',
    ownerEmail: 'principal@school.org',
    initialSheets: {
      Students: [
        ['Roll Number', 'Student Name'],
        [1, 'Aarav']
      ],
      Users: [
        ['Email', 'Name', 'Role'],
        ['principal@school.org', 'Principal', 'Principal'],
        ['teacher1@school.org', 'Teacher One', 'Teacher'],
        ['former@school.org', 'Former Teacher', 'Disabled']
      ]
    }
  });

  const { sandbox, state } = loadGasContext({
    scriptProps: {
      SPREADSHEET_ID_5TH: 'id-5',
      SPREADSHEET_EDITOR_EMAILS: 'sub@school.org'
    },
    spreadsheetsById: { 'id-5': sheet5 }
  });

  // Allowed: listed Teacher
  state.activeEmail = 'teacher1@school.org';
  const init = sandbox.getInitData();
  assert.equal(init.user.role, 'Teacher');
  assert.equal(init.user.isPrincipal, false);

  // Allowed: listed in SPREADSHEET_EDITOR_EMAILS
  state.activeEmail = 'sub@school.org';
  const att = sandbox.getClassAttendance('5th', '2026-12-11');
  assert.equal(att.students.length, 1);

  // Blocked: disabled user
  state.activeEmail = 'former@school.org';
  assert.throws(() => sandbox.getInitData(), /Access denied/);
  assert.throws(() => sandbox.getClassAttendance('5th', '2026-12-11'), /Access denied/);

  // Blocked: random outsider
  state.activeEmail = 'outsider@gmail.com';
  assert.throws(() => sandbox.getInitData(), /Access denied/);
  assert.throws(() => sandbox.getClassAttendance('5th', '2026-12-11'), /Access denied/);
  assert.throws(() => sandbox.verifyPrincipalPin('2026'), /Access denied/);
  assert.throws(
    () =>
      sandbox.submitAttendance({
        className: '5th',
        dateStr: '2026-12-11',
        records: [{ roll: 1, name: 'Aarav', status: 'Present' }]
      }),
    /Access denied/
  );
});

test('onUsersEditTrigger shares all configured spreadsheets when Users tab is edited', () => {
  const sheet5 = createMockSpreadsheet({
    id: 'id-5',
    name: '5th Standard',
    ownerEmail: 'principal@school.org',
    initialSheets: {
      Students: [['Roll Number', 'Student Name']],
      Users: [
        ['Email', 'Name', 'Role'],
        ['principal@school.org', 'Principal', 'Principal']
      ]
    }
  });
  const sheet6 = createMockSpreadsheet({
    id: 'id-6',
    name: '6th Standard',
    ownerEmail: 'principal@school.org',
    initialSheets: {
      Students: [['Roll Number', 'Student Name']],
      Users: [['Email', 'Name', 'Role']]
    }
  });

  const { sandbox } = loadGasContext({
    scriptProps: {
      SPREADSHEET_ID_5TH: 'id-5',
      SPREADSHEET_ID_6TH: 'id-6'
    },
    spreadsheetsById: {
      'id-5': sheet5,
      'id-6': sheet6
    }
  });

  // Simulate Principal adding a teacher to 5th Standard's Users tab
  sheet5._sheets.Users._rows.push(['new.teacher@school.org', 'New Teacher', 'Teacher']);

  // Edit on Students tab should do nothing
  sandbox.onUsersEditTrigger({
    range: { getSheet: () => ({ getName: () => 'Students' }) }
  });
  assert.equal(sheet6._editors.includes('new.teacher@school.org'), false);

  // Edit on Users tab should clear cache and add Editor to both 5th and 6th
  sandbox.onUsersEditTrigger({
    range: { getSheet: () => ({ getName: () => 'Users' }) }
  });
  assert.equal(sheet5._editors.includes('new.teacher@school.org'), true);
  assert.equal(sheet6._editors.includes('new.teacher@school.org'), true);

  // Removing from Users blocks Web App immediately and syncTeacherAccess(true) prunes Drive editor
  sheet5._sheets.Users._rows.pop();
  const syncRes = sandbox.syncTeacherAccess(true);
  assert.equal(syncRes.ok, true);
  assert.equal(sheet5._editors.includes('new.teacher@school.org'), false);
  assert.equal(sheet6._editors.includes('new.teacher@school.org'), false);
  assert.equal(sheet5._editors.includes('principal@school.org'), false);
});

test('connectExistingStandards installs onUsersEditTrigger once without duplicates', () => {
  const sheet5 = createMockSpreadsheet({
    id: 'id-5',
    name: '5th Standard',
    ownerEmail: 'principal@school.org'
  });

  const { sandbox, installedTriggers } = loadGasContext({
    scriptProps: { SPREADSHEET_ID_5TH: 'id-5' },
    spreadsheetsById: { 'id-5': sheet5 }
  });

  const res1 = sandbox.connectExistingStandards();
  assert.equal(res1.triggerInstalled, true);
  assert.equal(installedTriggers.length, 1);
  assert.equal(installedTriggers[0].getHandlerFunction(), 'onUsersEditTrigger');
  assert.equal(installedTriggers[0]._target, 'id-5');

  const res2 = sandbox.connectExistingStandards();
  assert.equal(res2.triggerInstalled, true);
  assert.equal(installedTriggers.length, 1);
});
