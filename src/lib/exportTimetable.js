import * as XLSX from "xlsx";
import { getCellCard } from "./timetableValidation";
import { getTeacherLessonAt, listTeachersForView } from "./teacherTimetableView";
import { buildDayRows, loadInstitutionName, loadSchoolPeriodColumns } from "./printTimetable";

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

/** Export the generated timetable as a 3-sheet Excel workbook. */
export function exportTimetableWorkbook(timetable) {
  if (!timetable) return;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildWorkloadSheet(timetable)), "Teacher Workload");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildClassLessonsSheet(timetable)), "Class Lessons");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildTeacherLessonsSheet(timetable)), "Teacher Lessons");

  const institution = loadInstitutionName().trim();
  const prefix = institution ? `${institution.replace(/[^\w\- ]/g, "")}_` : "";
  XLSX.writeFile(wb, `${prefix}Timetable_Export.xlsx`);
}
