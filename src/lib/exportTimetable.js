import * as XLSX from "xlsx-js-style";
import { getCellCard } from "./timetableValidation";
import { getTeacherCardAt, getTeacherLessonAt, listTeachersForView } from "./teacherTimetableView";
import { buildDayRows, loadInstitutionName, loadSchoolPeriodColumns } from "./printTimetable";
import { getSubjectOrder } from "./timetableSnapshot";

const HEADING_STYLE = { font: { bold: true, italic: true } };

function applyHeadingStyle(ws, headingRows) {
  for (const r of headingRows) {
    const ref = XLSX.utils.encode_cell({ r, c: 0 });
    if (ws[ref]) ws[ref].s = HEADING_STYLE;
  }
}

function lessonPeriodColumns(timetable) {
  return loadSchoolPeriodColumns(timetable).filter((col) => !col.isBreak);
}

function buildWorkloadSheet(timetable) {
  const periods = lessonPeriodColumns(timetable);
  const days = buildDayRows(timetable);
  const teachers = listTeachersForView(timetable);
  const slotsPerWeek = days.length * periods.length;

  const rows = [["Teacher", ...days.map((d) => d.label), "Total Lessons/Week", "Free Periods/Week"]];
  for (const teacher of teachers) {
    const perDay = days.map(({ day }) =>
      periods.reduce((n, col) => n + (getTeacherLessonAt(timetable, teacher, day, col.lessonPeriod) ? 1 : 0), 0)
    );
    const total = perDay.reduce((a, b) => a + b, 0);
    rows.push([teacher, ...perDay, total, slotsPerWeek - total]);
  }
  return rows;
}

/**
 * Builds a sheet grouped by section: a merged, bold-italic heading row
 * carrying the item's name, a column header row, then that item's data
 * rows (as returned by buildDataRows), then a blank separator row.
 */
function buildGroupedSummarySheet(header, items, buildDataRows) {
  const rows = [];
  const merges = [];
  const headingRows = [];
  for (const item of items) {
    headingRows.push(rows.length);
    merges.push({ s: { r: rows.length, c: 0 }, e: { r: rows.length, c: header.length - 1 } });
    rows.push([item.label]);
    rows.push(header);
    for (const dataRow of buildDataRows(item.key)) {
      rows.push(dataRow);
    }
    rows.push([]);
  }
  return { rows, merges, headingRows };
}

