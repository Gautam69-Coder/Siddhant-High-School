// DYNAMIC GOOGLE SHEETS INTEGRATION (NO HARDCODED STUDENT DATA)
// Set your deployed Google Apps Script Web App URL here if hosting index.html externally.
const APPS_SCRIPT_URL = "";

let students = [];
let isConfigured = true;
let configuredMessage = "";
let isLoading = false;
let isSubmitting = false;
let latestLoadSeq = 0;

function getApiBaseUrl() {
    if (APPS_SCRIPT_URL) return APPS_SCRIPT_URL.trim();
    if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const fromQuery = params.get("gasUrl");
        if (fromQuery) return fromQuery.trim();
        if (window.APPS_SCRIPT_URL) return String(window.APPS_SCRIPT_URL).trim();
    }
    return "";
}

async function callBackend(action, params = {}, method = "GET") {
    if (typeof google !== "undefined" && google.script && google.script.run) {
        return new Promise((resolve, reject) => {
            const runner = google.script.run
                .withSuccessHandler(resolve)
                .withFailureHandler((err) => {
                    reject(new Error(err && err.message ? err.message : String(err || "Server error")));
                });
            if (action === "init") runner.getInitData();
            else if (action === "getClassAttendance") runner.getClassAttendance(params.className, params.dateStr);
            else if (action === "submitAttendance") runner.submitAttendance(params.payload);
            else reject(new Error("Unknown action: " + action));
        });
    }

    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
        throw new Error(
            "Google Apps Script Web App URL is not configured. Open the deployed Apps Script Web App (gas/) or set APPS_SCRIPT_URL in script.js."
        );
    }

    if (method === "POST") {
        const res = await fetch(baseUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action, payload: params.payload })
        });
        if (!res.ok) throw new Error("Server returned HTTP " + res.status);
        const data = await res.json();
        if (data && data.ok === false && data.error) throw new Error(data.error);
        return data;
    }

    const url = new URL(baseUrl);
    url.searchParams.set("action", action);
    Object.keys(params).forEach((k) => {
        if (params[k] !== undefined && params[k] !== null) {
            url.searchParams.set(k, params[k]);
        }
    });

    const res = await fetch(url.toString());
    if (!res.ok) throw new Error("Server returned HTTP " + res.status);
    const data = await res.json();
    if (data && data.ok === false && data.error) throw new Error(data.error);
    return data;
}

// INITIALIZE WEBSITE

async function initialize() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");

    document.getElementById("attendanceDate").value = `${year}-${month}-${day}`;
    document.getElementById("todayDate").textContent = today.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric"
    });

    setBusyLoad(true);
    renderEmptyTable("Loading classes and students from Google Sheets...");

    try {
        const data = await callBackend("init");
        if (data.todayStr) document.getElementById("attendanceDate").value = data.todayStr;
        if (data.todayDisplay) document.getElementById("todayDate").textContent = data.todayDisplay;

        populateClassOptions(data.classes || [], data.defaultClass || "");
        applyLoadedAttendance(data.initialAttendance);
    } catch (err) {
        students = [];
        isConfigured = false;
        configuredMessage = err.message;
        renderEmptyTable(err.message);
        updateStatistics();
        updateStudentCount();
    } finally {
        setBusyLoad(false);
    }
}

function populateClassOptions(classes, selectedClass) {
    const classSelect = document.getElementById("classSelect");
    classSelect.innerHTML = "";

    if (!Array.isArray(classes) || classes.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "No classes configured";
        classSelect.appendChild(opt);
        classSelect.disabled = true;
        return;
    }

    classSelect.disabled = false;
    classes.forEach((cls) => {
        const opt = document.createElement("option");
        opt.value = cls;
        opt.textContent = `${cls} Standard`;
        classSelect.appendChild(opt);
    });

    if (selectedClass && classes.includes(selectedClass)) {
        classSelect.value = selectedClass;
    } else {
        classSelect.value = classes[0];
    }
}

function applyLoadedAttendance(payload) {
    if (!payload) return;
    students = Array.isArray(payload.students) ? payload.students : [];
    isConfigured = payload.configured !== false;
    configuredMessage = payload.message || "";

    document.getElementById("searchInput").value = "";
    document.getElementById("resultCard").hidden = true;

    updateActionAvailability();
    renderStudents();
    updateStatistics();
    updateStudentCount();
}

function updateActionAvailability() {
    const disabled = isLoading || !isConfigured || students.length === 0;
    document.getElementById("submitBtn").disabled = disabled || isSubmitting;
    document.getElementById("markAllBtn").disabled = disabled;
    const markAllAbsentEl = document.getElementById("markAllAbsentBtn");
    if (markAllAbsentEl) markAllAbsentEl.disabled = disabled;
    document.getElementById("resetBtn").disabled = disabled;
}

function setBusyLoad(busy) {
    isLoading = busy;
    const loadBtn = document.getElementById("loadBtn");
    loadBtn.disabled = busy;
    loadBtn.textContent = busy ? "Loading..." : "Load Students →";
    updateActionAvailability();
}

