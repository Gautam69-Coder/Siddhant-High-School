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
  addEditorThrows = false,
  initialSheets = {}
}) {
  const sheets = {};
  Object.entries(initialSheets).forEach(([sheetName, rows]) => {
    sheets[sheetName] = createMockSheet(sheetName, rows);
  });
  const editorList = editors.slice();
  const addedEditors = [];

  return {
    getId: () => id,
    getName: () => name,
    getOwner: () => (ownerEmail ? { getEmail: () => ownerEmail } : null),
    getEditors: () => editorList.map((email) => ({ getEmail: () => email })),
    addEditor: (email) => {
      if (addEditorThrows) {
        throw new Error('Editors cannot change permissions on this file');
      }
      if (!editorList.includes(email)) editorList.push(email);
      addedEditors.push(email);
    },
    getSheetByName: (sheetName) => sheets[sheetName] || null,
    insertSheet: (sheetName) => {
      const sheet = createMockSheet(sheetName);
      sheets[sheetName] = sheet;
      return sheet;
    },
    getSheets: () => Object.values(sheets),
    _addedEditors: addedEditors,
    _sheets: sheets
  };
}

function loadGasContext({
  scriptProps = {},
  spreadsheetsById = {},
  activeEmail = 'teacher@example.com',
  effectiveEmail = 'script.runner@example.com',
  activeSpreadsheet = null
} = {}) {
  const props = { ...scriptProps };
  const cacheStore = {};
  const logs = [];
  const createdTitles = [];

  const sandbox = {
    console,
    Logger: { log: (msg) => logs.push(String(msg)) },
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
      getActiveUser: () => ({ getEmail: () => activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => effectiveEmail })
    },
    Utilities: {
      formatDate: () => '2026-12-11'
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => activeSpreadsheet,
      openById: (id) => {
        if (!spreadsheetsById[id]) {
          throw new Error('Spreadsheet not found for ID: ' + id);
        }
        return spreadsheetsById[id];
      },
      create: (title) => {
        createdTitles.push(title);
        const id = 'created_' + createdTitles.length;
        const ss = createMockSpreadsheet({ id, name: title, ownerEmail: effectiveEmail });
        spreadsheetsById[id] = ss;
        return ss;
      },
      flush: () => {}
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

  return { sandbox, props, logs, createdTitles };
}

test('connectExistingStandards initializes configured sheets without creating missing ones', () => {
  const sheet5 = createMockSpreadsheet({
    id: 'sheet-5th-id',
    name: '5th Standard',
    ownerEmail: 'practical947@gmail.com'
  });

  const { sandbox, createdTitles } = loadGasContext({
    scriptProps: {
      SPREADSHEET_ID_5TH: 'https://docs.google.com/spreadsheets/d/sheet-5th-id/edit#gid=0'
    },
    spreadsheetsById: {
      'sheet-5th-id': sheet5
    }
  });

  const res = sandbox.connectExistingStandards();
  assert.equal(res.ok, true);
  assert.equal(createdTitles.length, 0);

  const fifth = res.standards.find((s) => s.standard === '5th');
  const sixth = res.standards.find((s) => s.standard === '6th');
  assert.equal(fifth.action, 'connected');
  assert.equal(fifth.spreadsheetId, 'sheet-5th-id');
  assert.equal(sixth.action, 'skipped');

  assert.deepEqual(sheet5._sheets.Students._rows[0], ['Roll Number', 'Student Name']);
  assert.deepEqual(sheet5._sheets.Users._rows[1], [
    'practical947@gmail.com',
    'Principal',
    'Principal'
  ]);
});

test('setStandardSpreadsheetId extracts ID from full Google Sheets URL', () => {
  const { sandbox, props } = loadGasContext();
  const res = sandbox.setStandardSpreadsheetId(
    '6th',
    'https://docs.google.com/spreadsheets/d/1AbC_xYz-123456789/edit?usp=sharing'
  );
  assert.equal(res.ok, true);
  assert.equal(res.spreadsheetId, '1AbC_xYz-123456789');
  assert.equal(props.SPREADSHEET_ID_6TH, '1AbC_xYz-123456789');
});

test('setupSheets prioritizes INITIAL_PRINCIPAL_EMAIL over owner and effective user', () => {
  const sheet5 = createMockSpreadsheet({
    id: 'sheet-5th-id',
    name: '5th Standard',
    ownerEmail: 'drive.owner@gmail.com'
  });

  const { sandbox } = loadGasContext({
    scriptProps: {
      SPREADSHEET_ID_5TH: 'sheet-5th-id',
      INITIAL_PRINCIPAL_EMAIL: 'practical947@gmail.com, co.principal@example.com'
    },
    spreadsheetsById: {
      'sheet-5th-id': sheet5
    },
    activeEmail: 'practical947@gmail.com',
    effectiveEmail: 'script.owner@gmail.com'
  });

  sandbox.setupSheets('5th');
  assert.deepEqual(sheet5._sheets.Users._rows, [
    ['Email', 'Name', 'Role'],
    ['practical947@gmail.com', 'Principal', 'Principal'],
    ['co.principal@example.com', 'Principal', 'Principal']
  ]);

  const init = sandbox.getInitData();
  assert.equal(init.user.email, 'practical947@gmail.com');
  assert.equal(init.user.isPrincipal, true);
  assert.equal(init.user.role, 'Principal');
});

test('shareSpreadsheetWithConfiguredEditors_ skips existing collaborators and tolerates addEditor errors', () => {
  const sheet5 = createMockSpreadsheet({
    id: 'sheet-5th-id',
    name: '5th Standard',
    ownerEmail: 'practical947@gmail.com',
    editors: ['already.editor@example.com'],
    addEditorThrows: true
  });

  const { sandbox, logs } = loadGasContext({
    scriptProps: {
      SPREADSHEET_ID_5TH: 'sheet-5th-id',
      SPREADSHEET_EDITOR_EMAILS:
        'practical947@gmail.com, already.editor@example.com, new.teacher@example.com'
    },
    spreadsheetsById: {
      'sheet-5th-id': sheet5
    }
  });

  const res = sandbox.setupSheets('5th');
  assert.equal(res.ok, true);
  assert.equal(sheet5._addedEditors.length, 0);
  assert.ok(
    logs.some((l) => l.includes('Could not add editor "new.teacher@example.com"')),
    'Expected graceful warning log when addEditor fails on externally owned file'
  );
});
