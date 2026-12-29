function formatUtcDate(date) {
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatUtcTime(date) {
  return date.toLocaleTimeString('en-GB', {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatShift(shift) {
  const start = new Date(shift.start);
  const end = new Date(shift.end);
  const sameDay = start.toISOString().slice(0, 10) === end.toISOString().slice(0, 10);
  if (sameDay) {
    return `${formatUtcDate(start)}, ${formatUtcTime(start)}–${formatUtcTime(end)} UTC`;
  }
  return `${formatUtcDate(start)} ${formatUtcTime(start)} – ${formatUtcDate(end)} ${formatUtcTime(end)} UTC`;
}