function setBusySubmit(busy) {
    isSubmitting = busy;
    const submitBtn = document.getElementById("submitBtn");
    submitBtn.disabled = busy || isLoading || !isConfigured || students.length === 0;
    submitBtn.textContent = busy ? "Saving..." : "Submit Attendance →";
}

function renderEmptyTable(message) {
    const table = document.getElementById("studentTable");
    table.innerHTML = "";
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 3;
    cell.textContent = message;
    cell.style.textAlign = "center";
    row.appendChild(cell);
    table.appendChild(row);
}

// DISPLAY STUDENTS

function renderStudents(list = students) {
    const table = document.getElementById("studentTable");
    table.innerHTML = "";

    if (!isConfigured) {
        renderEmptyTable(
            configuredMessage ||
            "This standard spreadsheet is not connected yet."
        );
        return;
    }

    if (list.length === 0) {
        const selectedClass = document.getElementById("classSelect").value;
        const searchVal = document.getElementById("searchInput").value.trim();
        renderEmptyTable(
            configuredMessage ||
            (searchVal
                ? `No students match "${searchVal}".`
                : `No students found in the "Students" tab for ${selectedClass} Standard.`)
        );
        return;
    }

    list.forEach((student) => {
        const row = document.createElement("tr");

        const rollCell = document.createElement("td");
        rollCell.className = "roll-number";
        rollCell.textContent = student.roll;

        const nameCell = document.createElement("td");
        nameCell.className = "student-name";
        nameCell.textContent = student.name;

        const statusCell = document.createElement("td");
        const buttonContainer = document.createElement("div");
        buttonContainer.className = "status-buttons";

        const presentButton = document.createElement("button");
        presentButton.type = "button";
        presentButton.className =
            "status-btn present-btn" + (student.status === "Present" ? " selected" : "");
        presentButton.setAttribute("aria-label", "Present");
        presentButton.setAttribute("aria-pressed", student.status === "Present" ? "true" : "false");

        const pFull = document.createElement("span");
        pFull.className = "label-full";
        pFull.textContent = "✓ Present";
        const pShort = document.createElement("span");
        pShort.className = "label-short";
        pShort.setAttribute("aria-hidden", "true");
        pShort.textContent = "P";
        presentButton.appendChild(pFull);
        presentButton.appendChild(pShort);
        presentButton.addEventListener("click", () => markAttendance(student.roll, "Present"));

        const absentButton = document.createElement("button");
        absentButton.type = "button";
        absentButton.className =
            "status-btn absent-btn" + (student.status === "Absent" ? " selected" : "");
        absentButton.setAttribute("aria-label", "Absent");
        absentButton.setAttribute("aria-pressed", student.status === "Absent" ? "true" : "false");

        const aFull = document.createElement("span");
        aFull.className = "label-full";
        aFull.textContent = "× Absent";
        const aShort = document.createElement("span");
        aShort.className = "label-short";
        aShort.setAttribute("aria-hidden", "true");
        aShort.textContent = "A";
        absentButton.appendChild(aFull);
        absentButton.appendChild(aShort);
        absentButton.addEventListener("click", () => markAttendance(student.roll, "Absent"));

        buttonContainer.appendChild(presentButton);
        buttonContainer.appendChild(absentButton);
        statusCell.appendChild(buttonContainer);

        row.appendChild(rollCell);
        row.appendChild(nameCell);
        row.appendChild(statusCell);
        table.appendChild(row);
    });
}

// MARK ATTENDANCE

function markAttendance(roll, status) {
    const student = students.find((item) => item.roll === roll);
    if (!student) return;
    student.status = status;
    searchStudents();
    updateStatistics();
}

// UPDATE STATISTICS

function updateStatistics() {
    const total = students.length;
    const present = students.filter((s) => s.status === "Present").length;
    const absent = students.filter((s) => s.status === "Absent").length;
    const percentage = total > 0 ? Math.round((present / total) * 100) : 0;

    document.getElementById("totalCount").textContent = total;
    document.getElementById("presentCount").textContent = present;
    document.getElementById("absentCount").textContent = absent;
    document.getElementById("percentageCount").textContent = percentage + "%";
}

// UPDATE STUDENT COUNT

function updateStudentCount() {
    document.getElementById("studentCountLabel").textContent = students.length + " Students";
}

// SEARCH STUDENTS

function searchStudents() {
    if (!isConfigured) {
        renderStudents();
        return;
    }
    const searchValue = document.getElementById("searchInput").value.toLowerCase().trim();
    const filteredStudents = students.filter((student) => {
        return (
            student.name.toLowerCase().includes(searchValue) ||
            String(student.roll).includes(searchValue)
        );
    });
    renderStudents(filteredStudents);
}

// LOAD STUDENTS DYNAMICALLY FROM GOOGLE SHEETS

