import { useCallback, useEffect, useMemo, useState } from "react";
import BottomTray from "../components/BottomTray";
import GenerateTimetableBusy from "../components/GenerateTimetableBusy";
import PrintTimetableModal from "../components/PrintTimetableModal";
import PrintableTimetable from "../components/PrintableTimetable";
import TimetableGenerateSummary from "../components/TimetableGenerateSummary";
import TeacherTimetableGrid from "../components/TeacherTimetableGrid";
import TimetableGrid from "../components/TimetableGrid";
import { useGenerateTimetable } from "../hooks/useGenerateTimetable";
import { buildPrintData } from "../lib/printTimetable";
import { exportTimetableWorkbook } from "../lib/exportTimetable";
import { countTeacherLessons, listTeachersForView } from "../lib/teacherTimetableView";
import { getAllottedLessonsPerWeek, getSchoolPeriodsPerWeek, removeCardToTray, toggleCardFixed } from "../lib/timetableValidation";
import {
  deleteSavedTimetable,
  listSavedTimetables,
  loadGeneratedTimetable,
  saveGeneratedTimetable,
  saveTimetableAs,
  updateSavedTimetable,
} from "../lib/timetableStorage";
import { getCurrentUser } from "../lib/authStorage";
import { flushPendingSyncs } from "../lib/userDataStorage";

// How many named timetables each plan can keep.
const SAVE_LIMITS = { free: 1, pro: 3, prime: Infinity };
import "../App.css";

function classDisplayLabel(cls) {
  return String(cls?.title || cls?.label || "").trim();
}

function findTimetableIndex(items, query, getLabel) {
  const q = String(query || "").trim().toLowerCase();
  if (!q || !items.length) return -1;
  const entries = items.map((item, index) => ({
    index,
    label: String(getLabel(item) || "").trim().toLowerCase(),
  }));
  const exact = entries.find((e) => e.label === q);
  if (exact) return exact.index;
  const starts = entries.find((e) => e.label.startsWith(q));
  if (starts) return starts.index;
  const partial = entries.find((e) => e.label.includes(q));
  return partial ? partial.index : -1;
}

