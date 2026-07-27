import { useState } from "react";
import Icon from "../shell/Icon";

interface Props {
  // Set of existing daily-note dates, "YYYY-MM-DD".
  existing: Set<string>;
  onOpenDay: (date: string) => void;
}

const MONTHS = [
  "Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno",
  "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre",
];
const DOW = ["L", "M", "M", "G", "V", "S", "D"];

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export default function Calendar({ existing, onOpenDay }: Props) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const todayIso = iso(now.getFullYear(), now.getMonth(), now.getDate());

  const firstDay = new Date(year, month, 1);
  // JS: 0 = Sunday. Shift so Monday = 0.
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const prev = () => {
    if (month === 0) {
      setMonth(11);
      setYear((y) => y - 1);
    } else setMonth((m) => m - 1);
  };
  const next = () => {
    if (month === 11) {
      setMonth(0);
      setYear((y) => y + 1);
    } else setMonth((m) => m + 1);
  };

  const cells: (number | null)[] = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  return (
    <div className="calendar">
      <div className="calendar-head">
        <button onClick={prev}>
          <Icon name="arrowLeft" size={14} />
        </button>
        <span>
          {MONTHS[month]} {year}
        </span>
        <button onClick={next}>
          <Icon name="arrowRight" size={14} />
        </button>
      </div>
      <div className="calendar-grid">
        {DOW.map((d, i) => (
          <div key={"h" + i} className="calendar-dow">
            {d}
          </div>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <div key={i} />;
          const date = iso(year, month, d);
          return (
            <div
              key={i}
              className={
                "calendar-day" +
                (existing.has(date) ? " has-note" : "") +
                (date === todayIso ? " today" : "")
              }
              onClick={() => onOpenDay(date)}
              title={existing.has(date) ? "Apri nota" : "Crea nota"}
            >
              {d}
            </div>
          );
        })}
      </div>
      <div className="calendar-legend">
        <span className="dot has-note" /> con nota
        <span className="dot today" /> oggi
      </div>
    </div>
  );
}