function sortBySubjectOrder(subjects, subjectOrder) {
  return [...subjects].sort((a, b) => {
    const ia = subjectOrder.indexOf(a);
    const ib = subjectOrder.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

/** Per class: one row per subject it has, with the teacher(s) and lessons/week — not a day-by-day grid. */
function buildClassLessonsSheet(timetable) {
  const periods = lessonPeriodColumns(timetable);
  const days = buildDayRows(timetable);
  const classes = Array.isArray(timetable.classes) ? timetable.classes : [];
  const subjectOrder = getSubjectOrder(timetable);
  const items = classes.map((c) => ({ key: c.id, label: c.title || c.label || "Class" }));

  return buildGroupedSummarySheet(["Subject", "Teacher(s)", "Lessons/Week"], items, (classId) => {
    const bySubject = new Map();
    for (const { day } of days) {
      for (const col of periods) {
        const card = getCellCard(timetable, classId, day, col.lessonPeriod);
        if (!card?.subject) continue;
        if (!bySubject.has(card.subject)) bySubject.set(card.subject, { teachers: new Set(), count: 0 });
        const entry = bySubject.get(card.subject);
        entry.count += 1;
        (card.teachers || []).forEach((t) => entry.teachers.add(t));
      }
    }
    return sortBySubjectOrder([...bySubject.keys()], subjectOrder).map((subject) => {
      const entry = bySubject.get(subject);
      return [subject, [...entry.teachers].join(", "), entry.count];
    });
  });
}

/**
 * One row per teacher, one column per class slot (teachers take different
 * numbers of classes, so columns are positional — "Class 1", "Class 2", …
 * up to the most any teacher takes — not tied to a specific class). Each
 * cell holds "ClassName (lessons/week)"; a Total Lessons/Week column ends
 * the row. The teacher-name cell is bold/italic.
 */
function buildTeacherLessonsSheet(timetable) {
  const periods = lessonPeriodColumns(timetable);
  const days = buildDayRows(timetable);
  const classes = Array.isArray(timetable.classes) ? timetable.classes : [];
  const classLabelById = new Map(classes.map((c) => [c.id, c.title || c.label || "Class"]));
  const teachers = listTeachersForView(timetable);

  const perTeacher = teachers.map((teacher) => {
    const byClass = new Map();
    for (const { day } of days) {
      for (const col of periods) {
        const entry = getTeacherCardAt(timetable, teacher, day, col.lessonPeriod);
        if (!entry) continue;
        byClass.set(entry.classId, (byClass.get(entry.classId) || 0) + 1);
      }
    }
    const cells = classes
      .filter((c) => byClass.has(c.id))
      .map((c) => `${classLabelById.get(c.id)} (${byClass.get(c.id)})`);
    const total = [...byClass.values()].reduce((a, b) => a + b, 0);
    return { teacher, cells, total };
  });

  const maxClasses = Math.max(0, ...perTeacher.map((p) => p.cells.length));
  const header = [
    "Teacher",
    ...Array.from({ length: maxClasses }, (_, i) => `Class ${i + 1}`),
    "Total Lessons/Week",
  ];

  const rows = [header];
  const headingRows = [];
  for (const { teacher, cells, total } of perTeacher) {
    headingRows.push(rows.length);
    const padded = [...cells, ...Array(maxClasses - cells.length).fill("")];
    rows.push([teacher, ...padded, total]);
  }
  return { rows, headingRows };
}

/**
 * Cross-tab of lesson counts: rows = the given items, columns = subjects
 * (canonical order first, then any subject not in that order), values =
 * periods/week. A stand-in for a live, interactive Excel PivotTable —
 * no JS library can author one of those, only pre-computed grids like this.
 */
function buildSubjectPivot(timetable, rowHeader, items, getSubjectAt) {
  const periods = lessonPeriodColumns(timetable);
  const days = buildDayRows(timetable);
  const canonicalSubjects = getSubjectOrder(timetable);

  const counts = items.map(() => new Map());
  items.forEach((item, i) => {
    for (const { day } of days) {
      for (const col of periods) {
        const subject = getSubjectAt(item.key, day, col.lessonPeriod);
        if (!subject) continue;
        counts[i].set(subject, (counts[i].get(subject) || 0) + 1);
      }
    }
  });

  const extraSubjects = [];
  for (const m of counts) {
    for (const s of m.keys()) {
      if (!canonicalSubjects.includes(s) && !extraSubjects.includes(s)) extraSubjects.push(s);
    }
  }
  const subjectCols = [...canonicalSubjects, ...extraSubjects];

  const rows = [[rowHeader, ...subjectCols, "Total"]];
  items.forEach((item, i) => {
    const values = subjectCols.map((s) => counts[i].get(s) || 0);
    const total = values.reduce((a, b) => a + b, 0);
    rows.push([item.label, ...values, total]);
  });
  return rows;
}

function buildTeacherSubjectPivot(timetable) {
  const items = listTeachersForView(timetable).map((name) => ({ key: name, label: name }));
  return buildSubjectPivot(timetable, "Teacher", items, (teacher, day, lessonPeriod) =>
    getTeacherLessonAt(timetable, teacher, day, lessonPeriod)?.subject || null
  );
}

function buildClassSubjectPivot(timetable) {
  const classes = Array.isArray(timetable.classes) ? timetable.classes : [];
  const items = classes.map((c) => ({ key: c.id, label: c.title || c.label || "Class" }));
  return buildSubjectPivot(timetable, "Class", items, (classId, day, lessonPeriod) =>
    getCellCard(timetable, classId, day, lessonPeriod)?.subject || null
  );
}

/** Export the generated timetable as a multi-sheet Excel workbook. */
export function exportTimetableWorkbook(timetable) {
  if (!timetable) return;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildWorkloadSheet(timetable)), "Teacher Workload");

  const classLessons = buildClassLessonsSheet(timetable);
  const wsClassLessons = XLSX.utils.aoa_to_sheet(classLessons.rows);
  wsClassLessons["!merges"] = classLessons.merges;
  applyHeadingStyle(wsClassLessons, classLessons.headingRows);
  XLSX.utils.book_append_sheet(wb, wsClassLessons, "Class Lessons");

  const teacherLessons = buildTeacherLessonsSheet(timetable);
  const wsTeacherLessons = XLSX.utils.aoa_to_sheet(teacherLessons.rows);
  applyHeadingStyle(wsTeacherLessons, teacherLessons.headingRows);
  XLSX.utils.book_append_sheet(wb, wsTeacherLessons, "Teacher Lessons");

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildTeacherSubjectPivot(timetable)), "Teacher x Subject");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildClassSubjectPivot(timetable)), "Class x Subject");

  const institution = loadInstitutionName().trim();
  const prefix = institution ? `${institution.replace(/[^\w\- ]/g, "")}_` : "";
  XLSX.writeFile(wb, `${prefix}Timetable_Export.xlsx`);
}
