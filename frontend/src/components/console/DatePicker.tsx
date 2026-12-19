'use client';
/**
 * Graphite & Olive date field (DESIGN.md §8), in place of <input type="date">, whose browser calendar ignores the
 * theme and Arabic.
 *
 * - The field is a text input styled as ui.input (label htmlFor, getElementById(id).focus() and the field helpers keep
 *   working). At rest it shows the day in the interface language ("5 ديسمبر 2026", "5 Dec 2026"); while typing it takes
 *   YYYY-MM-DD (Arabic-Indic digits are accepted and normalised), with a translated error under it when the text is
 *   not a day or falls outside min/max. A complete valid day is sent at once; clearing the text sends "".
 * - The value is always YYYY-MM-DD, as the API expects. Days are UTC dates throughout (parseIsoDay / isoDay), so a
 *   picked day is never saved as the day before.
 * - The calendar is a dialog in the top layer (see popover.ts), with a day grid, a month picker and a year picker.
 *   Keys: arrows move by day and week (mirrored in RTL), PageUp/PageDown by month (with Shift, by year), Home/End to
 *   the week's start/end, Enter or Space picks, Escape closes; focus returns to the field.
 * - onChange gets { target: { value, name } } like the native event; onBlur fires when focus leaves the whole control.
 *   With a name, a hidden input posts the YYYY-MM-DD value with its form; required stays on the visible field.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import styles from './datepicker.module.css';
import { Icon, cx, ui } from './ui';
import { useAnchoredPopover } from './popover';
import { useI18n } from '@/i18n/react';
import {
  firstDayOfWeek,
  formatIsoDay,
  isolate,
  formatIsoDayLong,
  formatMonthYear,
  formatYear,
  isoDay,
  monthNames,
  parseIsoDay,
  todayIsoDay,
  toLatinDigits,
  weekdayNames,
} from '@/i18n/format';

export type DateChangeEvent = { target: { value: string; name: string } };
type View = 'days' | 'months' | 'years';
type Problem = '' | 'invalid' | 'tooLate' | 'tooEarly';

type Props = {
  id?: string;
  name?: string;
  /** YYYY-MM-DD or "". */
  value: string;
  onChange?: (event: DateChangeEvent) => void;
  onBlur?: () => void;
  /** Earliest and latest selectable day, YYYY-MM-DD. */
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  /** Extra class for the field wrapper. */
  className?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  'aria-describedby'?: string;
  'aria-label'?: string;
};

const DAY = 86400000;
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
/** Same day of another month, clamped to that month's length (31 Jan + 1 month = 28/29 Feb). */
const addMonths = (date: Date, months: number) => {
  const year = date.getUTCFullYear(),
    month = date.getUTCMonth() + months;
  const target = new Date(Date.UTC(year, month, 1));
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(date.getUTCDate(), daysIn(target.getUTCFullYear(), target.getUTCMonth()))));
};
const YEARS_PAGE = 12;
/** The typed format, shown as an example (isolated so RTL text keeps it in reading order). */
const EXAMPLE = '2026-12-05';