export default function TimetablePage() {
  const [timetable, setTimetable] = useState(null);
  const [viewMode, setViewMode] = useState("class");
  const [classIndex, setClassIndex] = useState(0);
  const [teacherIndex, setTeacherIndex] = useState(0);
  const [warning, setWarning] = useState("");
  const [trayDragOver, setTrayDragOver] = useState(false);
  const [draggingCardId, setDraggingCardId] = useState(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [printJob, setPrintJob] = useState(null);
  const [classSearchQuery, setClassSearchQuery] = useState("");
  const [teacherSearchQuery, setTeacherSearchQuery] = useState("");
  // Named saves: text box + Save/Load; edits auto-save to the active name.
  const [ttName, setTtName] = useState("");
  const [savedTimetables, setSavedTimetables] = useState(() => listSavedTimetables());
  const [loadSelection, setLoadSelection] = useState("");
  const [activeSavedName, setActiveSavedName] = useState("");

  const loadTimetable = useCallback(() => {
    const loaded = loadGeneratedTimetable();
    setTimetable(loaded);
    return loaded;
  }, []);

  useEffect(() => {
    loadTimetable();
    setClassIndex(0);
  }, [loadTimetable]);

  useEffect(() => {
    if (!draggingCardId) return undefined;
    const endDrag = () => setDraggingCardId(null);
    window.addEventListener("dragend", endDrag);
    return () => window.removeEventListener("dragend", endDrag);
  }, [draggingCardId]);

  const persist = useCallback((next) => {
    const withMeta = {
      ...next,
      frozen: next.frozen ?? timetable?.frozen ?? false,
      frozenAt: next.frozenAt ?? timetable?.frozenAt,
      snapshot: next.snapshot ?? timetable?.snapshot,
      updatedAt: new Date().toISOString(),
    };
    setTimetable(withMeta);
    saveGeneratedTimetable(withMeta);
    // Any change also updates the named save this timetable was saved/loaded as.
    if (activeSavedName) {
      setSavedTimetables(updateSavedTimetable(activeSavedName, withMeta));
    }
  }, [timetable, activeSavedName]);

  const handleGenerated = useCallback((generated) => {
    setTimetable(generated);
    setClassIndex(0);
    setTeacherIndex(0);
    setViewMode("class");
    setWarning("");
    setDraggingCardId(null);
    // A fresh generation is not linked to any named save until "Save" is clicked.
    setActiveSavedName("");
  }, []);

  const handleSaveAs = useCallback(() => {
    if (!timetable) {
      alert("Generate a timetable first.");
      return;
    }
    const name = ttName.trim();
    if (!name) {
      alert("Enter a name for the timetable before saving.");
      return;
    }
    const replacing = savedTimetables.some((e) => e.name.toLowerCase() === name.toLowerCase());

    // Plan limit: free = 1, pro = 3, prime = unlimited (overwrites don't count).
    if (!replacing) {
      const userType = getCurrentUser()?.userType || "free";
      const limit = SAVE_LIMITS[userType] ?? SAVE_LIMITS.free;
      if (savedTimetables.length >= limit) {
        const planName = userType === "pro" ? "Pro" : "Free";
        const upgradeTo = userType === "pro" ? "Prime for unlimited saved timetables" : "Pro (3 timetables) or Prime (unlimited)";
        alert(
          `⚠ Your ${planName} plan allows only ${limit} saved timetable${limit > 1 ? "s" : ""}.\n\n` +
            `Upgrade to ${upgradeTo}, or overwrite an existing save by using its exact name.`
        );
        return;
      }
    }

    setSavedTimetables(saveTimetableAs(name, timetable));
    flushPendingSyncs();
    setActiveSavedName(name);
    alert(replacing ? `Timetable "${name}" updated.` : `Timetable "${name}" saved. Further changes will be saved to it automatically.`);
  }, [timetable, ttName, savedTimetables]);

  const handleLoadSaved = useCallback(() => {
    const entry = savedTimetables.find((e) => e.id === loadSelection);
    if (!entry) {
      alert("Select a saved timetable to load.");
      return;
    }
    setTimetable(entry.timetable);
    saveGeneratedTimetable(entry.timetable);
    setTtName(entry.name);
    setActiveSavedName(entry.name);
    setClassIndex(0);
    setTeacherIndex(0);
    setViewMode("class");
    setWarning("");
  }, [savedTimetables, loadSelection]);

  const handleDeleteSaved = useCallback(() => {
    const entry = savedTimetables.find((e) => e.id === loadSelection);
    if (!entry) {
      alert("Select a saved timetable to delete.");
      return;
    }
    if (!window.confirm(`Delete saved timetable "${entry.name}"? This cannot be undone.`)) return;
    const next = deleteSavedTimetable(entry.id);
    setSavedTimetables(next);
    flushPendingSyncs();
    setLoadSelection("");
    if (activeSavedName.toLowerCase() === entry.name.toLowerCase()) {
      setActiveSavedName("");
    }
  }, [savedTimetables, loadSelection, activeSavedName]);

  const {
    initialCheck,
    lastResult,
    errors: genErrors,
    warnings: genWarnings,
    generating,
    generationProgress,
    generationMeta,
    runGenerate,
    relaxationText,
  } = useGenerateTimetable(handleGenerated);

  const teachers = useMemo(() => listTeachersForView(timetable), [timetable]);
  const classes = timetable?.classes ?? [];
  const totalClasses = classes.length;
  const totalTeachers = teachers.length;
  const safeClassIndex = totalClasses ? Math.min(classIndex, totalClasses - 1) : 0;
  const safeTeacherIndex = totalTeachers ? Math.min(teacherIndex, totalTeachers - 1) : 0;
  const currentClass = classes[safeClassIndex] ?? null;
  const currentTeacher = teachers[safeTeacherIndex] ?? null;

  const totalTrayCount = timetable?.tray?.length ?? 0;

  const classTrayCards = useMemo(() => {
    if (!timetable?.tray?.length || !currentClass) return [];
    return timetable.tray.filter((c) => c.classId === currentClass.id);
  }, [timetable?.tray, currentClass]);

  const teacherTrayCards = useMemo(() => {
    if (!timetable?.tray?.length || !currentTeacher) return [];
    return timetable.tray.filter((c) => c.teachers?.includes(currentTeacher));
  }, [timetable?.tray, currentTeacher]);

  const allottedForClass = useMemo(() => {
    if (!currentClass) return 0;
    return getAllottedLessonsPerWeek(currentClass.id);
  }, [currentClass]);

  const schoolPeriodsPerWeek = getSchoolPeriodsPerWeek();

  const handleTimetableChange = useCallback(
    (next) => {
      persist(next);
    },
    [persist]
  );

  const handleDropOnTray = useCallback(
    (cardId) => {
      if (!timetable) return;
      const result = removeCardToTray(timetable, cardId);
      if (!result.ok) {
        setWarning(result.message);
        return;
      }
      setWarning("");
      persist(result.timetable);
      setTrayDragOver(false);
    },
    [timetable, persist]
  );

  const handleDragStart = useCallback((cardId) => {
    setDraggingCardId(cardId);
    setWarning("");
  }, []);

  const handleDragEnd = useCallback(() => {
    setDraggingCardId(null);
  }, []);

  const goPrev = () => {
    setWarning("");
    setDraggingCardId(null);
    if (viewMode === "teacher") {
      setTeacherIndex((i) => (i <= 0 ? totalTeachers - 1 : i - 1));
    } else {
      setClassIndex((i) => (i <= 0 ? totalClasses - 1 : i - 1));
    }
  };

  const goNext = () => {
    setWarning("");
    setDraggingCardId(null);
    if (viewMode === "teacher") {
      setTeacherIndex((i) => (i >= totalTeachers - 1 ? 0 : i + 1));
    } else {
      setClassIndex((i) => (i >= totalClasses - 1 ? 0 : i + 1));
    }
  };

  const switchView = (mode) => {
    setViewMode(mode);
    setWarning("");
    setDraggingCardId(null);
  };

  const gotoClassTimetable = () => {
    const index = findTimetableIndex(classes, classSearchQuery, classDisplayLabel);
    if (index < 0) {
      setWarning(`No class matching "${classSearchQuery.trim()}".`);
      return;
    }
    setWarning("");
    setDraggingCardId(null);
    setClassIndex(index);
  };

  const gotoTeacherTimetable = () => {
    const index = findTimetableIndex(teachers, teacherSearchQuery, (name) => name);
    if (index < 0) {
      setWarning(`No teacher matching "${teacherSearchQuery.trim()}".`);
      return;
    }
    setWarning("");
    setDraggingCardId(null);
    setTeacherIndex(index);
  };

  const handlePrintRequest = useCallback(
    ({ institution, perPage, kind, scope, orientation }) => {
      if (!timetable) return;
      const data = buildPrintData(timetable, kind, scope, {
        classId: currentClass?.id,
        teacherName: currentTeacher,
      });
      if (!data.items.length) {
        setWarning(
          kind === "class"
            ? "No classes available to print."
            : "No teachers available to print."
        );
        setPrintOpen(false);
        return;
      }
      setPrintJob({
        institution,
        perPage,
        kind,
        orientation: orientation || "landscape",
        data,
      });
      setPrintOpen(false);
    },
    [timetable, currentClass, currentTeacher]
  );

  useEffect(() => {
    if (!printJob) return undefined;
    const handle = window.setTimeout(() => {
      window.print();
    }, 60);
    const cleanup = () => setPrintJob(null);
    window.addEventListener("afterprint", cleanup, { once: true });
    return () => {
      window.clearTimeout(handle);
      window.removeEventListener("afterprint", cleanup);
    };
  }, [printJob]);

  const classTitle = currentClass?.title || currentClass?.label;
  const hasTimetable = Boolean(timetable?.classes?.length);
  const isFrozen = Boolean(timetable?.frozen);
  const isClassView = viewMode === "class";
  const teacherLessonsCount = useMemo(() => {
    if (!timetable || !currentTeacher) return 0;
    return countTeacherLessons(timetable, currentTeacher);
  }, [timetable, currentTeacher]);

  return (
    <div className="page-content tt-page">
      {generating && <GenerateTimetableBusy progress={generationProgress} />}
      <section className="card tt-page__card">
        <h2 className="card-title tt-page__title">Time Table</h2>

        <div className="tt-page__generate-row">
          <button
            type="button"
            className="btn btn-primary btn--sm"
            onClick={runGenerate}
            disabled={generating}
          >
            {generating ? "Generating…" : "Generate Timetable"}
          </button>
          {hasTimetable && (
            <>
              <div className="tt-view-toggle" role="tablist" aria-label="Timetable view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={isClassView}
                  className={`tt-view-toggle__btn${isClassView ? " tt-view-toggle__btn--active" : ""}`}
                  onClick={() => switchView("class")}
                >
                  Class Timetable
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isClassView}
                  className={`tt-view-toggle__btn${!isClassView ? " tt-view-toggle__btn--active" : ""}`}
                  onClick={() => switchView("teacher")}
                >
                  Teacher Timetable
                </button>
              </div>
              {isClassView ? (
                <div className="tt-tray-total" role="status">
                  <span className="tt-tray-total__label">Tray</span>
                  <span className="tt-tray-total__value">{totalTrayCount}</span>
                </div>
              ) : (
                <div className="tt-tray-total" role="status">
                  <span className="tt-tray-total__label">Tray</span>
                  <span className="tt-tray-total__value">{teacherTrayCards.length}</span>
                </div>
              )}
              <button
                type="button"
                className="btn btn-outline btn--sm"
                onClick={() => setPrintOpen(true)}
                title="Print or save as PDF"
              >
                Print
              </button>
              <button
                type="button"
                className="btn btn-outline btn--sm"
                onClick={() => exportTimetableWorkbook(timetable)}
                title="Export teacher workload and lesson details as an Excel file"
              >
                Export
              </button>
            </>
          )}
        </div>

        {/* Named save / load */}
        <div className="tt-save-row">
          <input
            type="text"
            className="field-input tt-save-row__name"
            value={ttName}
            onChange={(e) => setTtName(e.target.value)}
            placeholder="Timetable name"
          />
          <button type="button" className="btn btn-primary btn--sm" onClick={handleSaveAs}>
            Save
          </button>
          {savedTimetables.length > 0 && (
            <>
              <select
                className="subst-select tt-save-row__select"
                value={loadSelection}
                onChange={(e) => setLoadSelection(e.target.value)}
              >
                <option value="">Saved timetables…</option>
                {savedTimetables.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.savedAt ? new Date(e.savedAt).toLocaleDateString("en-IN") : ""})
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-outline btn--sm" onClick={handleLoadSaved}>
                Load
              </button>
              <button type="button" className="btn btn-outline btn--sm" onClick={handleDeleteSaved}>
                Delete
              </button>
            </>
          )}
          {activeSavedName && (
            <span className="field-hint">Auto-saving changes to “{activeSavedName}”</span>
          )}
        </div>

        {hasTimetable && isFrozen && (
          <p className="tt-page__frozen-note" role="status">
            Saved timetable — only changes when you click <strong>Generate Timetable</strong>. Refreshing the page
            or editing General Settings does not alter this schedule.
          </p>
        )}

        {warning && (
          <div className="timetable-alert timetable-alert--error tt-warning tt-warning--inline" role="alert">
            <button type="button" className="tt-warning__close" onClick={() => setWarning("")} aria-label="Dismiss">
              ×
            </button>
            {warning}
          </div>
        )}

        {hasTimetable && isClassView && currentClass ? (
          <>
            <div className="tt-class-view">
              <button
                type="button"
                className="tt-side-nav"
                onClick={goPrev}
                aria-label="Previous class"
                title="Previous class"
              >
                ‹
              </button>

              <div className="tt-class-view__main">
                <header className="tt-class-header">
                  <span className="tt-class-header__counter">
                    {safeClassIndex + 1} / {totalClasses}
                  </span>
                  <h3 className="tt-class-header__title">{classTitle}</h3>
                  <span className="tt-class-header__meta">
                    {allottedForClass}/{schoolPeriodsPerWeek} allotted · {classTrayCards.length} in tray
                  </span>
                  <div className="tt-goto-row">
                    <input
                      type="search"
                      className="tt-goto-row__input"
                      list="tt-class-goto-list"
                      placeholder="Search class…"
                      value={classSearchQuery}
                      onChange={(e) => setClassSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          gotoClassTimetable();
                        }
                      }}
                      aria-label="Search class timetable"
                    />
                    <datalist id="tt-class-goto-list">
                      {classes.map((cls) => (
                        <option key={cls.id} value={classDisplayLabel(cls)} />
                      ))}
                    </datalist>
                    <button type="button" className="btn btn-outline btn--sm tt-goto-row__btn" onClick={gotoClassTimetable}>
                      Go
                    </button>
                  </div>
                </header>

                <TimetableGrid
                  timetable={timetable}
                  currentClass={currentClass}
                  draggingCardId={draggingCardId}
                  onDragStart={handleDragStart}
                  onDragEnd={handleDragEnd}
                  onTimetableChange={handleTimetableChange}
                  onWarning={setWarning}
                  onClearWarning={() => setWarning("")}
                />
              </div>

              <button
                type="button"
                className="tt-side-nav"
                onClick={goNext}
                aria-label="Next class"
                title="Next class"
              >
                ›
              </button>
            </div>

            <BottomTray
              tray={classTrayCards}
              classLabel={classTitle}
              dragOver={trayDragOver}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragOver={() => setTrayDragOver(true)}
              onDragLeave={() => setTrayDragOver(false)}
              onDropFromGrid={handleDropOnTray}
              onToggleFixed={(cardId) => {
                const result = toggleCardFixed(timetable, cardId);
                if (!result.ok) {
                  setWarning(result.message);
                  return;
                }
                setWarning("");
                persist(result.timetable);
              }}
            />
          </>
        ) : hasTimetable && !isClassView && currentTeacher ? (
          <>
            <div className="tt-class-view">
              <button
                type="button"
                className="tt-side-nav"
                onClick={goPrev}
                aria-label="Previous teacher"
                title="Previous teacher"
              >
                ‹
              </button>

              <div className="tt-class-view__main">
                <header className="tt-class-header">
                  <span className="tt-class-header__counter">
                    {safeTeacherIndex + 1} / {totalTeachers}
                  </span>
                  <h3 className="tt-class-header__title">{currentTeacher}</h3>
                  <span className="tt-class-header__meta">
                    {teacherLessonsCount} scheduled · {teacherTrayCards.length} in tray
                  </span>
                  <div className="tt-goto-row">
                    <input
                      type="search"
                      className="tt-goto-row__input"
                      list="tt-teacher-goto-list"
                      placeholder="Search teacher…"
                      value={teacherSearchQuery}
                      onChange={(e) => setTeacherSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          gotoTeacherTimetable();
                        }
                      }}
                      aria-label="Search teacher timetable"
                    />
                    <datalist id="tt-teacher-goto-list">
                      {teachers.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                    <button type="button" className="btn btn-outline btn--sm tt-goto-row__btn" onClick={gotoTeacherTimetable}>
                      Go
                    </button>
                  </div>
                </header>

                <TeacherTimetableGrid
                  timetable={timetable}
                  teacherName={currentTeacher}
                  draggingCardId={draggingCardId}
                  onDragStart={handleDragStart}
                  onDragEnd={handleDragEnd}
                  onTimetableChange={handleTimetableChange}
                  onWarning={setWarning}
                  onClearWarning={() => setWarning("")}
                />
              </div>

              <button
                type="button"
                className="tt-side-nav"
                onClick={goNext}
                aria-label="Next teacher"
                title="Next teacher"
              >
                ›
              </button>
            </div>

            <BottomTray
              tray={teacherTrayCards}
              classLabel={currentTeacher}
              trayLabel={`Lessons left for ${currentTeacher}`}
              dragOver={trayDragOver}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragOver={() => setTrayDragOver(true)}
              onDragLeave={() => setTrayDragOver(false)}
              onDropFromGrid={handleDropOnTray}
              onToggleFixed={(cardId) => {
                const result = toggleCardFixed(timetable, cardId);
                if (!result.ok) {
                  setWarning(result.message);
                  return;
                }
                setWarning("");
                persist(result.timetable);
              }}
            />
          </>
        ) : hasTimetable && !isClassView && totalTeachers === 0 ? (
          <p className="card-desc tt-page__empty-hint">No teachers in General Settings. Add teachers to view teacher timetables.</p>
        ) : (
          !generating && (
            <p className="card-desc tt-page__empty-hint">
              No timetable yet. Click <strong>Generate Timetable</strong> to build one from your General Settings.
            </p>
          )
        )}

        {!initialCheck.ok && !hasTimetable && (
          <div className="timetable-alert timetable-alert--error" role="alert">
            <strong>Cannot generate — complete General Setting first:</strong>
            <ul>
              {initialCheck.errors.map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

        {!initialCheck.ok && hasTimetable && (
          <div className="timetable-alert timetable-alert--warn" role="status">
            General settings have changed since this timetable was saved. The displayed timetable is unchanged.
            Fix settings before generating a new one.
          </div>
        )}

        {initialCheck.ok && initialCheck.warnings?.length > 0 && (
          <div className="timetable-alert timetable-alert--warn">
            <ul>
              {initialCheck.warnings.map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

        {genErrors.length > 0 && (
          <div className="timetable-alert timetable-alert--error" role="alert">
            <ul>
              {genErrors.map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

        {genWarnings.length > 0 && genErrors.length === 0 && (
          <div className="timetable-alert timetable-alert--warn">
            <ul>
              {genWarnings.map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

        <TimetableGenerateSummary
          lastResult={lastResult}
          timetable={timetable}
          relaxationText={relaxationText}
          generationMeta={generationMeta}
        />
      </section>

      {printOpen && (
        <PrintTimetableModal
          defaultKind={isClassView ? "class" : "teacher"}
          hasCurrentClass={Boolean(currentClass)}
          hasCurrentTeacher={Boolean(currentTeacher)}
          onCancel={() => setPrintOpen(false)}
          onPrint={handlePrintRequest}
        />
      )}

      {printJob && (
        <PrintableTimetable
          institution={printJob.institution}
          kind={printJob.kind}
          perPage={printJob.perPage}
          orientation={printJob.orientation}
          data={printJob.data}
        />
      )}
    </div>
  );
}
