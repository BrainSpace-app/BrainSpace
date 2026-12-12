import { useEffect, useRef, type ComponentProps } from 'react'
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { DayPicker, getDefaultClassNames, type ChevronProps, type DayButtonProps, type PreviousMonthButtonProps, type RootProps, type WeekNumberProps } from 'react-day-picker'
import { Button } from './button'
import styles from '../../css/calendar.module.css'

function CalendarRoot({ className, rootRef, ...props }: RootProps) {
  return <div data-slot="calendar" ref={rootRef} className={className} {...props} />
}

function CalendarChevron({ className = '', orientation, size, style }: ChevronProps) {
  const Icon = orientation === 'left' ? ChevronLeftIcon : orientation === 'right' ? ChevronRightIcon : ChevronDownIcon
  return <Icon className={`${styles.chevron} ${className}`} size={size} style={style} />
}

function CalendarWeekNumber({ children, week: _week, ...props }: WeekNumberProps) {
  return (
    <th scope="row" {...props}>
      <div className={styles.weekNumberCell}>{children}</div>
    </th>
  )
}

function CalendarNavButton(props: PreviousMonthButtonProps) {
  return <Button variant="ghost" size="icon" {...props} />
}

function Calendar({
  className = '',
  classNames,
  showOutsideDays = true,
  captionLayout = 'label',
  formatters,
  components,
  ...props
}: ComponentProps<typeof DayPicker>) {
  const defaults = getDefaultClassNames()
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={`${styles.calendar} ${className}`}
      captionLayout={captionLayout}
      formatters={{ formatMonthDropdown: (date) => date.toLocaleString('default', { month: 'short' }), ...formatters }}
      classNames={{
        root: `${styles.root} ${defaults.root}`,
        months: `${styles.months} ${defaults.months}`,
        month: `${styles.month} ${defaults.month}`,
        nav: `${styles.nav} ${defaults.nav}`,
        button_previous: `${styles.navButton} ${defaults.button_previous}`,
        button_next: `${styles.navButton} ${defaults.button_next}`,
        month_caption: `${styles.monthCaption} ${defaults.month_caption}`,
        dropdowns: `${styles.dropdowns} ${defaults.dropdowns}`,
        dropdown_root: `${styles.dropdownRoot} ${defaults.dropdown_root}`,
        dropdown: `${styles.dropdown} ${defaults.dropdown}`,
        caption_label: `${captionLayout === 'label' ? styles.captionLabel : styles.captionDropdown} ${defaults.caption_label}`,
        month_grid: styles.monthGrid,
        weekdays: `${styles.weekdays} ${defaults.weekdays}`,
        weekday: `${styles.weekday} ${defaults.weekday}`,
        week: `${styles.week} ${defaults.week}`,
        week_number_header: `${styles.weekNumberHeader} ${defaults.week_number_header}`,
        week_number: `${styles.weekNumber} ${defaults.week_number}`,
        day: `${styles.day} ${defaults.day}`,
        range_start: `${styles.rangeStart} ${defaults.range_start}`,
        range_middle: `${styles.rangeMiddle} ${defaults.range_middle}`,
        range_end: `${styles.rangeEnd} ${defaults.range_end}`,
        today: `${styles.today} ${defaults.today}`,
        outside: `${styles.outside} ${defaults.outside}`,
        disabled: `${styles.disabled} ${defaults.disabled}`,
        hidden: `${styles.hidden} ${defaults.hidden}`,
        ...classNames
      }}
      components={{
        Root: CalendarRoot,
        Chevron: CalendarChevron,
        DayButton: CalendarDayButton,
        PreviousMonthButton: CalendarNavButton,
        NextMonthButton: CalendarNavButton,
        WeekNumber: CalendarWeekNumber,
        ...components
      }}
      {...props}
    />
  )
}

function CalendarDayButton({ className = '', day, modifiers, ...props }: DayButtonProps) {
  const defaults = getDefaultClassNames()
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus()
  }, [modifiers.focused])
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon"
      data-day={day.date.toLocaleDateString()}
      data-selected-single={modifiers.selected && !modifiers.range_start && !modifiers.range_end && !modifiers.range_middle}
      data-range-start={modifiers.range_start}
      data-range-end={modifiers.range_end}
      data-range-middle={modifiers.range_middle}
      className={`${styles.dayButton} ${defaults.day} ${className}`}
      {...props}
    />
  )
}

export { Calendar, CalendarDayButton }