async function loadStudents() {
    const selectedClass = document.getElementById("classSelect").value;
    const selectedDate = document.getElementById("attendanceDate").value;

    if (!selectedClass) {
        alert("Please select a class.");
        return;
    }
    if (!selectedDate) {
        alert("Please select an attendance date.");
        return;
    }

    const seq = ++latestLoadSeq;
    setBusyLoad(true);
    renderEmptyTable("Loading students from Google Sheets...");

    try {
        const result = await callBackend("getClassAttendance", {
            className: selectedClass,
            dateStr: selectedDate
        });
        if (seq !== latestLoadSeq) return;
        applyLoadedAttendance(result);
    } catch (err) {
        if (seq !== latestLoadSeq) return;
        students = [];
        renderEmptyTable("Failed to load students: " + err.message);
        updateStatistics();
        updateStudentCount();
        alert("Failed to load students: " + err.message);
    } finally {
        if (seq === latestLoadSeq) {
            setBusyLoad(false);
        }
    }
}

// MARK ALL PRESENT / ABSENT

function markAllPresent() {
    if (!isConfigured) return;
    students.forEach((student) => {
        student.status = "Present";
    });
    searchStudents();
    updateStatistics();
}

function markAllAbsent() {
    if (!isConfigured) return;
    students.forEach((student) => {
        student.status = "Absent";
    });
    searchStudents();
    updateStatistics();
}

// RESET ATTENDANCE

function resetAttendance() {
    if (!isConfigured) return;
    const confirmReset = confirm("Are you sure you want to reset all attendance?");
    if (!confirmReset) return;

    students.forEach((student) => {
        student.status = "Present";
    });
    document.getElementById("searchInput").value = "";
    document.getElementById("resultCard").hidden = true;
    renderStudents();
    updateStatistics();
}

// SUBMIT ATTENDANCE TO GOOGLE SHEETS

async function submitAttendance() {
    if (isSubmitting) return;

    const selectedClass = document.getElementById("classSelect").value;
    const selectedDate = document.getElementById("attendanceDate").value;

    if (!selectedDate) {
        alert("Please select an attendance date.");
        return;
    }
    if (!isConfigured || students.length === 0) {
        alert("No student records loaded for this class.");
        return;
    }

    setBusySubmit(true);
    try {
        const res = await callBackend(
            "submitAttendance",
            {
                payload: {
                    className: selectedClass,
                    dateStr: selectedDate,
                    teacherName: "Class Teacher",
                    records: students.map((s) => ({
                        roll: s.roll,
                        name: s.name,
                        status: s.status
                    }))
                }
            },
            "POST"
        );

        const resultCard = document.getElementById("resultCard");
        const resultMessage = document.getElementById("resultMessage");
        const resultDetails = document.getElementById("resultDetails");

        resultMessage.textContent =
            `${res.className} Standard | Date: ${res.dateStr} | Tab: ${res.monthName}`;
        resultDetails.innerHTML = "";

        const summary = document.createElement("div");
        const totalLine = document.createElement("p");
        totalLine.textContent = `Total Students: ${res.total}`;
        const presentLine = document.createElement("p");
        presentLine.textContent = `Present: ${res.present}`;
        const absentLine = document.createElement("p");
        absentLine.textContent = `Absent: ${res.absent}`;
        summary.appendChild(totalLine);
        summary.appendChild(presentLine);
        summary.appendChild(absentLine);

        const heading = document.createElement("h4");
        heading.textContent = "Absent Students";
        heading.style.marginTop = "15px";

        const list = document.createElement("ul");
        if (!res.absentStudents || res.absentStudents.length === 0) {
            const item = document.createElement("li");
            item.textContent = "No absent students";
            list.appendChild(item);
        } else {
            res.absentStudents.forEach((student) => {
                const item = document.createElement("li");
                item.textContent = `${student.name} (Roll No. ${student.roll})`;
                list.appendChild(item);
            });
        }

        resultDetails.appendChild(summary);
        resultDetails.appendChild(heading);
        resultDetails.appendChild(list);
        resultCard.hidden = false;
        resultCard.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
        alert("Failed to save attendance: " + err.message);
    } finally {
        setBusySubmit(false);
    }
}

// BUTTON EVENT LISTENERS

document.getElementById("classSelect").addEventListener("change", loadStudents);
document.getElementById("attendanceDate").addEventListener("change", () => {
    if (document.getElementById("attendanceDate").value) {
        loadStudents();
    }
});
document.getElementById("loadBtn").addEventListener("click", loadStudents);
document.getElementById("resetBtn").addEventListener("click", resetAttendance);
document.getElementById("submitBtn").addEventListener("click", submitAttendance);
document.getElementById("markAllBtn").addEventListener("click", markAllPresent);

const markAllAbsentEl = document.getElementById("markAllAbsentBtn");
if (markAllAbsentEl) {
    markAllAbsentEl.addEventListener("click", markAllAbsent);
}

document.getElementById("searchInput").addEventListener("input", searchStudents);

// START WEBSITE

initialize();
