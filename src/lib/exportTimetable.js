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

function buildClassLessonsSheet(timetable) {
  const periods = lessonPeriodColumns(timetable);
  const days = buildDayRows(timetable);
  const classes = Array.isArray(timetable.classes) ? timetable.classes : [];

  const rows = [["Class", "Day", "Period", "Time", "Subject", "Teacher(s)"]];
  for (const cls of classes) {
    const label = cls.title || cls.label || "Class";
    for (const { day, label: dayLabel } of days) {
      for (const col of periods) {
        const card = getCellCard(timetable, cls.id, day, col.lessonPeriod);
        rows.push([
          label,
          dayLabel,
          col.label,
          col.timeLabel || "",
          card?.subject || "Free",
          card?.teachers?.join(", ") || "",
        ]);
      }
    }
  }
  return rows;
}

function buildTeacherLessonsSheet(timetable) {
  const periods = lessonPeriodColumns(timetable);
  const days = buildDayRows(timetable);
  const teachers = listTeachersForView(timetable);

  const rows = [["Teacher", "Day", "Period", "Time", "Class", "Subject"]];
  for (const teacher of teachers) {
    for (const { day, label: dayLabel } of days) {
      for (const col of periods) {
        const lesson = getTeacherLessonAt(timetable, teacher, day, col.lessonPeriod);
        rows.push([
          teacher,
          dayLabel,
          col.label,
          col.timeLabel || "",
          lesson?.classLabel || "",
          lesson?.subject || "Free",
        ]);
      }
    }
  }
  return rows;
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
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildClassLessonsSheet(timetable)), "Class Lessons");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildTeacherLessonsSheet(timetable)), "Teacher Lessons");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildTeacherSubjectPivot(timetable)), "Teacher x Subject");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildClassSubjectPivot(timetable)), "Class x Subject");

  const institution = loadInstitutionName().trim();
  const prefix = institution ? `${institution.replace(/[^\w\- ]/g, "")}_` : "";
  XLSX.writeFile(wb, `${prefix}Timetable_Export.xlsx`);
}
