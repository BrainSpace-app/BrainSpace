import { useEffect, useRef, type ComponentProps } from 'react'
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { DayPicker, getDefaultClassNames, type DayButtonProps } from 'react-day-picker'
import { Button } from './button'
import buttonStyles from '../../css/button.module.css'
import styles from '../../css/calendar.module.css'

function Calendar({
  className = '',
  classNames,
  showOutsideDays = true,
  captionLayout = 'label',
  buttonVariant = 'ghost',
  formatters,
  components,
  ...props
}: ComponentProps<typeof DayPicker> & { buttonVariant?: ComponentProps<typeof Button>['variant'] }) {
  const defaults = getDefaultClassNames()
  const navButton = `${buttonStyles.button} ${buttonStyles[`variant-${buttonVariant}`]} ${styles.navButton}`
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
        button_previous: `${navButton} ${defaults.button_previous}`,
        button_next: `${navButton} ${defaults.button_next}`,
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
        Root: ({ className, rootRef, ...props }) => <div data-slot="calendar" ref={rootRef} className={className} {...props} />,
        Chevron: ({ className = '', orientation, ...props }) => {
          const Icon = orientation === 'left' ? ChevronLeftIcon : orientation === 'right' ? ChevronRightIcon : ChevronDownIcon
          return <Icon className={`${styles.chevron} ${className}`} {...props} />
        },
        DayButton: CalendarDayButton,
        WeekNumber: ({ children, ...props }) => (
          <td {...props}>
            <div className={styles.weekNumberCell}>{children}</div>
          </td>
        ),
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
