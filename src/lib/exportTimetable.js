import * as XLSX from "xlsx";
import { getCellCard } from "./timetableValidation";
import { getTeacherLessonAt, listTeachersForView } from "./teacherTimetableView";
import { buildDayRows, loadInstitutionName, loadSchoolPeriodColumns } from "./printTimetable";
import { getSubjectOrder } from "./timetableSnapshot";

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
 * Builds a sheet grouped by section: a merged heading row carrying the
 * item's name, a column header row, then that item's lesson rows, then a
 * blank separator row before the next item.
 */
function buildGroupedLessonSheet(timetable, header, items, buildLessonRow) {
  const periods = lessonPeriodColumns(timetable);
  const days = buildDayRows(timetable);

  const rows = [];
  const merges = [];
  for (const item of items) {
    merges.push({ s: { r: rows.length, c: 0 }, e: { r: rows.length, c: header.length - 1 } });
    rows.push([item.label]);
    rows.push(header);
    for (const { day, label: dayLabel } of days) {
      for (const col of periods) {
        rows.push(buildLessonRow(item.key, day, dayLabel, col));
      }
    }
    rows.push([]);
  }
  return { rows, merges };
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
  const header = ["Subject", "Teacher(s)", "Lessons/Week"];

  const rows = [];
  const merges = [];
  for (const cls of classes) {
    const bySubject = new Map();
    for (const { day } of days) {
      for (const col of periods) {
        const card = getCellCard(timetable, cls.id, day, col.lessonPeriod);
        if (!card?.subject) continue;
        if (!bySubject.has(card.subject)) bySubject.set(card.subject, { teachers: new Set(), count: 0 });
        const entry = bySubject.get(card.subject);
        entry.count += 1;
        (card.teachers || []).forEach((t) => entry.teachers.add(t));
      }
    }

    merges.push({ s: { r: rows.length, c: 0 }, e: { r: rows.length, c: header.length - 1 } });
    rows.push([cls.title || cls.label || "Class"]);
    rows.push(header);
    for (const subject of sortBySubjectOrder([...bySubject.keys()], subjectOrder)) {
      const entry = bySubject.get(subject);
      rows.push([subject, [...entry.teachers].join(", "), entry.count]);
    }
    rows.push([]);
  }
  return { rows, merges };
}

function buildTeacherLessonsSheet(timetable) {
  const items = listTeachersForView(timetable).map((name) => ({ key: name, label: name }));
  return buildGroupedLessonSheet(
    timetable,
    ["Day", "Period", "Time", "Class", "Subject"],
    items,
    (teacher, day, dayLabel, col) => {
      const lesson = getTeacherLessonAt(timetable, teacher, day, col.lessonPeriod);
      return [dayLabel, col.label, col.timeLabel || "", lesson?.classLabel || "", lesson?.subject || "Free"];
    }
  );
}

/**
 * Cross-tab of lesson counts: rows = the given items, columns = subjects
 * (canonical order first, then any subject not in that order), values =
 * periods/week. A stand-in for a live Excel PivotTable, which the xlsx
 * library used here cannot write.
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
  XLSX.utils.book_append_sheet(wb, wsClassLessons, "Class Lessons");

  const teacherLessons = buildTeacherLessonsSheet(timetable);
  const wsTeacherLessons = XLSX.utils.aoa_to_sheet(teacherLessons.rows);
  wsTeacherLessons["!merges"] = teacherLessons.merges;
  XLSX.utils.book_append_sheet(wb, wsTeacherLessons, "Teacher Lessons");

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildTeacherSubjectPivot(timetable)), "Teacher x Subject");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildClassSubjectPivot(timetable)), "Class x Subject");

  const institution = loadInstitutionName().trim();
  const prefix = institution ? `${institution.replace(/[^\w\- ]/g, "")}_` : "";
  XLSX.writeFile(wb, `${prefix}Timetable_Export.xlsx`);
}
