import { useFinancialYear } from '../context/FinancialYearContext';

const ymd = (v) => String(v).slice(0, 10);

// Shows a warning under a date field when the date would post outside the financial year being viewed,
// in a closed/locked period, or in no financial year at all. Renders nothing when everything is fine.
export default function EntryDateWarning({ date }) {
  const { years, loaded, selected } = useFinancialYear();
  if (!loaded || !date) return null;
  const d = ymd(date);
  const year = years.find((y) => ymd(y.start_date) <= d && d <= ymd(y.end_date));
  let msg = null;
  if (!year) msg = 'This date is not inside any financial year, so it will be refused. Create the year in Financial Years first.';
  else {
    const period = (year.periods || []).find((p) => ymd(p.start_date) <= d && d <= ymd(p.end_date));
    if (year.status !== 'open') msg = `${year.name} is ${year.status}. Entries dated in it will be refused.`;
    else if (period && period.status !== 'open') msg = `The period ${period.name} is ${period.status}. Entries dated in it will be refused.`;
    else if (selected && year.id !== selected.id) msg = `This date falls in ${year.name}, not ${selected.name}, the year you are viewing.`;
  }
  if (!msg) return null;
  return <p role="alert" style={{ margin: '4px 0 8px', fontSize: 12, color: 'var(--color-warning, #9a5b00)' }}>⚠ {msg}</p>;
}