export function DatePicker({ id, name, value, onChange, onBlur, min, max, required, disabled, className, ...aria }: Props) {
  const { t, language } = useI18n();
  const auto = useId();
  const inputId = id ?? `date-${auto}`;
  const dialogId = `${inputId}-calendar`,
    titleId = `${inputId}-calendar-title`,
    errorId = `${inputId}-date-error`;
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const programmatic = useRef(false);
  const focusGrid = useRef(false);
  const selectOnEdit = useRef(false);

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('days');
  const [cursor, setCursor] = useState<Date>(() => parseIsoDay(value) ?? parseIsoDay(todayIsoDay())!);
  const [yearsStart, setYearsStart] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem>('');

  const minDay = useMemo(() => (min ? parseIsoDay(min) : null), [min]);
  const maxDay = useMemo(() => (max ? parseIsoDay(max) : null), [max]);
  const today = todayIsoDay();
  const outOfRange = useCallback((date: Date) => ((minDay && date < minDay) || (maxDay && date > maxDay) ? true : false), [minDay, maxDay]);
  const clamp = useCallback((date: Date) => (minDay && date < minDay ? minDay : maxDay && date > maxDay ? maxDay : date), [minDay, maxDay]);

  const { place, position } = useAnchoredPopover(open, box, panel, { maxBlock: 440, minBlock: 220, matchWidth: false });
  const placed = !!place;
  const isRtl = () => (root.current ? getComputedStyle(root.current).direction === 'rtl' : false);

  const commit = (next: string) => {
    if (next !== value) onChange?.({ target: { value: next, name: name ?? '' } });
  };
  const focusInput = () => {
    programmatic.current = true;
    input.current?.focus();
    programmatic.current = false;
  };

  /** What the typed text means: a day to send, "" to clear, or a problem to show. */
  const judge = (text: string): { day?: string; problem: Problem } => {
    const trimmed = toLatinDigits(text).trim().replace(/[/.]/g, '-');
    if (!trimmed) return { day: '', problem: '' };
    const date = parseIsoDay(trimmed);
    if (!date) return { problem: 'invalid' };
    if (minDay && date < minDay) return { problem: 'tooEarly' };
    if (maxDay && date > maxDay) return { problem: 'tooLate' };
    return { day: isoDay(date), problem: '' };
  };

  // ── Opening and closing ──
  const show = (withFocus: boolean) => {
    if (disabled) return;
    const base = parseIsoDay(value) ?? (draft !== null ? parseIsoDay(judge(draft).day ?? '') : null) ?? parseIsoDay(today)!;
    setCursor(clamp(base));
    setView('days');
    focusGrid.current = withFocus;
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) focusInput();
  };
  const pick = (date: Date) => {
    if (outOfRange(date)) return;
    commit(isoDay(date));
    setDraft(null);
    setProblem('');
    close(true);
  };

  /** Escape closes the calendar only (window capture runs before the drawers' document listeners); a press outside closes it. */
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      close(true);
    };
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close(false);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Re-place after the view changes size; move focus into the calendar once it is visible, when asked to. */
  useLayoutEffect(() => {
    if (open) position();
  }, [open, view, position]);
  useEffect(() => {
    if (!open || !placed || !focusGrid.current) return;
    panel.current?.querySelector<HTMLElement>('[data-cell][tabindex="0"]')?.focus({ preventScroll: true });
  }, [open, placed, view, cursor, yearsStart]);

  // ── The field ──
  const startEdit = (text: string) => {
    setDraft(text);
  };
  const onInput = (text: string) => {
    setDraft(text);
    const verdict = judge(text);
    if (verdict.day !== undefined) {
      commit(verdict.day);
      setProblem('');
      if (verdict.day) setCursor(parseIsoDay(verdict.day)!);
    } else if (problem) setProblem(verdict.problem); // an error already shown follows the text; a new one waits for blur
  };
  const finishEdit = () => {
    if (draft === null) return;
    const verdict = judge(draft);
    if (verdict.day !== undefined) {
      setDraft(null);
      setProblem('');
    }
    // Like a native date input with an incomplete date: the form holds "" while the text and the error stay visible.
    else {
      setProblem(verdict.problem);
      commit('');
    }
  };
  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    const { key } = event;
    if (key === 'ArrowDown') {
      event.preventDefault();
      if (open) {
        focusGrid.current = true;
        panel.current?.querySelector<HTMLElement>('[data-cell][tabindex="0"]')?.focus();
      } else show(true);
      return;
    }
    if (key === 'Enter' && draft !== null) {
      finishEdit();
      return;
    }
    // At rest the field shows the formatted day: the first keystroke starts YYYY-MM-DD from scratch.
    if (draft === null && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (key.length === 1) {
        event.preventDefault();
        onInput(key);
      } else if (key === 'Backspace' || key === 'Delete') {
        event.preventDefault();
        onInput('');
      }
    }
  };

  /** onBlur only when focus leaves field, buttons and calendar together, as a native input's blur would. */
  const onFieldBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && root.current?.contains(next)) return;
    if (open) setOpen(false);
    finishEdit();
    onBlur?.();
  };

  /** Entering edit mode from a focus: select the YYYY-MM-DD text before any keystroke lands, so typing replaces it. */
  useLayoutEffect(() => {
    if (draft === null || !selectOnEdit.current) return;
    selectOnEdit.current = false;
    input.current?.select();
  }, [draft]);

  // ── Calendar content ──
  const year = cursor.getUTCFullYear(),
    month = cursor.getUTCMonth();
  const weekStart = useMemo(() => firstDayOfWeek(language), [language]);
  const weekdays = useMemo(() => weekdayNames(language), [language]);
  const months = useMemo(() => monthNames(language, 'short'), [language]);
  const cells = useMemo(() => {
    const first = new Date(Date.UTC(year, month, 1));
    const start = addDays(first, -((first.getUTCDay() - weekStart + 7) % 7));
    return Array.from({ length: 42 }, (_, index) => addDays(start, index));
  }, [year, month, weekStart]);
  const order = Array.from({ length: 7 }, (_, index) => (weekStart + index) % 7);
  const monthOut = (y: number, m: number) => (minDay && new Date(Date.UTC(y, m + 1, 0)) < minDay) || (maxDay && new Date(Date.UTC(y, m, 1)) > maxDay);
  const yearOut = (y: number) => (minDay && y < minDay.getUTCFullYear()) || (maxDay && y > maxDay.getUTCFullYear());

  const moveCursor = (next: Date) => {
    focusGrid.current = true;
    setCursor(next);
  };
  const onGridKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    const { key } = event;
    const forward = isRtl() ? -1 : 1;
    let next: Date | null = null;
    if (key === 'ArrowRight') next = addDays(cursor, forward);
    else if (key === 'ArrowLeft') next = addDays(cursor, -forward);
    else if (key === 'ArrowDown') next = addDays(cursor, 7);
    else if (key === 'ArrowUp') next = addDays(cursor, -7);
    else if (key === 'PageDown') next = addMonths(cursor, event.shiftKey ? 12 : 1);
    else if (key === 'PageUp') next = addMonths(cursor, event.shiftKey ? -12 : -1);
    else if (key === 'Home') next = addDays(cursor, -((cursor.getUTCDay() - weekStart + 7) % 7));
    else if (key === 'End') next = addDays(cursor, 6 - ((cursor.getUTCDay() - weekStart + 7) % 7));
    else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      pick(cursor);
      return;
    }
    if (!next) return;
    event.preventDefault();
    moveCursor(next);
  };
  /** Month and year pickers: a 3-column grid of buttons; arrows move (mirrored in RTL), Enter/Space press. */
  const onChoiceKey = (event: ReactKeyboardEvent<HTMLElement>, index: number, count: number, go: (index: number) => void) => {
    const forward = isRtl() ? -1 : 1;
    const step =
      event.key === 'ArrowRight'
        ? forward
        : event.key === 'ArrowLeft'
          ? -forward
          : event.key === 'ArrowDown'
            ? 3
            : event.key === 'ArrowUp'
              ? -3
              : event.key === 'Home'
                ? -index
                : event.key === 'End'
                  ? count - 1 - index
                  : 0;
    if (!step) return;
    event.preventDefault();
    go(Math.max(0, Math.min(count - 1, index + step)));
  };

  /** Tab stays inside the open calendar (a dialog); Escape is handled above. */
  const onPanelKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !panel.current) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])'));
    if (!items.length) return;
    const first = items[0],
      last = items[items.length - 1];
    event.stopPropagation();
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const shown = draft !== null ? draft : formatIsoDay(value, language);
  const invalid = aria['aria-invalid'] === true || aria['aria-invalid'] === 'true' || !!problem;
  const describedBy = [aria['aria-describedby'], problem ? errorId : ''].filter(Boolean).join(' ') || undefined;
  const limit = (text?: string) => (text ? formatIsoDay(text, language) : '');
  const problemText =
    problem === 'invalid'
      ? t('admin.date.invalid', { example: isolate(EXAMPLE), pattern: isolate('YYYY-MM-DD') })
      : problem === 'tooLate'
        ? t('admin.date.tooLate', { date: limit(max) })
        : problem === 'tooEarly'
          ? t('admin.date.tooEarly', { date: limit(min) })
          : '';
  const todayDate = parseIsoDay(today)!;

  return (
    <div ref={root} className={cx(styles.field, className)} data-open={open || undefined} onBlur={onFieldBlur}>
      <div ref={box} className={styles.box}>
        <input
          ref={input}
          id={inputId}
          type="text"
          className={cx(ui.input, styles.input)}
          value={shown}
          dir={draft ? 'ltr' : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={draft !== null ? t('admin.date.format', { example: isolate(EXAMPLE) }) : t('admin.date.placeholder')}
          required={required}
          disabled={disabled}
          aria-required={required || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          aria-label={aria['aria-label']}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? dialogId : undefined}
          onFocus={() => {
            if (programmatic.current || draft !== null) return;
            selectOnEdit.current = true;
            startEdit(value);
          }}
          onBlur={finishEdit}
          onChange={(event) => onInput(event.target.value)}
          onKeyDown={onFieldKey}
          onClick={() => {
            if (!open) show(false);
          }}
        />
        <span className={styles.actions}>
          {value && !required && !disabled && (
            <button
              type="button"
              className={styles.action}
              aria-label={t('admin.date.clearDate')}
              title={t('admin.date.clearDate')}
              onClick={() => {
                commit('');
                setDraft(null);
                setProblem('');
                close(true);
              }}
            >
              <Icon name="close" />
            </button>
          )}
          <button
            type="button"
            className={styles.action}
            disabled={disabled}
            aria-label={t('admin.date.openCalendar')}
            title={t('admin.date.openCalendar')}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? dialogId : undefined}
            onClick={() => (open ? close(true) : show(true))}
          >
            <Icon name="calendar" />
          </button>
        </span>
      </div>
      {name && <input type="hidden" name={name} value={value} />}
      {problem && (
        <small id={errorId} data-error="" className={styles.error}>
          {problemText}
        </small>
      )}

      {open && (
        <div
          ref={panel}
          id={dialogId}
          popover="manual"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className={styles.panel}
          style={place?.style}
          data-placed={place ? (place.above ? 'above' : 'below') : undefined}
          onKeyDown={onPanelKey}
        >
          <div className={styles.head}>
            <button
              type="button"
              className={styles.nav}
              aria-label={t(view === 'days' ? 'admin.date.previousMonth' : view === 'months' ? 'admin.date.previousYear' : 'admin.date.previousYears')}
              title={t(view === 'days' ? 'admin.date.previousMonth' : view === 'months' ? 'admin.date.previousYear' : 'admin.date.previousYears')}
              onClick={() => {
                focusGrid.current = false;
                if (view === 'days') setCursor(addMonths(cursor, -1));
                else if (view === 'months') setCursor(addMonths(cursor, -12));
                else setYearsStart(yearsStart - YEARS_PAGE);
              }}
            >
              <Icon name="chevronRight" mirror />
            </button>
            {view === 'years' ? (
              <span id={titleId} className={styles.title} aria-live="polite">
                {formatYear(yearsStart, language)} – {formatYear(yearsStart + YEARS_PAGE - 1, language)}
              </span>
            ) : (
              <button
                type="button"
                id={titleId}
                className={cx(styles.title, styles.titleButton)}
                aria-live="polite"
                aria-label={`${view === 'days' ? formatMonthYear(year, month, language) : formatYear(year, language)} · ${t(view === 'days' ? 'admin.date.chooseMonthYear' : 'admin.date.chooseYear')}`}
                onClick={() => {
                  focusGrid.current = true;
                  if (view === 'days') setView('months');
                  else {
                    setYearsStart(year - (((year % YEARS_PAGE) + YEARS_PAGE) % YEARS_PAGE));
                    setView('years');
                  }
                }}
              >
                {view === 'days' ? formatMonthYear(year, month, language) : formatYear(year, language)}
                <Icon name="chevronDown" className={styles.titleChevron} />
              </button>
            )}
            <button
              type="button"
              className={styles.nav}
              aria-label={t(view === 'days' ? 'admin.date.nextMonth' : view === 'months' ? 'admin.date.nextYear' : 'admin.date.nextYears')}
              title={t(view === 'days' ? 'admin.date.nextMonth' : view === 'months' ? 'admin.date.nextYear' : 'admin.date.nextYears')}
              onClick={() => {
                focusGrid.current = false;
                if (view === 'days') setCursor(addMonths(cursor, 1));
                else if (view === 'months') setCursor(addMonths(cursor, 12));
                else setYearsStart(yearsStart + YEARS_PAGE);
              }}
            >
              <Icon name="chevronLeft" mirror />
            </button>
          </div>

          {view === 'days' && (
            <table role="grid" className={styles.grid} aria-labelledby={titleId} onKeyDown={onGridKey}>
              <thead>
                <tr>
                  {order.map((day) => (
                    <th key={day} scope="col" abbr={weekdays.long[day]} className={styles.weekday}>
                      <span aria-hidden="true">{weekdays.short[day]}</span>
                      <span className={styles.srOnly}>{weekdays.long[day]}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 6 }, (_, row) => (
                  <tr key={row}>
                    {cells.slice(row * 7, row * 7 + 7).map((date) => {
                      const iso = isoDay(date),
                        selected = iso === value,
                        current = iso === isoDay(cursor),
                        off = outOfRange(date);
                      return (
                        <td key={iso} role="gridcell" aria-selected={selected}>
                          <button
                            type="button"
                            data-cell=""
                            tabIndex={current ? 0 : -1}
                            className={styles.day}
                            data-outside={date.getUTCMonth() !== month || undefined}
                            data-today={iso === today || undefined}
                            data-selected={selected || undefined}
                            aria-disabled={off || undefined}
                            aria-current={iso === today ? 'date' : undefined}
                            aria-label={formatIsoDayLong(date, language)}
                            onClick={() => {
                              if (!off) pick(date);
                              else moveCursor(date);
                            }}
                          >
                            {date.getUTCDate()}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {view === 'months' && (
            <div role="group" aria-labelledby={titleId} className={styles.choices}>
              {months.map((label, index) => {
                const current = index === month,
                  off = !!monthOut(year, index);
                return (
                  <button
                    key={index}
                    type="button"
                    data-cell=""
                    tabIndex={current ? 0 : -1}
                    className={styles.choice}
                    disabled={off}
                    aria-pressed={current}
                    data-selected={(parseIsoDay(value)?.getUTCFullYear() === year && parseIsoDay(value)?.getUTCMonth() === index) || undefined}
                    onKeyDown={(event) =>
                      onChoiceKey(event, index, 12, (next) => {
                        focusGrid.current = true;
                        setCursor(new Date(Date.UTC(year, next, Math.min(cursor.getUTCDate(), daysIn(year, next)))));
                      })
                    }
                    onClick={() => {
                      focusGrid.current = true;
                      setCursor(clamp(new Date(Date.UTC(year, index, Math.min(cursor.getUTCDate(), daysIn(year, index))))));
                      setView('days');
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {view === 'years' && (
            <div role="group" aria-labelledby={titleId} className={styles.choices}>
              {Array.from({ length: YEARS_PAGE }, (_, index) => yearsStart + index).map((candidate, index) => {
                const current = candidate === year,
                  off = !!yearOut(candidate);
                return (
                  <button
                    key={candidate}
                    type="button"
                    data-cell=""
                    tabIndex={current || (!(year >= yearsStart && year < yearsStart + YEARS_PAGE) && index === 0) ? 0 : -1}
                    className={styles.choice}
                    disabled={off}
                    aria-pressed={current}
                    data-selected={parseIsoDay(value)?.getUTCFullYear() === candidate || undefined}
                    onKeyDown={(event) =>
                      onChoiceKey(event, index, YEARS_PAGE, (next) => {
                        focusGrid.current = true;
                        setCursor(addMonths(cursor, (yearsStart + next - year) * 12));
                      })
                    }
                    onClick={() => {
                      focusGrid.current = true;
                      setCursor(clamp(addMonths(cursor, (candidate - year) * 12)));
                      setView('months');
                    }}
                  >
                    {formatYear(candidate, language)}
                  </button>
                );
              })}
            </div>
          )}

          <div className={styles.foot}>
            <button type="button" className={styles.footButton} disabled={outOfRange(todayDate)} onClick={() => pick(todayDate)}>
              {t('admin.date.today')}
            </button>
            <button
              type="button"
              className={styles.footButton}
              disabled={!value}
              onClick={() => {
                commit('');
                setDraft(null);
                setProblem('');
                close(true);
              }}
            >
              {t('admin.date.clear')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
